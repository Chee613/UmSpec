const test = require('node:test');
const assert = require('node:assert/strict');
const announcements = require('../shared/announcement-core.js');

// Synthetic examples exercise pure rules; these are not captured Spectrum fixtures.
const post = (fields = {}) => ({
  courseId: '123', forumId: '5', postId: '9',
  sourceUrl: 'https://spectrum.um.edu.my/mod/forum/discuss.php?d=7#p9',
  title: 'Course announcement', text: 'Submit by 15 December 2026.',
  publishedAt: '2026-12-10T09:00:00+08:00', modifiedAt: null, links: [], ...fields
});

test('normalisation hashes substantive content independently of fetch metadata', async () => {
  const first = await announcements.normalisePost(post({ text: 'Submit  by 15 December 2026.\r\n' }));
  const second = await announcements.normalisePost(post({ modifiedAt: '2026-12-11T09:00:00+08:00' }));
  assert.match(first.sourceRevision, /^[a-f0-9]{64}$/);
  assert.equal(first.sourceRevision, second.sourceRevision);
  assert.notEqual(first.sourceRevision, (await announcements.normalisePost(post({ text: 'Submit by 16 December 2026.' }))).sourceRevision);
  assert.notEqual(first.sourceRevision, (await announcements.normalisePost(post({ links: ['https://meet.google.com/abc-defg-hij'] }))).sourceRevision);
  const safe = await announcements.normalisePost(post({ text: 'Open /mod/assign/view.php?id=1&sesskey=live-secret before 15 December 2026.', links: ['https://spectrum.um.edu.my/mod/assign/view.php?id=1&sesskey=live-secret'] }));
  assert.equal(safe.text.includes('live-secret'), false);
  assert.deepEqual(safe.links, ['https://spectrum.um.edu.my/mod/assign/view.php?id=1']);
  assert.equal(announcements.extractSuggestions(safe)[0].linkedActivityUrl, 'https://spectrum.um.edu.my/mod/assign/view.php?id=1');
});

test('normalisation rejects invalid identity, foreign sources and oversized content', async () => {
  for (const fields of [
    { courseId: '' }, { postId: '../9' }, { forumId: 0 },
    { sourceUrl: 'https://spectrum.um.edu.my.attacker.example/mod/forum/discuss.php?d=7' },
    { sourceUrl: 'http://spectrum.um.edu.my/mod/forum/discuss.php?d=7' },
    { sourceUrl: 'https://spectrum.um.edu.my/mod/forum/discuss.php?d=7&sesskey=secret' },
    { sourceUrl: 'https://spectrum.um.edu.my/mod/forum/discuss.php?d=7#p8' },
    { text: 'x'.repeat(100001) }
  ]) await assert.rejects(announcements.normalisePost(post(fields)));
});

test('review becomes stale when source revision changes', () => {
  const candidate = { sourceRevision: 'rev1', acceptedRevision: 'rev1' };
  assert.equal(announcements.isReviewStale(candidate, 'rev1'), false);
  assert.equal(announcements.isReviewStale(candidate, 'rev2'), true);
});

test('English and Malay explicit dates keep Malaysian times and original meeting parameters', () => {
  const link = 'https://us02web.zoom.us/j/123?pwd=secret&from=calendar';
  const result = announcements.extractSuggestions(post({
    title: 'Sesi taklimat', text: 'Sesi taklimat pada 15 Disember 2026, 2:00 pm hingga 3:00 pm.', links: [link]
  }));
  assert.equal(result.length, 1);
  assert.equal(result[0].suggestedStart, '2026-12-15T14:00:00+08:00');
  assert.equal(result[0].suggestedEnd, '2026-12-15T15:00:00+08:00');
  assert.equal(result[0].meetingUrl, link);
  assert.equal(result[0].kind, 'meeting');
  assert.equal(result[0].confirmed, undefined);
});

