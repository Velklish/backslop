// A new ADR with the next number from the template. The author links it from docs/README.md;
// lint requires the link, while a table row is the index convention.
import type { CommandContext } from './util.js';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { DOCS_ONLY, expectDirectory, expectNameFits, loadProject } from './config.js';
import { renderProjectTemplate } from './templates.js';
import { formatAdrNumber, scanAdrs } from './adr-scan.js';
import { SLUG_RE } from './tasks.js';
import { checkDocsOnlyLayout, checkWorkflowPath } from './rules-docs.js';
import { CliError, info, ok, parseCommandArgs, today, toPosix, writeText } from './util.js';
import { msg } from './i18n.js';

export async function run(argv: string[], { cwd, lang }: CommandContext) {
  const { values, positionals } = parseCommandArgs(argv, { title: { type: 'string' } }, { positionals: 1, lang });
  const project = loadProject(cwd);
  const { root, cfg, dirs } = project;
  const slug = positionals[0];
  if (!slug) throw new CliError(msg(cfg.lang, 'slug is required: {cli} adr <slug> [--title "…"]', { cli: cfg.cli }));
  if (!SLUG_RE.test(slug)) throw new CliError(msg(cfg.lang, 'slug “{slug}”: use lowercase Latin letters, digits, and hyphens between words', { slug }));
  if (cfg.workflow === DOCS_ONLY) {
    checkDocsOnlyLayout(project);
    checkWorkflowPath(root, dirs.adr, cfg.lang);
  }
  expectDirectory(root, dirs.adr, cfg.lang);
  const existing = scanAdrs(dirs.adr);
  const number = formatAdrNumber((existing.at(-1)?.number ?? 0) + 1);
  const file = path.join(dirs.adr, `adr-${number}-${slug}.md`);
  expectNameFits(path.basename(file), cfg.lang);
  const folded = path.basename(file).toLowerCase();
  if (readdirSync(dirs.adr).some((name) => name.toLowerCase() === folded)) {
    throw new CliError(msg(cfg.lang, '{file} already exists, including case-insensitive filename collisions', { file: toPosix(path.relative(root, file)) }));
  }
  writeText(file, renderProjectTemplate(cfg, 'adr.md', { number, title: (values.title ?? '').trim() || slug, date: today() }));
  ok(`ADR-${number}: ${toPosix(path.relative(root, file))}`);
  info(msg(cfg.lang, 'link the ADR from {docsReadme} or lint will fail; a table row is conventional', { docsReadme: toPosix(path.relative(root, dirs.docsReadme)) }));
  return 0;
}
