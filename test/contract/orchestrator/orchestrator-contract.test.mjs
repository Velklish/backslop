import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { runShell } from '../../../dist/lib/util.js';
import { runCli } from '../../support/cli.mjs';
import { cleanup, gitAll, makeProject, put, runGit } from '../../support/project.mjs';

test('status --json: exact rows for all five statuses and archive count', async (t) => {
  const root = makeProject(t, { git: false });
  const card = (status, n, fields = '') => {
    const file = `docs/backlog/${status}/BS-${n}-example.md`;
    put(root, file, `# BS-${n} · Example\n\n${fields}\n`);
    return { id: `BS-${n}`, file, title: 'Example', created: null, cost: null };
  };
  const expected = {
    prefix: 'BS', docs: 'docs',
    active: [{ ...card('active', 1, '- **Taken:** 2026-01-01'), taken: '2026-01-01' }],
    queue: [{ ...card('queue', 2, '- **Order:** 10'), order: 10 }],
    deferred: [{ ...card('deferred', 3, '## Deferred\n\nWaiting'), deferred: 'Waiting' }],
    triage: [card('triage', 4)],
    minor: [{ ...card('minor', 5, '- **Cost:** minor'), cost: 'minor', area: null }],
    archive: 1,
  };
  put(root, 'docs/archive/BS-6-old/task.md', '# BS-6 · Old\n');
  const r = await runCli(root, ['status', '--json']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), expected);
});

test('readiness --json: unknown exits 2 and supported exits 0', async (t) => {
  const root = makeProject(t, { git: false });
  const dir = 'docs/archive/BS-1-example';
  put(root, `${dir}/task.md`, '# BS-1 · Example\n\n## Outcome criteria\n\n- C1: Export\n');
  const rules = (state) => ['require-criterion-responses', 'require-supported-criteria']
    .map((id) => ({ id, enabled: false, state }));
  const unknown = await runCli(root, ['readiness', '1', '--json']);
  assert.equal(unknown.code, 2, unknown.err);
  assert.deepEqual(JSON.parse(unknown.out), {
    id: 'BS-1', title: 'Example', outcome: null, status: 'unknown',
    criteria: [{ id: 'C1', text: 'Export', state: 'UNKNOWN', explanation: null }],
    gaps: { state: 'unknown', entries: [] },
    issues: [
      { file: 'result', section: 'criteria', code: 'missing-section', line: null, id: null },
      { file: 'result', section: 'gaps', code: 'missing-section', line: null, id: null },
      { file: 'result', section: 'criteria', code: 'missing-response', line: null, id: 'C1' },
      { file: 'result', section: null, code: 'missing-outcome', line: null, id: null },
    ],
    rules: rules('unknown'),
  });
  put(root, `${dir}/result.md`, '# BS-1 · Result\n\nCompleted.\n\n## Outcome criteria\n\n- C1: SUPPORTED | Report\n\n## Unresolved gaps\n\nNO_KNOWN_GAPS\n');
  const supported = await runCli(root, ['readiness', '1', '--json']);
  assert.equal(supported.code, 0, supported.err);
  assert.deepEqual(JSON.parse(supported.out), {
    id: 'BS-1', title: 'Example', outcome: 'completed', status: 'supported',
    criteria: [{ id: 'C1', text: 'Export', state: 'SUPPORTED', explanation: 'Report' }],
    gaps: { state: 'none-claimed', entries: [] }, issues: [], rules: rules('met'),
  });
});

test('gates forwards 2 MiB to an in-memory stream without truncation', async (t) => {
  const bytes = 2 * 1024 * 1024;
  const command = `"${process.execPath}" -e "process.stdout.write('x'.repeat(${bytes}))"`;
  const root = makeProject(t, { git: false, gates: [command] });
  const result = await runCli(root, ['gates', '--json']);
  assert.equal(result.code, 0);
  assert.equal(Buffer.byteLength(result.err), bytes);
  assert.ok(/^x+$/.test(result.err));
});

const noisy = `"${process.execPath}" -e "console.log('child-out'); console.error('child-err')"`;
const fail = `"${process.execPath}" -e "process.exit(7)"`;

for (const [flags, commands, codes, exit] of [
  [[], [noisy], [0], 0],
  [[], [fail, noisy], [7], 1],
  [['--keep-going'], [fail, noisy], [7, 0], 1],
]) {
  test(`${['gates', '--json', ...flags].join(' ')}: reports ${codes.length} of ${commands.length} gates`, async (t) => {
    const root = makeProject(t, { git: false, gates: commands });
    const r = await runCli(root, ['gates', '--json', ...flags]);
    assert.equal(r.code, exit, r.err);
    assert.equal(r.err, codes.includes(0) ? 'child-out\nchild-err\n' : '');
    const report = JSON.parse(r.out);
    const gates = codes.map((code, i) => {
      const ms = report.gates[i].ms;
      assert.ok(Number.isInteger(ms) && ms >= 0);
      return { command: commands[i], code, signal: null, error: null, ms, when: null };
    });
    assert.deepEqual(report, {
      gates, total: commands.length, green: codes.filter((c) => c === 0).length,
      skipped: commands.length - codes.length, outOfScope: 0, scope: null, tree: null,
    });
  });
}

test('runShell forwards in-memory streams and keeps captured stdout private', () => {
  for (const capture of [false, true]) {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const result = runShell(noisy, { stdin: new PassThrough(), stdout, stderr, capture });
    assert.equal(result.code, 0, result.error);
    assert.equal(stdout.read()?.toString() ?? '', capture ? '' : 'child-out\n');
    assert.equal(stderr.read().toString(), 'child-err\n');
    assert.equal(result.stdout, capture ? 'child-out\n' : null);
  }
});

test('tracks --json: the worktree includes raw porcelain status columns', async (t) => {
  const root = makeProject(t);
  put(root, 'a.txt', 'before\n');
  gitAll(root);
  const head = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  const other = `${root}-other`;
  runGit(root, ['worktree', 'add', '-q', '-b', 'track-a', other]);
  t.after(() => cleanup(other));
  put(other, 'a.txt', 'after\n');
  put(other, 'new.txt', 'new\n');
  const r = await runCli(root, ['tracks', '--json']);
  assert.equal(r.code, 0, r.err);
  const otherPath = realpathSync.native(other).replaceAll('\\', '/');
  assert.deepEqual(JSON.parse(r.out), {
    total: 1,
    tracks: [{
      kind: 'worktree', path: otherPath, branch: 'track-a', head, merged: true,
      pending: [], dirty: [' M a.txt', '?? new.txt'], prunable: false, locked: false,
    }],
  });
});