test('all supported explicit date formats validate components without locale inference', () => {
  for (const [text, date] of [
    ['Submit by 03/04/2026.', '2026-04-03'], ['Submit by 2028-02-29.', '2028-02-29'],
    ['Submit by 1 Mac 2026.', '2026-03-01'], ['Submit by 2 May 2026.', '2026-05-02'],
    ['Submit by 3 Oktober 2026.', '2026-10-03']
  ]) assert.equal(announcements.extractSuggestions(post({ text }))[0].suggestedStart, date);
  // Without a publication date a year-less date has no anchor.
  for (const [text, publishedAt] of [['Submit by 2026-02-29.'], ['Submit by 31/04/2026.'], ['Submit by 15 December.', null], ['Submit in Week 6.']]) {
    const result = announcements.extractSuggestions(post({ text, ...(publishedAt === null ? { publishedAt } : {}) }))[0];
    assert.equal(result.precision, 'unknown');
    assert.equal(result.suggestedStart, null);
  }
});

test('more written date and time formats are read without guessing', () => {
  for (const [text, start, end] of [
    ['Kelas pada 15hb Disember 2026, 2.30 petang hingga 4.30 petang.', '2026-12-15T14:30:00+08:00', '2026-12-15T16:30:00+08:00'],
    ['Quiz on December 20, 2026 at 10 a.m. for 60 minutes.', '2026-12-20T10:00:00+08:00', '2026-12-20T11:00:00+08:00'],
    ['Lecture 2 p.m. to 4 p.m. on 2026-12-20.', '2026-12-20T14:00:00+08:00', '2026-12-20T16:00:00+08:00'],
    ['Class on 20.12.2026 from 2-4pm.', '2026-12-20T14:00:00+08:00', '2026-12-20T16:00:00+08:00'],
    ['Meeting 20-12-2026 1430hrs to 1530hrs.', '2026-12-20T14:30:00+08:00', '2026-12-20T15:30:00+08:00'],
    ['Kuliah pada 20/12/2026 jam 10 pagi selama 2 jam.', '2026-12-20T10:00:00+08:00', '2026-12-20T12:00:00+08:00'],
    ['Taklimat 21 Dis 2026, 8 malam hingga 10 malam.', '2026-12-21T20:00:00+08:00', '2026-12-21T22:00:00+08:00']
  ]) {
    const result = announcements.extractSuggestions(post({ text }))[0];
    assert.equal(result.suggestedStart, start, text);
    assert.equal(result.suggestedEnd, end, text);
  }
});

test('a year-less date takes the only year within a week before to six months after posting', () => {
  for (const [text, publishedAt, date] of [
    ['Submit by 15 December.', '2026-12-10T09:00:00+08:00', '2026-12-15'],
    ['Quiz on 5 Jan.', '2026-12-10T09:00:00+08:00', '2027-01-05'],
    ['Quiz on Jan 5.', '2026-12-10T09:00:00+08:00', '2027-01-05'],
    ['Recap of 8 Dec.', '2026-12-10T09:00:00+08:00', '2026-12-08'],
    ['Submit by 2 Nov.', '2026-12-10T09:00:00+08:00', null],
    ['Final on 1 Oct.', '2026-12-10T09:00:00+08:00', null],
    ['Submit by 29 Feb.', '2027-01-10T09:00:00+08:00', null]
  ]) {
    const result = announcements.extractSuggestions(post({ text, publishedAt }))[0];
    assert.equal(result.suggestedStart, date, text);
    if (date) assert.equal(result.reason, 'inferred_year');
  }
});

test('ranges, contradicting weekdays and ambiguous wording stay unresolved', () => {
  for (const text of [
    'Talk 15-16 December 2026.', 'Talk December 15-16, 2026.', 'Workshop 15 dan 16 Disember 2026.',
    'Class on Monday, 20 Nov 2026.', 'Class on 20 Nov 2026 (Monday).', 'Class next Friday at 2pm.', 'Kelas Jumaat depan.'
  ]) assert.equal(announcements.extractSuggestions(post({ text }))[0].suggestedStart, null, text);
  assert.equal(announcements.extractSuggestions(post({ text: 'Class on Friday, 20 Nov 2026.' }))[0].suggestedStart, '2026-11-20');
  const shared = announcements.extractSuggestions(post({ text: 'Lecture 11-1pm on 2026-12-20.' }))[0];
  assert.equal(shared.suggestedStart, '2026-12-20', 'an out-of-order shared marker never turns the end into the start');
  assert.equal(announcements.extractSuggestions(post({ text: 'Groups of 3 may submit together.' })).length, 0);
});

