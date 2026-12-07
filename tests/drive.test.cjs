const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../shared/sync-core.js');

test('resource revisions change fingerprints without changing source identity', async () => {
  const a = core.canonicalSource('https://spectrum.um.edu.my/pluginfile.php/12/mod_resource/content/3/notes.pdf?forcedownload=1&sesskey=secret');
  const b = core.canonicalSource('https://spectrum.um.edu.my/pluginfile.php/12/mod_resource/content/4/notes.pdf');
  assert.equal(a.identity, b.identity);
  assert.equal(a.revision, '3');
  assert.equal(b.revision, '4');
  assert.notEqual(core.canonicalSource('https://spectrum.um.edu.my/pluginfile.php/12/mod_folder/content/3/a.pdf').identity,
    core.canonicalSource('https://spectrum.um.edu.my/pluginfile.php/12/mod_folder/content/4/a.pdf').identity);
  assert.throws(() => core.canonicalSource('https://spectrum.um.edu.my.evil.test/file.pdf'));
  assert.throws(() => core.canonicalSource('http://spectrum.um.edu.my/file.pdf'));
  assert.notEqual(await core.hashParts(['origin', '123', '7', '/notes.pdf']), await core.hashParts(['origin', '123', '8', '/notes.pdf']));
  assert.equal(await core.hashBytes(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('decisions preserve edits and trash and do not trust names or unknown baselines', () => {
  const source = { sourceFingerprint: null, contentSha256: null, name: 'new name' };
  const remote = { sourceFingerprint: null, contentSha256: 'old', md5Checksum: 'uploaded', uploadedMd5: 'uploaded' };
  assert.equal(core.decideFileAction(source, null), 'create');
  assert.equal(core.decideFileAction(source, { ...remote, trashed: true }), 'trashed');
  assert.equal(core.decideFileAction(source, { ...remote, md5Checksum: 'edit' }), 'conflict');
  assert.equal(core.decideFileAction(source, remote), 'download');
  assert.equal(core.decideFileAction({ ...source, contentSha256: 'new' }, remote), 'update');
  assert.equal(core.decideFileAction({ ...source, contentSha256: 'old' }, remote), 'skip');
  assert.equal(core.decideFileAction({ ...source, sourceFingerprint: 'rev:4' }, { ...remote, sourceFingerprint: 'rev:4' }), 'skip');
  assert.equal(core.decideFileAction({ ...source, contentSha256: 'new' }, { ...remote, uploadedMd5: null }), 'conflict');
  assert.equal(core.decideFileAction(source, { ...remote, uploadedMd5: null }), 'download');
});

test('automatic navigation respects consent, authentication and cooldown', () => {
  const settings = { mode: 'drive', autoSync: true };
  assert.equal(core.shouldAutoSync(settings, 900000, 899000, true), false);
  assert.equal(core.shouldAutoSync(settings, 1800000, 899000, true), true);
  assert.equal(core.shouldAutoSync(settings, 1800000, null, false), false);
  assert.equal(core.shouldAutoSync({ ...settings, mode: 'zip' }, 1800000, null, true), false);
  assert.deepEqual(core.summariseResults([{ action: 'created' }, { action: 'linked' }, { action: 'conflict' }, { action: 'trashed' }, { action: 'failed' }]),
    { created: 1, updated: 0, skipped: 0, linked: 1, failed: 1, conflicts: 2 });
});

const response = (body, status = 200, headers = {}) => new Response(body == null ? null : JSON.stringify(body), { status, headers });
function fakeDrive() {
  const files = new Map();
  const sessions = new Map();
  const writes = { creates: 0, uploads: 0, updates: 0 };
  let id = 0;
  let loseCreate = false;
  let loseUpload = false;
  let emptyPlaceholders = false;
  let rejectIfMatch = false;
  const ifMatchRejected = options => rejectIfMatch && new Headers(options.headers).has('If-Match');
  global.UmSpecGoogle = { async googleFetch(path, options = {}, feature) {
    assert.equal(feature, 'drive');
    const url = new URL(path, 'https://www.googleapis.com');
    const method = options.method || 'GET';
    if (url.pathname.endsWith('/generateIds')) return response({ ids: ['id' + ++id] });
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q');
      const wanted = q.match(/key='sourceKey' and value='([^']+)'/)?.[1];
      return response({ files: [...files.values()].filter(file => q.includes("mimeType =") ? file.mimeType === 'application/vnd.google-apps.folder' : wanted ? file.appProperties?.sourceKey === wanted && !file.trashed : file.appProperties?.sourceKey) });
    }
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const data = JSON.parse(options.body);
      if (files.has(data.id)) return response({}, 409);
      // Live Drive gives a metadata-only blob the MD5 of zero bytes.
      files.set(data.id, emptyPlaceholders && data.mimeType !== 'application/vnd.google-apps.folder' ? { ...data, md5Checksum: 'd41d8cd98f00b204e9800998ecf8427e', size: '0' } : data);
      writes.creates++;
      if (loseCreate) { loseCreate = false; throw new Error('lost create response'); }
      return response(data);
    }
    if (url.searchParams.get('uploadType') === 'multipart') {
      // Links Docs: JSON metadata part, then the HTML that Drive converts into a Google Doc.
      const boundary = new Headers(options.headers).get('Content-Type').split('boundary=')[1];
      const [meta, html] = String(options.body).split('--' + boundary).slice(1, 3).map(part => part.split('\r\n\r\n').slice(1).join('\r\n\r\n').trim());
      const data = JSON.parse(meta), existingId = url.pathname.split('/')[5];
      const fileId = existingId || data.id || 'doc' + ++id;
      files.set(fileId, { ...files.get(fileId), ...data, id: fileId, appProperties: { ...files.get(fileId)?.appProperties, ...data.appProperties }, html });
      writes[existingId ? 'updates' : 'creates']++;
      return response(files.get(fileId));
    }
    if (url.pathname.startsWith('/upload/drive/v3/files') && method !== 'PUT') {
      const existingId = url.pathname.split('/')[5];
      if (ifMatchRejected(options)) return response({}, 412);
      const data = JSON.parse(options.body);
      const fileId = existingId || data.id;
      if (existingId) writes.updates++;
      sessions.set('s' + fileId, { id: fileId, data, bytes: [], offset: 0, complete: false });
      return response(null, 200, { Location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=s' + fileId });
    }
    if (method === 'PUT') {
      const session = sessions.get(url.searchParams.get('upload_id'));
      if (!session) return response({}, 404);
      if (options.headers['Content-Range'].startsWith('bytes */')) {
        return session.complete ? response(files.get(session.id)) : response(null, 308, session.offset ? { Range: 'bytes=0-' + (session.offset - 1) } : {});
      }
      writes.uploads++;
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(options.headers['Content-Range']);
      assert.equal(Number(range[1]), session.offset);
      session.bytes.push(new Uint8Array(options.body));
      session.offset = Number(range[2]) + 1;
      if (session.offset < Number(range[3])) return response(null, 308, { Range: 'bytes=0-' + (session.offset - 1) });
      const bytes = Buffer.concat(session.bytes);
      const crypto = require('node:crypto');
      const file = { ...files.get(session.id), ...session.data, id: session.id,
        md5Checksum: crypto.createHash('md5').update(bytes).digest('hex'), sha256Checksum: crypto.createHash('sha256').update(bytes).digest('hex') };
      files.set(session.id, file);
      session.complete = true;
      if (loseUpload) { loseUpload = false; throw new Error('lost upload response'); }
      return response(file);
    }
    const fileId = url.pathname.split('/').pop();
    const file = files.get(fileId);
    if (method === 'GET') return file ? response(file, 200, { ETag: 'W/"field-dependent"' }) : response({}, 404);
    if (method === 'PATCH') {
      if (!file) return response({}, 404);
      if (ifMatchRejected(options)) return response({}, 412);
      const data = JSON.parse(options.body);
      const add = url.searchParams.get('addParents'), remove = (url.searchParams.get('removeParents') || '').split(',');
      const moved = add ? { parents: [...(file.parents || []).filter(id => !remove.includes(id)), add] } : {};
      files.set(fileId, { ...file, ...data, ...moved, appProperties: { ...file.appProperties, ...data.appProperties } });
      return response(files.get(fileId));
    }
    throw new Error('Unexpected Google request: ' + method + ' ' + path);
  } };
  let bytes = new TextEncoder().encode('source bytes');
  global.fetch = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://spectrum.um.edu.my');
    assert.equal(options.credentials, 'include');
    assert.equal(options.redirect, 'error');
    const res = new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } });
    Object.defineProperty(res, 'url', { value: url });
    return res;
  };
  return { files, writes, setBytes(value) { bytes = value; }, loseCreate() { loseCreate = true; }, loseUpload() { loseUpload = true; },
    emptyPlaceholders() { emptyPlaceholders = true; }, rejectIfMatch() { rejectIfMatch = true; } };
}
const binding = { hash: 'binding', spectrumUserId: '42', googleSub: 'sub', settings: { archiveId: '2026-1', courseIds: ['123'], videoPolicy: 'links' } };
const material = { sourceKey: 'source', courseId: '123', moduleId: '7', sourceUrl: 'https://spectrum.um.edu.my/pluginfile.php/12/mod_resource/content/1/notes.pdf', name: 'notes.pdf', category: 'Notes', archiveId: '2026-1', kind: 'binary', sourceFingerprint: null, contentSha256: null, sizeBytes: null };
function freshJob(id = 'job') { return { id, bindingHash: 'binding', binding: structuredClone(binding), materials: [structuredClone(material)] }; }
function loadDrive() { delete require.cache[require.resolve('../background/drive.js')]; return require('../background/drive.js'); }
async function complete(drive, job) {
  for (let i = 0; i < 80 && !job.done; i++) job = JSON.parse(JSON.stringify(await drive.runDriveStep(job)));
  assert.equal(job.done, true, 'job should complete within bounded steps');
  return job;
}

