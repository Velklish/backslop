// Markdown links: one parser for the gates, seed and rewrite, every form below.
import type { CommandContext } from './util.js';
import type { Layout } from './config.js';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { loadProject } from './config.js';
import { msg } from './i18n.js';
import { linkGateFiles } from './mdwalk.js';
import { blankContainedFences, FENCE_OPEN, MARKDOWN_CONTAINER as CONTAINER } from './text.js';
import { CliError, insideRepo, parseCommandArgs, readText, realpathOrNull, showPrefix, statOrNull, toPosix } from './util.js';

type MarkdownLink = { line: number; text?: string; label?: string } & (
  | { form: 'unresolved'; href: null; text: string; label: string }
  | { form: 'reference'; href: string; text: string; label: string }
  | { form: 'image' | 'inline' | 'definition' | 'html' | 'autolink'; href: string }
);
type PositionedLink = MarkdownLink & { at: number; hrefStart?: number; hrefEnd?: number };

type EditHref = (href: string) => string | null;

// A declaration `[label]: path` never interrupts a paragraph: it fits at the start of a file or
// after a blank line, a heading or another declaration. A `^` label is a footnote, not a path.
const REF_DEFINITION = /^ {0,3}\[(?!\^)([^\]\n]+)\]:[ \t]*(?:<([^>\n]*)>|(\S+))/;

// A reference-style label is compared case-insensitively, with one space for any run of whitespace.
const refLabel = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();

// The destination right after `]`: bare (balanced parentheses one level deep, so `foo(1).md`) or in
// angle brackets, with an optional title. The second form is `[text][label]` or `[text][]`.
const INLINE_DEST = /\(\s*(?:<([^>\n]*)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/y;
const REF_USE = /\[([^[\]\n]*)\]/y;
const HTML_LINK = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const AUTOLINK = /<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/gi;

// External addresses and anchors lead out of the tree. A root path (`/docs/…`) is not external: it
// leads into the tree from the repository root, and a missing target breaks it like a relative one.
export const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;

// An inline span closes with exactly as many backticks as opened it and never crosses a line: a
// lone backtick in the text would otherwise blank everything to the end of the file.
const CODE_SPAN = /(`+)(?:(?!\1)[^\n])+\1/g;
const CODE_SPAN_AT = new RegExp(CODE_SPAN.source, 'y');

// A code block is blanked with spaces, so line numbers stay. Line by line: a fence closes with one
// of the same character, not shorter; an unclosed fence runs to the end; list indents exceed three.
export function blankFences(text: string) {
  const lines = text.split('\n');
  let open = null;
  let listContext = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (open === null) {
      const m = line.match(FENCE_OPEN)
        ?? (listContext ? line.match(/^ {4,}(`{3,}(?![^`]*`)|~{3,})/) : null);
      if (m) {
        open = m[1];
        lines[i] = line.replace(/[^\n\r]/g, ' ');
      }
      if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/.test(line)) listContext = true;
      continue;
    }
    const closes = new RegExp(`^[ \\t]*${open[0] === '`' ? '`' : '~'}{${open.length},}[ \\t]*\\r?$`).test(line);
    lines[i] = line.replace(/[^\n\r]/g, ' ');
    if (closes) open = null;
  }
  return lines.join('\n');
}

// Inline code is a code block within a line. Blanked after the fences: no backticks are left inside
// a fence by then.
function blankSpans(text: string) {
  return text.replace(CODE_SPAN, (m) => m.replace(/[^\n]/g, ' '));
}

export function blankCode(text: string) {
  return blankSpans(blankFences(text));
}