test('today, tonight and lusa anchor to the posting day', () => {
  for (const [text, start] of [['Meeting today at 2pm to 3pm.', '2026-12-10T14:00:00+08:00'],
    ['Taklimat malam ini 8 malam hingga 9 malam.', '2026-12-10T20:00:00+08:00'], ['Hantar lusa.', '2026-12-12']]) {
    assert.equal(announcements.extractSuggestions(post({ text }))[0].suggestedStart, start, text);
  }
});

test('posts without any date signal are not queued and past dates are dropped when a clock is given', () => {
  for (const text of ['Assignment 2 is released. Submit via the portal.', 'Join the class via Zoom.', 'Quiz answers are posted.']) {
    assert.deepEqual(announcements.extractSuggestions(post({ text, links: ['https://meet.google.com/abc-defg-hij'] })), [], text);
  }
  const now = Date.parse('2026-12-16T00:00:00+08:00');
  const mixed = post({ text: 'Submit by 2026-12-15.\nQuiz on 2026-12-16 at 10:00 to 11:00.\nExam on 2026-12-20.' });
  assert.deepEqual(announcements.extractSuggestions(mixed, { now }).map(item => item.suggestedStart), ['2026-12-16T10:00:00+08:00', '2026-12-20']);
  assert.equal(announcements.extractSuggestions(mixed).length, 3, 'without a clock nothing is dropped');
  assert.equal(announcements.extractSuggestions(post({ text: 'Submit in Week 6.' }), { now }).length, 1, 'undated hints stay reviewable');
});

test('abbreviated month names retain explicit years and reject impossible dates', () => {
  for (const [text, date] of [
    ['Submit by 2 Nov 2026.', '2026-11-02'], ['Submit by 3 Sep 2026.', '2026-09-03'],
    ['Submit by 4 Okt 2026.', '2026-10-04'], ['Submit by 5 Dis 2026.', '2026-12-05'],
    ['Submit by 31 Apr 2026.', null], ['Submit by 2 Nov.', null]
  ]) assert.equal(announcements.extractSuggestions(post({ text }))[0].suggestedStart, date);
});

test('an explicit title date is retained when the body has no date', () => {
  const result = announcements.extractSuggestions(post({ title: 'Assignment due 2 Nov 2026', text: 'Please follow the attached instructions.' }));
  assert.equal(result.length, 1);
  assert.equal(result[0].suggestedStart, '2026-11-02');
  assert.equal(result[0].precision, 'date');
  assert.match(result[0].evidence, /2 Nov 2026/);
  assert.equal(result[0].confirmed, undefined);
  assert.equal(result[0].status, undefined);
});

test('a single explicit date can use an immediately adjacent labelled or time-only line', () => {
  for (const fields of [
    { text: 'Meeting on 2 November 2026\nTime: 2 pm to 3 pm' },
    { text: 'Time: 14:00 to 15:00\nMeeting on 2 November 2026' },
    { title: 'Meeting on 2 November 2026', text: '14:00 to 15:00\nPlease attend.' }
  ]) {
    const result = announcements.extractSuggestions(post(fields))[0];
    assert.equal(result.suggestedStart, '2026-11-02T14:00:00+08:00');
    assert.equal(result.suggestedEnd, '2026-11-02T15:00:00+08:00');
  }
});

test('adjacent times are not borrowed through unrelated text, blank lines or competing times', () => {
  for (const text of [
    'Submit by 2 November 2026\nOffice hours at 14:00.',
    'Submit by 2 November 2026\n\n14:00',
    '14:00\nSubmit by 2 November 2026\n15:00',
    'Submit by 2 November 2026\nTime: 14:00\nMeeting on 3 November 2026'
  ]) assert.equal(announcements.extractSuggestions(post({ text }))[0].suggestedStart, '2026-11-02');
});

