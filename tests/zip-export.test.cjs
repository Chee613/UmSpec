const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const JSZip = require('../lib/jszip.min.js');
const ORIGIN = 'https://spectrum.um.edu.my';

function anchor(href, name) {
  return { href, innerText: name, textContent: name, getAttribute: key => key === 'href' ? href : key === 'title' ? name : null };
}
function activity(type, id, name, query = '') {
  const link = anchor(ORIGIN + '/mod/' + type + '/view.php?id=' + id + query, name);
  return { classList: ['activity', 'modtype_' + type],
    querySelector: selector => selector === 'a' ? link : selector === '.instancename' ? { innerText: name } : null };
}
async function zipHarness(activities, sources, deselected = [], options = {}) {
  const ui = new Map(), readyListeners = [];
  let uiAvailable = !options.discoverBeforeModal;
  const requested = [];
  const binaryReads = [];
  const prompts = [];
  const preferences = new Map(Object.entries({ umspec_saved_degree: 'Computing', umspec_gemini_enabled: 'false', umspec_video_pref: 'skip', ...options.preferences }));
  let blob;
  const node = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, innerText: '' });
  const courseLink = anchor(ORIGIN + '/course/view.php?id=123', 'WIX1001 Computing');
  const courseDoc = { querySelector: () => null, querySelectorAll: () => [{
    querySelector: () => ({ innerText: 'Week 1' }), querySelectorAll: selector => selector === '.activity' ? activities : []
  }] };
  class FixtureURL extends URL {
    static createObjectURL(value) { blob = value; return 'blob:zip-fixture'; }
    static revokeObjectURL() {}
  }
  const context = {
    console, URL: FixtureURL, TextEncoder, TextDecoder, crypto, AbortSignal, AbortController,
    JSZip, Blob, ArrayBuffer, Uint8Array, DOMException, UmSpecSync: require('../shared/sync-core.js'), UmSpecCourseScan: require('../shared/course-scan.js'),
    setTimeout(callback, delay) { const timer = setTimeout(callback, delay); timer.unref(); return timer; }, clearTimeout,
    location: { origin: ORIGIN, pathname: '/my/' },
    localStorage: { getItem: key => preferences.get(key) ?? null, setItem: (key, value) => preferences.set(key, value) },
    confirm(message) { prompts.push(message); return options.aiConsent === true; },
    alert(message) { throw new Error(message); },
    ...(options.chrome ? { chrome: options.chrome } : {}),
    ...(options.sesskey ? { M: { cfg: { sesskey: options.sesskey, userId: options.userId } } } : {}),
    document: {
      readyState: 'loading', addEventListener(type, listener) { if (type === 'DOMContentLoaded') readyListeners.push(listener); }, activeElement: null,
      scripts: options.userId ? [{ textContent: 'M.cfg = {"userId":' + options.userId + '};' }] : [],
      querySelector: () => null,
      querySelectorAll: selector => selector.includes('/course/view.php?id=') ? [courseLink] : [],
      getElementById(id) {
        if (!uiAvailable) return null;
        if (id === 'umspec-runner-canvas') return null;
        if (!ui.has(id)) ui.set(id, node());
        return ui.get(id);
      },
      body: { appendChild() {} }, createElement: () => ({ click() {} })
    },
    DOMParser: class {
      parseFromString(text) {
        if (text === 'course fixture') return courseDoc;
        const children = sources[text];
        if (Array.isArray(children)) return { querySelector: () => null,
          querySelectorAll: selector => selector.includes('pluginfile.php') ? children : [] };
        throw new Error('Unexpected HTML fixture: ' + text);
      }
    },
    async fetch(value, options = {}) {
      const url = String(value);
      requested.push(url);
      assert.equal(new URL(url).origin, ORIGIN, 'ZIP should not fetch an arbitrary external target');
      assert.equal(options.credentials, 'include');
      let body, type;
      if (url === courseLink.href) { body = 'course fixture'; type = 'text/html'; }
      else {
        const source = sources[url];
        if (!source) throw new Error('Unexpected fetch: ' + url);
        body = source.bytes || source;
        type = source.bytes ? source.mimeType || 'application/pdf' : 'text/html';
      }
      const response = new Response(body, { headers: { 'Content-Type': type } });
      if (sources[url]?.bytes) {
        const getReader = response.body.getReader.bind(response.body);
        response.body.getReader = (...args) => { binaryReads.push(url); return getReader(...args); };
      }
      Object.defineProperty(response, 'url', { value: url });
      return response;
    }
  };
  context.window = context;
  context.top = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('content/materials.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('content/content.js', 'utf8'), context);
  if (options.discoverBeforeModal) {
    await context.UmSpecExporter.discoverCourses();
    context.UmSpecExporter.setSelectedCourses(['123']);
    uiAvailable = true;
  }
  if (options.beforeModal) await options.beforeModal({ context, requested, ready: () => readyListeners.forEach(listener => listener()) });
  await context.UmSpecExporter.openModal();
  for (let i = 0; i < 20 && !context.UmSpecExporter.selectedUrls(123); i++) await new Promise(setImmediate);
  const selected = context.UmSpecExporter.selectedUrls(123);
  assert.ok(selected, 'the real background scanner should populate selected URLs');
  deselected.forEach(url => selected.delete(url));
  if (options.beforeExport) await options.beforeExport({ exporter: context.UmSpecExporter, ui, context });
  if (options.videoPolicy) context.UmSpecExporter.applySettings({ mode: 'zip', videoPolicy: options.videoPolicy });
  await context.UmSpecExporter.exportZip();
  assert.ok(blob, 'the actual ZIP pipeline should produce a downloadable archive');
  return { archive: await JSZip.loadAsync(await blob.arrayBuffer()), requested, ui, binaryReads, prompts, preferences };
}