test('resume advances only to valid acknowledged bytes', () => {
  const drive = loadDrive();
  assert.equal(drive.acknowledgedOffset('bytes=0-1048575'), 1048576);
  assert.equal(drive.acknowledgedOffset(null), 0);
  assert.throws(() => drive.acknowledgedOffset('bytes=2-5'));
  assert.throws(() => drive.acknowledgedOffset('bytes=0-9007199254740992'));
});

test('identical sync does not create or upload, changed content retains ID and student name', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  const first = await complete(drive, freshJob());
  assert.equal(first.results[0].action, 'created');
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey);
  assert.equal(file.appProperties.uploadedMd5, file.md5Checksum);
  file.name = 'Student renamed.pdf';
  const previous = { ...fake.writes };
  const second = await complete(drive, freshJob('second'));
  assert.equal(second.results[0].action, 'skipped');
  assert.deepEqual(fake.writes, previous);
  fake.setBytes(new TextEncoder().encode('new source bytes'));
  const third = await complete(drive, freshJob('third'));
  assert.equal(third.results[0].action, 'updated');
  assert.equal(fake.files.get(file.id).name, 'Student renamed.pdf');
  assert.equal([...fake.files.values()].filter(file => file.appProperties?.sourceKey).length, 1);
});

test('a placeholder that live Drive reports as zero bytes is uploaded instead of flagged as a conflict', async () => {
  const fake = fakeDrive(), drive = loadDrive();
  fake.emptyPlaceholders();
  const result = await complete(drive, freshJob('empty-placeholder'));
  assert.equal(result.results[0].action, 'created');
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey === 'source');
  assert.equal(file.md5Checksum, require('node:crypto').createHash('md5').update('source bytes').digest('hex'));
  assert.equal(file.appProperties.uploadedMd5, file.md5Checksum);
});

