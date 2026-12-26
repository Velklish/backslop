import type { Config, Layout, Project } from './config.js';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, statSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE, DOCS_ONLY, LANGS, WORKFLOWS, expectDirectory, parseCli, pinRe, pinSep, projectName, validateBlockValue } from './config.js';
import { normalizeHrefTarget, repoPrefix, splitHref, usedRelativeLinks } from './links.js';
import { LOG_ENTRY_HINT, redrawLogHeader } from './log.js';
import { symlinkComponent } from './mdwalk.js';
import { isOwnRoles, renderProjectTemplate } from './templates.js';
import { eolOf } from './text.js';
import { CliError, escapeRe, readText, toPosix } from './util.js';
import { msg } from './i18n.js';

export const RULES_DOCS = ['backlog/README.md', 'archive/README.md', 'ROLES.md'];
export const DOCS_INDEX_FILES = ['README.md', 'GLOSSARY.md', 'reference/README.md'];

export function isTrackerTemplate(rel: string) {
  return rel === 'ROLES.md' || /^(?:backlog|archive)\//.test(rel);
}

export function linksRoles({ root, cfg, dirs }: Project, index: string) {
  const docs = toPosix(path.relative(root, dirs.docs));
  const prefix = repoPrefix(root, cfg.lang);
  return usedRelativeLinks(index).some((href) =>
    normalizeHrefTarget(docs, splitHref(href).target, prefix) === `${docs}/ROLES.md`);
}

export function checkDocsOnlyLayout({ root, cfg, dirs }: Project) {
  for (const file of [path.join(root, CONFIG_FILE), dirs.docs]) checkWorkflowPath(root, file, cfg.lang);
  expectDirectory(root, dirs.docs, cfg.lang);
  for (const file of [dirs.backlog, dirs.archive, path.join(dirs.docs, 'ROLES.md')]) {
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    const out = toPosix(path.relative(root, file));
    throw new CliError(msg(cfg.lang, '{out}: conflicts with docs-only; tracker paths are reserved and will not be removed or converted. Keep tracking, or choose an unused documentation layout for a fresh setup', { out }));
  }
}

export function checkWorkflowPath(root: string, file: string, lang: string) {
  const link = symlinkComponent(root, file);
  if (link === null) return;
  const out = toPosix(path.relative(root, file));
  throw new CliError(msg(lang, '{out}: workflow instructions cannot be written through symlink {link}', { out, link }));
}

// SHA-256 of the v1.1.1 templates with their original placeholders, grouped by destination.
const V1_GUIDES: Record<string, string[]> = {
  'backlog/README.md': [
    '764a94bbc344f203e55ebd41afebc42f124780a9bf6d88514a3ab297ba00ff69',
    '9eff5af16b7979a5c9adeb8bb4af7ae6dc4109bca2d69457e49f1bfd1deb5418',
    '2c4e22614b5b2682dfcdccf044e0d4869a44a16fe5bf50c940ae1fc33b3fe7f5',
    '115da672e70e0fd00ce279747fe7022180f0eb5aec2e867815750c16c27892b6',
  ],
  'archive/README.md': [
    '723cdc51bc27ee4ba39f71011598ed1419648ef8811c7b4800c2124f82ad1a9e',
    '8a67a936639a694e1a92d8c0944d5308929eb86f152254068b44e18a1f05f6a2',
  ],
  'ROLES.md': [
    '437b13399e4e7af53478775f165e4858c26da81d566de92a2bb4d3f9c909bf7f',
    'beda8bafcdd29e8f7948c9b0724be1bce0fc2f4abb832c0f0faf7a7f152a4a10',
    '0d2b47174582629465fa0c98ccd992f8490733aaa8cdef7fb731e9b875183fc8',
    '3b77975050f31e5717b22afd8b6e0e5b9f2fd5cca5898f392fc0493bc935f236',
  ],
};

