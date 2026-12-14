import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StudentData } from '../src/data.js';
import { keyFromLink, newSignIn, startSignInPage } from '../src/signin.js';
import { ORIGIN, READ_FUNCTIONS, Spectrum } from '../src/spectrum.js';
import { fileToText, htmlToText } from '../src/text.js';
import { GOOD_KEY, NOW, fakeFetch, log } from './fake-spectrum.mjs';

const student = () => new StudentData(new Spectrum(GOOD_KEY, fakeFetch), () => NOW);
const linkFor = (passport, key = GOOD_KEY) => 'moodlemobile://token=' + Buffer.from(createHash('md5').update(ORIGIN + passport).digest('hex') + ':::' + key + ':::private').toString('base64');

// ---------- Safety ----------
test('only read calls can be made, and never the attendance app page', async () => {
  const before = log.length, client = new Spectrum(GOOD_KEY, fakeFetch);
  for (const name of ['mod_assign_save_submission', 'mod_forum_add_discussion', 'tool_mobile_get_content', 'core_message_send_instant_messages', 'mod_quiz_start_attempt', 'constructor']) await assert.rejects(client.call(name), /Blocked/);
  assert.equal(log.length, before);
  assert.ok(READ_FUNCTIONS.every(name => /_get_/.test(name)));
});
test('the key is sent only in the request body, only to SPeCTRUM, without redirects', async () => {
  const from = log.length, data = student();
  await Promise.all([data.deadlines({}), data.materials({}), data.grades({}), data.announcements({}), data.read({ id: '101:601:0' })]);
  for (const { url, options } of log.slice(from)) {
    assert.equal(new URL(url).origin, ORIGIN);
    assert.ok(!url.includes(GOOD_KEY));
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
  }
});
test('no answer contains the key or a download address', async () => {
  const data = student();
  const all = JSON.stringify([await data.courses({ include_past: true }), await data.deadlines({ include_finished: true }), await data.classes({}), await data.materials({}), await data.read({ id: '101:601:0' }), await data.grades({ course: 'WIA2001' })]);
  assert.ok(!all.includes(GOOD_KEY) && !all.includes('pluginfile') && !all.includes('SECRET'));
  await assert.rejects(new Spectrum(GOOD_KEY, async () => new Response(JSON.stringify({ exception: 'x', errorcode: 'x', message: 'bad ' + GOOD_KEY }))).call('core_webservice_get_site_info'), error => !error.message.includes(GOOD_KEY));
});
test('files outside SPeCTRUM are never fetched', async () => {
  const before = log.length;
  for (const url of ['https://evil.example/pluginfile.php/1/a.pdf', ORIGIN + '/user/profile.php', 'http://spectrum.um.edu.my/pluginfile.php/1/a']) await assert.rejects(new Spectrum(GOOD_KEY, fakeFetch).file(url), /not a SPeCTRUM file/);
  assert.equal(log.length, before);
  await assert.rejects(student().read({ id: '101:606:0' }), /not a SPeCTRUM file/);
});
test('an expired key asks the student to sign in again', async () => {
  await assert.rejects(new StudentData(new Spectrum('f'.repeat(32), fakeFetch), () => NOW).deadlines({}), { code: 'SIGN_IN_REQUIRED' });
});