test('an empty placeholder left by an interrupted job is filled by the next job', async () => {
  const fake = fakeDrive(), drive = loadDrive();
  fake.emptyPlaceholders();
  let job = freshJob('interrupted');
  for (let i = 0; i < 80 && job.upload?.phase !== 'verify'; i++) job = JSON.parse(JSON.stringify(await drive.runDriveStep(job)));
  assert.equal(job.upload.phase, 'verify', 'the first job reserved and created its placeholder');
  const result = await complete(drive, freshJob('replacement'));
  assert.equal(result.results[0].action, 'updated');
  assert.equal([...fake.files.values()].filter(file => file.appProperties?.sourceKey === 'source').length, 1);
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey === 'source');
  assert.equal(file.appProperties.uploadedMd5, file.md5Checksum);
  assert.equal(file.appProperties.writerJobId, 'replacement');
});

test('a placeholder with real bytes from another writer still needs review', async () => {
  const fake = fakeDrive(), drive = loadDrive();
  fake.emptyPlaceholders();
  let job = freshJob('interrupted');
  for (let i = 0; i < 80 && job.upload?.phase !== 'verify'; i++) job = JSON.parse(JSON.stringify(await drive.runDriveStep(job)));
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey === 'source');
  file.md5Checksum = 'student wrote into the placeholder';
  const result = await complete(drive, freshJob('replacement'));
  assert.equal(result.results[0].action, 'conflict');
});