function isV1Guide(rel: string, current: string, prefix: string, project: string) {
  const cli = current.match(/`([^`\r\n]+) upgrade`/)?.[1];
  if (!cli?.trim() || current.includes('{{cli}}')) return false;
  const command = new RegExp('`' + escapeRe(cli) + ' (?=(?:archive|fold|gates|lint|mv|new|readiness|show|status|upgrade)\\b)', 'g');
  let text = current.replaceAll('\r\n', '\n').replace(command, '`{{cli}} ');
  if (rel === 'backlog/README.md') {
    const intro = '^(The operational tracker for |\u041e\u043f\u0435\u0440\u0430\u0446\u0438\u043e\u043d\u043d\u044b\u0439 \u0442\u0440\u0435\u043a\u0435\u0440 |The tracker for |\u0422\u0440\u0435\u043a\u0435\u0440 \u043f\u0440\u043e\u0435\u043a\u0442\u0430 )';
    const name = new RegExp(intro + escapeRe(project), 'm');
    if (!name.test(text)) return false;
    text = text.replace(name, '$1{{project}}');
  } else if (rel === 'archive/README.md') {
    text = text.replace(new RegExp('`' + escapeRe(prefix) + '(?=-<(?:number|\u043d\u043e\u043c\u0435\u0440)>-<slug>/)'), '`{{prefix}}');
  }
  return V1_GUIDES[rel].includes(createHash('sha256').update(text).digest('hex'));
}

export function isRulesGuide(root: string, docs: string, abs: string) {
  return RULES_DOCS.some((guide) => path.join(root, docs, guide) === abs);
}

function matchesGuide(root: string, cfg: Config, rel: string, current: string, vars: Record<string, unknown>) {
  if (isV1Guide(rel, current, cfg.prefix, String(vars.project ?? projectName(root)))) return true;
  const template = `docs/${rel}`;
  return WORKFLOWS.filter((mode) => mode !== DOCS_ONLY).some((workflow) => LANGS.some((lang) => {
    const as = { ...cfg, workflow, lang };
    return samePinned(cfg, current, renderProjectTemplate(as, template, vars)) || sameRulesRender(as, current, template, vars);
  }));
}

export function isOwnedGuide({ root, cfg, dirs }: Project, abs: string): boolean {
  const rel = toPosix(path.relative(dirs.docs, abs));
  if (!RULES_DOCS.includes(rel)) return false;
  const vars = { cli: cfg.cli, prefix: cfg.prefix, docs: cfg.docs, project: projectName(root) };
  return matchesGuide(root, cfg, rel, readText(abs), vars);
}

export function planWorkflowGuides({ root, cfg, dirs }: Project, vars: Record<string, unknown>, { strict }: { strict: boolean }) {
  const writes = [];
  for (const rel of RULES_DOCS) {
    const file = path.join(dirs.docs, ...rel.split('/'));
    if (strict) checkWorkflowPath(root, file, cfg.lang);
    if (!existsSync(file)) continue;
    const template = `docs/${rel}`;
    const current = statSync(file).isFile() ? readText(file) : null;
    const out = toPosix(path.relative(root, file));
    if (rel === 'ROLES.md' && current !== null && !isOwnRoles(current, vars)) continue;
    if (current === null || !matchesGuide(root, cfg, rel, current, vars)) {
      if (!strict) continue;
      throw new CliError(msg(cfg.lang, '{out}: not an untouched workflow guide — preserve or move your edits outside the guide, then run {cli} init --workflow {workflow}', { out, cli: cfg.cli, workflow: cfg.workflow }));
    }
    const next = renderProjectTemplate(cfg, template, vars).replaceAll('\n', eolOf(current));
    if (next !== current) writes.push({ file, out, text: next });
  }
  return writes;
}

// Match the entire render, allowing one previous value per slot. Journal data is not a slot.
export function sameRulesRender(cfg: Config, current: string, template: string, vars: Record<string, unknown>) {
  const journal = template === 'docs/archive/LOG.md';
  const at = journal ? current.search(new RegExp(LOG_ENTRY_HINT.source, 'm')) : -1;
  const text = (at === -1 ? current : current.slice(0, at)).replace(/\r\n/g, '\n');
  const slots = { ...vars, cli: '\0cli\0', project: '\0project\0' };
  const render = renderProjectTemplate(cfg, template, slots);
  const head = journal ? render.trimEnd() + (at === -1 ? '\n' : '\n\n') : render;
  if (matchesSlots(cfg, text, head)) return true;
  return matchesSlots(cfg, text, render);
}

