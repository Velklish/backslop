import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveNpmCommand } from '../../../scripts/release.mjs';
import { REPO, cleanup, gitAll, makeProject, put, read, runGit, toolCopy } from '../../support/project.mjs';

const RELEASE = path.join(REPO, 'scripts', 'release.mjs');
const posix = { skip: process.platform === 'win32' };
const version = '0.2.0';
const refs = 'origin refs/heads/main refs/tags/v0.2.0';
const dryPush = `git push --atomic --dry-run ${refs}`;
const push = `git push --atomic ${refs}`;
const status = 'git status --porcelain --untracked-files=normal';
const sequence = [
  'git branch --show-current',
  status,
  'git rev-parse --verify --quiet refs/tags/v0.2.0',
  'git ls-remote --exit-code --tags origin refs/tags/v0.2.0',
  'git fetch origin',
  'git merge-base --is-ancestor refs/remotes/origin/main HEAD',
  'npm test',
  'npm run lint',
  'npm pack --dry-run',
  status,
  'git tag v0.2.0',
  dryPush,
  'npm publish',
  push,
];

function manifests(root) {
  put(root, 'package.json', JSON.stringify({ name: 'backslop', type: 'module', version }, null, 2) + '\n');
  put(root, 'package-lock.json', JSON.stringify({
    version, packages: { '': { version }, 'node_modules/example': { version: '1.0.0' } },
  }) + '\n');
  put(root, 'backslop.json', JSON.stringify({ prefix: 'BS', docs: 'docs', lang: 'en', gates: [], version }) + '\n');
}

function fixture(t, realGit = false) {
  const root = makeProject(t, { git: realGit });
  manifests(root);
  const shim = `#!/bin/sh
cmd="\${0##*/} $*"
echo "$cmd" >> release.log
if [ "$cmd" = "$FAKE_FAIL" ]; then exit 7; fi
case "$cmd" in
  'git branch --show-current') echo "\${FAKE_BRANCH:-main}" ;;
  'git status '*) if [ "$FAKE_DIRTY" ] || [ -f generated.txt ]; then echo '?? generated.txt'; fi ;;
  'git rev-parse '*) [ "$FAKE_LOCAL_TAG" ] || exit 1 ;;
  'git ls-remote '*) [ "$FAKE_REMOTE_TAG" ] || exit 2 ;;
  'git merge-base '*) [ -z "$FAKE_DIVERGED" ] || exit 1 ;;
  'npm pack --dry-run') if [ "$FAKE_GATE_DIRTY" ]; then touch generated.txt; fi ;;
esac
exit 0
`;
  for (const name of realGit ? ['npm'] : ['git', 'npm']) {
    put(root, `fake-bin/${name}`, shim);
    chmodSync(path.join(root, 'fake-bin', name), 0o755);
  }
  return root;
}

function release(root, args, overrides = {}) {
  const env = { ...process.env, PATH: `${root}/fake-bin${path.delimiter}${process.env.PATH}`, ...overrides };
  delete env.npm_execpath;
  const r = spawnSync(process.execPath, [RELEASE, ...args], { cwd: root, env, encoding: 'utf8' });
  assert.ifError(r.error);
  const log = existsSync(path.join(root, 'release.log')) ? read(root, 'release.log').trim().split('\n') : [];
  return { ...r, log };
}

for (const flags of [[], ['--no-publish'], ['--publish']]) {
  test(`release ${flags[0] ?? 'by default'}: ordered preflight, gates and atomic push`, posix, (t) => {
    const r = release(fixture(t), [version, ...flags]);
    assert.equal(r.status, 0, r.stderr);
    const publish = flags.includes('--publish');
    assert.deepEqual(r.log, publish ? sequence : sequence.filter((line) => line !== 'npm publish'));
    assert.match(r.stdout, publish ? /backslop@0\.2\.0 is published/ : /npm publish was not run/);
  });
}

