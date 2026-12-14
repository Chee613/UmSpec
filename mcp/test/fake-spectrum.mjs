// A pretend SPeCTRUM for tests. Loaded with "node --import", it replaces fetch inside the built server, so the server
// itself needs no test setting that could point a real key at another site. All data here is invented.
import { zipSync, strToU8 } from 'fflate';

export const GOOD_KEY = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';
export const NOW = Date.UTC(2026, 9, 14, 2, 0); // Wed 14 Oct 2026, 10:00 in Malaysia
const at = (day, hour, min = 0, month = 10) => Date.UTC(2026, month - 1, day, hour - 8, min) / 1000;
const O = 'https://spectrum.um.edu.my';
export const log = [];

const course = (id, shortname, fullname, startdate, enddate) => ({ id, shortname, fullname, startdate, enddate, hidden: false });
const courses = [
  course(101, 'WIA2001', 'WIA2001 DATABASE', at(1, 8), Date.UTC(2027, 1, 1) / 1000),
  course(102, 'WIX2001', 'WIX2001 Thinking &amp; Communication Skills', at(1, 8), Date.UTC(2027, 1, 1) / 1000),
  course(90, 'WIA1001', 'WIA1001 Information Systems', Date.UTC(2025, 1, 1) / 1000, Date.UTC(2025, 6, 1) / 1000)
];
const event = (id, courseid, modulename, eventtype, name, start, cmid, extra = {}) => ({ id, name, modulename, eventtype, instance: cmid, timestart: start, timeduration: 0, course: { id: courseid },
  url: `${O}/mod/${modulename}/view.php?id=${cmid}`, description: '', ...extra });