// Code and HTML comments blanked, offsets kept. Spans and comments are taken left to right, so a
// backtick inside a comment and `<!--` inside a span are both text; an unclosed comment is text.
function blankProse(text: string) {
  const src = blankContainedFences(text);
  const opener = /`+|<!--/g;
  let out = '';
  let last = 0;
  for (let m = opener.exec(src); m; m = opener.exec(src)) {
    let end = -1;
    if (m[0] === '<!--') {
      const close = src.indexOf('-->', m.index + 4);
      if (close !== -1) end = close + 3;
    } else {
      CODE_SPAN_AT.lastIndex = m.index;
      if (CODE_SPAN_AT.test(src)) end = CODE_SPAN_AT.lastIndex;
    }
    if (end === -1) continue;
    out += src.slice(last, m.index) + src.slice(m.index, end).replace(/[^\n\r]/g, ' ');
    last = end;
    opener.lastIndex = end;
  }
  return out + src.slice(last);
}

// Declarations with their offsets, also behind blockquote markers or a list marker; label and
// target are read from the source line: code in a label is part of the label.
function refEntries(clean: string, text: string) {
  const out = [];
  const lines = clean.split('\n');
  const fenced = blankContainedFences(text).split('\n');
  let canStart = true; // start of file, or a blank line, a heading or a declaration above
  let depth = 0;
  let at = 0;
  let titleUntil = 0;
  for (const [index, line] of lines.entries()) {
    if (at < titleUntil) {
      at += line.length + 1;
      continue;
    }
    const [prefix, item] = line.match(CONTAINER) ?? [''];
    const quotes = prefix.split('>').length - 1;
    const body = line.slice(prefix.length);
    const from = at + prefix.length;
    // A list item or a deeper blockquote opens a block, and with it a paragraph.
    const m: RegExpExecArray | null = canStart || item || quotes > depth ? REF_DEFINITION.exec(body) : null;
    if (m) {
      const raw = REF_DEFINITION.exec(text.slice(from, from + body.length)) ?? m;
      const href = raw[2] ?? raw[3];
      const head = raw[0].match(/^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*/)?.[0].length ?? 0;
      const hrefStart = from + head + (raw[2] === undefined ? 0 : 1);
      const lineEnd = at + line.length - (line.endsWith('\r') ? 1 : 0);
      let sourceEnd = from + raw[0].length;
      let titleEnd;
      const tail = text.slice(from + raw[0].length, lineEnd);
      let titleAt = at;
      let titleIndex = index;
      let title = tail.trimStart();
      if (!title) {
        titleAt += line.length + 1;
        titleIndex += 1;
        const next = text.slice(titleAt, titleAt + (lines[titleIndex]?.length ?? 0));
        title = next.slice(next.match(CONTAINER)?.[0].length).trimStart();
      }
      const close = title[0] === '(' ? ')' : title[0];
      if ((!tail || /^[ \t]/.test(tail)) && ['"', "'", '('].includes(title[0])) {
        titleLines: for (let j = titleIndex; j < lines.length; j += 1) {
          const next = text.slice(titleAt, titleAt + lines[j].length);
          const [nextPrefix, nextItem] = next.match(CONTAINER) ?? [''];
          if (j > index && (nextItem || nextPrefix.split('>').length - 1 !== quotes
            || !fenced[j].slice(nextPrefix.length).trim())) break;
          const body = j === titleIndex ? title : next.slice(nextPrefix.length);
          for (let i = j === titleIndex ? 1 : 0; i < body.length; i += 1) {
            if (body[i] === '\\') i += 1;
            else if (body[i] === close) {
              if (!body.slice(i + 1).trim()) {
                sourceEnd = titleAt + next.length - (next.endsWith('\r') ? 1 : 0);
                titleEnd = sourceEnd;
              }
              break titleLines;
            } else if (close === ')' && body[i] === '(') break titleLines;
          }
          titleAt += lines[j].length + 1;
        }
      }
      out.push({
        label: raw[1], href, start: from, end: from + m[0].length,
        hrefStart, hrefEnd: hrefStart + href.length,
        sourceStart: at, sourceEnd, titleEnd,
      });
      if (titleEnd !== undefined) titleUntil = titleEnd;
    }
    canStart = Boolean(m) || !body.trim() || /^ {0,3}#/.test(body);
    depth = quotes;
    at += line.length + 1;
  }
  return out;
}

// The `]` closing the `[` at `open`, or -1: brackets nest, a backslash escapes the next character,
// and a blank line ends the paragraph a link text may span.
function closingBracket(src: string, open: number) {
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    const c = src[i];
    if (c === '\\') i += 1;
    else if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) return i;
    } else if (c === '\n') {
      let k = i + 1;
      while (src[k] === ' ' || src[k] === '\t' || src[k] === '\r') k += 1;
      if (k >= src.length || src[k] === '\n') return -1;
    }
  }
  return -1;
}

// Every link with href offsets in the source. `linksOf` below keeps the public shape.
function linksWithPositions(text: string) {
  const src = blankProse(text);
  const found: PositionedLink[] = [];
  const defs = new Map<string, string>();
  const starts = [0];
  for (let i = src.indexOf('\n'); i !== -1; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  let scan = src;
  for (const d of refEntries(src, text)) {
    const key = refLabel(d.label);
    if (key && !defs.has(key)) defs.set(key, d.href);
    found.push({
      at: d.start, form: 'definition', href: d.href, line: lineOf(d.start),
      hrefStart: d.hrefStart, hrefEnd: d.hrefEnd,
    });
    const end = d.titleEnd ?? d.end;
    scan = scan.slice(0, d.start) + scan.slice(d.start, end).replace(/[^\r\n]/g, ' ') + scan.slice(end);
  }
  const taken: [number, number][] = [];
  const visit = (from: number, to: number) => {
    for (let i = from; i < to; i += 1) {
      if (scan[i] === '\\') {
        i += 1;
        continue;
      }
      if (scan[i] !== '[') continue;
      const close = closingBracket(scan, i);
      if (close === -1 || close >= to) continue;
      const at = scan[i - 1] === '!' ? i - 1 : i;
      const base = { at, line: lineOf(at), text: text.slice(i + 1, close) };
      let link: PositionedLink | undefined;
      let end = -1;
      INLINE_DEST.lastIndex = close + 1;
      REF_USE.lastIndex = close + 1;
      const inline = scan[close + 1] === '(' ? INLINE_DEST.exec(scan) : null;
      const use = !inline && scan[close + 1] === '[' ? REF_USE.exec(scan) : null;
      if (inline) {
        INLINE_DEST.lastIndex = close + 1;
        const raw = INLINE_DEST.exec(text);
        const positions: { hrefStart?: number; hrefEnd?: number } = {};
        if (raw) {
          const href = raw[1] ?? raw[2];
          const offset = raw[1] === undefined ? (raw[0].match(/^\(\s*/)?.[0].length ?? 0) : raw[0].indexOf('<') + 1;
          positions.hrefStart = close + 1 + offset;
          positions.hrefEnd = positions.hrefStart + href.length;
        }
        link = {
          ...base,
          form: at < i ? 'image' : 'inline',
          href: inline[1] ?? inline[2],
          ...positions,
        };
        end = close + 1 + inline[0].length;
      } else if (use) {
        const written = text.slice(close + 2, close + use[0].length);
        const label = written.trim() ? written : base.text;
        const href = defs.get(refLabel(label));
        if (refLabel(label)) {
          link = href === undefined
            ? { ...base, form: 'unresolved', href: null, label }
            : { ...base, form: 'reference', href, label };
          end = close + 1 + use[0].length;
        }
      } else if (!/[(:]/.test(scan[close + 1] ?? '')) {
        const href = defs.get(refLabel(base.text));
        if (href === undefined) continue;
        link = { ...base, form: 'reference', href, label: base.text };
        end = close + 1;
      }
      if (!link) continue;
      found.push(link);
      taken.push([at, end]);
      // A link's text may hold an image: a badge is two links, the image and the outer destination.
      visit(i + 1, close);
      i = end - 1;
    }
  };
  visit(0, scan.length);
  const free = (at: number) => !taken.some(([a, b]) => at >= a && at < b);
  for (const m of scan.matchAll(HTML_LINK)) {
    if (free(m.index)) {
      const href = m[1] ?? m[2];
      const value = m[0].match(/\shref\s*=\s*(?:"|')/i);
      if (!value) continue;
      const hrefStart = m.index + (value.index ?? 0) + value[0].length;
      found.push({
        at: m.index, form: 'html', href, hrefStart,
        hrefEnd: hrefStart + href.length, line: lineOf(m.index),
      });
    }
  }
  for (const m of scan.matchAll(AUTOLINK)) {
    if (free(m.index)) found.push({ at: m.index, form: 'autolink', href: m[1], line: lineOf(m.index) });
  }
  return found.sort((a, b) => a.at - b.at).map(({ at, ...link }) => link);
}

// Every link of a Markdown text in document order, as `{ form, href, line, text?, label? }`. Forms:
// inline, image, reference, unresolved (no declaration; href null), definition, html, autolink.
export function linksOf(text: string) {
  return linksWithPositions(text).map(({ hrefStart, hrefEnd, ...link }) => link);
}

// Declaration source for references on one line, using the parser's first-definition resolution.
// When directories are supplied, only the definition destination is rebased; the title stays raw.
export function referenceDeclarationsOnLine(text: string, line: number, fromDir?: string, toDir?: string, fromFile?: string) {
  const declarations = new Map<string, string>();
  for (const entry of refEntries(blankProse(text), text)) {
    const key = refLabel(entry.label);
    if (!key || declarations.has(key)) continue;
    const head = text.slice(entry.sourceStart, entry.end);
    const rebased = fromDir === undefined || toDir === undefined ? head : fromFile === undefined
      ? rewriteMovedLinks(head, fromDir, toDir) : rewriteInheritedLinks(head, fromFile, toDir);
    declarations.set(key, rebased + text.slice(entry.end, entry.sourceEnd));
  }
  const needed = new Set(linksWithPositions(text)
    .filter((link) => link.form === 'reference').filter((link) => link.line === line)
    .map((link) => refLabel(link.label)));
  return [...needed].map((key) => declarations.get(key));
}

// Local links of a text as `{ href, line }`: no external address or bare anchor, a use of a
// declaration counted as its target. A root path (`/…`) stays: it starts at the repository root.
export function localLinks(text: string) {
  return linksOf(text).filter((l) => l.href !== null).filter((l) => l.href && l.form !== 'reference' && !EXTERNAL.test(l.href))
    .map(({ href, line }) => ({ href, line }));
}

export function relativeLinks(text: string) {
  return localLinks(text).map((l) => l.href);
}

export function usedRelativeLinks(text: string) {
  return linksOf(text).filter((l) => l.href !== null).filter((l) => l.href && l.form !== 'definition'
    && !EXTERNAL.test(l.href)).map((l) => l.href);
}

// --- anchors ---------------------------------------------------------------------------------

// Local heading slug: trim, lowercase, keep Unicode letters/marks/numbers, spaces, `-` and `_`.
// Each ASCII space becomes a hyphen; see docs/reference/03-lint.md#heading-anchor-contract.
export function slugOf(heading: string) {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replace(/ /g, '-');
}

// Unique slugs in document order: a repeated heading takes `-1`, then `-2`, as GitHub does.
export function uniqueSlugs(bases: string[]) {
  const seen = Object.create(null);
  return bases.map((base) => {
    let slug = base;
    while (Object.hasOwn(seen, slug)) {
      seen[base] += 1;
      slug = `${base}-${seen[base]}`;
    }
    seen[slug] = 0;
    return slug;
  });
}

// Supported named entities decode to characters the slug drops. A letter entity such
// as `&eacute;` is not here: it would have to give its letter, and the full table is not vendored.
const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009',
  iexcl: '\u00a1', cent: '\u00a2', pound: '\u00a3', curren: '\u00a4', yen: '\u00a5', brvbar: '\u00a6', sect: '\u00a7',
  uml: '\u00a8', copy: '\u00a9', laquo: '\u00ab', not: '\u00ac', reg: '\u00ae', macr: '\u00af', deg: '\u00b0',
  plusmn: '\u00b1', acute: '\u00b4', para: '\u00b6', middot: '\u00b7', cedil: '\u00b8', raquo: '\u00bb',
  iquest: '\u00bf', times: '\u00d7', divide: '\u00f7', ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018',
  rsquo: '\u2019', sbquo: '\u201a', ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e', dagger: '\u2020',
  bull: '\u2022', hellip: '\u2026', permil: '\u2030', prime: '\u2032', lsaquo: '\u2039', rsaquo: '\u203a',
  euro: '\u20ac', trade: '\u2122', larr: '\u2190', uarr: '\u2191', rarr: '\u2192', darr: '\u2193', harr: '\u2194',
};

// Heading prose as rendered: a link, image or autolink as its text, a tag dropped, `_` emphasis
// unwrapped (not an escaped or intraword `_`), the ENTITIES and numeric ones decoded.
function renderedProse(s: string) {
  let text = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(AUTOLINK, '$1').replace(/<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>/g, '');
  for (let prev = ''; prev !== text;) {
    prev = text;
    text = text.replace(/(^|[^\p{L}\p{N}\\])(_+)(?=\S)(.*?[^\s\\])\2(?![\p{L}\p{N}])/u, '$1$3');
  }
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, dec, hex, name) => {
    const code = dec || hex ? parseInt(dec ?? hex, dec ? 10 : 16) : 0;
    if (code > 0 && code <= 0x10ffff) return String.fromCodePoint(code);
    return name && Object.hasOwn(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : m;
  });
}

// The visible text of heading source; a code span keeps its content.
function headingText(body: string) {
  let out = '';
  let last = 0;
  for (const m of body.matchAll(/(`+)(.+?)\1(?!`)/g)) {
    out += renderedProse(body.slice(last, m.index)) + m[2];
    last = m.index + m[0].length;
  }
  return out + renderedProse(body.slice(last));
}

const ATX = /^ {0,3}#{1,6}(?:[ \t]|\r?$)/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*\r?$/;
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*\r?$/;

// Anchors a Markdown text exposes: slugs of ATX and setext headings, also in a blockquote or a list
// item, with duplicate suffixes, `id="…"` and `<a name="…">`; code and HTML comments hold none.
export function anchorsOf(text: string) {
  const clean = blankProse(text);
  const raw = text.split('\n');
  const bases: string[] = [];
  let para: string[] = [];
  let itemIndent = 0;
  clean.split('\n').forEach((line, i) => {
    const [prefix, item] = line.match(CONTAINER) ?? [''];
    const body = line.slice(prefix.length);
    const source = raw[i].slice(prefix.length).replace(/\r$/, '');
    if (ATX.test(body)) {
      bases.push(slugOf(headingText(source.replace(/^ {0,3}#{1,6}/, '').replace(/[ \t]+#+[ \t]*$/, ''))));
      para = [];
    } else if (para.length && !item && SETEXT.test(body) && body.search(/\S/) >= itemIndent) {
      // A setext underline closes the paragraph above it, inside a list item only when indented
      // to the item's text; the paragraph lines join with a space.
      bases.push(slugOf(headingText(para.join(' '))));
      para = [];
    } else if (!body.trim() || BREAK.test(body)) {
      para = [];
    } else {
      if (!para.length) itemIndent = item ? item.length : 0;
      para.push(source.trim());
    }
  });
  const anchors = new Set(uniqueSlugs(bases));
  const tags = [...clean.matchAll(/<[^>]*>/g)];
  for (const tag of tags) {
    const id = tag[0].match(/\sid\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (id) anchors.add(id[1] ?? id[2]);
  }
  for (const tag of tags) {
    const name = tag[0].match(/\sname\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (/^<a\b/i.test(tag[0]) && name) anchors.add(name[1] ?? name[2]);
  }
  return anchors;
}

// A fragment matches when, URL-decoded, it names an anchor as written or lowercased.
export function hasAnchor(anchors: Set<string>, fragment: string) {
  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    // A malformed escape is compared as written.
  }
  return anchors.has(decoded) || anchors.has(decoded.toLowerCase());
}

// A fragment the renderer resolves with no heading or id behind it: `#top`, the top of any page,
// and a source-view line `#L12` or `#L12-L20` after `?plain=1`.
function renderedFragment(fragment: string, query: string) {
  let decoded = fragment;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    return false;
  }
  if (decoded.toLowerCase() === 'top') return true;
  return /^\?(?:.*&)?plain=1(?:&|$)/.test(query) && /^L\d+(?:-L\d+)?$/.test(decoded);
}

