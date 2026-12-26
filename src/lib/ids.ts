// Task ids: the `<prefix>-N[.k]` form, its parsing, the slug and file stem, the commit subject.
// A leaf module: src/lib/log.ts reads ids too and cannot import src/lib/tasks.ts.
import { escapeRe } from './util.js';

export interface TaskId { num: number; sub: number | null }

export const SLUG_SRC = '[a-z0-9]+(?:-[a-z0-9]+)*';

export function formatId(prefix: string, num: string | number, sub: number | string | null = null) {
  return sub === null || sub === undefined ? `${prefix}-${num}` : `${prefix}-${num}.${sub}`;
}

// «12», «BS-12», «12.3», «bs-12.3» → { num, sub }; anything else → null.
export function matchId(raw: string, prefix: string) {
  const m = String(raw ?? '').trim().match(new RegExp(`^(?:${escapeRe(prefix)}-)?(\\d+)(?:\\.(\\d+))?$`, 'i'));
  return m ? { num: Number(m[1]), sub: m[2] === undefined ? null : Number(m[2]) } : null;
}

// Stem of a task file name or archive directory; groups: number, sub-number, slug.
export function taskStemSrc(prefix: string) {
  return `${escapeRe(prefix)}-(\\d+)(?:\\.(\\d+))?-(${SLUG_SRC})`;
}

// A commit subject of the task: `<prefix>-N:` or `<prefix>-N.k:`, numbers compared numerically.
export function taskSubjectRe(prefix: string, id: TaskId) {
  return new RegExp(`^${escapeRe(prefix)}-0*${id.num}${id.sub === null ? '' : `\\.0*${id.sub}`}:`);
}