const events = [
  event(1, 101, 'assign', 'due', 'Assignment 1 is due', at(20, 23, 59), 501, { action: { name: 'Add submission' } }),
  event(2, 101, 'assign', 'due', 'Assignment 0 is due', at(10, 23, 59), 502),
  event(3, 101, 'assign', 'due', 'Lab report is due', at(8, 23, 59), 503),
  event(10, 101, 'assign', 'due', 'Late essay is due', at(12, 23, 59), 508),
  event(4, 101, 'assign', 'due', 'OCC 4 project is due', at(22, 23, 59), 504, { action: { name: 'Add submission' } }),
  event(5, 102, 'quiz', 'close', 'Quiz 1 closes', at(16, 12), 505, { action: { name: 'Attempt quiz' } }),
  event(6, 101, 'attendance', 'attendance', 'Lecture attendance (Group OCC 3)', at(15, 10), 506, { timeduration: 7200 }),
  event(7, 101, 'attendance', 'attendance', 'Lecture attendance (Group OCC 3)', at(8, 10), 506, { timeduration: 7200 }),
  event(8, 101, 'attendance', 'attendance', 'Tutorial attendance OCC 4', at(16, 14), 507, { timeduration: 3600 }),
  event(9, 999, 'assign', 'due', 'Someone else', at(20, 9), 900)
];
const para = text => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`;
const pptx = zipSync({
  'ppt/presentation.xml': strToU8('<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>'),
  'ppt/_rels/presentation.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>'),
  'ppt/slides/slide1.xml': strToU8(`<p:sld>${para('Second shown')}</p:sld>`), 'ppt/slides/slide2.xml': strToU8(`<p:sld>${para('Normalisation &amp; keys')}</p:sld>`)
});
export const makePdf = text => {
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n'; const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj${body}endobj\n`; });
  const xref = out.length;
  return Buffer.from(out + `xref\n0 6\n0000000000 65535 f \n${offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
};
const file = (path, filename, extra = {}) => ({ type: 'file', filename, filesize: 2048, timemodified: at(5, 9), fileurl: `${O}/webservice/pluginfile.php/1/mod_resource/content/1/${path}?forcedownload=1`, ...extra });
const module = (id, modname, name, contents, extra = {}) => ({ id, modname, name, uservisible: true, url: `${O}/mod/${modname}/view.php?id=${id}`, contents, ...extra });
const contents = { 101: [
  { name: 'Week 4', modules: [module(601, 'resource', 'Normalisation slides', [file('w4.pptx', 'w4.pptx')]), module(602, 'resource', 'Tutorial 4', [file('t4.pdf', 't4.pdf')]),
    module(603, 'url', 'Video', [{ type: 'url', filename: 'Video', fileurl: 'https://youtu.be/x?a=1&amp;b=2' }]), module(604, 'resource', 'Hidden answers', [file('secret.pdf', 'secret.pdf')], { uservisible: false }),
    module(605, 'attendance', 'Attendance', []), module(606, 'resource', 'Outside', [file('x.txt', 'x.txt', { fileurl: 'https://evil.example/pluginfile.php/x.txt' })]), module(607, 'resource', 'Dataset', [file('d.zip', 'd.zip')]) ] },
  { name: 'Week 14', modules: [module(614, 'resource', 'Revision', [file('w14.pdf', 'w14.pdf')])] }
], 102: [] };

const CALLS = {
  core_webservice_get_site_info: () => ({ userid: 7, fullname: 'Test Student', userprivateaccesskey: 'SECRET' }),
  core_course_get_enrolled_courses_by_timeline_classification: () => ({ courses }),
  core_course_get_contents: p => contents[p.get('courseid')] || [],
  core_calendar_get_action_events_by_timesort: () => ({ events: events.filter(e => e.action) }),
  core_calendar_get_calendar_monthly_view: p => ({ weeks: [{ days: [{ events: events.filter(e => { const d = new Date(e.timestart * 1000 + 288e5); return d.getUTCFullYear() === +p.get('year') && d.getUTCMonth() + 1 === +p.get('month'); }) }] }] }),
  core_group_get_course_user_groups: p => ({ groups: p.get('courseid') === '101' ? [{ name: 'OCC 3' }] : [] }),
  mod_forum_get_forums_by_courses: () => [{ id: 71, course: 101, type: 'news', name: 'Announcements' }, { id: 72, course: 101, type: 'general', name: 'Discussion' }],
  mod_forum_get_forum_discussions: p => ({ discussions: p.get('forumid') === '71' ? [{ id: 1, discussion: 81, name: 'Midterm', created: at(13, 9), userfullname: 'Dr A', message: '<p>Test on <b>30 Oct</b>.</p><p>See <a href="https://example.com/x">here</a> <script>bad()</script></p>' }, { id: 2, discussion: 82, name: 'Old', created: at(1, 9, 0, 8), message: 'old' }] : [{ id: 3, discussion: 83, name: 'Chat', created: at(13, 9), message: 'private chat' }] }),
  mod_assign_get_assignments: () => ({ courses: [{ assignments: [{ id: 1501, cmid: 501 }, { id: 1502, cmid: 502 }, { id: 1503, cmid: 503 }, { id: 1504, cmid: 504 }, { id: 1506, cmid: 508 }] }] }),
  mod_assign_get_submission_status: p => ({ 1501: { lastattempt: { submission: { status: 'draft' } } }, 1502: { lastattempt: { submission: { status: 'submitted' } } }, 1503: { lastattempt: { submission: { status: 'new' }, cansubmit: false } }, 1506: { lastattempt: { submission: { status: 'new' }, cansubmit: true } } })[p.get('assignid')] || { lastattempt: { submission: { status: 'new' } } },
  gradereport_overview_get_course_grades: () => ({ grades: [{ courseid: 101, grade: '78.00' }] }),
  gradereport_user_get_grade_items: () => ({ usergrades: [{ gradeitems: [{ itemname: 'Quiz 1', gradeformatted: '8.00', grademin: 0, grademax: 10, percentageformatted: '80 %', feedback: '<p>Good</p>' }, { itemname: null, itemtype: 'course', gradeformatted: '-' }] }] })
};
const files = { 'w4.pptx': pptx, 't4.pdf': makePdf('Tutorial four'), 'w14.pdf': Buffer.from('not a pdf') };

export async function fakeFetch(address, options = {}) {
  const url = new URL(address), body = new URLSearchParams(options.body);
  log.push({ url: url.href, name: body.get('wsfunction'), options });
  if (url.origin !== O) throw new Error('Unexpected site: ' + url.origin);
  const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/webservice/rest/server.php') {
    if (body.get('wstoken') !== GOOD_KEY) return json({ exception: 'moodle_exception', errorcode: 'invalidtoken', message: 'Invalid token - token not found' });
    const call = CALLS[body.get('wsfunction')];
    return json(call ? call(body) : { exception: 'x', errorcode: 'accessexception', message: 'Access control exception ' + GOOD_KEY });
  }
  const found = files[url.pathname.split('/').pop()];
  if (body.get('token') !== GOOD_KEY || !found) return json({ error: 'File not found', errorcode: 'filenotfound' });
  return new Response(found, { headers: { 'content-type': 'application/octet-stream' } });
}
if (process.env.UMSPEC_FAKE) { globalThis.fetch = fakeFetch; Date.now = () => NOW; }