test('neutral undated notices are skipped while incomplete event details remain reviewable', () => {
  for (const text of ['Please read the handbook.', 'The updated materials are available.']) {
    assert.deepEqual(announcements.extractSuggestions(post({ text })), []);
  }
  for (const text of ['Submission deadline: Week 6.', 'Week 6', 'Meeting next week.', 'Submit by 2 Nov.', 'Date: 2 Nov.']) {
    const result = announcements.extractSuggestions(post({ text }));
    assert.equal(result.length, 1);
    assert.equal(result[0].suggestedStart, null);
    assert.equal(result[0].precision, 'unknown');
    assert.equal(result[0].status, undefined);
  }
});

test('clock boundaries, explicit duration and missing meeting end remain honest', () => {
  for (const [text, start, end] of [
    ['Meeting 2026-12-15 at 12 am to 1 am.', '2026-12-15T00:00:00+08:00', '2026-12-15T01:00:00+08:00'],
    ['Meeting 2026-12-15 at 12 pm for 90 minutes.', '2026-12-15T12:00:00+08:00', '2026-12-15T13:30:00+08:00'],
    ['Kelas 2026-12-15 23:30 selama 2 jam.', '2026-12-15T23:30:00+08:00', '2026-12-16T01:30:00+08:00']
  ]) {
    const result = announcements.extractSuggestions(post({ text }))[0];
    assert.equal(result.suggestedStart, start);
    assert.equal(result.suggestedEnd, end);
  }
  const result = announcements.extractSuggestions(post({ text: 'Meeting 2026-12-15 at 14:00.' }))[0];
  assert.equal(result.suggestedEnd, null);
  assert.equal(result.reason, 'unknown_end');
  const dateOnly = announcements.extractSuggestions(post({ text: 'Submit by 2026-12-15.' }))[0];
  assert.equal(dateOnly.suggestedEnd, null);
  assert.equal(dateOnly.precision, 'date');
});

test('unrelated times are not borrowed across sentences or paragraphs', () => {
  const result = announcements.extractSuggestions(post({
    text: 'Submit by 2026-12-15. Office hours at 14:00.\nMeeting 2026-12-16 at 10:00 to 11:00.'
  }));
  assert.equal(result.length, 2);
  assert.equal(result[0].suggestedStart, '2026-12-15');
  assert.equal(result[1].suggestedStart, '2026-12-16T10:00:00+08:00');
  const ambiguous = announcements.extractSuggestions(post({ text: 'Meeting on 2026-12-15 or 2026-12-16 at 14:00.' }))[0];
  assert.equal(ambiguous.reason, 'multiple_dates');
  assert.equal(ambiguous.suggestedStart, null);
  assert.equal(announcements.extractSuggestions(post({ text: 'Submit by 2026-12-15. 14:00 office hours.' }))[0].suggestedStart, '2026-12-15');
  assert.equal(announcements.extractSuggestions(post({ title: 'Assignment briefing', text: 'Meeting 2026-12-15 at 14:00.' }))[0].kind, 'meeting');
});

test('relative suggestions anchor only to the source publication day in Malaysia', () => {
  const tomorrow = announcements.extractSuggestions(post({ text: 'Meeting esok 14:00 to 15:00.', publishedAt: '2026-12-10T20:00:00Z' }))[0];
  assert.equal(tomorrow.suggestedStart, '2026-12-12T14:00:00+08:00');
  assert.equal(tomorrow.reason, 'relative');
  const weekday = announcements.extractSuggestions(post({ text: 'Meeting Friday 14:00 to 15:00.', publishedAt: '2026-12-10T09:00:00+08:00' }))[0];
  assert.equal(weekday.suggestedStart, '2026-12-11T14:00:00+08:00');
  assert.equal(weekday.reason, 'relative');
  assert.equal(announcements.extractSuggestions(post({ text: 'Submit tomorrow.', publishedAt: null }))[0].suggestedStart, null);
  assert.equal(announcements.extractSuggestions(post({ text: 'Submit tomorrow.', publishedAt: '2026-02-30T09:00:00+08:00' }))[0].suggestedStart, null);
});

