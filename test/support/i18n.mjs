import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RU, msg } from '../../dist/lib/i18n.js';
import { renderOutcome } from '../../dist/lib/log.js';
import { TEMPLATES_DIR, renderTemplate, templateRel } from '../../dist/lib/templates.js';

export const FIELD = RU.fieldNames;
export const SECTION = RU.sectionNames;
export const ANY = '\uE000';

export function ru(en, params = {}) {
  return msg('ru', en, params);
}

export function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Match a localized Russian message literally; omitted placeholders or ANY match any text.
export function ruRe(en, params = {}, flags = '') {
  const filled = { ...params };
  for (const [, name] of en.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)) filled[name] ??= ANY;
  return new RegExp(escapeRe(ru(en, filled)).replaceAll(ANY, '[\\s\\S]*?'), flags);
}

// Build a Russian task card with localized header fields and sections.
export function ruCard(id, title, fields = {}, sections = []) {
  let text = `# ${id} · ${title}\n`;
  const head = Object.entries(fields).map(([key, value]) => `- **${FIELD[key]}:** ${value}`);
  if (head.length) text += `\n${head.join('\n')}\n`;
  for (const [key, body] of sections) text += `\n## ${SECTION[key]}\n\n${body}\n`;
  return text;
}

export function ruOutcome(kind, target = null) {
  const word = renderOutcome(kind, target, 'ru');
  return word[0].toUpperCase() + word.slice(1);
}

export function ruOutcomeWord(kind, target = null) {
  return renderOutcome(kind, target, 'ru');
}

export function ruResult(id, date, rest = '') {
  const [heading, closed] = renderTemplate(
    templateRel('ru', 'result.md'),
    { id, date, prefix: id.split('-')[0], cli: 'backslop', probeVerified: '' },
  ).split('\n\n');
  return `${heading}\n\n${closed.match(/^\*\*.+?\.\*\*/)[0]}${rest ? ` ${rest}` : ''}\n`;
}

export function ruResultHeading(id) {
  return ruTemplate('result.md', {
    id, date: '2026-01-01', prefix: id.split('-')[0], cli: 'backslop', probeVerified: '',
  }).split('\n')[0];
}

export function ruTemplate(rel, vars = {}) {
  return renderTemplate(templateRel('ru', rel), vars);
}

export function ruTwinLine(rel, en) {
  const load = (...parts) => readFileSync(path.join(TEMPLATES_DIR, ...parts, ...rel.split('/')), 'utf8').split('\n');
  const [enLines, ruLines] = [load('en'), load()];
  if (enLines.length !== ruLines.length) throw new Error(`${rel}: the Russian twin has a different line count`);
  const index = enLines.findIndex((line) => line.includes(en));
  if (index === -1) throw new Error(`${rel}: no English line holds “${en}”`);
  return ruLines[index];
}

export function ruTextRe(text, fill = {}) {
  return new RegExp(escapeRe(text).replace(
    /\\\{\\\{([A-Za-z]+)\\\}\\\}/g,
    (_, name) => (name in fill ? escapeRe(fill[name]) : '[\\s\\S]*?'),
  ));
}

export function ruLineRe(rel, en, fill = {}) {
  return ruTextRe(ruTwinLine(rel, en), fill);
}

export function ruTemplateLines(rel) {
  return readFileSync(path.join(TEMPLATES_DIR, ...rel.split('/')), 'utf8').split('\n');
}

export const fieldSrc = (key) => `- \\*\\*${FIELD[key]}:\\*\\*`;

export function fieldRe(key, valueSrc = '', flags = '') {
  return new RegExp(fieldSrc(key) + valueSrc, flags);
}

export const RU_COMMANDS = RU.help('0').split('\n').find((line) => line.endsWith(':'));
export const KILLED = ru('killed by {signal}', { signal: 'SIGKILL' });

export function killedRe(command) {
  return new RegExp(escapeRe(`${command}: ${KILLED}`));
}

export function ruHeadRe(en) {
  const filled = Object.fromEntries([...en.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map(([, name]) => [name, '\0']));
  return new RegExp(escapeRe(ru(en, filled).split('\0')[0]));
}

export function resultTemplateParagraphs(lang, { id = 'BS-4', date = '2026-08-01' } = {}) {
  const text = renderTemplate(
    templateRel(lang, 'result.md'),
    { id, date, prefix: id.split('-')[0], cli: 'backslop', probeVerified: '' },
  );
  const paragraphs = text.trim().split(/\n\s*\n/).slice(1);
  const stubs = paragraphs.filter((p) => p.includes('[TODO'));
  if (stubs.length !== 3 || stubs.some((p, i) => p !== paragraphs[i] || !p.startsWith('**'))) {
    throw new Error(`${lang}: expected the three opening result stub paragraphs`);
  }
  return stubs;
}

function spellings(source) {
  const plain = source.replace(/\(\?<!(?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '').replaceAll('\\s+', ' ');
  return plain.split('|').flatMap((alt) => {
    const m = alt.match(/^(.*)\[([^\]]+)\](.*)$/);
    return m ? [...m[2]].map((c) => m[1] + c + m[3]) : [alt];
  });
}

const PARSER_WORDS = Object.fromEntries(
  Object.entries(RU.parserWords)
    .filter(([key]) => key !== 'workerBoundaries')
    .map(([key, source]) => [key, spellings(source)]),
);

const LOOKALIKES = {
  rejectedMasculine: String.fromCodePoint(0x43E, 0x442, 0x43A, 0x43B, 0x43E, 0x43D, 0x451, 0x43D),
  withdrawnNoun: String.fromCodePoint(0x441, 0x43D, 0x44F, 0x442, 0x438, 0x435),
  outcomePlural: String.fromCodePoint(0x438, 0x441, 0x445, 0x43E, 0x434, 0x44B),
  byRefusal: String.fromCodePoint(0x43E, 0x442, 0x43A, 0x430, 0x437, 0x43E, 0x43C),
  refusal: String.fromCodePoint(0x43E, 0x442, 0x43A, 0x430, 0x437),
  duplicate: String.fromCodePoint(0x434, 0x443, 0x431, 0x43B, 0x44C),
  done: String.fromCodePoint(0x433, 0x43E, 0x442, 0x43E, 0x432, 0x43E),
};

export function ruExpand(text) {
  return text.replace(/\{([A-Za-z]+)(?:\.(\d))?(-)?\}/g, (token, name, index, cut) => {
    const key = name[0].toLowerCase() + name.slice(1);
    let word;
    if (key === 'with') word = PARSER_WORDS.rejected[4].split(' ')[1];
    else if (key in LOOKALIKES) word = LOOKALIKES[key];
    else if (PARSER_WORDS[key]) word = PARSER_WORDS[key][Number(index ?? 0)];
    else throw new Error(`unknown ruExpand token: ${token}`);
    if (cut) word = word.slice(0, -1);
    return name[0] === name[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word;
  });
}

const PROBE_STEMS = ruTemplate('probe/verified.md').match(/\p{L}+/gu).map((w) => w.slice(0, Math.max(4, w.length - 3)));
export const PROBE_WORDS = new RegExp(
  `probe|mutation|${PROBE_STEMS.map((s) => (s.length > 5 ? `${s}\\p{L}*` : `${s}\\p{L}{0,2}(?!\\p{L})`)).join('|')}`,
  'iu',
);
