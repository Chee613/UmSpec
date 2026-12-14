// The only file that talks to SPeCTRUM.
import { UserError, signInRequired } from './errors.js';

export const ORIGIN = 'https://spectrum.um.edu.my';
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_JSON_BYTES = 32 * 1024 * 1024;

// Moodle marks every one of these as a "read" call. Nothing else can be called, so a confused or manipulated assistant
// cannot submit work, post, or mark attendance. Do not add tool_mobile_get_content: the attendance plugin's app page
// marks the student present just by being opened when a session allows automatic marking.
export const READ_FUNCTIONS = Object.freeze([
  'core_webservice_get_site_info',
  'core_course_get_enrolled_courses_by_timeline_classification',
  'core_course_get_contents',
  'core_calendar_get_action_events_by_timesort',
  'core_calendar_get_calendar_monthly_view',
  'core_group_get_course_user_groups',
  'mod_forum_get_forums_by_courses',
  'mod_forum_get_forum_discussions',
  'mod_assign_get_assignments',
  'mod_assign_get_submission_status',
  'gradereport_user_get_grade_items',
  'gradereport_overview_get_course_grades'
]);
const ALLOWED = new Set(READ_FUNCTIONS);

function flatten(value, prefix, out) {
  if (Array.isArray(value)) value.forEach((entry, index) => flatten(entry, `${prefix}[${index}]`, out));
  else if (value && typeof value === 'object') for (const [key, entry] of Object.entries(value)) flatten(entry, prefix ? `${prefix}[${key}]` : key, out);
  else if (value !== undefined && value !== null) out.append(prefix, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
  return out;
}

async function readCapped(response, max, tooLarge) {
  if (Number(response.headers.get('content-length')) > max) { await response.body?.cancel(); throw tooLarge(); }
  const chunks = []; let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export class Spectrum {
  #token; #fetch; #site = null;
  constructor(token, fetcher = globalThis.fetch) { this.#token = token; this.#fetch = fetcher; }

  async #post(path, body, timeout) {
    // The key goes in the body, never in the address, and redirects are refused so it cannot be forwarded elsewhere.
    try {
      return await this.#fetch(ORIGIN + path, { method: 'POST', body, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeout) });
    } catch {
      throw new UserError('SPECTRUM_UNAVAILABLE', 'SPeCTRUM could not be reached. Check the internet connection and try again.');
    }
  }

  #failure(payload) {
    if (payload.errorcode === 'invalidtoken') {
      return signInRequired('Your SPeCTRUM sign-in has expired or was turned off.');
    }
    const message = String(payload.message || payload.error || payload.errorcode || 'unknown error').split(this.#token).join('[key]').slice(0, 200);
    return new UserError('SPECTRUM_REFUSED', 'SPeCTRUM refused the request: ' + message);
  }

  async call(name, args = {}) {
    if (!ALLOWED.has(name)) throw new Error('Blocked: ' + name + ' is not on the read-only list.');
    const body = new URLSearchParams({ wstoken: this.#token, wsfunction: name, moodlewsrestformat: 'json' });
    flatten(args, '', body);
    const response = await this.#post('/webservice/rest/server.php', body, 30000);
    if (!response.ok) throw new UserError('SPECTRUM_UNAVAILABLE', `SPeCTRUM returned an error (${response.status}). Try again later.`);
    const raw = await readCapped(response, MAX_JSON_BYTES, () => new UserError('TOO_LARGE', 'SPeCTRUM sent more data than UmSpec can read.'));
    let data;
    try { data = JSON.parse(raw.toString('utf8')); } catch { throw new UserError('SPECTRUM_UNAVAILABLE', 'SPeCTRUM sent an answer UmSpec could not read. It may be under maintenance.'); }
    if (data && !Array.isArray(data) && (data.exception || data.errorcode)) throw this.#failure(data);
    return data;
  }

  async site() {
    this.#site ??= await this.call('core_webservice_get_site_info');
    return this.#site;
  }
  async userId() { return Number((await this.site()).userid); }

  async file(address) {
    const url = new URL(address);
    if (url.origin !== ORIGIN || !/^\/(?:webservice\/)?pluginfile\.php\//.test(url.pathname)) throw new UserError('NOT_A_FILE', 'That item is not a SPeCTRUM file.');
    const path = url.pathname.replace(/^\/pluginfile\.php\//, '/webservice/pluginfile.php/');
    const response = await this.#post(path, new URLSearchParams({ token: this.#token }), 90000);
    if (!response.ok) throw new UserError('SPECTRUM_UNAVAILABLE', `The file could not be read (${response.status}).`);
    const bytes = await readCapped(response, MAX_FILE_BYTES, () => new UserError('TOO_LARGE', 'That file is larger than 25 MB. Open it in SPeCTRUM instead.'));
    const type = (response.headers.get('content-type') || '').toLowerCase();
    // Moodle reports file errors as JSON with status 200.
    if (type.includes('json') && !/\.(?:json|ipynb)$/i.test(url.pathname)) {
      let payload = null;
      try { payload = JSON.parse(bytes.toString('utf8')); } catch {}
      if (payload?.errorcode || payload?.error) throw this.#failure(payload);
    }
    return { bytes, type };
  }
}