export function checkCodeLineAnchor(text: string, fragment: string) {
  const lineCount = text.length === 0 ? 0 : text.replace(/\r?\n$/, '').split(/\r?\n/).length;
  let decoded;
  try {
    decoded = decodeURIComponent(fragment);
  } catch {
    return { valid: false, reason: 'malformed fragment', lineCount };
  }
  if (decoded.startsWith('#')) decoded = decoded.slice(1);
  const match = decoded.match(/^L(\d+)(?:-L(\d+))?$/i);
  if (!match) return { valid: false, reason: 'invalid line anchor', lineCount };
  const start = Number(match[1]);
  const end = Number(match[2] ?? match[1]);
  if (start < 1 || end < 1) return { valid: false, reason: 'line must be positive', lineCount };
  if (end < start) return { valid: false, reason: 'reversed range', lineCount };
  if (start > lineCount || end > lineCount) return { valid: false, reason: 'line past EOF', lineCount };
  return { valid: true };
}

// Anchors of a file by absolute path, each file read once: a regular file inside the project, the
// real path counted; null for anything else, whose anchors are not checked.
export function anchorReader(root: string) {
  const base = realpathOrNull(root);
  const cache = new Map<string, Set<string> | null>();
  return (abs: string) => {
    if (!cache.has(abs)) {
      const real = realpathOrNull(abs);
      const rel = real && base ? path.relative(base, real) : '..';
      const inside = rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
      cache.set(abs, real && inside && statOrNull(real)?.isFile() ? anchorsOf(readText(real)) : null);
    }
    return cache.get(abs) ?? null;
  };
}