test('a rejected If-Match precondition is retried once without it after a fresh ownership check', async () => {
  const fake = fakeDrive(), drive = loadDrive();
  fake.rejectIfMatch();
  const first = await complete(drive, freshJob());
  assert.equal(first.results[0].action, 'created');
  assert.equal(first.skipIfMatch, true);
  fake.setBytes(new TextEncoder().encode('changed bytes'));
  const second = await complete(drive, freshJob('second'));
  assert.equal(second.results[0].action, 'updated');
});

test('include video policy uploads the selected video as a binary file', async () => {
  const fake = fakeDrive(), drive = loadDrive(), job = freshJob('video-include');
  job.binding.settings.videoPolicy = 'include';
  job.materials[0] = { ...job.materials[0], name: 'lecture.mp4', sourceUrl: 'https://spectrum.um.edu.my/pluginfile.php/12/mod_resource/content/1/lecture.mp4' };
  const result = await complete(drive, job);
  assert.equal(result.results[0].action, 'created');
  assert.ok([...fake.files.values()].some(file => file.name === 'lecture.mp4' && file.md5Checksum));
  assert.equal([...fake.files.values()].some(file => file.name === 'Spectrum links.md'), false);
});

test('video classification covers recording metadata without matching ordinary lecture notes or deceptive hosts', () => {
  for (const item of [
    { name: 'capture.AVI' }, { sourceUrl: 'https://spectrum.um.edu.my/file?id=4', name: 'audio.m4a' },
    { mimeType: 'video/webm' }, { contentType: 'audio/ogg' }, { isVideo: true },
    { category: '7.Recordings & Media' }, { name: 'Lecture recording' },
    { url: 'https://university.panopto.eu/Panopto/Pages/Viewer.aspx?id=4' }, { url: 'https://www.youtube.com/watch?v=4' },
    { url: 'https://vimeo.com/123' }, { url: 'https://zoom.us/rec/play/123' }
  ]) assert.equal(core.isVideoMaterial(item), true, JSON.stringify(item));
  for (const item of [{ name: 'Lecture notes.pdf' }, { name: 'Video Processing Notes.pdf' },
    { url: 'https://youtube.com.evil.test/file.pdf' }, { name: 'Spectrum links.md', kind: 'generated' }
  ]) assert.equal(core.isVideoMaterial(item), false, JSON.stringify(item));
});

test('default Drive video policy writes links before fetching AVI, named videos or recording categories', async () => {
  for (const fields of [
    { name: 'lecture.avi', sourceUrl: 'https://spectrum.um.edu.my/pluginfile.php/12/mod_resource/content/1/lecture.avi' },
    { name: 'lecture.m4v', sourceUrl: 'https://spectrum.um.edu.my/pluginfile.php/12/mod_resource/content/1/file' },
    { name: 'Session 1', category: 'Recordings & Media' }
  ]) {
    const fake = fakeDrive(), drive = loadDrive(), job = freshJob();
    delete job.binding.settings.videoPolicy;
    job.materials[0] = { ...job.materials[0], ...fields };
    global.fetch = async () => { throw new Error('A link-only recording must not be fetched'); };
    const result = await complete(drive, job);
    assert.equal(result.results[0].action, 'linked');
    assert.equal([...fake.files.values()].some(file => file.name === fields.name), false);
    const doc = [...fake.files.values()].find(file => file.name === 'Links' && file.mimeType === 'application/vnd.google-apps.document');
    assert.ok(doc, 'the course gets a clickable Links Doc');
    assert.ok(doc.html.includes(fields.name));
    assert.deepEqual(doc.parents, [result.folders['course:123']]);
  }
});

