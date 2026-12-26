// Shared helpers of src/lib/util.ts that several commands lean on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, gitCause, insideRepo, isSameTree, lsFiles, porcelainPaths, repoRevParse } from '../../../dist/lib/util.js';
import { scannedCode } from '../../contract/validation/comment-scan.mjs';
import { gitAll, makeProject, put, runGit as run } from '../../support/project.mjs';

// A non-ASCII (Cyrillic) file stem: git quotes such paths, and the readers must undo the quoting.
const STEM = String.fromCodePoint(0x442, 0x435, 0x441, 0x442);
// Runs `fn` with process.env patched; git inherits the environment of this process.
function withEnv(patch, fn) {
  const saved = Object.fromEntries(Object.keys(patch).map((key) => [key, process.env[key]]));
  Object.assign(process.env, patch);
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('insideRepo: a repository is true; no repository and no git binary are false', (t) => {
  const repo = makeProject(t);
  const plain = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-plain-')));
  const empty = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-nogit-')));
  t.after(() => {
    rmSync(plain, { recursive: true, force: true });
    rmSync(empty, { recursive: true, force: true });
  });
  assert.equal(insideRepo(repo), true);
  assert.equal(withEnv({ GIT_CEILING_DIRECTORIES: path.dirname(plain) }, () => insideRepo(plain)), false);
  assert.equal(withEnv({ PATH: empty }, () => insideRepo(repo)), false);
});

test('insideRepo: any other git failure is a CliError with the git cause', { skip: process.platform === 'win32' }, (t) => {
  const repo = makeProject(t);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => rmSync(shim, { recursive: true, force: true }));
  const owner = { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  assert.throws(() => withEnv(owner, () => insideRepo(repo, 'en')),
    (e) => e instanceof CliError && /^git rev-parse --is-inside-work-tree: fatal: detected dubious ownership/.test(e.message));
  writeFileSync(path.join(shim, 'git'), '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 });
  assert.throws(() => withEnv({ PATH: `${shim}${path.delimiter}${process.env.PATH}` }, () => insideRepo(repo, 'en')),
    (e) => e instanceof CliError && e.message === 'git rev-parse --is-inside-work-tree: killed by SIGKILL');
  writeFileSync(path.join(shim, 'git'), '#!/bin/sh\necho "fatal: not a git repository" >&2\nexit 1\n', { mode: 0o755 });
  assert.throws(() => withEnv({ PATH: `${shim}${path.delimiter}${process.env.PATH}` }, () => insideRepo(repo, 'en')),
    (e) => e instanceof CliError && e.message === 'git rev-parse --is-inside-work-tree: fatal: not a git repository',
    'only exit 128 with that text means no repository');
});

test('isSameTree: realpath when both sides resolve; two unresolved paths never match', () => {
  const raw = mkdtempSync(path.join(os.tmpdir(), 'backslop-tree-'));
  try {
    assert.equal(isSameTree(raw, `${raw}/.`), true);
    assert.equal(isSameTree(raw, realpathSync(raw)), true, 'a symlinked tmpdir is the same tree');
    assert.equal(isSameTree(path.join(raw, 'gone'), path.join(raw, 'gone')), false, 'two missing paths');
    assert.equal(isSameTree(raw, path.join(raw, 'gone')), false);
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
});

test('porcelainPaths: files from the repository root, both names of a rename, non-ASCII unquoted', (t) => {
  const root = makeProject(t);
  const plain = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-plain-')));
  t.after(() => rmSync(plain, { recursive: true, force: true }));
  put(root, 'docs/old.md', 'old\n');
  gitAll(root);
  run(root, ['mv', 'docs/old.md', 'docs/new.md']);
  put(root, `docs/${STEM}.md`, 'new\n');
  put(root, 'notes/deep/a.md', 'untracked\n');
  assert.deepEqual(porcelainPaths(root).sort(), ['docs/new.md', 'docs/old.md', `docs/${STEM}.md`, 'notes/deep/a.md'].sort());
  assert.equal(withEnv({ GIT_CEILING_DIRECTORIES: path.dirname(plain) }, () => porcelainPaths(plain)), null);
});

test('lsFiles: a non-ASCII path arrives unquoted; a git failure is a CliError', (t) => {
  const root = makeProject(t);
  const plain = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-plain-')));
  t.after(() => rmSync(plain, { recursive: true, force: true }));
  put(root, 'lib/a.js', '');
  put(root, `lib/${STEM}.js`, '');
  run(root, ['add', 'lib']);
  put(root, 'lib/new.js', '');
  assert.deepEqual(lsFiles(root, ['lib']), ['lib/a.js', `lib/${STEM}.js`]);
  assert.deepEqual(lsFiles(root, ['lib'], ['--others', '--exclude-standard']), ['lib/new.js']);
  assert.throws(() => withEnv({ GIT_CEILING_DIRECTORIES: path.dirname(plain) }, () => lsFiles(plain, ['lib'], [], 'en')),
    (e) => e instanceof CliError && e.message.startsWith('git ls-files -z -- lib: '));
});

test('scannedCode: a staged non-ASCII file is judged, a tracked file deleted from the tree is not', (t) => {
  const root = makeProject(t);
  put(root, 'lib/a.js', '');
  put(root, `lib/${STEM}.js`, '');
  put(root, 'lib/gone.js', '');
  run(root, ['add', 'lib']);
  rmSync(path.join(root, 'lib/gone.js'));
  assert.deepEqual(scannedCode(root, ['lib']), { files: ['lib/a.js', `lib/${STEM}.js`], empty: [] });
});

test('repoRevParse: returns flag lines, null outside git, and throws naming all flags on failure', { skip: process.platform === 'win32' }, (t) => {
  const repo = makeProject(t);
  const plain = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-plain-')));
  const empty = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-nogit-')));
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => {
    rmSync(plain, { recursive: true, force: true });
    rmSync(empty, { recursive: true, force: true });
    rmSync(shim, { recursive: true, force: true });
  });
  put(repo, 'sub/note.md', 'x\n');
  assert.deepEqual(repoRevParse(repo, ['--show-prefix']), ['']);
  assert.deepEqual(repoRevParse(path.join(repo, 'sub'), ['--show-prefix']), ['sub/']);
  assert.equal(withEnv({ GIT_CEILING_DIRECTORIES: path.dirname(plain) }, () => repoRevParse(plain, ['--show-prefix'])), null);
  assert.equal(withEnv({ PATH: empty }, () => repoRevParse(repo, ['--show-prefix'])), null);
  writeFileSync(path.join(shim, 'git'), '#!/bin/sh\necho "fatal: failed" >&2\nexit 128\n', { mode: 0o755 });
  assert.throws(
    () => withEnv({ PATH: `${shim}${path.delimiter}${process.env.PATH}` }, () => repoRevParse(repo, ['--git-common-dir', '--show-toplevel'], 'en')),
    (e) => e instanceof CliError && e.message === 'git rev-parse --is-inside-work-tree --git-common-dir --show-toplevel: fatal: failed',
  );
});

test('gitCause: signal beats secondary EPIPE while other spawn errors keep priority', () => {
  const epipe = Object.assign(new Error('spawnSync git EPIPE'), { code: 'EPIPE' });
  const timeout = Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' });
  assert.equal(gitCause({ status: null, signal: 'SIGKILL', error: epipe, stderr: '' }, 'en'), 'killed by SIGKILL');
  assert.equal(gitCause({ status: null, signal: 'SIGTERM', error: timeout, stderr: '' }, 'en'), 'spawnSync git ETIMEDOUT');
  assert.equal(gitCause({ status: null, signal: null, error: epipe, stderr: '' }, 'en'), 'spawnSync git EPIPE');
});