// ---------- Answers ----------
test('courses: current first, past only when asked, names cleaned', async () => {
  const { courses } = await student().courses({});
  assert.deepEqual(courses.map(c => c.code).sort(), ['WIA2001', 'WIX2001']);
  assert.equal((await student().courses({ include_past: true })).courses.length, 3);
  assert.match(courses.find(c => c.code === 'WIX2001').name, /Thinking & Communication/);
});
test('courses are matched by code, id or name; unknown ones list the choices', async () => {
  const data = student();
  for (const query of ['WIA2001', 'wia 2001', '101', 'database']) assert.equal((await data.pick(query))[0].id, '101');
  await assert.rejects(data.pick('chemistry'), /WIA2001/);
  await assert.rejects(data.pick('2001'), /matches several/);
});
test('deadlines: real submission status, other class groups hidden, other people\'s courses ignored', async () => {
  const { deadlines, hidden_for_other_class_groups } = await student().deadlines({});
  const by = Object.fromEntries(deadlines.map(d => [d.title, d]));
  assert.equal(by['Assignment 1 is due'].status, 'to do (draft saved, not submitted)');
  assert.equal(by['Assignment 1 is due'].due, 'Tue 2026-10-20 23:59');
  // Not on SPeCTRUM's to-do list, yet never submitted: never reported as done. Closed work is not called overdue.
  assert.equal(by['Lab report is due'].status, 'closed, not submitted');
  assert.equal(by['Late essay is due'].status, 'overdue');
  assert.equal(by['Quiz 1 closes'].status, 'to do');
  assert.equal(by['Assignment 0 is due'], undefined);
  assert.equal(by['OCC 4 project is due'], undefined);
  assert.equal(by['Someone else'], undefined);
  assert.equal(hidden_for_other_class_groups, 1);
  const all = await student().deadlines({ include_finished: true });
  assert.equal(all.deadlines.find(d => d.title.startsWith('Assignment 0')).status, 'submitted');
});
test('deadlines: when a submission cannot be checked, nothing is called submitted', async () => {
  const broken = async (url, options) => /mod_assign/.test(options.body) ? new Response(JSON.stringify({ exception: 'x', errorcode: 'accessexception', message: 'no' })) : fakeFetch(url, options);
  const result = await new StudentData(new Spectrum(GOOD_KEY, broken), () => NOW).deadlines({});
  assert.equal(result.deadlines.find(d => d.title.startsWith('Assignment 0')).status, 'closed, status unknown');
  assert.ok(result.warnings.length);
});
test('classes: upcoming sessions and weekly pattern for the student\'s own group', async () => {
  const { sessions, weekly_pattern } = await student().classes({});
  assert.deepEqual(sessions.map(s => [s.course, s.type, s.start, s.end]), [['WIA2001', 'lecture', 'Thu 2026-10-15 10:00', 'Thu 2026-10-15 12:00']]);
  assert.deepEqual(weekly_pattern.map(s => [s.day, s.start, s.end]), [['Thu', '10:00', '12:00']]);
});
test('announcements: recent news only, as clean text', async () => {
  const { announcements } = await student().announcements({});
  assert.deepEqual(announcements.map(a => a.title), ['Midterm']);
  assert.match(announcements[0].text, /Test on 30 Oct\.\nSee here \(https:\/\/example\.com\/x\)/);
  assert.ok(!announcements[0].text.includes('bad()'));
});
test('materials: "week 4" does not match week 14; hidden files and attendance are left out', async () => {
  const { materials } = await student().materials({ search: 'week 4' });
  assert.deepEqual(materials.map(m => m.id), ['101:601:0', '101:602:0', '101:603:0', '101:606:0', '101:607:0']);
  assert.equal(materials[0].kind, 'Lecture Slides');
  assert.equal(materials[2].link, 'https://youtu.be/x?a=1&b=2');
});
test('reading: PowerPoint in showing order, PDF pages, paging, and clear refusals', async () => {
  const data = student();
  assert.equal((await data.read({ id: '101:601:0' })).text, '[Slide 1]\nNormalisation & keys\n\n[Slide 2]\nSecond shown');
  assert.match((await data.read({ id: '101:602:0' })).text, /\[Page 1\]\nTutorial four/);
  const part = await data.read({ id: '101:601:0', max_chars: 10 });
  assert.equal(part.next_start, 10);
  assert.equal((await data.read({ id: '101:601:0', start: 10 })).text, 'Normalisation & keys\n\n[Slide 2]\nSecond shown');
  await assert.rejects(data.read({ id: '101:614:0' }), /damaged/);
  await assert.rejects(data.read({ id: '101:607:0' }), /cannot read this type/);
  for (const id of ['101:604:0', '555:1:0']) await assert.rejects(data.read({ id }), /No material/);
});
test('grades for one course and for all', async () => {
  assert.equal((await student().grades({})).courses[0].total, '78.00');
  assert.deepEqual((await student().grades({ course: 'WIA2001' })).grades, [{ item: 'Quiz 1', grade: '8.00', range: '0-10', percent: '80 %', feedback: 'Good' }, { item: 'Course total', grade: '-' }]);
});
test('text: Word files, odd HTML and damaged files', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const docx = zipSync({ 'word/document.xml': strToU8('<w:document><w:p><w:pPr/><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:r><w:t>world</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>Next</w:t></w:r></w:p></w:document>') });
  assert.equal(await fileToText('a.docx', docx), 'Hello world\nNext');
  assert.equal(htmlToText('<ul><li>One &lt;b&gt;</li><li>Two</li></ul>&#x1F600;&#xFFFFFFF;'), '- One <b>\n- Two\n😀&#xFFFFFFF;');
  await assert.rejects(fileToText('a.docx', Buffer.from('nope')), /damaged/);
});