test('a video Content-Type cancels the body and links an otherwise unknown file by default', async () => {
  const fake = fakeDrive(), drive = loadDrive();
  let cancelled = false;
  global.fetch = async url => {
    const response = new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'video/mp4' } });
    Object.defineProperty(response, 'url', { value: url });
    const cancel = response.body.cancel.bind(response.body);
    response.body.cancel = async () => { cancelled = true; return cancel(); };
    return response;
  };
  const result = await complete(drive, freshJob());
  assert.equal(result.results[0].action, 'linked');
  assert.equal(cancelled, true);
  assert.equal([...fake.files.values()].some(file => file.name === 'notes.pdf'), false);
});

test('an explicitly enabled video download resumes its saved byte session without losing its ID', async () => {
  const fake = fakeDrive();
  fake.setBytes(new Uint8Array(1024 * 1024 + 5).fill(7));
  const fetchSource = global.fetch;
  global.fetch = async (...args) => {
    const response = await fetchSource(...args);
    response.headers.set('Content-Type', 'video/mp4');
    return response;
  };
  let drive = loadDrive(), job = freshJob('video-resume');
  job.binding.settings.videoPolicy = 'include';
  job.materials[0] = { ...job.materials[0], name: 'recording.mp4', mimeType: 'video/mp4' };
  while (!job.upload?.offset) job = await drive.runDriveStep(job);
  const fileId = job.upload.fileId;
  assert.equal(job.upload.offset, 1024 * 1024);
  drive = loadDrive();
  job = await complete(drive, JSON.parse(JSON.stringify(job)));
  assert.equal(job.results[0].action, 'created');
  assert.equal(job.binding.settings.videoPolicy, 'include');
  assert.equal([...fake.files.values()].find(file => file.name === 'recording.mp4').id, fileId);
  assert.equal(fake.writes.uploads, 2);
});

test('lost folder create response reconciles persisted ID and interrupted chunks resume', async () => {
  const fake = fakeDrive();
  let drive = loadDrive();
  let job = freshJob();
  while (!job.folderIntent) job = await drive.runDriveStep(job);
  const reserved = job.folderIntent.id;
  fake.loseCreate();
  await assert.rejects(drive.runDriveStep(structuredClone(job)), /lost create response/);
  job = await drive.runDriveStep(job);
  assert.equal(job.folders.root, reserved);
  fake.setBytes(new Uint8Array(1024 * 1024 + 5).fill(7));
  while (!job.upload?.offset) job = await drive.runDriveStep(job);
  assert.equal(job.upload.offset, 1024 * 1024);
  drive = loadDrive();
  job = await complete(drive, JSON.parse(JSON.stringify(job)));
  assert.equal(job.results[0].action, 'created');
  assert.equal(fake.writes.uploads, 2);
});

test('trashed and student-edited files are retained without upload', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  await complete(drive, freshJob());
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey);
  file.md5Checksum = 'student edit';
  const count = fake.writes.uploads;
  assert.equal((await complete(drive, freshJob('conflict'))).results[0].action, 'conflict');
  file.trashed = true;
  assert.equal((await complete(drive, freshJob('trash'))).results[0].action, 'trashed');
  assert.equal(fake.writes.uploads, count);
});

test('login HTML becomes failure and oversized files produce a usable link index', async () => {
  const fake = fakeDrive();
  let drive = loadDrive();
  global.fetch = async url => {
    const res = new Response('<html><form action="/login/index.php">login</form></html>', { headers: { 'Content-Type': 'text/html' } });
    Object.defineProperty(res, 'url', { value: url });
    return res;
  };
  const failed = await complete(drive, freshJob());
  assert.equal(failed.results[0].action, 'failed');
  drive = loadDrive();
  const job = freshJob('large');
  job.materials[0].sizeBytes = 51 * 1024 * 1024;
  const linked = await complete(drive, job);
  assert.equal(linked.results.some(result => result.action === 'linked'), true);
  const doc = [...fake.files.values()].find(file => file.name === 'Links');
  assert.ok(doc);
  assert.match(doc.html, /href="https:\/\/spectrum\.um\.edu\.my\/pluginfile\.php/);
});

test('an interrupted replacement does not publish its new revision before bytes succeed', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  const first = freshJob();
  first.materials[0].sourceFingerprint = 'revision:1';
  await complete(drive, first);
  fake.setBytes(new TextEncoder().encode('revised source'));
  let replacement = freshJob('replacement');
  replacement.materials[0].sourceFingerprint = 'revision:2';
  while (!replacement.upload?.url) replacement = await drive.runDriveStep(replacement);
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey);
  assert.equal(file.appProperties.sourceFingerprint, 'revision:1');
  const next = freshJob('next');
  next.materials[0].sourceFingerprint = 'revision:2';
  assert.equal((await complete(drive, next)).results[0].action, 'updated');
});

