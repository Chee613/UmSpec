// What each tool returns. The date, class-group and naming rules are the extension's own (shared/), so both agree.
import C from '../../shared/planner-core.js';
import Scan from '../../shared/course-scan.js';
import { UserError } from './errors.js';
import { ORIGIN } from './spectrum.js';
import { fileToText, htmlToText, isReadable } from './text.js';

const pad = n => String(n).padStart(2, '0');
const WEEKDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const CLASS_TYPES = { LEC: 'lecture', TUT: 'tutorial', LAB: 'lab', CLS: 'class' };
const clock = minutes => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
export function when(ms) {
  if (!Number.isFinite(ms)) return null;
  const p = C.mytParts(ms);
  return `${WEEKDAY[p.wd]} ${p.y}-${pad(p.m)}-${pad(p.d)} ${clock(p.min)}`;
}
async function pool(list, size, worker) {
  const results = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) { const index = next++; results[index] = await worker(list[index]); }
  }));
  return results;
}
const compact = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined && value !== ''));
const orNull = list => (list.length ? list : null);
const plain = value => C.clip(htmlToText(value), 200);
const wordsOf = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const isNumber = word => /^\d+$/.test(word);

export class StudentData {
  #cache = new Map();
  constructor(spectrum, now = Date.now) { this.spectrum = spectrum; this.now = now; }

  // Repeated questions in one conversation reuse recent answers instead of asking SPeCTRUM again.
  #remember(key, minutes, load) {
    const hit = this.#cache.get(key);
    if (hit && hit.until > this.now()) return hit.value;
    const value = load();
    this.#cache.set(key, { until: this.now() + minutes * 60000, value });
    value.catch(() => this.#cache.delete(key));
    if (this.#cache.size > 120) this.#cache.delete(this.#cache.keys().next().value);
    return value;
  }
  // A part that fails becomes a warning, except a lost sign-in, which stops everything.
  async #part(warnings, label, load, fallback) {
    try { return await load(); } catch (error) {
      if (!(error instanceof UserError) || error.code === 'SIGN_IN_REQUIRED') throw error;
      warnings.push(label + ': ' + error.message);
      return fallback;
    }
  }

