import type { Project } from './config.js';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { blankFences } from './links.js';
import { livingDocEntries } from './mdwalk.js';
import { realpathOrNull, statOrNull } from './util.js';
import { msg } from './i18n.js';

const TERMS = /^##\s+(?:Terms|\u0422\u0435\u0440\u043c\u0438\u043d\u044b)\s*$/imu;
const RETIRED = /^##\s+(?:Retired terms|\u0423\u0431\u0440\u0430\u043d\u043d\u044b\u0435 \u0441\u043b\u043e\u0432\u0430)\s*$/imu;
const HEADING = /^##\s+/m;
const tableCells = (line: string) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
const separator = (line: string) => /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
const lines = (text: string) => text.replace(/\r\n/g, '\n').split('\n');

function tableAfter(text: string, heading: RegExp) {
  const start = text.search(heading);
  if (start < 0) return null;
  const body = text.slice(start + text.slice(start).indexOf('\n') + 1);
  const end = body.search(HEADING);
  const rows = lines(end < 0 ? body : body.slice(0, end));
  const header = rows.findIndex((line) => line.trim().startsWith('|'));
  if (header < 0) return { headers: [], rows: [] };
  return { headers: tableCells(rows[header]), rows: rows.slice(header + 1).filter((line) => line.trim().startsWith('|') && !separator(line)).map(tableCells) };
}

function inside(root: string, file: string) {
  const base = realpathOrNull(root);
  const real = realpathOrNull(file);
  if (!base || !real) return false;
  const rel = path.relative(base, real);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function evidenceLinks(evidence: string) {
  const out: { value: string; index: number; markdown: boolean }[] = [];
  const masked = evidence.replace(/\[[^\]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)/g, (full: string, href: string, offset: number) => {
    out.push({ value: href, index: offset, markdown: true });
    return ' '.repeat(full.length);
  });
  for (const match of masked.matchAll(/(?<![\w/.-])(?:\.?\.?\/)?(?:[\w.-]+\/)*[\w.-]+\.(?:js|mjs|ts|tsx|cjs|json|md)(?::\d+(?:-\d+)?)?(?![\w/.-])/gi)) out.push({ value: match[0], index: match.index, markdown: false });
  out.sort((a, b) => a.index - b.index);
  const seen = new Map<string, typeof out[number]>();
  for (const { value, index, markdown } of out) {
    const clean = value.replace(/[?#].*$/, '').replace(/:\d+(?:-\d+)?$/, '');
    if (!seen.has(clean)) seen.set(clean, { value: clean, index, markdown });
  }
  return [...seen.values()];
}

function checkEvidence(root: string, file: string, evidence: string, lang: string, err: (file: string, message: string) => void) {
  if (!evidence || /^\s*(?:\[?\?\]?|—|-)\s*$/.test(evidence)) return;
  const paths = evidenceLinks(evidence);
  const identifiers = [...evidence.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1].trim())
    .filter((span) => span && !paths.some(({ value }) => value === span.replace(/:\d+(?:-\d+)?$/, ''))
      && !/^[\w./-]+\.(?:js|mjs|ts|tsx|cjs|json|md)(?::\d+(?:-\d+)?)?$/i.test(span));
  for (const [i, { value: rel, index, markdown }] of paths.entries()) {
    const base = markdown ? path.dirname(file) : root;
    const target = path.resolve(base, rel);
    if (!inside(root, target) || !statOrNull(target)?.isFile()) {
      err(file, msg(lang, 'glossary evidence file does not exist inside the project: {path}', { path: rel }));
      continue;
    }
    if (!/\.(?:js|mjs|ts|tsx|cjs)$/i.test(target)) continue;
    const source = readFileSync(target, 'utf8');
    const next = paths[i + 1]?.index ?? evidence.length;
    const paired = identifiers.filter((identifier) => {
      const at = evidence.indexOf(`\`${identifier}\``, index);
      return paths.length === 1 || (at >= index && at < next);
    });
    for (const identifier of paired) {
      if (!source.includes(identifier)) err(file, msg(lang, 'glossary evidence identifier {identifier} is not present in {path}', { identifier, path: rel }));
    }
  }
}

function retiredTerms(text: string) {
  const table = tableAfter(text, RETIRED);
  return table?.rows.map((row) => row[0]).filter(Boolean).map((term) => term.replace(/\s*\([^)]*\)\s*$/, '').trim()) ?? [];
}

function proseWithoutCode(text: string) {
  return blankFences(text).replace(/`+[^`]*`+/g, '');
}

export function lintGlossary(project: Project, err: (file: string, message: string) => void) {
  const { root, cfg, dirs } = project;
  const file = path.join(dirs.docs, 'GLOSSARY.md');
  if (!statOrNull(file)?.isFile()) {
    if (cfg.workflow !== 'tracker') err(file, msg(cfg.lang, 'documentation glossary is missing — run {cli} init to restore GLOSSARY.md', { cli: cfg.cli }));
    return;
  }
  const text = readFileSync(file, 'utf8');
  if (/\[TODO/i.test(text)) err(file, msg(cfg.lang, 'glossary contains a [TODO] placeholder'));
  const terms = tableAfter(text, TERMS);
  if (!terms) err(file, msg(cfg.lang, 'glossary has no ## Terms table'));
  else {
    const code = terms.headers.findIndex((header) => /^(?:Code|EN|\u041a\u043e\u0434)$/i.test(header));
    if (code !== 1) err(file, msg(cfg.lang, 'glossary ## Terms table column 2 must be Code, EN, or \u041a\u043e\u0434'));
    const definition = terms.headers.findIndex((header) => /^(?:Definition|\u041e\u043f\u0440\u0435\u0434\u0435\u043b\u0435\u043d\u0438\u0435)$/i.test(header));
    const evidence = terms.headers.findIndex((header) => /^(?:Evidence|\u0423\u043b\u0438\u043a\u0430)$/i.test(header));
    if (definition < 0 || evidence < 0) err(file, msg(cfg.lang, 'glossary ## Terms table requires Definition and Evidence columns'));
    for (const row of terms.rows) {
      if (!row.length || row.every((cell) => !cell)) continue;
      if (!row[0]?.trim()) err(file, msg(cfg.lang, 'glossary term must not be empty'));
      if (definition >= 0 && (!row[definition]?.trim() || [...row[definition]].length > 280)) err(file, msg(cfg.lang, 'glossary definition must be non-empty and at most 280 Unicode code points'));
      if (evidence >= 0) checkEvidence(root, file, row[evidence] ?? '', cfg.lang, err);
    }
  }
  const retired = retiredTerms(text);
  for (const entry of livingDocEntries(root, dirs)) {
    if (!entry.isMarkdown || entry.abs === file) continue;
    const prose = proseWithoutCode(readFileSync(entry.abs, 'utf8'));
    for (const term of retired) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(prose)) err(entry.abs, msg(cfg.lang, 'retired glossary term appears in living documentation: {term}', { term }));
    }
  }
}