test('student edits after upload completion block finalization and are not adopted', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  let job = freshJob();
  while (job.upload?.phase !== 'finalize-write') job = await drive.runDriveStep(job);
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey);
  file.md5Checksum = 'student edited before metadata commit';
  job = await complete(drive, job);
  assert.equal(job.results[0].action, 'conflict');
  assert.notEqual(file.appProperties.uploadedMd5, file.md5Checksum);
});

test('reserved binary placeholders carry intent without claiming uploaded content', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  let job = freshJob();
  job.materials[0].sourceFingerprint = 'revision:3';
  while (job.upload?.phase !== 'verify') job = await drive.runDriveStep(job);
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey);
  assert.equal(file.appProperties.contentSha256, undefined);
  assert.equal(file.appProperties.sourceFingerprint, undefined);
  assert.equal(file.appProperties.pendingSha256, job.upload.hash);
});

test('lost binary create and completed upload responses reuse the persisted file ID', async () => {
  const fake = fakeDrive();
  let drive = loadDrive();
  let job = freshJob();
  while (job.upload?.phase !== 'create') job = await drive.runDriveStep(job);
  const fileId = job.upload.fileId;
  fake.loseCreate();
  await assert.rejects(drive.runDriveStep(job), /lost create response/);
  job = await drive.runDriveStep(job);
  while (job.upload?.phase !== 'chunk') job = await drive.runDriveStep(job);
  fake.loseUpload();
  await assert.rejects(drive.runDriveStep(job), /lost upload response/);
  drive = loadDrive();
  job = await complete(drive, JSON.parse(JSON.stringify(job)));
  assert.equal(job.results[0].action, 'created');
  assert.equal([...fake.files.values()].find(file => file.appProperties?.sourceKey).id, fileId);
  assert.equal(fake.writes.uploads, 1);
});

test('managed discovery completes pagination and keeps trashed source mappings', async () => {
  const drive = loadDrive();
  const paths = [];
  global.UmSpecGoogle = { async googleFetch(path) {
    paths.push(path);
    const url = new URL(path, 'https://www.googleapis.com');
    const q = url.searchParams.get('q');
    assert.match(q, /bindingHash/);
    assert.match(q, /archiveId/);
    assert.doesNotMatch(q, /trashed\s*=\s*false/);
    return url.searchParams.get('pageToken') === 'page2' ? response({ files: [{ id: 'b', trashed: true, appProperties: { sourceKey: 'two', uploadedMd5: 'md5' } }] }) :
      response({ files: [{ id: 'a', appProperties: { sourceKey: 'one' } }], nextPageToken: 'page2' });
  } };
  const files = await drive.findManagedFiles('binding', 'archive');
  assert.deepEqual(files.map(file => [file.id, file.sourceKey, file.trashed || false]), [['a', 'one', false], ['b', 'two', true]]);
  assert.equal(paths.length, 2);
});

test('a persisted upload session cannot redirect Google credentials to another origin', async () => {
  fakeDrive();
  const drive = loadDrive();
  let job = freshJob();
  while (job.upload?.phase !== 'chunk') job = await drive.runDriveStep(job);
  job.upload.url = 'https://www.googleapis.com.evil.test/upload/drive/v3/files?upload_id=secret';
  await assert.rejects(drive.runDriveStep(job), { code: 'INVALID_UPLOAD_URL' });
});