test('fresh AI and video preferences default on, with disclosure before any proforma service request', async () => {
  const { requested, prompts } = await zipHarness([], {}, [], { preferences: { umspec_gemini_enabled: null, umspec_video_pref: null },
    beforeExport({ exporter }) { assert.equal(exporter.videoPolicy(), 'include'); } });
  assert.equal(prompts.length, 1, 'default-enabled AI must ask for the initial provider disclosure');
  assert.match(prompts[0], /selected proforma documents.*Google Gemini/);
  assert.ok(requested.every(url => new URL(url).origin === ORIGIN), 'declining disclosure must avoid all AI service requests');
});

test('saved AI and video opt-outs survive a new extension session', async () => {
  const { prompts } = await zipHarness([], {}, [], { beforeExport({ exporter }) { assert.equal(exporter.videoPolicy(), 'links'); } });
  assert.equal(prompts.length, 0);
});

test('opening the modal renders courses and profile after automatic discovery already ran', async () => {
  const { ui } = await zipHarness([], {}, [], { discoverBeforeModal: true });
  assert.equal(String(ui.get('umspec-course-count')?.innerText ?? ''), '1');
  assert.equal(ui.get('umspec-profile-major')?.innerText, 'Computing');
  assert.match(ui.get('umspec-courses-container')?.innerHTML || '', /data-id="123"/);
});

test('ZIP export starts date analysis without waiting for it to finish', async () => {
  let finishAnalysis, timeout, calls = 0, analysisFinished = false;
  const analysis = new Promise(resolve => { finishAnalysis = resolve; }).then(() => { analysisFinished = true; });
  try {
    const { archive } = await Promise.race([
      zipHarness([], {}, [], { beforeExport({ context }) {
        context.UmSpecStudentSync = { analyseDates() { calls++; return analysis; } };
      } }),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('ZIP export waited for unfinished date analysis.')), 2000); })
    ]);
    assert.equal(calls, 1, 'starting the real ZIP pipeline must also start date analysis');
    assert.equal(analysisFinished, false, 'ZIP must finish while date analysis is still pending');
    assert.ok(archive.file('SEMESTER_AUDIT_REPORT.md'), 'the ZIP archive must be fully generated and readable');
  } finally { clearTimeout(timeout); finishAnalysis(); }
});

test('course search filters the list without discarding selection or the local ZIP export', async () => {
  await zipHarness([], {}, [], { beforeExport({ exporter, ui }) {
    const search = ui.get('umspec-course-search'), list = ui.get('umspec-courses-container');
    assert.equal(typeof search?.oninput, 'function', 'course search must respond to input');
    search.value = '  wix1001  '; search.oninput();
    assert.match(list.innerHTML, /data-id="123"/);
    search.value = 'no matching course'; search.oninput();
    assert.doesNotMatch(list.innerHTML, /data-id="123"/);
    assert.match(list.innerHTML, /No courses match/);
    assert.deepEqual(Array.from(exporter.selectedCourses(), course => course.id), [123]);
    assert.match(ui.get('umspec-footer-stats').innerHTML, /1 course selected/);
    search.value = ''; search.oninput();
    assert.match(list.innerHTML, /data-id="123"/);
  } });
});

