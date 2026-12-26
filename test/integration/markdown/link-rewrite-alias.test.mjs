import { gitAll, makeProject, put, read } from '../../support/project.mjs';
import { ruCard, ruOutcome, ruResult } from '../../support/i18n.mjs';
import { runCli } from '../../support/cli.mjs';
// A card listed only through a symlinked alias of its directory still has its links rewritten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';

test('mv rewrites the link of a card that the walk lists only through an alias of the status tree', { skip: process.platform === 'win32' }, async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  put(root, 'docs/backlog/triage/BS-1-a.md', '# BS-1 · a\n');
  put(root, 'docs/backlog/queue/BS-2-b.md', '# BS-2 · b\n\nSee [a](../triage/BS-1-a.md).\n');
  put(root, 'docs/backlog/deferred/BS-3-c.md', '# BS-3 · c\n\nSee [a](../triage/BS-1-a.md).\n');
  symlinkSync(`${root}/docs/backlog`, `${root}/aa-alias`);
  const r = await runCli(root, ['mv', '1', 'queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-2-b.md'), /See \[a\]\(BS-1-a\.md\)\./);
  assert.match(read(root, 'docs/backlog/deferred/BS-3-c.md'), /See \[a\]\(\.\.\/queue\/BS-1-a\.md\)\./);
});

test('fold rewrites the link of a card that the walk lists only through an alias of the status tree', { skip: process.platform === 'win32' }, async (t) => {
  const root = makeProject(t, { lang: 'ru' });
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/archive/BS-1-alpha/task.md', ruCard('BS-1', 'Alpha', { area: '[x](../../reference/README.md)' }));
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', `${ruOutcome('completed')}. One-line summary.`));
  put(root, 'docs/backlog/queue/BS-2-b.md', '# BS-2 · b\n\nSee [done](../../archive/BS-1-alpha/result.md).\n');
  symlinkSync(`${root}/docs/backlog`, `${root}/aa-alias`);
  gitAll(root);
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-2-b.md'), /See \[done\]\(\.\.\/\.\.\/archive\/LOG\.md#bs-1\)\./);
});
