import type { Config } from './config.js';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { frontmatterField } from './frontmatter.js';
import { blankFences } from './links.js';
import { srcFiles } from './mdwalk.js';
import { splitLines } from './text.js';
import { realpathOrNull } from './util.js';
import { msg } from './i18n.js';
import { DOCS_ONLY } from './config.js';

export const TEMPLATES_DIR = fileURLToPath(new URL('../../templates/', import.meta.url));

// The tool's own repository: its `templates/` is the running tool's directory, compared by realpath
// so a symlink does not switch the self-host gates off; false when either side does not resolve.
export function isToolRepo(root: string) {
  const own = realpathOrNull(path.join(root, 'templates'));
  return own !== null && own === realpathOrNull(TEMPLATES_DIR);
}

export function templateRel(lang: string, rel: string) {
  return lang === 'en' ? `en/${rel}` : rel;
}

// A roles document says it belongs to backslop in the first sentence of one paragraph; the
// render of either language carries it, a file of the project's own does not.
export function isOwnRoles(text: string, vars: Record<string, unknown>) {
  return ownershipOpeners('docs/ROLES.md', vars).some((opener) => text.includes(opener));
}

export function isOwnRulesDoc(text: string, rel: string, vars: Record<string, unknown>) {
  const lines = splitLines(blankFences(text));
  return ownershipOpeners(rel, vars).some((opener) => lines.some((line) => line.startsWith(`${opener}:`)));
}

export function ownershipOpeners(rel: string, vars: Record<string, unknown>) {
  const openers = new Set([
    'This file belongs to backslop',
    'Файл принадлежит backslop',
  ]);
  for (const lang of ['ru', 'en']) {
    const render = renderTemplate(templateRel(lang, rel), vars, lang);
    const line = render.split('\n').find((item) => item.includes('backslop') && item.includes(':'));
    if (line) openers.add(line.split(':', 1)[0]);
  }
  return [...openers];
}

// The keys the code puts into a template, by caller group: `init` and commands — one set for
// the docs layer, the other commands — their own per file. Gate 12 of `lint` checks them.
const TRACKER_TEMPLATES = new Set(['agents-section.md', 'docs/ROLES.md', 'docs/backlog/README.md']);
const DOCS_ONLY_TEMPLATES = new Set([
  'agents-section.md', 'docs/README.md', 'docs/reference/README.md', 'docs/adr/adr-001-process.md',
]);

const TEMPLATE_KEYS: [RegExp, string[]][] = [
  [/^(?:(?:tracker|docs-only)\/)?(?:docs\/|agents-section\.md$)/, ['adrNumber', 'cli', 'docs', 'prefix', 'probeRule', 'project']],
  [/^agents-probe\.md$/, ['probe']],
  [/^probe\/bullet\.md$/, ['probeRule']],
  [/^adr\.md$/, ['date', 'number', 'title']],
  [/^result\.md$/, ['date', 'id']],
  [/^task\.md$/, ['area', 'context', 'cost', 'date', 'id', 'title']],
  [/^minor\.md$/, ['area', 'context', 'cost', 'date', 'id', 'parent', 'title']],
  [/^brief\.md$/, ['autonomy', 'cli', 'entry', 'gates', 'handover', 'measurements', 'neighbours', 'prefix', 'probeBullet', 'probeResult', 'tasks', 'track']],
];

// A template is a file of templates/ with `{{name}}` substitutions. A name without a key is a
// refusal: left as is, it reaches the reader as a literal `{{…}}`, and only they see the hole.
export function renderTemplate(rel: string, vars: Record<string, unknown>, lang = 'en') {
  const text = readFileSync(path.join(TEMPLATES_DIR, ...rel.split('/')), 'utf8').replace(/\r\n/g, '\n');
  // Inside a frontmatter value quoted as a JSON string the text is escaped: `"` and `\` break it.
  const fill = (chunk: string, json: boolean) => chunk.replace(/\{\{([a-zA-Z_]+)\}\}/g, (m, key) => {
    if (!(key in vars)) throw new Error(msg(lang, '{rel}: placeholder {m} is given no key {key}', { rel, m, key }));
    return json ? JSON.stringify(String(vars[key])).slice(1, -1) : String(vars[key]);
  });
  const head = text.match(/^---\n[\s\S]*?\n---(?=\n)/)?.[0] ?? '';
  const frontmatter = head.replace(/^.*$/gm, (line) => fill(line, /^[\w-]+:\s*".*"\s*$/.test(line)));
  return frontmatter + fill(text.slice(head.length), false);
}

