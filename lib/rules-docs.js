import { existsSync, lstatSync, statSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_FILE, DOCS_ONLY, LANGS, WORKFLOWS, expectDirectory, parseCli, pinRe, pinSep, validateBlockValue } from './config.js';
import { LOG_ENTRY_HINT } from './log.js';
import { symlinkComponent } from './mdwalk.js';
import { renderProjectTemplate, renderTemplate, templateRel } from './templates.js';
import { eolOf } from './text.js';
import { CliError, escapeRe, readText, toPosix } from './util.js';
import { msg } from './i18n.js';

export const RULES_DOCS = ['backlog/README.md', 'archive/README.md', 'ROLES.md'];
export const DOCS_INDEX_FILES = ['README.md', 'GLOSSARY.md', 'reference/README.md'];

export function isTrackerTemplate(rel) {
  return rel === 'ROLES.md' || /^(?:backlog|archive)\//.test(rel);
}

export function checkDocsOnlyLayout({ root, cfg, dirs }) {
  for (const file of [path.join(root, CONFIG_FILE), dirs.docs]) checkWorkflowPath(root, file, cfg.lang);
  expectDirectory(root, dirs.docs, cfg.lang);
  for (const file of [dirs.backlog, dirs.archive, path.join(dirs.docs, 'ROLES.md')]) {
    if (!lstatSync(file, { throwIfNoEntry: false })) continue;
    const out = toPosix(path.relative(root, file));
    throw new CliError(msg(cfg.lang, '{out}: conflicts with docs-only; tracker paths are reserved and will not be removed or converted. Keep tracking, or choose an unused documentation layout for a fresh setup', { out }));
  }
}

export function checkWorkflowPath(root, file, lang) {
  const link = symlinkComponent(root, file);
  if (link === null) return;
  const out = toPosix(path.relative(root, file));
  throw new CliError(msg(lang, '{out}: workflow instructions cannot be written through symlink {link}', { out, link }));
}

// Unlike a version migration, changing the workflow cannot replace a locally edited rules guide.
export function planWorkflowGuides({ root, cfg, dirs }, vars, explicit) {
  const workflows = explicit ? WORKFLOWS.filter((mode) => mode !== DOCS_ONLY) : [cfg.workflow];
  const renders = workflows.flatMap((workflow) => LANGS.map((lang) => ({ ...cfg, workflow, lang })));
  const writes = [];
  for (const rel of RULES_DOCS) {
    const file = path.join(dirs.docs, ...rel.split('/'));
    checkWorkflowPath(root, file, cfg.lang);
    if (!existsSync(file)) continue;
    const template = `docs/${rel}`;
    const current = statSync(file).isFile() ? readText(file) : null;
    const out = toPosix(path.relative(root, file));
    if (current === null || !renders.some((as) => samePinned(cfg, current, renderProjectTemplate(as, template, vars)) ||
        sameRulesRender(as, current, template, vars))) {
      throw new CliError(msg(cfg.lang, '{out}: not an untouched workflow guide — preserve or move your edits outside the guide, then run {cli} init --workflow {workflow}', { out, cli: cfg.cli, workflow: cfg.workflow }));
    }
    if (!explicit) continue;
    const next = renderProjectTemplate(cfg, template, vars).replaceAll('\n', eolOf(current));
    if (next !== current) writes.push({ file, out, text: next });
  }
  return writes;
}

// Match the entire render, allowing one previous value per slot. Journal data is not a slot.
export function sameRulesRender(cfg, current, template, vars) {
  const journal = template === 'docs/archive/LOG.md';
  const at = journal ? current.search(new RegExp(LOG_ENTRY_HINT.source, 'm')) : -1;
  const text = (at === -1 ? current : current.slice(0, at)).replace(/\r\n/g, '\n');
  const slots = { ...vars, cli: '\0cli\0', project: '\0project\0' };
  const render = renderProjectTemplate(cfg, template, slots);
  const head = journal ? render.trimEnd() + (at === -1 ? '\n' : '\n\n') : render;
  if (matchesSlots(cfg, text, head)) return true;
  const previous = beforeFoldVerification(cfg, template, render, slots);
  return previous !== render && matchesSlots(cfg, text, previous);
}

// Reverse only the fold-guidance edits on the expected render, never on project text.
function beforeFoldVerification(cfg, template, render, slots) {
  if (template === 'docs/archive/README.md') {
    const section = render.indexOf('\n\n## ');
    const footer = render.lastIndexOf('\n\n');
    if (section !== -1 && footer > section) return render.slice(0, section) + render.slice(footer);
  }
  if (template === 'docs/backlog/README.md' && cfg.workflow === 'tracker') {
    const rel = templateRel(cfg.lang, 'compat/tracker-backlog-close.md');
    const closure = renderTemplate(rel, slots, cfg.lang).trimEnd();
    return render.replace(/^- .*\]\(\.\.\/archive\/README\.md#[^)]+\).*$/m, () => closure);
  }
  return render;
}

function matchesSlots(cfg, text, head) {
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
  if (!cli?.trim() || (project !== undefined && !project.trim())) return false;
  try {
    validateBlockValue(cli, 'cli', cfg.lang);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return false;
  }
  return true;
}

// Equal once CRLF reads as LF and the cli spec — pinned or floating, a whole word — as the cli pin.
export function samePinned(cfg, a, b) {
  const form = parseCli(cfg.cli);
  if (!form?.pin) return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
  const pin = `${form.spec}${pinSep(form)}${form.pin}`;
  const floating = new RegExp(`(?<![\\w./:@-])${escapeRe(form.spec)}(?:@latest)?(?![\\w./:@#-])`, 'g');
  const norm = (text) => text.replace(/\r\n/g, '\n').replace(pinRe(form), pin).replace(floating, pin);
  return norm(a) === norm(b);
}