test('a student edit between verification and upload start prevents replacement', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  await complete(drive, freshJob());
  fake.setBytes(new TextEncoder().encode('changed source'));
  let job = freshJob('replacement');
  while (job.upload?.phase !== 'start') job = await drive.runDriveStep(job);
  const file = [...fake.files.values()].find(file => file.appProperties?.sourceKey);
  file.md5Checksum = 'student edit';
  const uploads = fake.writes.uploads;
  job = await complete(drive, job);
  assert.equal(job.results[0].action, 'conflict');
  assert.equal(fake.writes.uploads, uploads);
});

test('course folders retain the existing exporter folder name and expose the managed root', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  const job = freshJob();
  job.materials[0].courseFolder = 'WIX1001 - Computing';
  const result = await complete(drive, job);
  assert.ok([...fake.files.values()].some(file => file.mimeType === 'application/vnd.google-apps.folder' && file.name === 'WIX1001 - Computing'));
  assert.equal(result.binding.driveRootId, result.folders.root);
  const reused = await complete(drive, freshJob('reused'));
  assert.equal(reused.binding.driveRootId, result.folders.root);
});

test('each course gets its own Links Doc; syncing one course leaves the other course Doc alone', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  const link = (courseId, name, url = 'https://www.youtube.com/watch?v=' + courseId) => ({ sourceKey: 'link-' + name, courseId, moduleId: '7', sourceUrl: url, name, section: 'Week 2 : Data Models', category: 'Notes', archiveId: '2026-1', kind: 'link', sourceFingerprint: null, contentSha256: null, sizeBytes: null });
  const job = (id, courseIds, materials, previous) => {
    const settings = { ...binding.settings, courseIds };
    return { id, bindingHash: 'binding', binding: { ...binding, settings, ...(previous ? { driveLinks: previous.binding.driveLinks } : {}) }, materials };
  };
  const docs = () => [...fake.files.values()].filter(file => file.name === 'Links');
  const everything = await complete(drive, job('all', ['123', '456'], [link('123', 'Lecture recording'), link('456', 'MS Teams class'),
    link('456', 'Tutorial 6 Submission Link', 'https://spectrum.um.edu.my/mod/assign/view.php?id=9')]));
  assert.equal(docs().length, 2);
  const doc456 = docs().find(file => file.parents[0] === everything.folders['course:456']);
  assert.match(doc456.html, /<h2>Week 2 : Data Models<\/h2>/);
  assert.match(doc456.html, /MS Teams class/);
  assert.doesNotMatch(doc456.html, /Submission/, 'submission pages are tasks, not materials');
  const before123 = structuredClone(docs().find(file => file.parents[0] === everything.folders['course:123']));
  const partial = await complete(drive, job('one', ['456'], [link('456', 'MS Teams class 2')], everything));
  assert.equal(docs().length, 2, 'the Doc is updated in place');
  assert.match(docs().find(file => file.id === doc456.id).html, /MS Teams class 2/);
  assert.deepEqual(docs().find(file => file.id === before123.id), before123);
  assert.deepEqual(partial.binding.driveLinks['2026-1'].map(item => item.name), ['Lecture recording', 'MS Teams class 2']);
});

test('files from earlier versions are renamed to their Spectrum title and moved in place, without re-uploading', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  const old = freshJob('old');
  old.materials[0] = { ...old.materials[0], category: '1.Lecture Slide', name: 'Normalization_modern (1).pptx' };
  const first = await complete(drive, old);
  const legacyFolder = first.folders['category:123:1.Lecture Slide'];
  const uploads = fake.writes.uploads;
  const next = freshJob('new');
  next.materials[0] = { ...next.materials[0], category: 'Lecture Slides', name: 'Normalization_modern (1).pptx', displayName: 'W04 Normalization - Compact Notes.pptx', section: 'Week 4 : Normalization' };
  const second = await complete(drive, next);
  assert.equal(second.folders['category:123:Lecture Slides'], legacyFolder, 'the numbered folder is renamed, not replaced');
  assert.equal(fake.files.get(legacyFolder).name, 'Lecture Slides');
  const file = () => [...fake.files.values()].find(item => item.appProperties?.sourceKey === 'source');
  assert.equal(file().name, 'W04 Normalization - Compact Notes.pptx');
  assert.deepEqual(file().parents, [legacyFolder]);
  assert.equal(fake.writes.uploads, uploads, 'no bytes are uploaded again');
  assert.equal(second.results[0].action, 'skipped');
  assert.equal(second.reorganised, 1);
  // A file sorted into the wrong type earlier moves to the right folder.
  const moved = await complete(drive, { ...freshJob('move'), materials: [{ ...next.materials[0], category: 'Tutorials', displayName: 'W04 Tutorial 3.pdf' }] });
  assert.deepEqual(file().parents, [moved.folders['category:123:Tutorials']]);
  assert.equal(file().name, 'W04 Tutorial 3.pdf');
});

