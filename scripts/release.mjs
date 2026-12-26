#!/usr/bin/env node
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { compareVersions } from '../dist/lib/version.js';

function fail(message) {
  process.stderr.write(`release: ${message}\n`);
  process.exitCode = 1;
}

function command(bin, args, { capture = false, allow = [] } = {}) {
  process.stdout.write(`release: → ${bin} ${args.join(' ')}\n`);
  const result = spawnSync(bin, args, {
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) throw new Error(`${bin}: ${result.error.message}`);
  if (result.status !== 0 && !allow.includes(result.status)) {
    const detail = capture ? (result.stderr ?? '').trim() : '';
    throw new Error(`${bin} ${args.join(' ')}: exit code ${result.status ?? result.signal}${detail ? `: ${detail}` : ''}`);
  }
  return result;
}

function checkVersions(version) {
  function check(field, actual) {
    if (actual !== version) throw new Error(`${field}: version ${actual}, but the release asked for is ${version}`);
  }
  for (const file of ['package.json', 'backslop.json', 'package-lock.json']) {
    if (file !== 'package.json' && !existsSync(file)) continue;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    check(file, data.version);
    if (file === 'package-lock.json') check('package-lock.json packages[""]', data.packages?.['']?.version);
  }
}

export function resolveNpmCommand(args, { platform = process.platform, execPath = process.execPath, env = process.env, exists = existsSync } = {}) {
  const script = env.npm_execpath;
  if (typeof script === 'string' && /\.[cm]?js$/i.test(script)) return [execPath, [script, ...args]];
  if (platform !== 'win32') return ['npm', args];
  const dir = path.win32.dirname(execPath);
  for (const base of [dir, path.win32.join(dir, '..', 'lib')]) {
    const cli = path.win32.join(base, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (exists(cli)) return [execPath, [cli, ...args]];
  }
  return ['npm.cmd', args];
}

function tagExistsLocally(tag) {
  return command('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { capture: true, allow: [1] }).status === 0;
}

function tagExistsOnOrigin(tag) {
  return command('git', ['ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/${tag}`], { capture: true, allow: [2] }).status === 0;
}

function bump(version) {
  const pkgText = readFileSync('package.json', 'utf8');
  const pkg = JSON.parse(pkgText);
  const current = pkg.version;
  if (compareVersions(version, current) <= 0) throw new Error(`package.json is at version ${current}: bump goes only upward, ${version} is not newer`);
  const lockText = existsSync('package-lock.json') ? readFileSync('package-lock.json', 'utf8') : null;
  const stamp = existsSync('backslop.json') ? readFileSync('backslop.json') : null;
  pkg.version = version;
  try {
    writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
    if (lockText !== null) {
      const lock = JSON.parse(lockText);
      lock.version = version;
      lock.packages ??= {};
      lock.packages[''] ??= {};
      lock.packages[''].version = version;
      writeFileSync('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
    }
    command(process.execPath, ['dist/bin/backslop.js', 'init']);
  } catch (error) {
    writeFileSync('package.json', pkgText);
    if (lockText !== null) writeFileSync('package-lock.json', lockText);
    if (stamp === null) rmSync('backslop.json', { force: true });
    else writeFileSync('backslop.json', stamp);
    throw error;
  }
  process.stdout.write(`release: bump ${current} → ${version}: package.json, ${lockText === null ? '' : 'package-lock.json, '}backslop.json stamp through init\n`);
  process.stdout.write(`release: review the diff and commit, then npm run release -- ${version}\n`);
}

function main(argv) {
  const usage = 'npm run release -- X.Y.Z [--bump | --publish | --no-publish] (Git only by default; --publish also publishes to npm)';
  if (argv.length === 1 && argv[0] === '--help') {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const flags = argv.filter((a) => a.startsWith('-'));
  const positionals = argv.filter((a) => !a.startsWith('-'));
  const known = ['--bump', '--publish', '--no-publish'];
  const unknown = flags.filter((f) => !known.includes(f));
  if (unknown.length) throw new Error(`unknown flag ${unknown[0]}: the flags are ${known.join(', ')}`);
  if (positionals.length !== 1 || !/^\d+\.\d+\.\d+$/.test(positionals[0])) {
    throw new Error(`one argument of the form X.Y.Z is required: ${usage}`);
  }
  const version = positionals[0];
  const publish = flags.includes('--publish');
  const noPublish = flags.includes('--no-publish');
  if (publish && noPublish) throw new Error('--publish and --no-publish cannot be combined');
  if (flags.includes('--bump')) {
    if (publish || noPublish) throw new Error('--bump cannot be combined with --publish or --no-publish');
    bump(version);
    return;
  }
  const tag = `v${version}`;
  const refs = ['origin', 'refs/heads/main', `refs/tags/${tag}`];
  const push = ['push', '--atomic', ...refs];
  const retry = `git ${push.join(' ')}`;
  checkVersions(version);

  const branch = command('git', ['branch', '--show-current'], { capture: true }).stdout.trim();
  if (branch !== 'main') throw new Error(`the current branch is “${branch || 'detached HEAD'}”, a release is allowed only from main`);
  const dirty = command('git', ['status', '--porcelain', '--untracked-files=normal'], { capture: true }).stdout.trim();
  if (dirty) throw new Error(`the working tree is dirty:\n${dirty}`);
  if (tagExistsLocally(tag)) throw new Error(`the local tag ${tag} already exists`);
  if (tagExistsOnOrigin(tag)) throw new Error(`the tag ${tag} already exists in origin`);
  command('git', ['fetch', 'origin']);
  const ancestor = command('git', ['merge-base', '--is-ancestor', 'refs/remotes/origin/main', 'HEAD'], { capture: true, allow: [1] });
  if (ancestor.status !== 0) {
    const tail = publish ? 'the atomic push would be refused after npm publish' : 'the atomic push would be refused';
    throw new Error(`local main is not a fast-forward from origin/main: ${tail}`);
  }

  command(...resolveNpmCommand(['test']));
  command(...resolveNpmCommand(['run', 'lint']));
  command(...resolveNpmCommand(['pack', '--dry-run']));
  const dirtyAfterGates = command('git', ['status', '--porcelain', '--untracked-files=normal'], { capture: true }).stdout.trim();
  if (dirtyAfterGates) throw new Error(`the gates changed the working tree; the tag is not created:\n${dirtyAfterGates}`);
  command('git', ['tag', tag]);
  try {
    command('git', ['push', '--atomic', '--dry-run', ...refs]);
  } catch (error) {
    throw new Error(`${error.message}\nstate: the local tag ${tag} is created; origin is unchanged; the npm registry is untouched\nnext: fix the push refusal, then delete the local tag — git tag -d ${tag} — and rerun release`);
  }

  if (publish) {
    try {
      command(...resolveNpmCommand(['publish']));
    } catch (error) {
      throw new Error(`${error.message}\nstate: the local tag ${tag} is created; origin is unchanged; the npm registry state is unknown\nnext: npm view backslop@${version} version\nif published: ${retry}\nif E404: npm publish, then ${retry}`);
    }
  }

  const published = publish ? `backslop@${version} is published` : 'npm publish was not run (use --publish to opt in)';
  try {
    command('git', push);
  } catch (error) {
    throw new Error(`${error.message}\nstate: ${published}; the local tag ${tag} is created; the atomic push is not confirmed\nnext: ${retry}`);
  }
  process.stdout.write(`release: ${published}, main and ${tag} pushed atomically\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    fail(error.message);
  }
}
