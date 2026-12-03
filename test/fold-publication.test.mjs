import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BIN, REPO, cleanup, cli, gitAll, makeProject, put, read, run } from './helpers.mjs';

const dir = 'docs/archive/BS-1-sample';
const minor = `${dir}/minor/BS-1.1-evidence.md`;
const attachment = `${dir}/evidence file.txt`;
const subject = 'BS-1: Record the sample';
const resultLine = 'Keep this result detail.';
const minorLine = 'Keep this minor detail.';
const posix = { skip: process.platform === 'win32' && 'This fixture uses POSIX Bash from PATH; native Git Bash is verified separately.' };

const blocks = (text) => [...text.matchAll(/^```bash\n([\s\S]*?)^```$/gm)].map((m) => m[1]);

function recipe() {
  const en = blocks(read(REPO, 'templates/en/docs/archive/README.md'));
  const ru = blocks(read(REPO, 'templates/docs/archive/README.md'));
  assert.equal(en.length, 4, 'the archive guide must provide all four comparison snippets');
  assert.deepEqual(ru, en, 'both archive guides use the same commands');
  assert.deepEqual(blocks(read(REPO, 'docs/archive/README.md')), en, 'the rendered archive guide agrees');
  return en;
}

function shell(root, script, vars = {}) {
  const r = spawnSync('bash', ['-c', script], { cwd: root, env: { ...process.env, ...vars }, encoding: 'utf8' });
  assert.ifError(r.error);
  assert.equal(r.signal, null);
  return r;
}

function exit(r, expected = 0) {
  assert.equal(r.status, expected, `${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

function pass(root, ...args) {
  const r = cli(root, args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.out}\n${r.err}`);
  return r.out;
}

function fixture(t, { withMinor = false, withAttachment = false } = {}) {
  const root = makeProject();
  t.after(() => cleanup(root));
  run(root, ['config', 'core.hooksPath', '.git/test-hooks']);
  run(root, ['config', 'i18n.commitEncoding', 'UTF-8']);
  gitAll(root);
  put(root, `${dir}/task.md`, '# BS-1 · Sample\n\n## Context\n\nA complete task.  \n\nUnicode: café.\n');
  put(root, `${dir}/result.md`, `# BS-1 · Result\n\nCompleted: stored the sample.\n\n${resultLine}\n`);
  if (withMinor) put(root, minor, `# BS-1.1 · Evidence\n\n## Evidence\n\n${minorLine}\n`);
  if (withAttachment) {
    put(root, attachment, 'Saved evidence.\n');
    gitAll(root, subject);
  }
  const draft = withAttachment ? '.git/BACKSLOP_DRAFT' : '.git/BACKSLOP_DRAFT-1';
  exit(shell(root, '"$node" "$bin" fold 1 > "$draft"', { node: process.execPath, bin: BIN, draft }));
  run(root, ['add', '-A']);
  const journal = read(root, 'docs/archive/LOG.md');
  const revision = journal.split('\n').find((line) => line.startsWith('- <a id="bs-1"')).split(' · ')[3].replaceAll('`', '');
  return { root, draft, revision };
}

function commit(root, draft) {
  run(root, ['commit', '--cleanup=verbatim', '-F', draft]);
  return run(root, ['rev-parse', 'HEAD']).stdout.trim();
}

test('fold publication: normal draft compares byte for byte at the recorded commit', posix, (t) => {
  const [extract, compare] = recipe();
  const { root, draft, revision } = fixture(t, { withMinor: true });
  assert.equal(revision, '—');
  const final = commit(root, draft);
  run(root, ['commit', '--allow-empty', '-m', 'Later commit']);
  const vars = { final, draft };
  exit(shell(root, extract, vars));
  exit(shell(root, compare, vars));
  assert.match(pass(root, 'show', '1'), /Keep this result detail/);
  assert.ok(pass(root, 'show', '1.1').includes(minorLine));
});

test('fold publication: intentionally changing only the subject is allowed', posix, (t) => {
  const [extract, compare, compareAfterSubject] = recipe();
  const { root, draft } = fixture(t);
  put(root, `${draft}.edited`, read(root, draft).replace(/^[^\n]*/, subject));
  const vars = { final: commit(root, `${draft}.edited`), draft };
  exit(shell(root, extract, vars));
  assert.equal(read(root, `${draft}.committed`).split('\n')[0], subject);
  exit(shell(root, compare, vars), 1);
  exit(shell(root, compareAfterSubject, vars));
});

for (const [label, lostLine, lostId] of [['result', resultLine, '1'], ['minor', minorLine, '1.1']]) {
  test(`fold publication: a hook drops ${label} text while show and lint still exit zero`, posix, (t) => {
    const [extract, compare, compareAfterSubject] = recipe();
    const { root, draft } = fixture(t, { withMinor: true });
    assert.match(read(root, draft), /--- docs\/archive\/BS-1-sample\/minor\/BS-1\.1-evidence\.md ---/);
    const hook = '.git/test-hooks/prepare-commit-msg';
    put(root, hook, `#!/bin/sh\nsed '/^> ${lostLine.slice(0, -1)}[.]$/d' "$1" > "$1.tmp" && mv "$1.tmp" "$1"\n`);
    chmodSync(path.join(root, hook), 0o755);
    const vars = { final: commit(root, draft), draft };
    exit(shell(root, extract, vars));
    for (const comparison of [compare, compareAfterSubject]) {
      assert.ok(exit(shell(root, comparison, vars), 1).includes(`-> ${lostLine}`));
    }
    const main = pass(root, 'show', '1');
    const entry = pass(root, 'show', '1.1');
    assert.match(main, /^# BS-1 · Sample$/m);
    assert.match(main, /^# BS-1 · Result$/m);
    assert.match(entry, /^# BS-1\.1 · Evidence$/m);
    assert.ok(!(lostId === '1' ? main : entry).includes(lostLine));
    pass(root, 'lint');
  });
}

test('fold publication: named revision keeps the task, result, minor and attachment paths', posix, (t) => {
  const [, , , verifyPath] = recipe();
  const { root, draft, revision } = fixture(t, { withMinor: true, withAttachment: true });
  const final = commit(root, draft);
  assert.match(revision, /^[0-9a-f]{10}$/);
  for (const expected_path of [`${dir}/task.md`, `${dir}/result.md`, minor, attachment]) {
    exit(shell(root, verifyPath, { revision, final, expected_path }));
  }
  const missing = shell(root, verifyPath, { revision, final, expected_path: `${dir}/missing.txt` });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /missing\.txt/);
  const beforeRevision = run(root, ['rev-parse', `${revision}^`]).stdout.trim();
  exit(shell(root, verifyPath, { revision, final: beforeRevision, expected_path: attachment }), 1);
  assert.ok(pass(root, 'show', '1').includes(attachment));
  assert.ok(pass(root, 'show', '1.1').includes(minorLine));
  pass(root, 'lint');
});