function matchesSlots(cfg: Config, text: string, head: string) {
  const seen = new Set();
  const pattern = head.split(/\0(cli|project)\0/).map((part, i) => {
    if (i % 2 === 0) return escapeRe(part);
    if (seen.has(part)) return `\\k<${part}>`;
    seen.add(part);
    return `(?<${part}>[^\r\n\0]+?)`;
  }).join('');
  const match = new RegExp(`^${pattern}$`).exec(text);
  if (match?.[0] !== text) return false;
  const { cli, project } = match.groups ?? {};
  if (project !== undefined && !project.trim()) return false;
  return cli === undefined || validCliSlot(cli, cfg.lang);
}

function validCliSlot(cli: string, lang: string) {
  if (!cli.trim()) return false;
  try {
    validateBlockValue(cli, 'cli', lang);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return false;
  }
  return true;
}

// Equal once CRLF reads as LF and the cli spec — pinned or floating, a whole word — as the cli pin.
export function samePinned(cfg: Config, a: string, b: string) {
  const form = parseCli(cfg.cli);
  if (!form?.pin) return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
  const pin = `${form.spec}${pinSep(form)}${form.pin}`;
  const floating = new RegExp(`(?<![\\w./:@-])${escapeRe(form.spec)}(?:@latest)?(?![\\w./:@#-])`, 'g');
  const norm = (text: string) => text.replace(/\r\n/g, '\n').replace(pinRe(form), pin).replace(floating, pin);
  return norm(a) === norm(b);
}