test('meeting host checks reject executable links and deceptive suffixes', () => {
  const links = ['javascript:alert(1)', 'https://zoom.us.attacker.example/j/9', 'https://attackerzoom.us/j/9', 'http://meet.google.com/abc', 'https://zoom.us@attacker.example/j/9', 'https://teams.microsoft.com/l/meetup-join/123?context=abc'];
  const result = announcements.extractSuggestions(post({ text: 'Join online next week.', links }))[0];
  assert.equal(result.meetingUrl, links[5]);
  assert.equal(result.precision, 'unknown');
  assert.equal(result.reason, 'missing_date');
  assert.equal(announcements.extractSuggestions(post({ text: 'Join online next week.', links: links.slice(0, 5) }))[0].meetingUrl, null);
});

test('explicit cancellations remain review proposals and evidence stays bounded', () => {
  const result = announcements.extractSuggestions(post({ title: 'Meeting', text: 'Meeting on 2026-12-15 is cancelled. ' + 'x'.repeat(500) }))[0];
  assert.equal(result.cancellationSuggested, true);
  assert.equal(result.status, undefined);
  assert.ok(result.evidence.length <= 300);
  assert.equal(announcements.extractSuggestions(post({ text: 'Meeting on 2026-12-15. The meeting is cancelled.' }))[0].cancellationSuggested, true);
  assert.equal(announcements.extractSuggestions(post({ title: 'Meeting cancelled', text: 'Meeting on 2026-12-15.' }))[0].cancellationSuggested, true);
});

const candidate = (fields = {}) => ({
  candidateId: 'candidate-1', slotId: 'persisted-slot', sourceKey: 'announcement:123:5:9:persisted-slot',
  sourceRevision: 'rev2', acceptedRevision: 'rev1', state: 'stale', courseId: '123', postId: '9',
  sourceUrl: post().sourceUrl, title: 'Consultation', evidence: 'Meeting at 2 pm.', kind: 'meeting',
  suggestedStart: '2026-12-15T14:00:00+08:00', suggestedEnd: null, meetingUrl: null, ...fields
});

test('review of an old source revision cannot authorise current content', () => {
  assert.equal(announcements.validateReview(candidate(), {
    reviewedRevision: 'rev1', start: '2026-12-15T14:00:00+08:00', end: '2026-12-15T15:00:00+08:00'
  }).valid, false);
  assert.equal(announcements.validateReview(candidate(), {
    start: '2026-12-15T14:00:00+08:00', end: '2026-12-15T15:00:00+08:00'
  }).valid, false);
});

test('a current review produces a validated confirmed event using authoritative identity', () => {
  const result = announcements.validateReview(candidate(), {
    reviewedRevision: 'rev2', start: '2026-12-16T14:00:00+08:00', end: '2026-12-16T15:00:00+08:00',
    sourceKey: 'attacker-replacement', sourceUrl: 'https://attacker.example/', courseId: '999', status: 'cancelled'
  });
  assert.equal(result.valid, true, result.reasons.join('; '));
  assert.equal(result.event.sourceKey, 'announcement:123:5:9:persisted-slot');
  assert.equal(result.event.sourceUrl, post().sourceUrl);
  assert.equal(result.event.courseId, '123');
  assert.equal(result.event.sourceRevision, 'rev2');
  assert.equal(result.event.sourceType, 'announcement');
  assert.equal(result.event.status, 'confirmed');
  assert.equal(result.event.timeZone, 'Asia/Kuala_Lumpur');
});

test('review requires meeting end or duration but can confirm date-only and precise deadlines', () => {
  const fields = { reviewedRevision: 'rev2', start: '2026-12-15T14:00:00+08:00' };
  assert.equal(announcements.validateReview(candidate(), fields).valid, false);
  const duration = announcements.validateReview(candidate(), { ...fields, durationMinutes: 60 });
  assert.equal(duration.event.end, '2026-12-15T15:00:00+08:00');
  const date = announcements.validateReview(candidate({ kind: 'deadline' }), { reviewedRevision: 'rev2', start: '2026-12-31' });
  assert.equal(date.event.start, '2026-12-31');
  assert.equal(date.event.end, '2027-01-01');
  assert.equal(date.event.precision, 'date');
  const precise = announcements.validateReview(candidate({ kind: 'deadline' }), fields);
  assert.equal(precise.event.end, '2026-12-15T14:01:00+08:00');
  assert.match(precise.event.title, /^Due at:/);
});