  // ---------- Courses ----------
  allCourses() {
    return this.#remember('courses', 10, async () => {
      const data = await this.spectrum.call('core_course_get_enrolled_courses_by_timeline_classification', { classification: 'all', limit: 0, offset: 0, sort: 'fullname' });
      const now = this.now() / 1000;
      return (data?.courses || []).filter(x => !x.hidden && x.id > 1).map(x => {
        const start = Number(x.startdate) || 0, end = Number(x.enddate) || 0;
        const running = (!start || start <= now + 30 * 86400) && (!end || end >= now);
        // Some lecturers end a course in the last teaching week, so exams and results still count for 120 days.
        const recent = end >= now - 120 * 86400 && start <= now;
        return { ...C.courseMeta({ id: x.id, fullName: plain(x.fullname), shortName: plain(x.shortname) }), start, current: running || recent };
      }).sort((a, b) => Number(b.current) - Number(a.current) || b.start - a.start);
    });
  }
  async currentCourses() {
    const all = await this.allCourses(), current = all.filter(course => course.current);
    return (current.length ? current : all).slice(0, 15);
  }
  // Without a course, every current one. With a course, the one that matches its code, ID or name.
  async pick(query) {
    if (!query?.trim()) return this.currentCourses();
    const all = await this.allCourses(), wanted = query.trim().toLowerCase(), code = wanted.replace(/[\s-]/g, '');
    const search = list => {
      const exact = list.filter(c => c.id === wanted || c.code.toLowerCase() === code);
      return exact.length ? exact : list.filter(c => c.abbrev.toLowerCase() === wanted || [c.code, c.fullName, c.name].join(' ').toLowerCase().includes(wanted));
    };
    // A course code that repeats across semesters means the current one.
    let found = search(all.filter(c => c.current));
    if (!found.length) found = search(all);
    if (found.length === 1) return found;
    const list = (found.length ? found : all.filter(c => c.current)).slice(0, 15).map(c => `${c.code} ${c.name} (id ${c.id})`).join('; ');
    throw new UserError('COURSE', found.length ? `"${query}" matches several courses: ${list}. Use the id.` : `No course matches "${query}". Courses: ${list || 'none'}.`);
  }
  async courses({ include_past = false }) {
    const list = include_past ? (await this.allCourses()).slice(0, 80) : await this.currentCourses();
    return { courses: list.map(c => ({ id: c.id, code: c.code, name: c.name, current: c.current, url: c.url })) };
  }

  // ---------- Calendar ----------
  #groups(courseId) {
    return this.#remember('groups:' + courseId, 60, async () => {
      const data = await this.spectrum.call('core_group_get_course_user_groups', { courseid: Number(courseId), userid: await this.spectrum.userId() });
      return (data?.groups || []).map(group => C.clip(group.name, 80));
    });
  }
  #month(year, month) {
    return this.#remember(`month:${year}-${month}`, 5, async () => {
      const data = await this.spectrum.call('core_calendar_get_calendar_monthly_view', { year, month, courseid: 0, categoryid: 0, includenavigation: false, mini: false, day: 1, view: 'month' });
      return (data?.weeks || []).flatMap(week => (week.days || []).flatMap(day => day.events || []));
    });
  }
  #outstanding() {
    return this.#remember('outstanding', 5, async () => {
      const now = this.now(), events = [];
      let after = null;
      for (let page = 0; page < 6; page++) {
        const data = await this.spectrum.call('core_calendar_get_action_events_by_timesort', {
          timesortfrom: Math.floor((now - 120 * C.DAY) / 1000), timesortto: Math.floor((now + 200 * C.DAY) / 1000), limitnum: 50,
          limittononsuspendedevents: true, ...(after ? { aftereventid: after } : {})
        });
        events.push(...(data?.events || []));
        if ((data?.events?.length || 0) < 50) break;
        after = data.lastid || data.events.at(-1).id;
      }
      return C.outstandingFromActionEvents(events);
    });
  }
  // Calendar items between two times for the given courses, plus the student's class group (OCC) in each.
  async #calendar(courses, from, to, warnings) {
    const months = [], end = C.mytParts(to);
    let { y, m } = C.mytParts(from);
    while ((y < end.y || (y === end.y && m <= end.m)) && months.length < 10) {
      months.push([y, m]);
      if (m === 12) { y++; m = 1; } else m++;
    }
    const outstanding = await this.#part(warnings, 'Submission status', () => this.#outstanding(), null);
    const items = new Map(), ids = new Set(courses.map(c => c.id));
    await pool(months, 3, async ([year, month]) => {
      for (const raw of await this.#part(warnings, `Calendar ${year}-${pad(month)}`, () => this.#month(year, month), [])) {
        const item = C.classifyEvent(raw, outstanding);
        if (item && ids.has(item.courseId)) items.set(item.key, { ...item, title: C.clip(htmlToText(raw.name), 200) });
      }
    });
    const all = [...items.values()], occ = {};
    await pool(courses.filter(course => all.some(item => item.courseId === course.id)), 4, async course => {
      const names = await this.#part([], '', () => this.#groups(course.id), []);
      occ[course.id] = C.detectOcc({ groups: [...names, ...C.calendarGroups(all, course.id)] })?.occ || null;
    });
    return { items: all.filter(item => item.start >= from && item.start <= to).sort((a, b) => a.start - b.start), occ };
  }
  #forMyGroup(items, occ) {
    const mine = items.filter(item => C.occMatches(item.occ, occ[item.courseId]));
    return { mine, hidden: items.length - mine.length };
  }

  async deadlines({ course, days_ahead = 30, days_back = 14, include_finished = false }) {
    const warnings = [], now = this.now(), courses = await this.pick(course), byId = new Map(courses.map(c => [c.id, c]));
    const { items, occ } = await this.#calendar(courses, now - days_back * C.DAY, now + days_ahead * C.DAY, warnings);
    const { mine, hidden } = this.#forMyGroup(items.filter(i => (i.kind === 'assignment' || i.kind === 'quiz') && !i.opensOnly), occ);
    const submissions = await this.#submissions(mine.filter(i => i.module === 'assign'), warnings);
    const rows = mine.map(item => ({ item, status: this.#status(item, submissions.get(C.cmidFromUrl(item.url)), now) }))
      .filter(({ status }) => include_finished || !['submitted', 'nothing left to do'].includes(status));
    return compact({
      now: when(now),
      deadlines: rows.slice(0, 100).map(({ item, status }) => ({ course: byId.get(item.courseId).code, title: item.title, type: item.kind, due: when(item.start), status, url: item.url })),
      hidden_for_other_class_groups: hidden || null, warnings: orNull(warnings)
    });
  }
  // SPeCTRUM's to-do list also drops work that closed without a submission, so "not on the list" is never reported as
  // submitted: assignments are checked one by one, and anything that cannot be checked says so.
  #status(item, submission, now) {
    const past = item.start < now;
    if (submission === 'submitted') return 'submitted';
    // Past due and SPeCTRUM no longer takes a submission from this student (closed, or meant for another group): not overdue work.
    if (past && submission?.endsWith('closed')) return submission === 'draft, closed' ? 'closed, draft saved but not submitted' : 'closed, not submitted';
    if (submission) return (past ? 'overdue' : 'to do') + (submission.startsWith('draft') ? ' (draft saved, not submitted)' : '');
    if (item.status === 'todo') return past ? 'overdue' : 'to do';
    if (past) return 'closed, status unknown';
    return item.status === 'done' && item.module !== 'assign' ? 'nothing left to do' : 'status unknown';
  }
  async #submissions(items, warnings) {
    const found = new Map();
    if (!items.length) return found;
    const ids = [...new Set(items.map(item => Number(item.courseId)))].sort((a, b) => a - b);
    const assignments = await this.#part(warnings, 'Submission status', () => this.#remember('assignments:' + ids, 10, async () => {
      const data = await this.spectrum.call('mod_assign_get_assignments', { courseids: ids });
      return new Map((data?.courses || []).flatMap(c => c.assignments || []).map(a => [String(a.cmid), a.id]));
    }), new Map());
    await pool(items.slice(0, 40), 4, async item => {
      const cmid = C.cmidFromUrl(item.url), id = assignments.get(cmid);
      if (!id) return;
      const data = await this.#part([], '', () => this.#remember('submission:' + id, 3, () => this.spectrum.call('mod_assign_get_submission_status', { assignid: id })), null);
      if (!data?.lastattempt) return;
      const value = (data.lastattempt.teamsubmission || data.lastattempt.submission)?.status;
      const state = ['submitted', 'draft'].includes(value) ? value : 'not submitted';
      found.set(cmid, state !== 'submitted' && data.lastattempt.cansubmit === false ? (state === 'draft' ? 'draft, closed' : 'closed') : state);
    });
    return found;
  }

  async classes({ course, days = 7 }) {
    const warnings = [], now = this.now(), today = C.startOfDay(now);
    const courses = await this.pick(course), byId = new Map(courses.map(c => [c.id, c]));
    const { items, occ } = await this.#calendar(courses, today - 28 * C.DAY, today + Math.max(days, 14) * C.DAY, warnings);
    const filtered = this.#forMyGroup(items.filter(i => i.kind === 'attendance'), occ);
    const mine = filtered.mine.map(item => ({ ...item, sessionType: C.sessionType(item.title) }));
    return compact({
      now: when(now),
      sessions: mine.filter(i => (i.end || i.start) >= now && i.start < today + days * C.DAY).slice(0, 80).map(i => compact({
        course: byId.get(i.courseId).code, name: byId.get(i.courseId).name, type: CLASS_TYPES[i.sessionType], start: when(i.start), end: i.end ? when(i.end) : null, title: i.title })),
      weekly_pattern: C.buildTimetable(mine, now).map(s => ({ day: WEEKDAY[s.weekday], start: clock(s.start), end: clock(s.end), course: byId.get(s.courseId).code, type: CLASS_TYPES[s.type] })),
      note: mine.length ? null : 'No class sessions were found in the SPeCTRUM calendar. They appear only for courses that use SPeCTRUM attendance.',
      hidden_for_other_class_groups: filtered.hidden || null, warnings: orNull(warnings)
    });
  }

  // ---------- Announcements ----------
  async announcements({ course, days = 14, limit = 20 }) {
    const warnings = [], courses = await this.pick(course), byId = new Map(courses.map(c => [c.id, c])), since = this.now() - days * C.DAY;
    const ids = courses.map(c => Number(c.id));
    const forums = ids.length ? await this.#remember('forums:' + ids, 30, async () => (await this.spectrum.call('mod_forum_get_forums_by_courses', { courseids: ids })) || []) : [];
    const posts = [];
    await pool(forums.filter(f => byId.has(String(f.course)) && (f.type === 'news' || C.isAnnouncementForum(f.name))).slice(0, 40), 4, async forum => {
      const owner = byId.get(String(forum.course));
      const data = await this.#part(warnings, owner.code + ' announcements', () => this.#remember('forum:' + forum.id, 3,
        () => this.spectrum.call('mod_forum_get_forum_discussions', { forumid: forum.id, page: 0, perpage: 15 })), null);
      for (const d of data?.discussions || []) {
        const posted = (Number(d.created) || Number(d.timemodified) || 0) * 1000;
        if (posted >= since) posts.push({ posted, course: owner.code, title: plain(d.name || d.subject), author: C.clip(d.userfullname, 80),
          text: htmlToText(d.message, C.safeUrl).slice(0, 3000), url: ORIGIN + '/mod/forum/discuss.php?d=' + Number(d.discussion) });
      }
    });
    posts.sort((a, b) => b.posted - a.posted);
    return compact({ now: when(this.now()), announcements: posts.slice(0, limit).map(p => ({ ...p, posted: when(p.posted) })), more: Math.max(0, posts.length - limit) || null, warnings: orNull(warnings) });
  }

  // ---------- Course files ----------
  #contents(courseId) {
    return this.#remember('contents:' + courseId, 10, async () => {
      const sections = await this.spectrum.call('core_course_get_contents', { courseid: Number(courseId) }), out = [];
      for (const section of Array.isArray(sections) ? sections : []) for (const module of section.modules || []) {
        if (module.uservisible === false || !['resource', 'folder', 'url', 'page', 'book'].includes(module.modname)) continue;
        const web = module.modname === 'page' || module.modname === 'book';
        (module.contents || []).forEach((content, index) => {
          if (content.type !== 'file' && content.type !== 'url') return;
          const file = C.clip(content.filename, 200);
          // A page or book also lists its pictures; only its readable pages are kept.
          if (web && !/\.html?$/i.test(file)) return;
          const title = plain(module.name), sectionName = plain(section.name), isFile = content.type === 'file', ext = file.match(/\.[a-z0-9]{1,6}$/i)?.[0] || '';
          out.push({
            id: `${courseId}:${module.id}:${index}`, section: sectionName, title, file: isFile && !web ? file : null,
            kind: Scan.classifyAdaptiveCategory(title, sectionName, ext).id,
            size_kb: isFile && content.filesize ? Math.max(1, Math.round(content.filesize / 1024)) : null,
            updated: content.timemodified ? when(content.timemodified * 1000) : null,
            readable: isFile && isReadable(file),
            link: isFile ? null : C.safeUrl(String(content.fileurl || '').replace(/&amp;/g, '&')),
            url: C.safeUrl(module.url, { spectrumOnly: true }) || ORIGIN + '/course/view.php?id=' + courseId,
            // Kept inside UmSpec; never returned to the assistant.
            source: isFile ? content.fileurl : null, name: file
          });
        });
      }
      return out;
    });
  }
  async materials({ course, search = '', limit = 40 }) {
    const warnings = [], courses = await this.pick(course), wanted = wordsOf(search);
    const trimZeros = word => word.replace(/^0+(?=\d)/, '');
    // "week 4" must not match "Week 14", so numbers match whole; other words match anywhere ("tutorial" in "Tutorials").
    const matches = text => {
      const lower = text.toLowerCase(), numbers = new Set((lower.match(/\d+/g) || []).map(trimZeros));
      return wanted.every(word => (isNumber(word) ? numbers.has(trimZeros(word)) : lower.includes(word)));
    };
    const lists = await pool(courses, 3, async c => (await this.#part(warnings, c.code, () => this.#contents(c.id), []))
      .filter(m => matches([c.code, c.name, m.section, m.title, m.file, m.kind].join(' ')))
      .map(({ source, name, ...rest }) => compact({ course: c.code, ...rest })));
    const found = lists.flat();
    return compact({ materials: found.slice(0, limit), more: Math.max(0, found.length - limit) || null, warnings: orNull(warnings) });
  }
  async read({ id, start = 0, max_chars = 20000 }) {
    const courseId = id.split(':')[0];
    const known = (await this.allCourses()).some(c => c.id === courseId);
    const item = known ? (await this.#contents(courseId)).find(m => m.id === id) : null;
    if (!item) throw new UserError('NOT_FOUND', 'No material has that id. Use find_materials to get one.');
    if (!item.source) return compact({ title: item.title, note: 'This is a link, not a file.', link: item.link, url: item.url });
    if (!item.readable) throw new UserError('UNSUPPORTED', `UmSpec cannot read this type of file (${item.name}). Open it in SPeCTRUM: ${item.url}`);
    const text = await this.#remember('text:' + id, 10, async () => fileToText(item.name, (await this.spectrum.file(item.source)).bytes));
    const end = Math.min(text.length, start + max_chars);
    return compact({ title: item.title, file: item.file, url: item.url, characters: `${Math.min(start, end)}-${end} of ${text.length}`, next_start: end < text.length ? end : null, text: text.slice(start, end) });
  }

  // ---------- Grades ----------
  async grades({ course }) {
    const userid = await this.spectrum.userId();
    if (!course?.trim()) {
      const data = await this.spectrum.call('gradereport_overview_get_course_grades', { userid });
      const byId = new Map((await this.allCourses()).map(c => [c.id, c]));
      return { courses: (data?.grades || []).filter(g => byId.has(String(g.courseid)))
        .map(g => ({ course: byId.get(String(g.courseid)).code, name: byId.get(String(g.courseid)).name, total: plain(g.grade) || '-' })) };
    }
    const [target] = await this.pick(course);
    const data = await this.spectrum.call('gradereport_user_get_grade_items', { courseid: Number(target.id), userid });
    return { course: target.code, grades: (data?.usergrades?.[0]?.gradeitems || []).slice(0, 100).map(g => compact({
      item: plain(g.itemname) || (g.itemtype === 'course' ? 'Course total' : 'Category total'), grade: plain(g.gradeformatted) || '-',
      range: g.grademax != null ? `${Number(g.grademin) || 0}-${Number(g.grademax)}` : null, percent: plain(g.percentageformatted),
      feedback: htmlToText(g.feedback, C.safeUrl).slice(0, 1500) })) };
  }
}
