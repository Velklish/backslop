// The markdown walk of the repository: one for the `lint` gates and for the commands that fix
// links (`archive`): two walks would give the gate one set of files and the fix another.
import type { Pin, Layout } from './config.js';
import type { Dirent } from 'node:fs';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pinRe, pinTailRe, projectHintsOrNull } from './config.js';
import { msg } from './i18n.js';
import { LOG_ENTRY_HINT, LOG_FILE } from './log.js';
import { CliError, escapeRe, readText, realpathOrNull, statOrNull, toPosix } from './util.js';
import { splitLines } from './text.js';

export type FilePair = [rel: string, abs: string];

// Foreign code and service directories: the walk never enters them.
export const SKIP_DIRS = new Set(['.git', 'node_modules']);

// `.claude/worktrees` is skipped: a broken link in a worktree of another branch would turn `lint`
// red in the main tree. By path, not by name: "worktrees" also occurs meaningfully.
export const SKIP_RELS = new Set(['.claude/worktrees']);

// The first path component under `base` that is a symlink, in posix form from `base`; null when
// there are no links. A missing component and a file on a component (ENOTDIR) are not links.
export function symlinkComponent(base: string, target: string) {
  let current = base;
  for (const part of path.relative(base, target).split(path.sep)) {
    current = path.join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return toPosix(path.relative(base, current));
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      const error: NodeJS.ErrnoException = e;
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw e;
    }
  }
  return null;
}

// A live file upgrade rewrites: `text`, or `null` behind a symlink (`link`) or not in UTF-8 — its
// write would leave the project or lose bytes. One predicate for the rewrite, the check and lint.
export function livePinText(root: string, abs: string) {
  const link = symlinkComponent(root, abs);
  if (link !== null) return { text: null, link };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(abs)), link: null };
  } catch {
    return { text: null, link: null };
  }
}

// A directory the walk cannot list: path and code, unless worded.
export class UnreadableDir extends CliError {
  dir: string;
  code: string;
  constructor(dir: string, code: string, message = `${dir}: ${code}`) {
    super(message);
    this.dir = dir;
    this.code = code;
  }
}

export function readDirEntries(dir: string): string[];
export function readDirEntries(dir: string, options: { withFileTypes: true }): Dirent[];
export function readDirEntries(dir: string, options?: { withFileTypes: true }) {
  try {
    return options ? readdirSync(dir, options) : readdirSync(dir);
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    const error: NodeJS.ErrnoException = err;
    if (error.code === 'EACCES' || error.code === 'EPERM') throw new UnreadableDir(dir, error.code);
    throw err;
  }
}

// The `lint` wording for an unreadable directory; `what` says what the command cannot do.
export function wordUnreadable<T>(root: string, lang: string, what: string, walk: () => T) {
  try {
    return walk();
  } catch (e) {
    if (!(e instanceof UnreadableDir)) throw e;
    const rel = toPosix(path.relative(root, e.dir)) || '.';
    throw new UnreadableDir(e.dir, e.code, msg(lang,
      '{rel}: the directory is not readable ({code}) — {what}; restore read access or move it out of the project', { rel, code: e.code, what }));
  }
}