export function renderProjectTemplate(cfg: Config, rel: string, vars: Record<string, unknown>) {
  if (cfg.workflow === 'tracker' && TRACKER_TEMPLATES.has(rel)) rel = `tracker/${rel}`;
  if (cfg.workflow === DOCS_ONLY && DOCS_ONLY_TEMPLATES.has(rel)) rel = `${DOCS_ONLY}/${rel}`;
  return renderTemplate(templateRel(cfg.lang, rel), vars, cfg.lang);
}

function probeRule(cfg: Config) {
  return cfg.probe ? ` ${renderProjectTemplate(cfg, 'agents-probe.md', { probe: cfg.probe.trim() }).trim()}` : '';
}

// Slot key, file under probe/, and the separator that joins the passage to the text before it.
const PROBE_PASSAGES = [
  ['probeBreakage', 'breakage.md', ' '],
  ['probeSecond', 'second.md', '\n\n   '],
  ['probeVerified', 'verified.md', ''],
  ['probeBullet', 'bullet.md', '\n'],
  ['probeResult', 'result.md', ' '],
];

// Every slot that renders probe text: no `probe` field, every slot is empty (ADR-041) except
// `probeManual`, the command-free sentence of the skill, which renders only without the field.
export function probeSlots(cfg: Config) {
  const slots: Record<string, string> = { probeRule: probeRule(cfg) };
  slots.probeManual = cfg.probe ? '' : ` ${renderProjectTemplate(cfg, 'probe/manual.md', {}).trim()}`;
  for (const [key, file, lead] of PROBE_PASSAGES) {
    slots[key] = cfg.probe ? lead + renderProjectTemplate(cfg, `probe/${file}`, { probeRule: slots.probeRule }).trim() : '';
  }
  return slots;
}

function placeholders(text: string) {
  return [...new Set(
    [...text.matchAll(/\{\{([a-zA-Z_]+)\}\}/g)].map((m) => m[1]),
  )].sort();
}

function ruLayer(root: string) {
  return srcFiles(root, '', ['.md']).filter(([rel]) => !rel.startsWith('en/'));
}
const CYRILLIC = /[\u0410-\u044F\u0401\u0451]/;

