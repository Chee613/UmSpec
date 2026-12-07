/* Course page scanning shared by the Spectrum tab and the background Drive sync (offscreen document). */
(function (root) {
  'use strict';
  const sync = () => root.UmSpecSync || require('./sync-core.js');
  function sanitizeName(name) {
    if (!name) return 'unnamed';
    return name.replace(/[\\/*?:"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  // Helper: Extract clean course folder name
  function formatCourseFolder(fullName, shortName) {
    const raw = fullName || shortName || 'Course Materials';
    // UM codes have three or four letters (WIA2001, GIG1013, KXEX1110), sometimes with a trailing letter.
    const CODE = /\b([A-Z]{3,4}\d{4}[A-Z]?)\b/i;
    const codeMatch = raw.match(CODE) || (shortName || '').match(CODE);
    const code = codeMatch ? codeMatch[1].toUpperCase() : '';

    let title = raw
      .replace(/\b[A-Z]{3,4}\d{4}[A-Z]?\b(?:\s*\/\s*[A-Z]{3,4}\d{4}[A-Z]?\b)*/gi, ' ')
      .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
      .replace(/\b(sem(?:ester)?\s*\d+|20\d\d\s*\/\s*20\d\d|occ\s*\d+|sec(?:tion)?\s*\d+|kumpulan\s*\d+)\b/gi, ' ')
      .replace(/[^\w\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const titleWords = title
      .split(' ')
      .filter(w => w.length > 0)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

    const cleanTitle = titleWords.join(' ') || 'Course Materials';
    return sanitizeName(code ? `${code} ${cleanTitle}` : cleanTitle);
  }

  // ---------- File types ----------
  // Folder names are the category ids. Words match whole words only: "example" is not "exam", "syllabus" is not "lab".
  const CATEGORY = { lecture: 'Lecture Slides', tutorial: 'Tutorials', lab: 'Labs', assignment: 'Assignments & Projects',
    test: 'Past Year & Tests', info: 'Course Info', code: 'Source Code', media: 'Recordings & Media' };
  // Earlier versions used numbered folders; Drive sync renames those folders instead of making new ones.
  const LEGACY_CATEGORY = { 'Lecture Slides': '1.Lecture Slide', Tutorials: '2.Tutorials', Labs: '3.Lab Materials',
    'Assignments & Projects': '5.Assignments & Projects', 'Past Year & Tests': '4.Past Year Questions', 'Source Code': '6.Source Code & References',
    'Recordings & Media': '7.Recordings & Media' };
  const words = list => new RegExp('(?:^|[^\\p{L}\\p{N}])(?:' + list.join('|') + ')(?=$|[^\\p{L}\\p{N}])', 'iu');
  const RULES = [
    [CATEGORY.info, words(['pro-?forma', 'course outline', 'course info(?:rmation)?', 'course plan', 'teaching plan', 'syllabus', 'synopsis', 'sinopsis', 'learning outcomes?', 'course briefing', 'hasil pembelajaran', 'maklumat kursus', 'rancangan pengajaran', 'mqf'])],
    [CATEGORY.test, words(['past years?', 'pyq', 'exams?', 'examinations?', 'final exam', 'peperiksaan', 'sample papers?', 'mid[- ]?terms?', 'mid[- ]?sem(?:ester)?', 'tests?', 'quiz(?:zes)?', 'kuiz', 'ujian'])],
    // A lab sheet ("Lab 2 worksheet") is a lab, so labs are checked before tutorial words.
    [CATEGORY.lab, words(['labs?', 'lab\\s*\\d+', 'laboratory', 'practicals?', 'amali', 'makmal', 'hands-on'])],
    [CATEGORY.tutorial, words(['tutorials?', 'tut\\s*\\d+', 'tuto\\d*', 'exercises?', 'latihan', 'worksheets?', 'problem sets?'])],
    [CATEGORY.assignment, words(['assignments?', 'projects?', 'tugasan', 'rubrics?', 'milestones?', 'proposals?', 'reports?', 'case stud(?:y|ies)', 'group work'])],
    [CATEGORY.media, words(['recordings?', 'videos?', 'webinars?', 'panopto', 'zoom meeting', 'rakaman'])],
    [CATEGORY.code, words(['source code', 'sample code', 'starter code', 'codes?', 'scripts?'])],
    [CATEGORY.lecture, words(['lectures?', 'slides?', 'kuliah', 'notes?', 'nota', 'chapters?', 'topics?', 'weeks?', 'minggu', 'units?', 'modules?'])]
  ];
  // '.php' is left out: every Spectrum activity address ends in view.php.
  const CODE_EXT = ['.py', '.java', '.c', '.cpp', '.sql', '.js', '.css', '.ipynb', '.dart', '.kt', '.r'];
  const MEDIA_EXT = ['.mp4', '.mkv', '.avi', '.mov', '.mp3', '.webm', '.flv', '.m4v'];
  function classifyAdaptiveCategory(actName, secName, ext) {
    const e = (ext || '').toLowerCase();
    if (MEDIA_EXT.includes(e)) return { id: CATEGORY.media, label: CATEGORY.media };
    if (CODE_EXT.includes(e)) return { id: CATEGORY.code, label: CATEGORY.code };
    // The activity's own title decides first; the section ("Group Project", "Week 4") only when the title says nothing.
    for (const text of [actName, secName]) {
      for (const [id, pattern] of RULES) if (pattern.test(String(text || ''))) return { id, label: id };
    }
    return { id: CATEGORY.lecture, label: CATEGORY.lecture };
  }

  // ---------- File names: "W04 Normalization - Compact Notes.pptx" ----------
  function weekOf(...texts) {
    for (const text of texts) {
      const match = String(text || '').match(/\b(?:week|wk|minggu|w)\s*[-:#.]?\s*0*(\d{1,2})\b/i);
      if (match && Number(match[1]) >= 1 && Number(match[1]) <= 20) return Number(match[1]);
    }
    return null;
  }
  // Courses are organised by week, topic, chapter, lecture, unit, module or session; each gets its own letter so files
  // still sort in teaching order: W04, T03 (Topic/Topik), C02 (Chapter), B02 (Bab), L05 (Lecture/Kuliah), U01, M01, S01.
  const ORDER_LABELS = [['W', 'week|wk|minggu|w'], ['T', 'topic|topik'], ['C', 'chapter|chap|ch'], ['B', 'bab'],
    ['L', 'lecture|lec|kuliah'], ['U', 'unit'], ['M', 'module|modul'], ['S', 'session|sesi']];
  const ORDER_PATTERNS = ORDER_LABELS.map(([letter, names]) => [letter, new RegExp('\\b(?:' + names + ')\\.?\\s*[-:#.]?\\s*0*(\\d{1,2})\\b', 'i')]);
  function sequenceOf(...texts) {
    for (const text of texts) {
      // The earliest label in the text wins, so "Topic 3: Lecture 5 notes" is T03.
      let best = null;
      for (const [letter, pattern] of ORDER_PATTERNS) {
        const match = String(text || '').match(pattern);
        if (match && Number(match[1]) >= 1 && Number(match[1]) <= 40 && (!best || match.index < best.index)) best = { letter, number: Number(match[1]), index: match.index };
      }
      if (best) return { letter: best.letter, number: best.number };
    }
    return null;
  }
  const STARTS_WITH_ORDER = new RegExp('^(?:' + ORDER_LABELS.map(([, names]) => names).join('|') + ')\\.?\\s*\\d{1,2}\\b', 'i');
  const extensionOf = name => String(name || '').match(/(\.[a-z0-9]{1,6})$/i)?.[1]?.toLowerCase() || '';
  function cleanTitle(value) {
    return String(value || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s*\(\d+\)(?=\s*$)/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // Activity title as shown on Spectrum, prefixed with its week; a folder or assignment with several files adds each file's own name.
  function displayName({ title, section, fileName, multiple = false }) {
    const ext = extensionOf(fileName);
    // An image pasted into a text block has no title of its own ("Material"), so its file name is used instead.
    const titled = /^(?:material|file|image)?$/i.test(cleanTitle(title)) ? '' : cleanTitle(title);
    let base = titled || cleanTitle(fileName.replace(/\.[^.]+$/, '')) || 'Material';
    const own = cleanTitle(String(fileName || '').replace(/\.[^.]+$/, ''));
    if (multiple && own && own.toLowerCase() !== base.toLowerCase()) base += ' - ' + own;
    // A title that already starts with its number ("Week 4 Tutorial", "Topic 3 Intro") keeps it; the prefix only adds what is missing.
    const order = sequenceOf(section, title);
    const prefix = order && !STARTS_WITH_ORDER.test(base) ? order.letter + String(order.number).padStart(2, '0') + ' ' : '';
    if (ext && base.toLowerCase().endsWith(ext)) base = base.slice(0, -ext.length).trim();
    // A title ending in a full stop ("Pop Quiz. DC.") would otherwise give "..pdf".
    base = base.replace(/[.\s]+$/, '');
    return (prefix + base).slice(0, 140).trim() + ext;
  }
  // Submission, attendance and quiz pages are things to do, not materials, so they stay out of the Links document.
  function isMaterialLink(name, url) {
    // Section shortcuts (course/section.php) only jump around the course page.
    if (/\/mod\/(?:assign|quiz|attendance|forum|feedback|choice|turnitintooltwo|questionnaire|workshop|lti|chat)\/|\/course\/(?:section|view)\.php/i.test(String(url || ''))) return false;
    return !/\b(?:submission|submit|hantar|attendance|kehadiran|quiz|kuiz|feedback|turnitin|evaluation form)\b/i.test(String(name || ''));
  }

  const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.avi', '.mov', '.mp3', '.webm', '.flv', '.m4v', '.wav', '.ogg'];
  const EXTERNAL_VIDEO_DOMAINS = [
    'panopto.com',
    'panopto.eu',
    'zoom.us',
    'teams.microsoft.com',
    'microsoftstream.com',
    'webex.com',
    'youtube.com',
    'youtu.be',
    'drive.google.com',
    'vimeo.com',
    'echo360',
    'loom.com'
  ];

  function isExternalVideoUrl(url) {
    if (!url) return false;
    const lower = url.toLowerCase();
    return EXTERNAL_VIDEO_DOMAINS.some(domain => lower.includes(domain));
  }

  function isVideoActivity(actName, actUrl, modType, categoryId) {
    if (sync().isVideoMaterial({ name: actName, url: actUrl, type: modType, category: categoryId })) return true;
    const text = `${actName}`.toLowerCase();
    const extMatch = (actUrl || '').match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';

    if (VIDEO_EXTENSIONS.includes(ext)) return true;
    if (categoryId === CATEGORY.media) return true;
    if (['kalvidres', 'panopto'].includes(modType)) return true;
    if (text.includes('recording') || text.includes('lecture video') || text.includes('webinar') || text.includes('zoom meeting') || text.includes('panopto')) return true;

    return false;
  }

  // Parse activities from course HTML (shared by drawer, pre-flight analysis, and export)
  // Lecturers sometimes paste "Join: https://…" into a link's address, which the browser reads as a "join:" address;
  // the real https address inside it is used instead.
  function repairLink(value) {
    const text = String(value || '').trim();
    if (/^https?:\/\//i.test(text) || text.startsWith('/')) return text;
    return text.match(/https:\/\/[^\s"'<>]+/i)?.[0] || text;
  }
  const ORIGIN = 'https://spectrum.um.edu.my';
  const loginExpired = () => Object.assign(new Error('Spectrum session expired. Sign in again.'), { code: 'LOGIN_REQUIRED' });
  // Generic link words say nothing about the file, so the file's own name is used for those.
  const MATERIAL_HOSTS = /(?:^|\.)(?:docs\.google\.com|drive\.google\.com|sharepoint\.com|onedrive\.live\.com|1drv\.ms|dropbox\.com|github\.com|box\.com)$/i;
  const GENERIC_LINK_TEXT = /^(?:click(?: here)?|here|download|link|open|view|https?:\/\/\S+)$/i;
  function absolute(value) {
    try { return new URL(repairLink(value), ORIGIN); } catch { return null; }
  }
  function isSpectrumFile(url) {
    return url?.origin === ORIGIN && url.pathname.includes('/pluginfile.php/') && !/\/(?:user\/icon|theme|core_admin|course\/overviewfiles)\//.test(url.pathname);
  }
  function readCourseDoc(cDoc, course, state) {
    if (cDoc.querySelector('form#login, input[name="password"]')) throw loginExpired();
    const { items, externalLinks, seenUrls } = state, deferred = [];
    const base = { courseName: course?.fullName || '', courseFolder: course?.folderName || '' };
    // A text block ("Text and media area") or a section's description can hold several files and links, not just one.
    function addEmbedded(anchor, secName, moduleId, anyHost = true) {
      const url = absolute(anchor.getAttribute?.('href') ?? anchor.href);
      if (!url || !/^https:$/.test(url.protocol) || seenUrls.has(url.href)) return;
      const title = (anchor.textContent || '').replace(/\s+/g, ' ').trim();
      if (isSpectrumFile(url)) {
        seenUrls.add(url.href);
        // "Material" lets the Drive name come from the file itself.
        const name = title && !GENERIC_LINK_TEXT.test(title) && !/\.[a-z0-9]{2,5}$/i.test(title) ? title : 'Material';
        const ext = extensionOf(url.pathname);
        const cat = classifyAdaptiveCategory(name === 'Material' ? decodeURIComponent(url.pathname.split('/').pop() || '') : name, secName, ext);
        items.push({ name, url: url.href, type: 'label', moduleId, category: cat.id, section: secName,
          isVideo: isVideoActivity(name, url.href, 'label', cat.id), isProforma: /proforma|pro-forma|course outline|maklumat kursus|syllabus/i.test(name), ...base });
        return;
      }
      // A link to a Spectrum file activity can point at one hidden from the course page; it is read after the page's
      // own activities, so a listed activity keeps its own title.
      const linked = url.origin === ORIGIN && url.pathname.match(/^\/mod\/(resource|folder|page|book)\/view\.php$/);
      if (linked && /^\d+$/.test(url.searchParams.get('id') || '')) { deferred.push({ anchor, url, title, secName, type: linked[1] }); return; }
      // Other Spectrum pages are activities read elsewhere; only outside links are kept from text.
      if (url.origin === ORIGIN || !isMaterialLink(title, url.href)) return;
      // Text blocks also hold class WhatsApp groups, Meet rooms and padlets; past the first link only file and video hosts count.
      if (!anyHost && !isExternalVideoUrl(url.href) && !MATERIAL_HOSTS.test(url.hostname)) return;
      seenUrls.add(url.href);
      const name = title && !GENERIC_LINK_TEXT.test(title) ? title.slice(0, 160) : url.hostname;
      const video = isExternalVideoUrl(url.href);
      if (video) externalLinks.push({ title: name, url: url.href, section: secName, isStreaming: true });
      items.push({ name, url: url.href, type: 'url', moduleId, category: video ? CATEGORY.media : classifyAdaptiveCategory(name, secName, '').id,
        section: secName, isVideo: video, isExternal: true, ...base });
    }

    const sections = cDoc.querySelectorAll('.course-content ul.topics > li, .course-content ul.weeks > li, .course-content .section');
    sections.forEach(sec => {
      const secTitleEl = sec.querySelector('.sectionname, .section-title, h3');
      const secName = secTitleEl ? secTitleEl.innerText.trim() : 'General';

      sec.querySelectorAll('.activity').forEach(act => {
        const modClasses = Array.from(act.classList).filter(c => c.startsWith('modtype_'));
        const modType = modClasses.length ? modClasses[0].replace('modtype_', '') : '';
        // Subsections only group other activities, and chat rooms hold no course files.
        if (['attendance', 'forum', 'feedback', 'choice', 'subsection', 'chat'].includes(modType)) return;
        // Labels have no page of their own: every file and outside link in them is kept, not only the first.
        if (modType === 'label') {
          const labelId = (act.id || '').match(/^module-(\d+)$/)?.[1] || act.getAttribute?.('data-id') || undefined;
          (act.querySelectorAll ? [...act.querySelectorAll('a[href]')] : [act.querySelector('a')].filter(Boolean)).forEach((anchor, index) => addEmbedded(anchor, secName, labelId, index === 0));
          return;
        }

        const inst = act.querySelector('.instancename');
        let actName = inst ? inst.innerText.trim() : 'Material';
        ['File', 'URL', 'Assignment', 'Folder', 'Page', 'External tool'].forEach(sfx => {
          if (actName.endsWith(sfx)) actName = actName.slice(0, -sfx.length).trim();
        });

        // The activity's own name link, so a link inside its description or completion notes is not taken for it.
        const link = act.querySelector('a.aalink, .activityname a, .activity-instance a') || act.querySelector('a');
        if (!link || !link.href) return;
        const actUrl = repairLink(link.href);
        // Labels and inline files have no view.php link, so keep Moodle's own module ID for a stable Drive identity.
        const moduleId = (act.id || '').match(/^module-(\d+)$/)?.[1] || act.getAttribute?.('data-id') || undefined;
        if (seenUrls.has(actUrl)) return;
        seenUrls.add(actUrl);

        if (isExternalVideoUrl(actUrl)) {
          externalLinks.push({ title: actName, url: actUrl, section: secName, isStreaming: true });
          items.push({
            name: actName,
            url: actUrl,
            type: modType,
            category: CATEGORY.media,
            section: secName,
            isVideo: true,
            isExternal: true,
            courseName: course?.fullName || '',
            courseFolder: course?.folderName || ''
          });
          return;
        }

        const extMatch = actUrl.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
        const ext = extMatch ? `.${extMatch[1]}` : '';
        const cat = classifyAdaptiveCategory(actName, secName, ext);
        const isVideo = isVideoActivity(actName, actUrl, modType, cat.id);
        const isProforma = /proforma|pro-forma|course outline|maklumat kursus|syllabus/i.test(actName);

        items.push({
          name: actName,
          url: actUrl,
          type: modType,
          moduleId,
          category: cat.id,
          section: secName,
          isVideo,
          isProforma,
          courseName: course?.fullName || '',
          courseFolder: course?.folderName || ''
        });
      });

      sec.querySelectorAll('a[href*="youtu.be"], a[href*="youtube.com"], a[href*="drive.google.com"], a[href*="panopto."], a[href*="zoom.us"], a[href*="teams.microsoft.com"], a[href*="webex.com"], a[href*="echo360."], a[href*="vimeo.com"], a[href*="loom.com"]').forEach(ea => {
        const url = repairLink(ea.href);
        if (!seenUrls.has(url)) {
          seenUrls.add(url);
          const title = ea.innerText.trim() || 'External Lecture Link';
          externalLinks.push({ title, url, section: secName, isStreaming: true });
          items.push({
            name: title,
            url,
            type: 'url',
            category: CATEGORY.media,
            section: secName,
            isVideo: true,
            isExternal: true,
            courseName: course?.fullName || '',
            courseFolder: course?.folderName || ''
          });
        }
      });

      // Files attached to the section's own description (outside any activity), kept under the section's ID.
      sec.querySelectorAll('.summary a[href*="pluginfile.php"], .summarytext a[href*="pluginfile.php"]').forEach(anchor => {
        if (!anchor.closest || anchor.closest('.activity')) return;
        const owner = anchor.closest('li.section, .section, [data-for="section"]');
        const sectionId = owner?.getAttribute?.('data-id');
        if (/^\d+$/.test(sectionId || '')) addEmbedded(anchor, secName, 'section-' + sectionId);
      });
    });
    for (const { url, title, secName, type } of deferred) {
      const href = ORIGIN + url.pathname + '?id=' + url.searchParams.get('id');
      if (seenUrls.has(href) || seenUrls.has(url.href)) continue;
      seenUrls.add(href);
      const name = title && !GENERIC_LINK_TEXT.test(title) ? title.slice(0, 160) : 'Material';
      const cat = classifyAdaptiveCategory(name, secName, '');
      items.push({ name, url: href, type, moduleId: url.searchParams.get('id'), category: cat.id, section: secName,
        isVideo: isVideoActivity(name, href, type, cat.id), isProforma: /proforma|pro-forma|course outline|maklumat kursus|syllabus/i.test(name), ...base });
    }

  }
  function newScanState() { return { items: [], externalLinks: [], seenUrls: new Set() }; }
  function parseCourseActivitiesFromHTML(cHtml, course, Parser = root.DOMParser) {
    const state = newScanState();
    readCourseDoc(new Parser().parseFromString(cHtml, 'text/html'), course, state);
    return { items: state.items, externalLinks: state.externalLinks };
  }

  // ---------- Sections shown on pages of their own ----------
  // Some courses show one section per page, use tiles or grids, or (flexsections) fold a section into a link. Those
  // sections are not on the course page itself, so their own pages are read too.
  const sectionKeys = el => !el.getAttribute ? [] : [el.getAttribute('data-id') && 's' + el.getAttribute('data-id'),
    (el.id || '').match(/^section-(\d+)$/)?.[1] && 'n' + el.id.slice(8),
    el.getAttribute('data-number') && 'n' + el.getAttribute('data-number'),
    el.getAttribute('data-sectionid') && 'n' + el.getAttribute('data-sectionid')].filter(Boolean);
  function renderedSections(doc, into = new Set()) {
    for (const el of doc.querySelectorAll('li.section, [data-for="section"], .course-section')) {
      if (el.querySelector?.('[data-for="cmlist"], ul.section, .activity')) for (const key of sectionKeys(el)) into.add(key);
    }
    return into;
  }
  function sectionPageUrls(doc, courseId, rendered = renderedSections(doc)) {
    const scope = doc.querySelector('#region-main') || doc;
    const out = new Map();
    for (const anchor of scope.querySelectorAll('a[href*="section"]')) {
      const url = absolute(anchor.getAttribute?.('href'));
      if (!url || url.origin !== ORIGIN) continue;
      let key, href;
      if (url.pathname === '/course/section.php' && /^\d+$/.test(url.searchParams.get('id') || '')) {
        key = 's' + url.searchParams.get('id'); href = ORIGIN + '/course/section.php?id=' + url.searchParams.get('id');
      } else if (url.pathname === '/course/view.php' && url.searchParams.get('id') === String(courseId) && /^\d+$/.test(url.searchParams.get('section') || '')) {
        key = 'n' + url.searchParams.get('section'); href = ORIGIN + '/course/view.php?id=' + courseId + '&section=' + url.searchParams.get('section');
      } else continue;
      if (!rendered.has(key) && key !== 'n0') out.set(key, href);
    }
    return [...out.values()];
  }
  // Reads the section pages a course page links to (and the ones those link to), at most `limit` pages.
  // One section that cannot be opened (hidden, restricted) is skipped; a signed-out session or a stop ends the read.
  // Up to four section pages load at once; they are read in link order, so files keep the course's order.
  async function sectionDocs(doc, courseId, loadDoc, limit = 40, parallel = 4) {
    const rendered = renderedSections(doc), queue = sectionPageUrls(doc, courseId, rendered), visited = new Set(queue), docs = [];
    while (queue.length && docs.length < limit) {
      const batch = queue.splice(0, Math.min(parallel, limit - docs.length));
      const pages = await Promise.all(batch.map(url => Promise.resolve().then(() => loadDoc(url)).catch(error => {
        if (error?.name === 'AbortError' || error?.code === 'LOGIN_REQUIRED') throw error;
        return null;
      })));
      for (const page of pages) {
        if (!page) continue;
        if (page.querySelector('form#login, input[name="password"]')) throw loginExpired();
        docs.push(page);
        renderedSections(page, rendered);
        for (const next of sectionPageUrls(page, courseId, rendered)) if (!visited.has(next)) { visited.add(next); queue.push(next); }
      }
    }
    return docs;
  }
  // The whole course: its page plus any sections shown on pages of their own. `fetchHtml(url)` returns a page's HTML.
  async function scanCourse(course, fetchHtml, Parser = root.DOMParser) {
    const parse = html => new Parser().parseFromString(html, 'text/html');
    const doc = parse(await fetchHtml(ORIGIN + '/course/view.php?id=' + encodeURIComponent(course.id)));
    const state = newScanState();
    readCourseDoc(doc, course, state);
    const extra = await sectionDocs(doc, course.id, async url => parse(await fetchHtml(url)));
    for (const page of extra) readCourseDoc(page, course, state);
    // The course's own name from its page heading, for a course whose name is not known yet.
    const title = (doc.querySelector('.page-header-headings h1, #page-header h1, h1')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    return { items: state.items, externalLinks: state.externalLinks, sectionPages: extra.length, title };
  }

  const api = { sanitizeName, formatCourseFolder, classifyAdaptiveCategory, isExternalVideoUrl, isVideoActivity, parseCourseActivitiesFromHTML, scanCourse, sectionDocs, sectionPageUrls, VIDEO_EXTENSIONS,
    CATEGORY, LEGACY_CATEGORY, weekOf, sequenceOf, displayName, isMaterialLink, repairLink };
  root.UmSpecCourseScan = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