// --- the link rule -----------------------------------------------------------------------------

// An href is its target and the rest — `?query` and `#anchor` — cut at the first `#` or `?`.
export function splitHref(href: string) {
  const cut = href.search(/[#?]/);
  return cut === -1 ? { target: href, rest: '' } : { target: href.slice(0, cut), rest: href.slice(cut) };
}

// The project directory under the repository toplevel (`pkg/a/`), '' outside a repository: a root
// link `/…` starts at the toplevel, as GitHub and GitLab render it. Memoized: git is asked once.
export function repoPrefix(root: string, lang = 'ru') {
  let prefix = '';
  if (insideRepo(root, lang)) prefix = showPrefix(root, lang);
  return prefix;
}

// A root link `/…` as a posix path from the project root, given the project's `repoPrefix`.
function rootedRel(target: string, prefix: string) {
  return prefix ? path.posix.relative(`/${prefix}`, path.posix.normalize(target)) : path.posix.normalize(target.slice(1));
}

// The one href rule of gates 1, 8, 13, 15 and seed: a decoded posix path from the project root, `/`
// from the repository root, anything else from `fromDir`; null when a `%`-escape is malformed.
export function normalizeHrefTarget(fromDir: string, target: string, prefix = '') {
  let decoded;
  try {
    decoded = decodeURIComponent(target);
  } catch {
    return null;
  }
  return decoded.startsWith('/') ? rootedRel(decoded, prefix) : path.posix.normalize(path.posix.join(fromDir, decoded));
}

// Gate 1 over one file: its problems in document order and the counts it read. `anchorsAt` is an
// `anchorReader`; `skipAnchors(rel)` leaves a target's anchors to another gate.
export function checkLinks(file: string, root: string, prefix = '', anchorsAt = anchorReader(root), skipAnchors: (rel: string) => boolean = () => false) {
  const fromDir = toPosix(path.relative(root, path.dirname(file)));
  const listings = new Map<string, string[]>();
  const counts = { links: 0, local: 0, anchors: 0 };
  const problems = [];
  for (const link of linksOf(readText(file))) {
    const { line } = link;
    counts.links += 1;
    if (link.form === 'unresolved') {
      problems.push({ kind: 'label', line, text: link.text, label: link.label });
      continue;
    }
    const { href } = link;
    // A use of a declaration is checked once, at the declaration.
    if (link.form === 'reference' || (EXTERNAL.test(href) && !href.startsWith('#'))) continue;
    counts.local += 1;
    const { target, rest } = splitHref(href);
    const hash = rest.indexOf('#');
    let abs: string | null = file;
    let rel = null;
    if (target) {
      rel = normalizeHrefTarget(fromDir, target, prefix);
      const mismatch = rel === null ? null : caseMismatch(root, rel, listings);
      if (mismatch !== null) {
        problems.push({ kind: mismatch.kind, line, href, real: mismatch.real });
        continue;
      }
      abs = rel === null ? null : path.join(root, rel);
      if (rel === null || abs === null || !existsSync(abs)) {
        problems.push({ kind: 'missing', line, href });
        continue;
      }
      if (!/\.md$/i.test(rel)) continue;
    }
    if (hash === -1 || hash === rest.length - 1 || (rel !== null && skipAnchors(rel))) continue;
    const fragment = rest.slice(hash + 1);
    if (renderedFragment(fragment, rest.slice(0, hash))) continue;
    const anchors = anchorsAt(abs);
    if (anchors === null) continue;
    counts.anchors += 1;
    if (!hasAnchor(anchors, fragment)) problems.push({ kind: 'anchor', line, href, fragment, target: rel });
  }
  return { counts, problems };
}

// Linux CI and web renderers resolve byte-exact, so each component is matched against its parent's
// listing: the real path with `case` or `normalization` (Unicode form only) as the kind, else null.
function caseMismatch(base: string, rel: string, listings: Map<string, ReturnType<typeof listing>>) {
  const real = [];
  let dir = base;
  let kind = null;
  for (const part of rel.split('/').filter((p) => p && p !== '.')) {
    if (part === '..') {
      real.push(part);
      dir = path.dirname(dir);
      continue;
    }
    if (!listings.has(dir)) listings.set(dir, listing(dir));
    const names = listings.get(dir) ?? [];
    const nfc = part.normalize('NFC');
    const name = names.includes(part) ? part
      : names.find((n) => n.normalize('NFC') === nfc) ?? names.find((n) => n.normalize('NFC').toLowerCase() === nfc.toLowerCase());
    if (name === undefined) return null;
    if (name !== part) kind = kind === 'case' || name.normalize('NFC') !== nfc ? 'case' : 'normalization';
    real.push(name);
    dir = path.join(dir, name);
  }
  return kind === null ? null : { kind, real: real.join('/') };
}

function listing(dir: string) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function resolveTarget(file: string, target: string, root: string, prefix: string) {
  const rel = normalizeHrefTarget(toPosix(path.relative(root, path.dirname(file))), target, prefix);
  return rel === null ? null : path.join(root, rel);
}

// Links to an existing directory as `{ text, href, line }`: every form with a link text. The text
// is read from the source, so `` [`BS-5`](…) `` keeps its number.
export function directoryLinks(file: string, root: string, prefix = '') {
  const out = [];
  for (const { text, href, line } of linksOf(readText(file))) {
    if (text === undefined || !href || EXTERNAL.test(href)) continue;
    const { target } = splitHref(href);
    if (!target) continue;
    const resolved = resolveTarget(file, target, root, prefix);
    if (resolved !== null && existsSync(resolved) && statSync(resolved).isDirectory()) out.push({ text, href, line });
  }
  return out;
}

// --- rewrite on move ---------------------------------------------------------------

// Walks the targets: `fn` gets the whole target with its anchor (a fold changes it with the path)
// and returns a new one or null. Positions come from `linksWithPositions`, the parser of gate 1.
function mapHrefs(text: string, fn: EditHref, includePathless = false) {
  const edits: [number, number, string][] = [];
  for (const link of linksWithPositions(text)) {
    const { hrefStart, hrefEnd } = link;
    if (hrefStart === undefined || hrefEnd === undefined || link.form === 'reference') continue;
    const href = text.slice(hrefStart, hrefEnd);
    if ((!href && !includePathless) || (EXTERNAL.test(href) && !(includePathless && href.startsWith('#')))) continue;
    const next = fn(href);
    if (next !== null) edits.push([hrefStart, hrefEnd, next]);
  }
  if (!edits.length) return text;
  let out = '';
  let last = 0;
  for (const [start, end, next] of edits.sort((a, b) => a[0] - b[0])) {
    out += text.slice(last, start) + next;
    last = end;
  }
  return out + text.slice(last);
}

// Walks the links of a text: `fn` gets the path without the anchor and returns a new path, or null
// when nothing changes; the anchor and the query stay as they were.
export function mapLinks(text: string, fn: EditHref) {
  return mapHrefs(text, (href) => {
    // A root path does not depend on the file's directory: a moved file's links leave it alone.
    if (href.startsWith('/')) return null;
    const { target, rest } = splitHref(href);
    const next = fn(target);
    return next === null ? null : `${next}${rest}`;
  });
}

// Neighbours' links to a FOLDED file: `resolve(path, href)` gets the path from the root without a
// trailing slash and the href as written; returns `{ path, anchor }` of a journal line or null.
export function rewriteFoldedLinks(text: string, fileDir: string, resolve: (target: string, href: string) => { path: string; anchor: string } | null, prefix = '') {
  return mapHrefs(text, (href) => {
    const { target } = splitHref(href);
    if (!target) return null;
    const abs = normalizeHrefTarget(fileDir, target, prefix);
    // A malformed `%` escape is never rewritten; its raw path reaches `resolve` for the report.
    const hit = resolve((abs ?? rawHrefTarget(fileDir, target, prefix)).replace(/\/+$/, ''), href);
    if (!hit || abs === null) return null;
    const next = target.startsWith('/') ? `/${prefix}${hit.path}` : path.posix.relative(fileDir, hit.path);
    return `${respell(target, next)}#${hit.anchor}`;
  });
}

// A relative target resolved from `fromDir`, passed through `map`, made relative to `toDir`;
// null when it reads the same. Shared with the Cursor adapter, which maps to its own layout.
export function rebaseTarget(target: string, fromDir: string, toDir: string, map: (path: string) => string = (p) => p) {
  const next = path.posix.relative(toDir, map(path.posix.normalize(path.posix.join(fromDir, target))));
  return next === target ? null : next;
}

// The path of an href as written, not decoded: `%25` decodes back to `%`.
function rawHrefTarget(fromDir: string, target: string, prefix: string) {
  return target.startsWith('/') ? rootedRel(target, prefix) : path.posix.normalize(path.posix.join(fromDir, target));
}

// A rewritten path is percent-encoded when the href it replaces was.
function respell(target: string, next: string) {
  const encoded = decodeURIComponent(target) === target ? next : encodeURI(next);
  return encoded.replace(/#/g, '%23').replace(/\?/g, '%3F')
    .replace(/\(/g, target.includes('%28') ? '%28' : '(')
    .replace(/\)/g, target.includes('%29') ? '%29' : ')');
}

// Links of a MOVED file: the target resolves from the old directory and is rebased to the new one.
// Directories are posix paths from the repository root: a markdown separator is always `/`.
export function rewriteMovedLinks(text: string, fromDir: string, toDir: string) {
  return mapLinks(text, (target) => {
    let decoded;
    try {
      decoded = decodeURIComponent(target);
    } catch {
      // A malformed `%` escape is never decoded: the link is rebased as written.
      return rebaseTarget(target, fromDir, toDir);
    }
    const next = rebaseTarget(decoded, fromDir, toDir);
    return next === null ? null : respell(target, next);
  });
}

// Copied pathless links keep the source file; ordinary moves use their existing rebasing rules.
export function rewriteInheritedLinks(text: string, fromFile: string, toDir: string) {
  const parent = encodeURI(path.posix.basename(fromFile)).replace(/#/g, '%23').replace(/\?/g, '%3F');
  const qualified = mapHrefs(text, (href) => splitHref(href).target ? null : `${parent}${href}`, true);
  return rewriteMovedLinks(qualified, path.posix.dirname(fromFile), toDir);
}

// Neighbours' links to the moved file: only a link whose target is the moved file itself changes;
// a root link stays a root link.
export function rewriteIncomingLinks(text: string, fileDir: string, oldPath: string, newPath: string, prefix = '') {
  return mapHrefs(text, (href) => {
    const { target, rest } = splitHref(href);
    if (!target || normalizeHrefTarget(fileDir, target, prefix) !== oldPath) return null;
    const next = target.startsWith('/') ? `/${prefix}${newPath}` : path.posix.relative(fileDir, newPath);
    return `${respell(target, next)}${rest}`;
  });
}

// `links --external`: the http(s) addresses of the gate 1 file set, requested one at a time and
// classified by the answer. The network never reaches `lint` or `gates` (02-cli.md).
const TIMEOUT_MS = 20000;
const USER_AGENT = 'backslop-links';
const HTTP_URL = /^https?:\/\//i;

// ok: 2xx and 3xx; unverified: the server did not decide (auth, rate limit, 408, 5xx); else dead.
export function classifyStatus(status: number) {
  if (status >= 200 && status < 400) return 'ok';
  if ([401, 403, 408, 429].includes(status) || (status >= 500 && status <= 599)) return 'unverified';
  return 'dead';
}

// Distinct http(s) addresses in document order; the fragment is not part of the address.
export function externalUrls(root: string, dirs: Layout) {
  const urls = new Set<string>();
  for (const [, abs] of linkGateFiles(root, dirs)) {
    for (const { href } of linksOf(readText(abs))) {
      if (href && HTTP_URL.test(href)) urls.add(href.replace(/#.*$/, ''));
    }
  }
  return [...urls];
}

async function check(url: string) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'user-agent': USER_AGENT },
    });
    await res.body?.cancel();
    return { url, class: classifyStatus(res.status), status: res.status, error: null };
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    const cause = e.cause;
    const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
    return { url, class: 'unverified', status: null, error: code ?? e.name };
  }
}

export async function run(argv: string[], { cwd, lang, stdout = process.stdout, stderr: _stderr = process.stderr }: CommandContext) {
  const { values } = parseCommandArgs(argv, {
    external: { type: 'boolean' },
    json: { type: 'boolean' },
  }, { positionals: 0, lang });
  const { root, cfg, dirs } = loadProject(cwd);
  if (values.external !== true) {
    throw new CliError(msg(cfg.lang,
      'links needs --external: local links are checked by {cli} lint', { cli: cfg.cli }));
  }
  const asJson = values.json === true;
  const results: Awaited<ReturnType<typeof check>>[] = [];
  for (const url of externalUrls(root, dirs)) {
    const row = await check(url);
    results.push(row);
     if (!asJson) stdout.write(`${row.class} ${row.status ?? row.error} ${row.url}\n`);
  }
  const count = (kind: string) => results.filter((r) => r.class === kind).length;
  const dead = count('dead');
  const unverified = count('unverified');
  if (asJson) {
    stdout.write(`${JSON.stringify({ total: results.length, ok: count('ok'), dead, unverified, results })}\n`);
  } else {
    stdout.write(`${msg(cfg.lang, 'links: {urls} urls, {dead} dead, {unverified} unverified',
      { urls: results.length, dead, unverified })}`);
    stdout.write('\n');
  }
  if (dead) return 1;
  return unverified ? 2 : 0;
}