test('release explains the default and rejects invalid arguments before running commands', (t) => {
  const root = fixture(t);
  const help = release(root, ['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Git only by default; --publish also publishes to npm/);
  for (const [args, reason] of [
    [['v0.2.0'], /one argument of the form X\.Y\.Z/],
    [[version, '--nope'], /unknown flag --nope/],
    [[version, '--publish', '--no-publish'], /--publish.*--no-publish/],
    [[version, '--bump', '--publish'], /--bump.*--publish/],
    [[version, '--bump', '--no-publish'], /--bump.*--no-publish/],
    [['0.1.0', '--bump'], /bump goes only upward/],
  ]) {
    const r = release(root, args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, reason);
    assert.deepEqual(r.log, []);
  }
});

for (const [file, field] of [
  ['package.json', 'version'],
  ['backslop.json', 'version'],
  ['package-lock.json', 'version'],
  ['package-lock.json', 'packages[""].version'],
]) {
  test(`release refuses a stale ${file} ${field} before git`, (t) => {
    const root = fixture(t);
    const data = JSON.parse(read(root, file));
    const target = field === 'version' ? data : data.packages[''];
    target.version = '0.1.0';
    put(root, file, JSON.stringify(data));
    const r = release(root, [version]);
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(file), r.stderr);
    assert.match(r.stderr, /0\.1\.0.*0\.2\.0/);
    assert.deepEqual(r.log, []);
  });
}

test('release stops at the failed preflight or gate and never tags', posix, (t) => {
  for (const [env, reason, count] of [
    [{ FAKE_BRANCH: 'topic' }, /current branch is “topic”/, 1],
    [{ FAKE_DIRTY: '1' }, /working tree is dirty/, 2],
    [{ FAKE_LOCAL_TAG: '1' }, /local tag v0\.2\.0 already exists/, 3],
    [{ FAKE_REMOTE_TAG: '1' }, /tag v0\.2\.0 already exists in origin/, 4],
    [{ FAKE_FAIL: 'git fetch origin' }, /git fetch origin/, 5],
    [{ FAKE_DIVERGED: '1' }, /not a fast-forward from origin\/main: the atomic push would be refused after npm publish/, 6],
    [{ FAKE_FAIL: 'npm test' }, /npm test/, 7],
    [{ FAKE_FAIL: 'npm run lint' }, /npm run lint/, 8],
    [{ FAKE_FAIL: 'npm pack --dry-run' }, /npm pack --dry-run/, 9],
    [{ FAKE_GATE_DIRTY: '1' }, /gates changed the working tree; the tag is not created:\n\?\? generated.txt/, 10],
  ]) {
    const r = release(fixture(t), [version, '--publish'], env);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, reason);
    assert.deepEqual(r.log, sequence.slice(0, count));
  }
  const r = release(fixture(t), [version], { FAKE_DIVERGED: '1' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a fast-forward/);
  assert.doesNotMatch(r.stderr, /npm publish/);
});

test('release reports recovery after dry run, publish and atomic push failures', posix, (t) => {
  for (const [failed, flags, lines] of [
    [dryPush, ['--publish'], [
      'the local tag v0.2.0 is created; origin is unchanged; the npm registry is untouched',
      'fix the push refusal, then delete the local tag — git tag -d v0.2.0 — and rerun release',
    ]],
    ['npm publish', ['--publish'], [
      'origin is unchanged; the npm registry state is unknown',
      'next: npm view backslop@0.2.0 version',
      `if published: ${push}`,
      `if E404: npm publish, then ${push}`,
    ]],
    [push, ['--publish'], ['backslop@0.2.0 is published', 'the atomic push is not confirmed', `next: ${push}`]],
    [push, [], ['npm publish was not run', `next: ${push}`]],
    [push, ['--no-publish'], ['npm publish was not run', `next: ${push}`]],
  ]) {
    const r = release(fixture(t), [version, ...flags], { FAKE_FAIL: failed });
    assert.equal(r.status, 1, r.stdout);
    const expected = sequence.slice(0, sequence.indexOf(failed) + 1);
    assert.deepEqual(r.log, flags.includes('--publish') ? expected : expected.filter((c) => c !== 'npm publish'));
    for (const line of lines) assert.ok(r.stderr.includes(line), r.stderr);
  }
});

function gitFixture(t) {
  const root = fixture(t, true);
  put(root, '.gitignore', 'fake-bin/\norigin.git/\nrelease.log\n');
  gitAll(root);
  runGit(root, ['init', '-q', '--bare', 'origin.git']);
  runGit(root, ['remote', 'add', 'origin', path.join(root, 'origin.git')]);
  runGit(root, ['push', '-q', 'origin', 'main']);
  runGit(root, ['config', 'status.showUntrackedFiles', 'no']);
  return root;
}

test('release detects untracked files even with status.showUntrackedFiles=no', posix, (t) => {
  for (const before of [true, false]) {
    const root = gitFixture(t);
    if (before) put(root, 'stray.txt', 'x\n');
    const r = release(root, [version], { FAKE_GATE_DIRTY: '1' });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, before ? /working tree is dirty:\n\?\? stray.txt/ : /gates changed the working tree.*\n\?\? generated.txt/);
    assert.deepEqual(r.log, before ? [] : ['npm test', 'npm run lint', 'npm pack --dry-run']);
    assert.equal(runGit(root, ['tag', '--list']).stdout, '');
  }
});