test('a file the student renamed or moved elsewhere keeps its name and place', async () => {
  const fake = fakeDrive();
  const drive = loadDrive();
  await complete(drive, freshJob('first'));
  const original = [...fake.files.values()].find(item => item.appProperties?.sourceKey === 'source');
  fake.files.set(original.id, { ...original, name: 'My own notes.pdf' });
  const renamedMaterial = { ...freshJob().materials[0], displayName: 'W05 Notes.pdf', category: 'Lecture Slides' };
  await complete(drive, { ...freshJob('renamed'), materials: [renamedMaterial] });
  assert.equal(fake.files.get(original.id).name, 'My own notes.pdf');
  assert.deepEqual(fake.files.get(original.id).parents, original.parents);
  fake.files.set(original.id, { ...fake.files.get(original.id), name: 'notes.pdf', parents: ['my-private-folder'] });
  await complete(drive, { ...freshJob('moved'), materials: [renamedMaterial] });
  assert.deepEqual(fake.files.get(original.id).parents, ['my-private-folder']);
  assert.equal(fake.files.get(original.id).name, 'notes.pdf');
});

test('a Links Doc keeps only links for the student\'s OCC and links meant for everyone', async t => {
  const fake = fakeDrive();
  const drive = loadDrive();
  const previous = global.chrome;
  t.after(() => { global.chrome = previous; });
  let prefs = { occ: { '456': '4' } };
  global.chrome = { ...previous, storage: { local: { get: async () => ({ umspecPlannerPrefs: prefs, umspecPlanner: { detectedOcc: {} } }) } } };
  const link = (name, section = 'Week 2', n = name) => ({ sourceKey: 'link-' + n, courseId: '456', moduleId: '7', sourceUrl: 'https://meet.google.com/' + encodeURIComponent(n),
    name, section, category: 'Notes', archiveId: '2026-1', kind: 'link', sourceFingerprint: null, contentSha256: null, sizeBytes: null });
  const materials = [link('Google Meet (OCC 1)'), link('Google Meet (OCC 4)'), link('Lecture recording'), link('Class link', 'OCC 1 & 2 only')];
  const settings = { ...binding.settings, courseIds: ['456'] };
  await complete(drive, { id: 'occ', bindingHash: 'binding', binding: { ...binding, settings }, materials });
  const doc = () => [...fake.files.values()].find(file => file.name === 'Links').html;
  assert.match(doc(), /Google Meet \(OCC 4\)/);
  assert.match(doc(), /Lecture recording/);
  assert.doesNotMatch(doc(), /OCC 1\)|Class link/);
  assert.match(doc(), /Showing links for OCC 4/);
  prefs = { occ: { '456': '4' }, showAllOcc: true };
  await complete(drive, { id: 'all', bindingHash: 'binding', binding: { ...binding, settings }, materials });
  assert.match(doc(), /Google Meet \(OCC 1\)/, 'choosing every OCC in the planner shows every link');
});

test('one-click setup names the semester folder from UM terms in Malaysia time', () => {
  const at = iso => core.defaultArchiveName(new Date(iso));
  assert.equal(at('2026-12-07T04:00:00Z'), '2026-2027 Semester 1');
  assert.equal(at('2027-02-20T04:00:00Z'), '2026-2027 Semester 1');
  assert.equal(at('2027-03-01T04:00:00Z'), '2026-2027 Semester 2');
  assert.equal(at('2027-08-15T04:00:00Z'), '2026-2027 Special Semester');
  assert.equal(at('2026-09-30T17:00:00Z'), '2026-2027 Semester 1', 'already 1 October in Malaysia');
  assert.doesNotMatch(at('2026-12-07T04:00:00Z'), /[/\\]/, 'Drive folder names saved as settings cannot contain slashes');
});
