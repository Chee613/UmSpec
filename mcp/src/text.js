// Turns SPeCTRUM pages and course files into plain text.
import { unzipSync } from 'fflate';
import { extractText } from 'unpdf';
import { UserError } from './errors.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', middot: '·', times: '×', deg: '°', rarr: '→', larr: '←', le: '≤', ge: '≥', ne: '≠' };
export const decodeEntities = text => String(text).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  try { return String.fromCodePoint(code); } catch { return ''; }
});
export const tidy = text => String(text).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function htmlToText(html, safeUrl = () => null) {
  return tidy(decodeEntities(String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/\s+/g, ' ')
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, a, b, label) => {
      const url = safeUrl(decodeEntities(a ?? b)), text = decodeEntities(label.replace(/<[^>]*>/g, '')).trim();
      return url && (!text || !url.startsWith(text)) ? `${label} (${url.replace(/&/g, '&amp;')})` : label;
    })
    .replace(/<li\b[^>]*>/gi, '\n- ').replace(/<br\s*\/?>|<\/(?:p|div|h[1-6]|tr|ul|ol|table|blockquote|section)\s*>/gi, '\n').replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<[^>]*>/g, '')));
}

// Office files are zips. Only the parts needed are opened, and a file that would unpack to a huge size is refused.
function unzip(bytes, wanted) {
  let total = 0;
  try {
    const files = unzipSync(new Uint8Array(bytes), { filter(entry) {
      if (!wanted.test(entry.name)) return false;
      total += entry.originalSize;
      if (total > 60 * 1024 * 1024) throw new UserError('TOO_LARGE', 'That file is too large to read.');
      return true;
    } });
    return Object.fromEntries(Object.entries(files).map(([name, data]) => [name, new TextDecoder().decode(data)]));
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('UNREADABLE', 'That file is damaged or password-protected, so it could not be read.');
  }
}
const paragraphs = (xml, p, t) => [...xml.matchAll(new RegExp(`<${p}(?:\\s[^>]*)?>([\\s\\S]*?)</${p}>`, 'g'))]
  .map(([, inner]) => [...inner.matchAll(new RegExp(`<${t}(?:\\s[^>]*)?>([^<]*)</${t}>|<(?:w:tab|w:br|a:br)\\b[^>]*/>`, 'g'))].map(m => m[1] ?? ' ').join(''))
  .map(line => decodeEntities(line).trim()).filter(Boolean).join('\n');

function pptx(bytes) {
  const files = unzip(bytes, /^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml)$/);
  const targets = new Map([...(files['ppt/_rels/presentation.xml.rels'] || '').matchAll(/<Relationship\b[^>]*>/g)]
    .map(([tag]) => [tag.match(/\bId="([^"]+)"/)?.[1], 'ppt/' + (tag.match(/\bTarget="([^"]+)"/)?.[1] || '').replace(/^\/?(?:ppt\/)?/, '')]));
  // Slides are listed in showing order; file numbers alone can be out of order after editing.
  let names = [...(files['ppt/presentation.xml'] || '').matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)].map(m => targets.get(m[1])).filter(name => files[name]);
  if (!names.length) names = Object.keys(files).filter(name => name.includes('/slides/slide')).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  return names.map((name, index) => `[Slide ${index + 1}]\n${paragraphs(files[name], 'a:p', 'a:t')}`).join('\n\n');
}

async function pdf(bytes) {
  let result;
  try { result = await extractText(new Uint8Array(bytes), { mergePages: false }); } catch { throw new UserError('UNREADABLE', 'That PDF is damaged or password-protected, so it could not be read.'); }
  if (!result.text.some(text => text.trim())) throw new UserError('NO_TEXT', 'That PDF has no readable text. It is probably a scan.');
  return result.text.map((text, index) => `[Page ${index + 1}]\n${text}`).join('\n\n');
}

const PLAIN = /\.(?:txt|md|csv|tsv|json|xml|ya?ml|py|java|c|h|cpp|hpp|cs|js|ts|sql|r|m|kt|dart|php|sh|css|ipynb|tex|rmd)$/i;
export const isReadable = name => PLAIN.test(name) || /\.(?:pdf|pptx|docx|html?)$/i.test(name);
export async function fileToText(name, bytes) {
  if (/\.pdf$/i.test(name)) return tidy(await pdf(bytes));
  if (/\.pptx$/i.test(name)) return tidy(pptx(bytes));
  if (/\.docx$/i.test(name)) return tidy(paragraphs(unzip(bytes, /^word\/document\.xml$/)['word/document.xml'] || '', 'w:p', 'w:t'));
  if (/\.html?$/i.test(name)) return htmlToText(new TextDecoder().decode(bytes));
  if (PLAIN.test(name)) return new TextDecoder().decode(bytes).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim();
  throw new UserError('UNSUPPORTED', `UmSpec cannot read this type of file (${name}). It reads PDF, PowerPoint (.pptx), Word (.docx), web pages, text and code.`);
}
