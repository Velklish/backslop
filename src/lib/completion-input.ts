import type { Project } from './config.js';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { msg } from './i18n.js';
import { logFile } from './log.js';
import { CliError, readText, toPosix } from './util.js';

const outside = (rel: string) => rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);

export function resolveCompletionPath({ root, cfg }: Project, file: string) {
  const rel = path.relative(root, file);
  const refuse = () => new CliError(msg(cfg.lang, '{rel}: completion records must resolve inside the project', { rel: toPosix(rel) }));
  if (outside(rel)) throw refuse();
  try {
    const base = realpathSync.native(root);
    let resolved = base;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      const next = path.join(resolved, part);
      let stat;
      try { stat = lstatSync(next); } catch (e) {
        if (!(e instanceof Error)) throw e;
        const error: NodeJS.ErrnoException = e;
        if (error.code === 'ENOENT') return null;
        throw e;
      }
      resolved = stat.isSymbolicLink() ? realpathSync.native(next) : next;
      if (outside(path.relative(base, resolved))) throw refuse();
    }
    return resolved;
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw unreadable(cfg.lang, toPosix(rel), e);
  }
}

export function checkCompletionLayout(project: Project) {
  resolveCompletionPath(project, project.dirs.backlog);
  resolveCompletionPath(project, logFile(project.dirs));
}

export function readCompletionRecord(project: Project, file: string) {
  const resolved = resolveCompletionPath(project, file);
  if (resolved === null) return null;
  const { root, cfg } = project;
  const rel = toPosix(path.relative(root, file));
  try {
    if (!statSync(resolved).isFile()) throw new CliError(msg(cfg.lang, '{rel}: expected a regular completion record file', { rel }));
    return readText(resolved);
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw unreadable(cfg.lang, rel, e);
  }
}

function unreadable(lang: string, rel: string, cause: unknown) {
  return new CliError(msg(lang, '{rel}: could not read or resolve the completion record ({code})', { rel, code: cause instanceof Error && 'code' in cause ? String(cause.code) : undefined }), { cause });
}