test('release pushes main and the tag to a bare origin despite a same-named branch', posix, (t) => {
  const root = gitFixture(t);
  runGit(root, ['branch', 'v0.2.0']);
  put(root, 'change.txt', 'release\n');
  gitAll(root);
  const head = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  const r = release(root, [version]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.log, ['npm test', 'npm run lint', 'npm pack --dry-run']);
  assert.deepEqual(runGit(root, ['ls-remote', '--refs', 'origin']).stdout.trim().split('\n'), [
    `${head}\trefs/heads/main`, `${head}\trefs/tags/v0.2.0`,
  ]);
});

test('release --bump syncs both lock versions and the stamp through real init', (t) => {
  const root = toolCopy(t);
  manifests(root);
  const r = release(root, ['0.3.0', '--bump']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dist\/bin\/backslop.js init/);
  assert.match(r.stdout, /then npm run release -- 0\.3\.0\n/);
  for (const file of ['package.json', 'backslop.json', 'package-lock.json']) {
    assert.equal(JSON.parse(read(root, file)).version, '0.3.0', file);
  }
  const lock = JSON.parse(read(root, 'package-lock.json'));
  assert.equal(lock.packages[''].version, '0.3.0');
  assert.equal(lock.packages['node_modules/example'].version, '1.0.0');
  assert.equal(existsSync(path.join(root, 'CHANGELOG.md')), false);
});

test('release --bump restores original bytes when init fails', (t) => {
  const root = fixture(t);
  put(root, 'dist/bin/backslop.js', "import { writeFileSync } from 'node:fs'; writeFileSync('backslop.json', '{}'); process.exit(7);\n");
  const files = ['package.json', 'package-lock.json', 'backslop.json'];
  const original = files.map((file) => read(root, file));
  const r = release(root, ['0.3.0', '--bump']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /init: exit code 7/);
  assert.deepEqual(files.map((file) => read(root, file)), original);
  assert.deepEqual(r.log, []);
});

test('resolveNpmCommand preserves Windows paths and prefers npm_execpath on every platform', () => {
  const execPath = String.raw`C:\Program Files\nodejs\node.exe`;
  const local = String.raw`C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js`;
  const fallback = String.raw`C:\Program Files\lib\node_modules\npm\bin\npm-cli.js`;
  const args = ['run', 'lint'];
  const windows = { platform: 'win32', execPath, env: {} };
  for (const ext of ['js', 'cjs', 'mjs']) {
    const script = String.raw`C:\Custom Tools\npm-cli.${ext}`;
    const env = { npm_execpath: script };
    for (const platform of ['win32', 'linux']) {
      assert.deepEqual(resolveNpmCommand(args, { platform, execPath, env }), [execPath, [script, ...args]]);
    }
  }
  assert.deepEqual(resolveNpmCommand(args, { ...windows, exists: () => true }), [execPath, [local, ...args]]);
  assert.deepEqual(resolveNpmCommand(args, { ...windows, exists: (file) => file === fallback }), [execPath, [fallback, ...args]]);
  assert.deepEqual(resolveNpmCommand(args, { ...windows, exists: () => false }), ['npm.cmd', args]);
  for (const env of [{}, { npm_execpath: '' }, { npm_execpath: 'npm.cmd' }]) {
    assert.deepEqual(resolveNpmCommand(args, { platform: 'linux', env }), ['npm', args]);
  }
});

test('release accepts a project without an optional stamp or lockfile', posix, (t) => {
  const root = fixture(t);
  for (const file of ['package-lock.json', 'backslop.json']) rmSync(path.join(root, file));
  const r = release(root, [version]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.log, sequence.filter((line) => line !== 'npm publish'));
});

