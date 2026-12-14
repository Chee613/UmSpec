// Sign-in uses SPeCTRUM's own Moodle app page. The student signs in with UM on SPeCTRUM itself, then hands over the
// link that page shows. UmSpec never sees the UM password, and the link never passes through the AI assistant.
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { UserError } from './errors.js';
import { ORIGIN, Spectrum } from './spectrum.js';

const LIFETIME = 15 * 60 * 1000;

export function newSignIn() {
  const passport = randomBytes(16).toString('hex');
  return { passport, url: ORIGIN + '/admin/tool/mobile/launch.php?' + new URLSearchParams({ service: 'moodle_mobile_app', passport, urlscheme: 'moodlemobile', confirmed: '1' }) };
}

// The link holds base64("md5(site + passport):::key[:::private key]"). The first part proves it answers this sign-in.
export function keyFromLink(link, passport) {
  const encoded = String(link || '').trim().match(/^[a-z][a-z0-9+.-]*:\/\/token=([A-Za-z0-9+/=_%-]+)\/?$/i)?.[1];
  if (!encoded) throw new UserError('BAD_LINK', 'That is not the sign-in link. On the SPeCTRUM page, right-click the "app" link, choose Copy link address, and paste it here.');
  let text = encoded;
  try { text = decodeURIComponent(encoded); } catch {}
  const [signature = '', key = ''] = Buffer.from(text, 'base64').toString('utf8').split(':::');
  const expected = Buffer.from(createHash('md5').update(ORIGIN + passport).digest('hex'));
  const actual = Buffer.from(signature.toLowerCase());
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new UserError('OLD_LINK', 'That link is from an earlier sign-in. Open SPeCTRUM from this page again and copy the new link.');
  if (!/^[A-Za-z0-9]{16,128}$/.test(key)) throw new UserError('BAD_LINK', 'The link did not contain a usable key. Copy the whole link and try again.');
  return key;
}

export async function finishSignIn(link, passport, { fetcher, save }) {
  const key = keyFromLink(link, passport);
  const site = await new Spectrum(key, fetcher).site();
  await save(key);
  return { name: String(site.fullname || '').slice(0, 120) };
}

export function openBrowser(url) {
  if (process.env.UMSPEC_NO_BROWSER) return false;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  const [command, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['/usr/bin/open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch { return false; }
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const page = body => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UmSpec sign-in</title>
<style>:root{color-scheme:light dark}body{font:17px/1.55 system-ui,sans-serif;max-width:36rem;margin:12vh auto 4rem;padding:0 1.25rem}h1{font-size:1.6rem;line-height:1.2;margin:0 0 .5rem}
ol{padding-left:1.3rem}li{margin:1.1rem 0}a.button,button{display:inline-block;font:inherit;font-weight:600;padding:.6rem 1.1rem;border:0;border-radius:8px;background:#1d4ed8;color:#fff;text-decoration:none;cursor:pointer}
a.button:hover,button:hover{background:#1e40af}:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}input{font:inherit;width:100%;box-sizing:border-box;padding:.6rem;margin:.4rem 0 .7rem;border:1px solid #8886;border-radius:8px}
.error{border-left:4px solid #dc2626;padding:.4rem .9rem;background:#dc262618}.note{font-size:.92rem;opacity:.8}</style><main>${body}</main></html>`;
const form = (state, error = '') => page(`<h1>Connect UmSpec to SPeCTRUM</h1><p>UmSpec can read your courses. It cannot submit work, post, or mark attendance.</p>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<ol><li><a class="button" href="${escapeHtml(state.url)}" target="_blank" rel="noopener noreferrer">Open SPeCTRUM</a><br>Sign in with your UM account. If your browser asks to open the Moodle app, choose Cancel.</li>
<li>On the page that appears, right-click the link that says <b>click here if the app does not open</b> and choose <b>Copy link address</b>. It starts with <code>moodlemobile://</code>.</li>
<li><form method="post"><label for="link">Paste the link here</label><input id="link" name="link" type="text" style="-webkit-text-security:disc" autocomplete="off" spellcheck="false" required autofocus><button>Connect</button></form></li></ol>
<p class="note">Treat the link like a password. Do not send it to anyone or paste it into a chat.</p>`);
const done = (name, where) => page(`<h1>Connected</h1><p>UmSpec is signed in${name ? ' as <b>' + escapeHtml(name) + '</b>' : ''}. You can close this tab and go back to your assistant.</p><p class="note">Your key is saved ${escapeHtml(where)}.</p>`);

// A short-lived page on this computer only. Its address contains a random part, and the Host and Origin checks stop other
// websites from reaching it through the browser.
export async function startSignInPage({ fetcher, save, where, onDone = () => {} }) {
  let state = newSignIn();
  const path = '/' + randomBytes(16).toString('hex');
  let origin = '';
  const server = http.createServer(async (request, response) => {
    const send = (status, html) => {
      response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", Connection: 'close' });
      response.end(html);
    };
    try {
      if ('http://' + request.headers.host !== origin || request.url !== path) return send(404, page('<h1>Not found</h1>'));
      if (request.method === 'GET') return send(200, form(state));
      if (request.method !== 'POST' || request.headers.origin !== origin) return send(403, page('<h1>Not allowed</h1>'));
      let body = '';
      for await (const chunk of request) { body += chunk; if (body.length > 8192) return send(413, page('<h1>Too long</h1>')); }
      try {
        const result = await finishSignIn(new URLSearchParams(body).get('link'), state.passport, { fetcher, save });
        send(200, done(result.name, where));
        onDone(result);
        close();
      } catch (error) {
        send(400, form(state, error instanceof UserError ? error.message : 'UmSpec could not save the sign-in on this computer. Please try again.'));
      }
    } catch { if (!response.headersSent) send(500, page('<h1>Something went wrong</h1>')); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const close = () => { clearTimeout(timer); server.close(); };
  const timer = setTimeout(() => server.close(), LIFETIME);
  timer.unref();
  return { url: origin + path, close, isOpen: () => server.listening };
}