// Files in depth as [posix path from the root, absolute] pairs; symlinks are followed on purpose,
// real paths stop a loop. `skip` is a bound before reading: else a linked dir would take `seen`.
export function srcFiles(dir: string, rel: string, exts: string[], out: FilePair[] = [], seen: Set<string> | null = null, skip = SKIP_RELS, withinRoot?: string) {
  if (!statOrNull(dir)?.isDirectory()) return out;
  if (seen === null) {
    seen = new Set();
    const real = realpathOrNull(dir);
    if (real) seen.add(real);
  }
  for (const e of readDirEntries(dir, { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (SKIP_DIRS.has(e.name) || skip.has(childRel)) continue;
    const child = path.join(dir, e.name);
    if (withinRoot !== undefined && e.isSymbolicLink() && !insideProject(withinRoot, child)) continue;
    const st = e.isSymbolicLink() ? statOrNull(child) : e;
    if (!st) continue;
    if (st.isDirectory()) {
      if (statOrNull(path.join(child, '.git')) !== null) continue;
      const real = realpathOrNull(child);
      if (!real || seen.has(real)) continue;
      seen.add(real);
      srcFiles(child, childRel, exts, out, seen, skip, withinRoot);
    } else if (st.isFile() && exts.some((x) => e.name.toLowerCase().endsWith(x))) {
      out.push([childRel, child]);
    }
  }
  return out;
}

// All .md of a directory in depth as pairs [path from the root, absolute path].
export function mdFiles(dir: string, rel: string) {
  return srcFiles(dir, rel, ['.md']);
}

// Project-root `*.md` as [name, abs]. A symlink counts when it resolves to a regular file in the
// project that no regular root file and no path of `walked` already covers: the non-link path wins.
export function rootMarkdown(root: string, walked: FilePair[] = []) {
  const entries = readdirSync(root, { withFileTypes: true }).filter((e) => e.name.toLowerCase().endsWith('.md'));
  const seen = new Set<string | null>();
  if (entries.some((e) => e.isSymbolicLink())) {
    for (const [, abs] of walked) seen.add(realpathOrNull(abs));
    for (const e of entries) if (e.isFile()) seen.add(realpathOrNull(path.join(root, e.name)));
  }
  const out: FilePair[] = [];
  for (const e of entries) {
    const abs = path.join(root, e.name);
    if (e.isSymbolicLink()) {
      const real = insideProject(root, abs) && statOrNull(abs)?.isFile() ? realpathOrNull(abs) : null;
      if (real === null || seen.has(real)) continue;
      seen.add(real);
    } else if (!e.isFile()) {
      continue;
    }
    out.push([e.name, abs]);
  }
  return out;
}

// The files gate 1 checks; migrate counts links to a copy it would delete over the same set.
export function linkGateFiles(root: string, dirs: Layout) {
  const files = [...mdFiles(dirs.docs, '')];
  files.push(...rootMarkdown(root, files));
  return files;
}

// A directory entry by its target when it is a symlink resolving inside the project; a symlink
// leading outside is not followed and stays itself.
export function resolvedEntry(root: string, dir: string, e: Dirent) {
  if (!e.isSymbolicLink()) return e;
  const abs = path.join(dir, e.name);
  return (insideProject(root, abs) && statOrNull(abs)) || e;
}

export function insideProject(root: string, abs: string) {
  const real = realpathOrNull(abs);
  const base = realpathOrNull(root);
  if (!real || !base) return false;
  const rel = path.relative(base, real);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// The directory the relative links of a listed file resolve from: the real place of the file in
// the project, since the walk may list it through a symlinked alias of its directory.
export function linkBase(root: string, rel: string, abs: string) {
  const real = insideProject(root, abs) ? realpathOrNull(abs) : null;
  return real === null ? path.posix.dirname(rel) : path.posix.dirname(toPosix(path.relative(realpathOrNull(root) ?? root, real)));
}

// All markdown of the repository: root files plus every directory in depth, except foreign and
// service ones.
export function repoMarkdown(root: string) {
  const lang = projectHintsOrNull(root)?.lang ?? 'ru';
  return wordUnreadable(root, lang, msg(lang, 'links in it cannot be updated'),
    () => srcFiles(root, '', ['.md', '.mdc'], [], null, SKIP_RELS, root));
}

// Live markdown: `docs/**` and root `*.md` without records of a moment — ADRs, the archive and task
// cards: a version in them is evidence of what was and is not rewritten.
function liveMarkdown(root: string, docs: string, prefix: string) {
  const archive = new RegExp(`^${escapeRe(docs)}/archive/${escapeRe(prefix)}-\\d`);
  const card = new RegExp(`^${escapeRe(prefix)}-\\d+(?:\\.\\d+)?-.+\\.[Mm][Dd]$`);
  const files = mdFiles(path.join(root, docs), docs);
  files.push(...rootMarkdown(root, files));
  return files.filter(([rel]) => !rel.startsWith(`${docs}/adr/`)
    && (!rel.startsWith(`${docs}/archive/`) || rel === `${docs}/archive/${LOG_FILE}`)
    && !archive.test(rel)
    && !card.test(path.posix.basename(rel)));
}

export function livingDocEntries(root: string, dirs: Layout) {
  const docs = typeof dirs === 'string' ? dirs : dirs.docs;
  const docsAbs = path.resolve(root, docs);
  const base = realpathOrNull(root);
  const inside = (abs: string) => {
    const real = realpathOrNull(abs);
    if (!real || !base) return false;
    const rel = path.relative(base, real);
    return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };
  const out = [];
  const walk = (dir: string, rel: string) => {
    if (!inside(dir)) return;
    for (const entry of readDirEntries(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name) || entry.name === 'backlog' || entry.name === 'archive') continue;
      const abs = path.join(dir, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const st = statOrNull(abs);
      if (!st) continue;
      if (st.isDirectory()) {
        if (statOrNull(path.join(abs, '.git')) !== null) continue;
        walk(abs, childRel);
      } else if (st.isFile()) {
        out.push({ rel: toPosix(path.relative(root, abs)), abs, docsRel: childRel,
          size: st.size, isMarkdown: /\.md$/i.test(entry.name) });
      }
    }
  };
  walk(docsAbs, '');
  for (const [rel, abs] of rootMarkdown(root)) {
    const st = statOrNull(abs);
    if (st?.isFile() && /^README.*\.md$/i.test(rel)) {
      out.push({ rel: toPosix(rel), abs, docsRel: rel, size: st.size, isMarkdown: true });
    }
  }
  return out;
}

// Live files with an executable pin: liveMarkdown, every package.json, the known CI files of the
// root and of CI directories — they describe the current run and move together (ADR-048).
const CI_ROOT_FILES = new Set([
  '.gitlab-ci.yml', '.gitlab-ci.yaml', '.travis.yml', '.circleci.yml',
  'azure-pipelines.yml', 'azure-pipelines.yaml', 'bitbucket-pipelines.yml',
  '.drone.yml', 'appveyor.yml', 'buildspec.yml', 'Jenkinsfile',
]);
const CI_DIRS: [string, string[]][] = [
  ['.github/workflows', ['.yml', '.yaml']],
  ['.github/actions', ['.yml', '.yaml']],
  ['.circleci', ['.yml', '.yaml']],
  ['.buildkite', ['.yml', '.yaml']],
];

// A journal entry of `<docs>/archive/LOG.md` records a moment, its header stays live: one rule for
// the pin gate, the `upgrade` rewrite and its stale-pin check.
export function isJournalLine(rel: string, docs: string, line: string) {
  return rel === `${docs}/archive/${LOG_FILE}` && LOG_ENTRY_HINT.test(line);
}

export function livePinFiles(root: string, docs: string, prefix: string) {
  const files = liveMarkdown(root, docs, prefix);
  // exact package.json basename; suffixes such as old-package.json are historical or fixtures.
  for (const file of srcFiles(root, '', ['.json'], [], null, SKIP_RELS)) {
    if (path.posix.basename(file[0]) === 'package.json') files.push(file);
  }
  for (const name of CI_ROOT_FILES) {
    const abs = path.join(root, name);
    if (statOrNull(abs)?.isFile()) files.push([name, abs]);
  }
  for (const [dir, exts] of CI_DIRS) {
    for (const file of srcFiles(path.join(root, dir), dir, exts)) files.push(file);
  }
  return files;
}

// Every stale pin of the live files, read-only: a `pinRe` match off `form.pin` or a pin with a
// tail, outside a journal entry. `lint` reports these; `upgrade` rewrites only the first kind.
export function stalePins(root: string, docs: string, prefix: string, form: Pin, read = readText) {
  const re = pinRe(form);
  const tailed = pinTailRe(form);
  const out: { abs: string; lineNo: number; match: RegExpMatchArray; suffixed?: boolean }[] = [];
  for (const [rel, abs] of livePinFiles(root, docs, prefix)) {
    splitLines(read(abs)).forEach((line, i) => {
      if (isJournalLine(rel, docs, line)) return;
      for (const match of line.matchAll(re)) {
        if (match[1] !== form.pin) out.push({ abs, lineNo: i + 1, match });
      }
      for (const match of line.matchAll(tailed)) out.push({ abs, lineNo: i + 1, match, suffixed: true });
    });
  }
  return out;
}