const V1_LOG_HEADERS = [
  '# Closed task journal\n\nOne line per task: number with slug, closing date, outcome, body revision, and title. The revision names the commit `show N` reads the body from, which may include edits made after closure. The body is not in the tree — the definition and the result live in git, and `{{cli}} show N` retrieves them. Lines are appended at the end: a single fold adds the task and its batch entries, a bulk fold orders top-level tasks by closing date, equal dates by number. Each batch\'s minor entries follow its line in numeric order.\n\nAn `—` outcome means that `result.md` did not name one. An `—` commit means that the body is in no revision the line could name. After `{{cli}} fold N` it is only in the message of the fold commit, so commit the draft, and `show` finds it by the task section in a commit message, then by the `{{prefix}}-N:` subject. After a bulk fold the body was not in history: it is in the draft if `--embed-missing` was given, and otherwise it is lost.',
  '# \u0416\u0443\u0440\u043d\u0430\u043b \u0437\u0430\u043a\u0440\u044b\u0442\u044b\u0445 \u0437\u0430\u0434\u0430\u0447\n\n\u0421\u0442\u0440\u043e\u043a\u0430 \u043d\u0430 \u0437\u0430\u0434\u0430\u0447\u0443: \u043d\u043e\u043c\u0435\u0440 \u0441\u043e slug, \u0434\u0430\u0442\u0430 \u0437\u0430\u043a\u0440\u044b\u0442\u0438\u044f, \u0438\u0441\u0445\u043e\u0434, \u0440\u0435\u0432\u0438\u0437\u0438\u044f \u0442\u0435\u043b\u0430 \u0438 \u0437\u0430\u0433\u043e\u043b\u043e\u0432\u043e\u043a. \u0420\u0435\u0432\u0438\u0437\u0438\u044f \u043d\u0430\u0437\u044b\u0432\u0430\u0435\u0442 \u043a\u043e\u043c\u043c\u0438\u0442, \u0438\u0437 \u043a\u043e\u0442\u043e\u0440\u043e\u0433\u043e `show N` \u0447\u0438\u0442\u0430\u0435\u0442 \u0442\u0435\u043b\u043e; \u0432 \u043d\u0451\u043c \u043c\u043e\u0433\u0443\u0442 \u0431\u044b\u0442\u044c \u043f\u0440\u0430\u0432\u043a\u0438 \u043f\u043e\u0441\u043b\u0435 \u0437\u0430\u043a\u0440\u044b\u0442\u0438\u044f. \u0422\u0435\u043b\u0430 \u0432 \u0434\u0435\u0440\u0435\u0432\u0435 \u043d\u0435\u0442 \u2014 \u043f\u043e\u0441\u0442\u0430\u043d\u043e\u0432\u043a\u0430 \u0438 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442 \u0436\u0438\u0432\u0443\u0442 \u0432 git, \u0438 \u0434\u043e\u0441\u0442\u0430\u0451\u0442 \u0438\u0445 `{{cli}} show N`. \u0421\u0442\u0440\u043e\u043a\u0438 \u0434\u043e\u043f\u0438\u0441\u044b\u0432\u0430\u044e\u0442\u0441\u044f \u0432 \u043a\u043e\u043d\u0435\u0446: \u043e\u0434\u0438\u043d\u043e\u0447\u043d\u0430\u044f \u0441\u0432\u0451\u0440\u0442\u043a\u0430 \u0434\u043e\u0431\u0430\u0432\u043b\u044f\u0435\u0442 \u0437\u0430\u0434\u0430\u0447\u0443 \u0438 \u0435\u0451 minor-\u0437\u0430\u043f\u0438\u0441\u0438, \u043c\u0430\u0441\u0441\u043e\u0432\u0430\u044f \u0443\u043f\u043e\u0440\u044f\u0434\u043e\u0447\u0438\u0432\u0430\u0435\u0442 \u0437\u0430\u0434\u0430\u0447\u0438 \u0432\u0435\u0440\u0445\u043d\u0435\u0433\u043e \u0443\u0440\u043e\u0432\u043d\u044f \u043f\u043e \u0434\u0430\u0442\u0435 \u0437\u0430\u043a\u0440\u044b\u0442\u0438\u044f, \u0440\u0430\u0432\u043d\u044b\u0435 \u0434\u0430\u0442\u044b \u2014 \u043f\u043e \u043d\u043e\u043c\u0435\u0440\u0443. Minor-\u0437\u0430\u043f\u0438\u0441\u0438 \u043a\u0430\u0436\u0434\u043e\u0439 \u043f\u0430\u0447\u043a\u0438 \u0438\u0434\u0443\u0442 \u0441\u0440\u0430\u0437\u0443 \u043f\u043e\u0441\u043b\u0435 \u0435\u0451 \u0441\u0442\u0440\u043e\u043a\u0438 \u0432 \u043f\u043e\u0440\u044f\u0434\u043a\u0435 \u043d\u043e\u043c\u0435\u0440\u043e\u0432.\n\n\u0418\u0441\u0445\u043e\u0434 `\u2014` \u043e\u0437\u043d\u0430\u0447\u0430\u0435\u0442, \u0447\u0442\u043e `result.md` \u0435\u0433\u043e \u043d\u0435 \u043d\u0430\u0437\u0432\u0430\u043b. \u041a\u043e\u043c\u043c\u0438\u0442 `\u2014` \u043e\u0437\u043d\u0430\u0447\u0430\u0435\u0442, \u0447\u0442\u043e \u0442\u0435\u043b\u0430 \u043d\u0435\u0442 \u043d\u0438 \u0432 \u043e\u0434\u043d\u043e\u0439 \u0440\u0435\u0432\u0438\u0437\u0438\u0438, \u043a\u043e\u0442\u043e\u0440\u0443\u044e \u0441\u0442\u0440\u043e\u043a\u0430 \u043c\u043e\u0433\u043b\u0430 \u0431\u044b \u043d\u0430\u0437\u0432\u0430\u0442\u044c. \u041f\u043e\u0441\u043b\u0435 `{{cli}} fold N` \u043e\u043d\u043e \u043b\u0435\u0436\u0438\u0442 \u0442\u043e\u043b\u044c\u043a\u043e \u0432 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0438 \u043a\u043e\u043c\u043c\u0438\u0442\u0430 \u0441\u0432\u0451\u0440\u0442\u043a\u0438, \u043f\u043e\u044d\u0442\u043e\u043c\u0443 \u0437\u0430\u0433\u043e\u0442\u043e\u0432\u043a\u0443 \u043d\u0443\u0436\u043d\u043e \u0437\u0430\u043a\u043e\u043c\u043c\u0438\u0442\u0438\u0442\u044c, \u0438 `show` \u043d\u0430\u0445\u043e\u0434\u0438\u0442 \u0435\u0433\u043e \u043f\u043e \u0440\u0430\u0437\u0434\u0435\u043b\u0443 \u0437\u0430\u0434\u0430\u0447\u0438 \u0432 \u0441\u043e\u043e\u0431\u0449\u0435\u043d\u0438\u0438 \u043a\u043e\u043c\u043c\u0438\u0442\u0430, \u0437\u0430\u0442\u0435\u043c \u043f\u043e \u0437\u0430\u0433\u043e\u043b\u043e\u0432\u043a\u0443 `{{prefix}}-N:`. \u041f\u043e\u0441\u043b\u0435 \u043c\u0430\u0441\u0441\u043e\u0432\u043e\u0439 \u0441\u0432\u0451\u0440\u0442\u043a\u0438 \u0442\u0435\u043b\u0430 \u0432 \u0438\u0441\u0442\u043e\u0440\u0438\u0438 \u043d\u0435 \u0431\u044b\u043b\u043e: \u043e\u043d\u043e \u0435\u0441\u0442\u044c \u0432 \u0437\u0430\u0433\u043e\u0442\u043e\u0432\u043a\u0435, \u0435\u0441\u043b\u0438 \u0437\u0430\u0434\u0430\u043d `--embed-missing`, \u0438 \u043f\u043e\u0442\u0435\u0440\u044f\u043d\u043e, \u0435\u0441\u043b\u0438 \u043d\u0435 \u0437\u0430\u0434\u0430\u043d.',
];