test('ZIP runtime retains same-name folder children and assignment paths without overwriting bytes', async () => {
  const first = ORIGIN + '/pluginfile.php/44/mod_folder/content/0/a/notes.pdf';
  const second = ORIGIN + '/pluginfile.php/44/mod_folder/content/0/b/notes.pdf';
  const attachment = ORIGIN + '/pluginfile.php/45/mod_assign/introattachment/0/brief.pdf';
  const excluded = ORIGIN + '/mod/resource/view.php?id=9';
  const { archive, requested } = await zipHarness([
    activity('folder', 7, 'Lecture Folder'), activity('assign', 8, 'Project brief Assignment'), activity('resource', 9, 'Excluded')
  ], {
    [ORIGIN + '/mod/folder/view.php?id=7']: 'folder fixture',
    'folder fixture': [anchor(first, 'notes.pdf'), anchor(second, 'notes.pdf')],
    [ORIGIN + '/mod/assign/view.php?id=8']: 'assignment fixture',
    'assignment fixture': [anchor(attachment, 'brief.pdf')],
    [first]: { bytes: new TextEncoder().encode('first child') },
    [second]: { bytes: new TextEncoder().encode('second child') },
    [attachment]: { bytes: new TextEncoder().encode('assignment attachment') }
  }, [excluded]);
  const paths = Object.keys(archive.files).filter(path => !archive.files[path].dir);
  const notes = paths.filter(path => /^WIX1001 Computing\/Lecture Slides\/(?:[a-f0-9]{8}_)?notes\.pdf$/.test(path));
  assert.equal(notes.length, 2);
  assert.deepEqual((await Promise.all(notes.map(path => archive.file(path).async('string')))).sort(), ['first child', 'second child']);
  assert.equal(await archive.file('WIX1001 Computing/Assignments & Projects/brief.pdf').async('string'), 'assignment attachment');
  assert.equal(requested.includes(excluded), false);
  assert.ok(archive.file('SEMESTER_AUDIT_REPORT.md'));
});

test('a course list saved on an earlier visit shows at once, keeps unticked files out and lets new files in', async () => {
  const first = ORIGIN + '/pluginfile.php/44/mod_folder/content/0/a/notes.pdf';
  const attachment = ORIGIN + '/pluginfile.php/45/mod_assign/introattachment/0/brief.pdf';
  const folder = ORIGIN + '/mod/folder/view.php?id=7', unticked = ORIGIN + '/mod/resource/view.php?id=9';
  const messages = [];
  const saved = { 123: { at: 1, items: [{ url: folder, name: 'Lecture Folder' }, { url: unticked, name: 'Excluded' }] } };
  const chrome = { runtime: { sendMessage: async message => {
    messages.push(message);
    if (message.type === 'COURSE_CACHE_GET') return { ok: true, data: saved };
    if (message.type === 'COURSE_CACHE_PUT') return { ok: true, data: { saved: 1 } };
    return { ok: true, data: null };
  } } };
  const { archive, requested } = await zipHarness([activity('folder', 7, 'Lecture Folder'), activity('assign', 8, 'Project brief Assignment'), activity('resource', 9, 'Excluded')], {
    [folder]: 'folder fixture',
    'folder fixture': [anchor(first, 'notes.pdf')],
    [ORIGIN + '/mod/assign/view.php?id=8']: 'assignment fixture',
    'assignment fixture': [anchor(attachment, 'brief.pdf')],
    [first]: { bytes: new TextEncoder().encode('first child') },
    [attachment]: { bytes: new TextEncoder().encode('new since the saved list') }
  }, [unticked], { chrome, userId: 4321, beforeExport: async ({ exporter }) => {
    // Drive sync's choice: the unticked file stays out, a file the list never showed is in.
    const choice = exporter.selectedUrls(123);
    assert.equal(choice.has(unticked), false);
    assert.equal(choice.has(ORIGIN + '/mod/resource/view.php?id=46'), true);
  } });
  assert.equal(messages.find(m => m.type === 'COURSE_CACHE_GET')?.userId, '4321');
  assert.equal(await archive.file('WIX1001 Computing/Lecture Slides/notes.pdf').async('string'), 'first child');
  assert.equal(await archive.file('WIX1001 Computing/Assignments & Projects/brief.pdf').async('string'), 'new since the saved list');
  assert.equal(requested.includes(unticked), false);
  for (let i = 0; i < 20 && !messages.some(m => m.type === 'COURSE_CACHE_PUT'); i++) await new Promise(setImmediate);
  const put = messages.find(m => m.type === 'COURSE_CACHE_PUT');
  assert.equal(put?.userId, '4321');
  assert.equal(put.courses[123].items.length, 3);
});