test('review validates dates, URLs and bounded text at the trust boundary', () => {
  for (const fields of [
    { start: '2026-02-30T14:00:00+08:00' }, { start: '2026-12-15T14:00:00' },
    { end: '2026-12-15T13:00:00+08:00' }, { meetingUrl: 'javascript:alert(1)' }, { title: 'x'.repeat(501) }
  ]) {
    assert.equal(announcements.validateReview(candidate(), {
      reviewedRevision: 'rev2', start: '2026-12-15T14:00:00+08:00', end: '2026-12-15T15:00:00+08:00', ...fields
    }).valid, false);
  }
});

test('a rescheduled test is a timed event, and "due to" is not a deadline', () => {
  const [moved] = announcements.extractSuggestions(post({
    title: 'Online Test Relocated: Tuesday, 8 December (4:00 PM – 6:00 PM) at DK1 & DK2, FSKTM',
    text: 'Exam Hall 2 is closed due to a roof leak. The test will be relocated to DK1 and DK2 on 8 December, from 4:00 PM to 6:00 PM, as originally scheduled.',
    publishedAt: '2026-11-27T10:00:00+08:00' }));
  assert.equal(moved.kind, 'meeting');
  assert.equal(moved.suggestedStart, '2026-12-08T16:00:00+08:00');
  assert.equal(moved.suggestedEnd, '2026-12-08T18:00:00+08:00');
  assert.equal(moved.reason, 'inferred_year');
  const [venue] = announcements.extractSuggestions(post({ title: 'Lab moved', text: 'Due to venue unavailability, the lab on 9 December 2026 is cancelled.' }));
  assert.notEqual(venue.kind, 'deadline');
  assert.equal(announcements.extractSuggestions(post({ title: 'Quiz 2', text: 'Quiz 2 is due on 15 December 2026.' }))[0].kind, 'deadline');
});

test('a one-date post takes its time from a labelled Time line in its list of details', () => {
  const text = 'Due to venue unavailability, the online test has been rescheduled to Tuesday, 8 December. Please take note of the updated details below:\n' +
    'Venue: Exam Hall 2, Exam Building\n\nTime: 4:00 PM – 6:00 PM\n\nFormat: MCQ\n\nTopics Covered: Weeks 1–6';
  const [test] = announcements.extractSuggestions(post({ title: 'Online Test Rescheduled: Tuesday 8 December at Exam Hall 2', text,
    publishedAt: '2026-11-17T17:09:14+08:00' }));
  assert.equal(test.kind, 'meeting');
  assert.equal(test.suggestedStart, '2026-12-08T16:00:00+08:00');
  assert.equal(test.suggestedEnd, '2026-12-08T18:00:00+08:00');
  assert.equal(announcements.isClearExam(test), true);
  // Two labelled times could belong to anything: the date waits in Review without a time.
  const [unclear] = announcements.extractSuggestions(post({ title: 'Test', publishedAt: '2026-11-17T17:09:14+08:00',
    text: 'The test is on 8 December.\nVenue: DK1\nTime: 4:00 PM – 6:00 PM\nBriefing\nTime: 2:00 PM' }));
  assert.equal(unclear.precision, 'date');
});