function isV1LogHeader(current: string, prefix: string, lang: string) {
  const at = current.search(new RegExp(LOG_ENTRY_HINT.source, 'm'));
  const head = (at === -1 ? current : current.slice(0, at)).replace(/\r\n/g, '\n').trimEnd();
  return V1_LOG_HEADERS.some((tpl) => {
    const pattern = escapeRe(tpl)
      .replace(escapeRe('{{cli}}'), '(?<cli>[^\\r\\n`]+)')
      .replaceAll(escapeRe('{{cli}}'), '\\k<cli>')
      .replaceAll(escapeRe('{{prefix}}'), escapeRe(prefix));
    const cli = new RegExp(`^${pattern}$`).exec(head)?.groups?.cli;
    return cli !== undefined && validCliSlot(cli, lang);
  });
}

export function planLogRefresh(root: string, cfg: Config, dirs: Layout, vars: Record<string, unknown>, strict: boolean) {
  const file = path.join(dirs.archive, 'LOG.md');
  if (!existsSync(file)) return null;
  if (strict) checkWorkflowPath(root, file, cfg.lang);
  if (!statSync(file).isFile()) return null;
  const current = readText(file);
  const owned = LANGS.some((lang) => sameRulesRender({ ...cfg, lang }, current, 'docs/archive/LOG.md', vars))
    || isV1LogHeader(current, cfg.prefix, cfg.lang);
  if (!owned) {
    throw new CliError(msg(cfg.lang, '{out}: not an untouched backslop-owned workflow guide — preserve or move your edits outside the guide, then run {cli} init', { out: toPosix(path.relative(root, file)), cli: cfg.cli }));
  }
  const template = renderProjectTemplate(cfg, 'docs/archive/LOG.md', vars);
  const next = redrawLogHeader(current, template);
  if (next === current) return null;
  return { file, out: toPosix(path.relative(root, file)), text: next };
}