test('counting starts when Spectrum loads for a course with no recent saved list, and not when the list is recent', async () => {
  const coursePage = ORIGIN + '/course/view.php?id=123';
  const run = async saved => {
    const messages = [];
    const chrome = { runtime: { sendMessage: async message => {
      messages.push(message);
      return { ok: true, data: message.type === 'COURSE_CACHE_GET' ? saved : null };
    } } };
    let loadRequests = null;
    await zipHarness([activity('resource', 9, 'Week 1 notes')], {}, [], { chrome, userId: 4321, sesskey: 'abc123', beforeModal: async ({ requested, ready }) => {
      ready();
      const until = Date.now() + 4000;
      while (Date.now() < until && !(saved[123] ? messages.some(m => m.type === 'COURSE_CACHE_GET') : messages.some(m => m.type === 'COURSE_CACHE_PUT'))) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      await new Promise(resolve => setTimeout(resolve, 50));
      loadRequests = requested.filter(url => url === coursePage).length;
    } });
    return { loadRequests, messages };
  };
  const fresh = await run({});
  assert.equal(fresh.loadRequests, 1, 'a course with no saved list is counted once Spectrum has loaded');
  assert.equal(fresh.messages.find(m => m.type === 'COURSE_CACHE_PUT')?.courses[123].items.length, 1);
  const recent = await run({ 123: { at: Date.now() - 60000, items: [{ url: ORIGIN + '/mod/resource/view.php?id=9', name: 'Week 1 notes' }] } });
  assert.equal(recent.loadRequests, 0, 'a list saved a minute ago needs no request on load');
});

test('ZIP linked-only videos do not write raw Spectrum session credentials into the archive', async () => {
  const { archive } = await zipHarness([activity('resource', 10, 'Lecture recording', '&sesskey=private-session&logintoken=private-login&MoodleSession=private-cookie')], {});
  const links = await archive.file('WIX1001 Computing/Recordings & Media/Lecture_Videos_and_Links.md').async('string');
  assert.match(links, /\/mod\/resource\/view\.php\?id=10/);
  assert.doesNotMatch(links, /sesskey|private-session|logintoken|private-login|MoodleSession|private-cookie/);
});

test('ZIP links folder videos and opaque video bodies when video downloads are off; enabling includes their bytes', async () => {
  const video = ORIGIN + '/pluginfile.php/44/mod_folder/content/0/lesson.m4v';
  const opaque = ORIGIN + '/pluginfile.php/44/mod_folder/content/0/download';
  const activities = [activity('folder', 7, 'Week 1 files')];
  const sources = {
    [ORIGIN + '/mod/folder/view.php?id=7']: 'mixed folder',
    'mixed folder': [anchor(video, 'lesson.m4v'), anchor(opaque, 'Course material')],
    [video]: { bytes: new TextEncoder().encode('video bytes'), mimeType: 'video/mp4' },
    [opaque]: { bytes: new TextEncoder().encode('opaque video bytes'), mimeType: 'video/webm' }
  };
  const linked = await zipHarness(activities, sources);
  assert.equal(linked.requested.includes(video), false, 'recognised video should need no binary request');
  assert.deepEqual(linked.binaryReads, [], 'video Content-Type must be rejected before reading its body');
  const links = await linked.archive.file('WIX1001 Computing/Recordings & Media/Lecture_Videos_and_Links.md').async('string');
  assert.ok(links.includes(video) && links.includes(opaque));
  const included = await zipHarness(activities, sources, [], { videoPolicy: 'include' });
  assert.equal(await included.archive.file('WIX1001 Computing/Lecture Slides/lesson.m4v').async('string'), 'video bytes');
  assert.equal(await included.archive.file('WIX1001 Computing/Lecture Slides/Course material').async('string'), 'opaque video bytes');
});

test('ZIP link boundary escapes titles and destinations, rejects tokens and retains meeting passcodes', async () => {
  const external = (url, name) => ({ classList: ['activity', 'modtype_url'],
    querySelector: selector => selector === 'a' ? anchor(url, name) : selector === '.instancename' ? { innerText: name } : null });
  const { archive } = await zipHarness([
    external('https://zoom.us/j/123456789?pwd=join-passcode&note=a>b', 'Meeting ](https://attacker.example)\n# Injected'),
    external('https://www.youtube.com/watch?v=lecture&access_token=private-external-token', 'Private lecture')
  ], {});
  const links = await archive.file('WIX1001 Computing/Recordings & Media/Lecture_Videos_and_Links.md').async('string');
  assert.doesNotMatch(links, /private-external-token|access_token/);
  assert.match(links, /pwd=join-passcode/);
  assert.doesNotMatch(links, /\n# Injected/);
  assert.match(links, /Meeting \\\]/);
  assert.match(links, /note=a%3Eb/);
});