// Heading levels in order. Code blocks are blanked: `# ` in a command example is not a heading.
function headings(text: string) {
  return splitLines(blankFences(text))
    .filter((line) => /^#{1,6} /.test(line))
    .map((line) => line.match(/^#+/)?.[0].length)
    .join(',');
}

// en is the source layer; each ru twin is compared with it mechanically, without translation:
// file set, placeholders, heading levels in order; no Cyrillic in the en layer.
export function templateParity(root = TEMPLATES_DIR, lang = 'ru') {
  const enRoot = path.join(root, 'en');
  const ru = new Map(ruLayer(root));
  const en = new Map(srcFiles(enRoot, '', ['.md']));
  const errors = [];
  if (!existsSync(enRoot)) return [msg(lang, 'templates/en/ is missing')];
  for (const rel of en.keys()) if (!ru.has(rel)) errors.push(msg(lang, 'templates/{rel}: ru twin of templates/en/{rel} is missing', { rel }));
  for (const rel of ru.keys()) if (!en.has(rel)) errors.push(msg(lang, 'templates/{rel} has no en source templates/en/{rel}', { rel }));
  for (const [rel, enFile] of en) {
    const ruFile = ru.get(rel);
    if (!ruFile) continue;
    const ruText = readFileSync(ruFile, 'utf8');
    const enText = readFileSync(enFile, 'utf8');
    const ruVars = placeholders(ruText);
    const enVars = placeholders(enText);
    if (ruVars.join('\0') !== enVars.join('\0')) {
      const none = msg(lang, '(none)');
      errors.push(msg(lang, 'templates/{rel} placeholders differ from the en source templates/en/{rel}: expected {expected}, found {found}', { rel, expected: enVars.join(', ') || none, found: ruVars.join(', ') || none }));
    }
    const ruHeads = headings(ruText);
    const enHeads = headings(enText);
    if (ruHeads !== enHeads) {
      const none = msg(lang, '(none)');
      errors.push(msg(lang, 'templates/{rel} headings differ from the en source templates/en/{rel}: expected {expected}, found {found}', { rel, expected: enHeads || none, found: ruHeads || none }));
    }
  }
  for (const [rel, enFile] of en) {
    if (CYRILLIC.test(readFileSync(enFile, 'utf8'))) errors.push(msg(lang, 'templates/en/{rel} contains Cyrillic', { rel }));
  }
  return errors;
}

// The pair "placeholder ↔ key" both ways and in both language layers: a name without a key and a
// key without a place in the templates of its group (docs/reference/03-lint.md, gate 12).
export function templateSlots(root = TEMPLATES_DIR, lang = 'ru') {
  const errors = [];
  const used = TEMPLATE_KEYS.map(() => new Set<string>());
  const files = [
    ...ruLayer(root),
    ...srcFiles(path.join(root, 'en'), '', ['.md'])
      .map(([rel, abs]) => [rel, abs, 'en/']),
  ];
  for (const [rel, abs, layer = ''] of files) {
    const names = placeholders(readFileSync(abs, 'utf8'));
    if (!names.length) continue;
    const row = TEMPLATE_KEYS.findIndex(([re]) => re.test(rel));
    if (row < 0) {
      errors.push(msg(lang, 'templates/{layer}{rel} has placeholders but no TEMPLATE_KEYS row', { layer, rel }));
      continue;
    }
    for (const name of names) {
      if (TEMPLATE_KEYS[row][1].includes(name)) used[row].add(name);
      else errors.push(msg(lang, 'templates/{layer}{rel} placeholder {{{name}}} has no key in vars', { layer, rel, name }));
    }
  }
  TEMPLATE_KEYS.forEach(([, keys], i) => {
    for (const key of keys) {
      if (!used[i].has(key)) errors.push(msg(lang, 'TEMPLATE_KEYS: {key} is declared but no template uses it', { key }));
    }
  });
  return errors;
}

const BUDGET_VARS = {
  cli: 'npx --yes github:Velklish/backslop#v2.0.0',
  docs: 'docs',
  prefix: 'BS',
  project: 'example-app',
  adrNumber: '001',
  date: '2026-12-25',
  probeBreakage: '',
  probeManual: '',
  probeRule: '',
  probeSecond: '',
  probeVerified: '',
};

function renderBudgetFile(file: string, vars: Record<string, unknown> = BUDGET_VARS) {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  return text.replace(/\{\{([a-zA-Z_]+)\}\}/g, (match, key) => String(vars[key] ?? match));
}

// Keep generated startup instructions small enough for every supported agent context.
export function templateByteBudgets(root = TEMPLATES_DIR, _lang = 'en') {
  const errors = [];
  const agents = [
    'agents-section.md',
    'tracker/agents-section.md',
    'docs-only/agents-section.md',
  ];
  const files = [];
  for (const layer of ['', 'en/']) {
    for (const rel of agents) files.push(`${layer}${rel}`);
  }
  for (const rel of files) {
    const file = path.join(root, ...rel.split('/'));
    if (!existsSync(file)) {
      errors.push(`${rel}: file is missing`);
      continue;
    }
    const raw = readFileSync(file);
    const rendered = Buffer.byteLength(renderBudgetFile(file), 'utf8');
    const limit = rel.endsWith('agents-section.md') ? 4096 : 7500;
    if (raw.byteLength > limit) errors.push(`${rel}: raw template is ${raw.byteLength} bytes, limit ${limit}`);
    if (rendered > limit) errors.push(`${rel}: rendered template is ${rendered} bytes, limit ${limit}`);
  }
  return errors;
}

export function skillPackageErrors(root: string, lang = 'ru') {
  const skills = path.join(root, 'skills');
  if (!existsSync(skills)) return [];
  const errors = [];
  for (const entry of readdirSync(skills, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const dir = path.join(skills, name);
    const file = path.join(dir, 'SKILL.md');
    if (!existsSync(file)) {
      errors.push(msg(lang, 'skills/{name}/SKILL.md is missing', { name }));
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const frontName = frontmatterField(text, 'name');
    if (frontName !== name) errors.push(msg(lang, 'skills/{name}/SKILL.md frontmatter name is {actual}, expected {name}', { name, actual: frontName ?? '(missing)' }));
    const description = frontmatterField(text, 'description');
    if (typeof description !== 'string' || !description.trim()) errors.push(msg(lang, 'skills/{name}/SKILL.md frontmatter description must be a non-empty JSON string', { name }));
    if (Buffer.byteLength(text, 'utf8') > 7500) errors.push(msg(lang, 'skills/{name}/SKILL.md is larger than 7,500 bytes', { name }));
    for (const [rel, abs] of srcFiles(path.join(dir, 'references'), `skills/${name}/references`, ['.md'])) {
      const reference = readFileSync(abs, 'utf8');
      if (/\{\{[a-zA-Z_]+\}\}/.test(reference)) errors.push(msg(lang, '{rel} contains a template placeholder', { rel }));
    }
    if (/\{\{[a-zA-Z_]+\}\}/.test(text)) errors.push(msg(lang, 'skills/{name}/SKILL.md contains a template placeholder', { name }));
  }
  return errors;
}