test('AI readings are used only when their quote and date check out against the post', () => {
  const reschedule = { title: 'URGENT: Reschedule WIA2007 Online Test', publishedAt: '2026-12-08T12:22:00+08:00', links: [],
    text: 'Please be informed that due to campus-wide electricity supply and internet connectivity disruptions, the WIA2007 Test has been rescheduled to next Tuesday, 15 December 2026, at the originally scheduled time. All other instructions remain unchanged.' };
  const context = [{ title: 'WIA2007 Online Test', start: '2026-12-08T14:00:00+08:00', end: '2026-12-08T15:30:00+08:00' }];
  const quote = 'rescheduled to next Tuesday, 15 December 2026, at the originally scheduled time';
  const item = { kind: 'test', title: 'WIA2007 Online Test (rescheduled)', date: '2026-12-15', startTime: null, endTime: null,
    dateBasis: 'written', timeBasis: 'original', refersTo: 'WIA2007 Online Test', evidence: quote };
  const now = Date.parse('2026-12-08T13:00:00+08:00');
  // The rules alone find the date but cannot tell it is a timed test, so it waited in Review.
  assert.equal(announcements.isClearExam({ ...announcements.extractSuggestions(reschedule)[0], courseId: '1' }), false);
  const [read] = announcements.readAiItems(reschedule, [item], { context, now });
  assert.equal(read.aiAuto, true);
  assert.equal(read.suggestedStart, '2026-12-15T14:00:00+08:00');
  assert.equal(read.suggestedEnd, '2026-12-15T15:30:00+08:00');
  assert.equal(read.kind, 'meeting');
  const review = announcements.validateReview({ ...read, courseId: '1', postId: '2', sourceRevision: 'r', sourceKey: 'announcement:1:2:3',
    sourceUrl: 'https://spectrum.um.edu.my/mod/forum/discuss.php?d=2#p2' }, { reviewedRevision: 'r' });
  assert.equal(review.valid, true, review.reasons.join());

  // A quote that is not in the post, or a time the post never gives, is not trusted.
  assert.deepEqual(announcements.readAiItems(reschedule, [{ ...item, evidence: 'The test is now on 15 December 2026.' }], { context, now }), []);
  const invented = announcements.readAiItems(reschedule, [{ ...item, timeBasis: 'written', startTime: '14:00', endTime: '15:30' }], { context, now })[0];
  assert.equal(invented.precision, 'date');
  assert.equal(invented.suggestedStart, '2026-12-15');
  assert.equal(invented.kind, 'other');
  // Without this student's own known date, or with two equally likely ones at different times, the time stays unknown.
  assert.equal(announcements.readAiItems(reschedule, [item], { now })[0].precision, 'date');
  const twoSittings = [...context, { title: 'WIA2007 Online Test', start: '2026-12-08T09:00:00+08:00', end: '2026-12-08T10:30:00+08:00' },
    { title: 'WIA2007 Online Test', start: '2026-12-08T15:00:00+08:00', end: '2026-12-08T16:30:00+08:00' }];
  assert.equal(announcements.readAiItems(reschedule, [{ ...item, timeBasis: 'original' }], { context: twoSittings.slice(1), now })[0].precision, 'date');
  // An unrelated known date is not borrowed.
  assert.equal(announcements.readAiItems(reschedule, [item], { context: [{ title: 'Assignment 2 submission', start: '2026-12-08T14:00:00+08:00', end: '2026-12-08T15:30:00+08:00' }], now })[0].precision, 'date');
  // A date that is not in the quote waits in Review.
  assert.equal(announcements.readAiItems(reschedule, [{ ...item, date: '2026-12-16' }], { context, now })[0].aiAuto, false);
  // Past dates are dropped.
  assert.deepEqual(announcements.readAiItems(reschedule, [item], { context, now: Date.parse('2026-12-16T00:00:00+08:00') }), []);

  const online = { title: 'Week 10: Synchronous Online Tutorials', publishedAt: '2026-12-12T14:53:00+08:00', links: [],
    text: 'Dear students,\nPlease be informed that the tutorial classes in Week 10 will be held in synchronous online mode, unless advised separately by our respective lecturers.' };
  const week = { kind: 'class', title: 'WIA2007 Week 10 tutorials online', date: '2026-12-14', endDate: '2026-12-18', dateBasis: 'week',
    timeBasis: 'none', evidence: 'the tutorial classes in Week 10 will be held in synchronous online mode' };
  const [weekly] = announcements.readAiItems(online, [week], { now: Date.parse('2026-12-12T15:00:00+08:00') });
  assert.deepEqual([weekly.precision, weekly.suggestedStart, weekly.suggestedEnd, weekly.kind, weekly.aiAuto], ['date', '2026-12-14', '2026-12-19', 'other', true]);
  assert.match(weekly.evidence, /worked out from the week number/);
  // A week placed far from the posting date, or spanning more than a week, is not accepted.
  assert.deepEqual(announcements.readAiItems(online, [{ ...week, date: '2027-02-01', endDate: '2027-02-05' }]), []);
  assert.deepEqual(announcements.readAiItems(online, [{ ...week, endDate: '2026-12-25' }]), []);
});