test('the v2 tarball includes the manifest files and installs offline with a working CLI', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'backslop-pack-'));
  t.after(() => cleanup(root));
  const pkg = JSON.parse(read(REPO, 'package.json'));
  assert.deepEqual(pkg.files, ['bin', 'dist', 'src', 'templates', 'skills', 'tsconfig.json', 'README.md', 'INSTALL.md', 'LICENSE']);
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  const env = {
    ...process.env, npm_config_cache: path.join(root, 'cache'),
    npm_config_userconfig: path.join(root, '.npmrc'), npm_config_globalconfig: path.join(root, 'globalrc'),
  };
  function run(bin, args) {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8' });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  const [packed] = JSON.parse(run(...resolveNpmCommand(['pack', REPO, '--json', '--ignore-scripts', '--offline'])));
  const files = new Set(packed.files.map((file) => file.path));
  const tracked = runGit(REPO, ['ls-files', '-z', '--', ...pkg.files]).stdout.split('\0').filter(Boolean);
  for (const file of [...tracked, 'bin/backslop.js', 'dist/bin/backslop.js', 'dist/lib/cli.js']) assert.ok(files.has(file), file);
  for (const file of files) {
    assert.ok(file === 'package.json' || pkg.files.some((p) => file === p || file.startsWith(`${p}/`)), file);
  }
  put(root, 'package.json', '{"name":"acceptance","private":true}\n');
  run(...resolveNpmCommand(['install', path.join(root, packed.filename), '--offline', '--ignore-scripts', '--no-audit', '--no-fund']));
  const cli = path.join(root, 'node_modules', 'backslop', pkg.bin.backslop);
  assert.ok(run(process.execPath, [cli, 'version']).includes(pkg.version));
  run(process.execPath, [cli, 'init']);
  run(process.execPath, [cli, 'lint']);
});

test('git dependency installed with npm ci --ignore-scripts runs the CLI without dist', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'backslop-ignore-scripts-'));
  t.after(() => cleanup(root));
  const pkg = JSON.parse(read(REPO, 'package.json'));
  const repo = path.join(root, 'repo');
  const consumer = path.join(root, 'consumer');
  const cache = path.join(root, 'cache');
  mkdirSync(repo, { recursive: true });
  mkdirSync(consumer, { recursive: true });
  for (const rel of ['bin', 'src', 'templates', 'skills', 'package.json', 'tsconfig.json', 'README.md', 'INSTALL.md', 'LICENSE']) {
    cpSync(path.join(REPO, rel), path.join(repo, rel), { recursive: true });
  }
  chmodSync(path.join(repo, 'bin', 'backslop.js'), 0o755);
  runGit(repo, ['init', '-q', '-b', 'main', '--template=']);
  runGit(repo, ['config', 'user.email', 'test@example.com']);
  runGit(repo, ['config', 'user.name', 'test']);
  runGit(repo, ['config', 'commit.gpgsign', 'false']);
  runGit(repo, ['add', '-A']);
  runGit(repo, ['commit', '-qm', 'init']);

  put(consumer, 'package.json', JSON.stringify({
    name: 'consumer',
    private: true,
    devDependencies: { backslop: `git+${pathToFileURL(repo).href}` },
  }, null, 2) + '\n');
  const env = {
    ...process.env,
    npm_config_cache: cache,
    npm_config_userconfig: path.join(root, '.npmrc'),
    npm_config_globalconfig: path.join(root, 'globalrc'),
  };
  function npmRun(args) {
    const r = spawnSync(...resolveNpmCommand(args), { cwd: consumer, env, encoding: 'utf8' });
    assert.ifError(r.error);
    assert.equal(r.status, 0, `${args.join(' ')}:\n${r.stdout}\n${r.stderr}`);
    return r;
  }
  npmRun(['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']);
  npmRun(['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  const installed = path.join(consumer, 'node_modules', 'backslop');
  assert.equal(existsSync(path.join(installed, 'dist')), false);
  assert.equal(existsSync(path.join(installed, 'src', 'bin', 'backslop.ts')), true);
  assert.equal(existsSync(path.join(installed, 'tsconfig.json')), true);

  const version = npmRun(['exec', '--no', '--', 'backslop', 'version']);
  assert.ok(version.stdout.includes(pkg.version), version.stdout);
  assert.equal(version.stderr, '');
  assert.equal(npmRun(['exec', '--no', '--', 'backslop', 'init']).stderr, '');
  assert.equal(npmRun(['exec', '--no', '--', 'backslop', 'lint']).stderr, '');
  const statusRes = npmRun(['exec', '--no', '--', 'backslop', 'status', '--json']);
  assert.equal(statusRes.stderr, '');
  assert.deepEqual(JSON.parse(statusRes.stdout).queue, []);
});