// ---------- Sign-in ----------
test('sign-in link: accepted only for this sign-in and only in the right shape', () => {
  const { passport, url } = newSignIn();
  assert.equal(new URL(url).origin, ORIGIN);
  assert.equal(keyFromLink(' ' + linkFor(passport) + ' \n', passport), GOOD_KEY);
  assert.throws(() => keyFromLink(linkFor('other'), passport), { code: 'OLD_LINK' });
  for (const bad of ['', 'hello', 'https://spectrum.um.edu.my/', linkFor(passport, 'short')]) assert.throws(() => keyFromLink(bad, passport), { code: 'BAD_LINK' });
});
const ask = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const request = http.request(url, { method, headers }, response => { let text = ''; response.on('data', c => { text += c; }); response.on('end', () => resolve({ status: response.statusCode, text })); });
  request.on('error', reject); request.end(body);
});
test('sign-in page: works once, and refuses other websites', async () => {
  const saved = [], page = await startSignInPage({ fetcher: fakeFetch, save: async key => { saved.push(key); }, where: 'here' });
  const { origin } = new URL(page.url);
  const start = await ask(page.url);
  assert.equal(start.status, 200);
  const passport = start.text.match(/passport=([0-9a-f]{32})/)[1];
  const body = new URLSearchParams({ link: linkFor(passport) }).toString();
  assert.equal((await ask(origin + '/')).status, 404);
  assert.equal((await ask(page.url, { headers: { host: 'evil.example' } })).status, 404);
  for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }]) assert.equal((await ask(page.url, { method: 'POST', headers, body })).status, 403);
  assert.equal((await ask(page.url, { method: 'POST', headers: { origin }, body: 'link=x'.padEnd(9000, 'x') })).status, 413);
  const wrong = await ask(page.url, { method: 'POST', headers: { origin }, body: 'link=<script>' });
  assert.equal(wrong.status, 400);
  assert.ok(!wrong.text.includes('<script>'));
  assert.deepEqual(saved, []);
  const good = await ask(page.url, { method: 'POST', headers: { origin }, body });
  assert.match(good.text, /Test Student/);
  assert.ok(!good.text.includes(GOOD_KEY));
  assert.deepEqual(saved, [GOOD_KEY]);
  assert.equal(page.isOpen(), false);
});

// ---------- The built program, run the way Hermes and Claude Desktop run it ----------
const here = path.dirname(fileURLToPath(import.meta.url)), program = path.join(here, '..', 'dist', 'umspec-mcp.mjs');
test('built program: sign in, answer, sign out', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'umspec-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { ...process.env, UMSPEC_HOME: home, UMSPEC_NO_BROWSER: '1', UMSPEC_FAKE: '1' };
  const args = ['--import', pathToFileURL(path.join(here, 'fake-spectrum.mjs')).href, program];
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args, env, stderr: 'pipe' }));
  t.after(() => client.close());
  const call = async (name, input = {}) => { const r = await client.callTool({ name, arguments: input }); return { error: Boolean(r.isError), text: r.content[0].text }; };

  const { tools } = await client.listTools();
  const manifest = JSON.parse(await readFile(path.join(here, '..', 'manifest.json'), 'utf8'));
  assert.deepEqual(tools.map(x => x.name).sort(), manifest.tools.map(x => x.name).sort());
  for (const x of tools) assert.equal(x.annotations.readOnlyHint, !x.name.startsWith('sign_'), x.name);
  assert.match(client.getInstructions(), /read-only/);

  const refused = await call('list_deadlines');
  assert.ok(refused.error);
  assert.match(refused.text, /sign_in/);

  const address = (await call('sign_in')).text.match(/http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}/)[0];
  const passport = (await ask(address)).text.match(/passport=([0-9a-f]{32})/)[1];
  const posted = await ask(address, { method: 'POST', headers: { origin: new URL(address).origin }, body: new URLSearchParams({ link: linkFor(passport) }).toString() });
  assert.equal(posted.status, 200, posted.text);

  const answer = await call('list_deadlines', { course: 'WIA2001' });
  assert.equal(answer.error, false, answer.text);
  assert.equal(JSON.parse(answer.text).deadlines.length, 3);
  assert.match((await call('read_material', { id: '101:602:0' })).text, /Tutorial four/);
  assert.ok((await call('read_material', { id: '../../etc' })).error);

  const names = await readdir(home);
  if (process.platform !== 'darwin') {
    assert.equal(names.length, 1);
    if (process.platform === 'win32') assert.ok(!(await readFile(path.join(home, names[0]), 'utf8')).includes(GOOD_KEY), 'key must be encrypted on Windows');
  }
  assert.equal((await call('sign_out')).error, false);
  if (process.platform !== 'darwin') assert.deepEqual(await readdir(home), []);
  assert.ok((await call('list_courses')).error);
});
test('built program: terminal sign-in keeps the pasted link hidden', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'umspec-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { ...process.env, UMSPEC_HOME: home, UMSPEC_NO_BROWSER: '1', UMSPEC_FAKE: '1' };
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(here, 'fake-spectrum.mjs')).href, program, 'login'], { env });
  t.after(() => child.kill());
  let out = '', pasted = '';
  child.stdout.on('data', chunk => { out += chunk; const m = out.match(/passport=([0-9a-f]{32})/); if (m && out.includes('Paste') && !pasted) child.stdin.write((pasted = linkFor(m[1])) + '\n'); });
  child.stderr.on('data', chunk => { out += chunk; });
  const code = await new Promise(resolve => child.on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /Signed in as Test Student/);
  assert.ok(!out.includes(pasted) && !out.includes(GOOD_KEY));
});
