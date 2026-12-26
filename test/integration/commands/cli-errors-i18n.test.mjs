import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProject } from '../../../dist/lib/config.js';
import { listReleaseTags } from '../../../dist/lib/upgrade.js';
import { msg } from '../../../dist/lib/i18n.js';
import { cleanup, cloneProject, makeProject, put, read, runGit } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { RU_COMMANDS, escapeRe, ru, ruRe } from '../../support/i18n.mjs';

let baseProject;
before((t) => {
  baseProject = makeProject(t, { lang: 'ru' });
});

const extraRe = (extra) => new RegExp(`^✖ ${escapeRe(ru('extra argument “{extra}”: the command takes no positional arguments; quote a value with spaces', { extra }).split(':')[0])}`);
const flagRefusal = (en, flag) => `✖ ${ru(en, { flag })}\n`;
const CYRILLIC = /\p{Script=Cyrillic}/u;

test('an extra positional is refused with exit 1 and named; mv and brief take several', async (t) => {
  const root = cloneProject(t, baseProject);
  let r = await runCli(root, ['new', 'ee', '--title', 'My', 'Title']);
  assert.equal(r.code, 1, r.out);
  assert.equal(r.err, `✖ ${ru('extra argument “{extra}”: at most {limit} positional argument{s}; quote a value with spaces', { extra: 'Title', limit: 1, s: '' })}\n`);
  assert.deepEqual(readdirSync(path.join(root, 'docs/backlog/triage')), [], 'the task was created anyway');
  for (const [args, extra] of [
    [['lint', 'extra'], 'extra'], [['status', 'bogus'], 'bogus'], [['gates', 'extra', '--dry-run'], 'extra'],
    [['init', 'extra-positional'], 'extra-positional'], [['new', 'a', '--', '--queue'], '--queue'],
    [['adr', 'x', 'extra'], 'extra'], [['show', '1', '2'], '2'], [['archive', '1', '999', '--dry-run'], '999'],
    [['readiness', '1', '2', '--json'], '2'],
    [['tracks', 'x'], 'x'], [['seed', '--scan', 'x'], 'x'],
    [['upgrade', 'x'], 'x'], [['links', 'x', '--external'], 'x'],
  ]) {
    r = await runCli(root, args);
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.out}`);
    assert.match(r.err, extraRe(extra), args.join(' '));
  }
  r = await runCli(root, ['fold', '1', '2']);
  assert.equal(r.code, 1);
  assert.equal(r.err, `✖ ${ru('a single task number is expected: bulk folding is the same command without a number')}\n`);
  r = await runCli(root, ['status', 'bogus', '--help']);
  assert.equal(r.code, 1, 'an extra positional wins over --help, as an unknown flag does');
  assert.equal((await runCli(root, ['new', 'a'])).code, 0);
  assert.equal((await runCli(root, ['new', 'b'])).code, 0);
  r = await runCli(root, ['mv', '1', '2', 'queue']);
  assert.equal(r.code, 0, r.err);
  r = await runCli(root, ['brief', '1', '2']);
  assert.equal(r.code, 0, r.err);
  r = await runCli(root, ['new', 'beta', '--help']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(RU_COMMANDS));
  assert.ok(!existsSync(path.join(root, 'docs/backlog/triage/BS-3-beta.md')), 'new --help created a task');
});

test('argv refusals speak the project language, and English outside a project', async (t) => {
  const root = cloneProject(t, baseProject);
  let r = await runCli(root, ['status', '--bogus']);
  assert.equal(r.code, 1);
  assert.equal(r.err, flagRefusal('unknown option “{flag}”; see the command’s --help for its flags', '--bogus'));
  r = await runCli(root, ['new', 'x', '--title']);
  assert.equal(r.code, 1);
  assert.equal(r.err, flagRefusal('{flag} needs a value', '--title'));
  r = await runCli(root, ['new', 'x', '--queue=yes']);
  assert.equal(r.code, 1);
  assert.equal(r.err, flagRefusal('{flag} takes no value', '--queue'));
  r = await runCli(root, ['status', '--help=1']);
  assert.equal(r.code, 1);
  assert.equal(r.err, flagRefusal('{flag} takes no value', '--help'));
  r = await runCli(root, ['new', 'x', '--title', '--queue']);
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(`^✖ ${ruRe('{flag}: a flag of this command stands where its value should be; a value that starts with a dash goes in the form {flag}=…', { flag: '--title' }).source}\\n$`));
  put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
  r = await runCli(root, ['status', '--bogus']);
  assert.equal(r.err, '✖ unknown option “--bogus”; see the command’s --help for its flags\n');
  r = await runCli(root, ['status', 'bogus']);
  assert.equal(r.err, '✖ extra argument “bogus”: the command takes no positional arguments; quote a value with spaces\n');
  r = await runCli(path.dirname(root), ['status', '--bogus']);
  assert.equal(r.code, 1);
  assert.equal(r.err, '✖ unknown option “--bogus”; see the command’s --help for its flags\n');
  assert.doesNotMatch(r.err, CYRILLIC);
  assert.doesNotMatch(r.err, /To specify a positional argument/, 'Node’s hint about -- is gone');
});

test('commands outside a project refuse with a hint about init', async (t) => {
  const root = cloneProject(t, baseProject);
  const r = await runCli(path.dirname(root), ['status']);
  assert.equal(r.code, 1);
  assert.equal(r.err, `✖ backslop.json was not found in ${path.dirname(root)} or its parents — run backslop init first\n`);
  assert.doesNotMatch(r.err, CYRILLIC);
});

test('early init refusals outside a project use English', async (t) => {
  const root = cloneProject(t, baseProject);
  for (const [args, expected] of [
    [['init', '--lang', 'other'], '✖ --lang «other»: must be ru or en\n'],
    [['init', '--prefix', 'x'], '✖ --prefix “x”: expected 2–6 uppercase Latin letters or digits, starting with a letter\n'],
  ]) {
    const r = await runCli(path.dirname(root), args);
    assert.equal(r.code, 1, args.join(' '));
    assert.equal(r.err, expected, args.join(' '));
    assert.doesNotMatch(r.err, CYRILLIC, args.join(' '));
  }
});

test('removed v1 commands are refused as unknown commands', async (t) => {
  const root = cloneProject(t, baseProject);
  for (const command of ['changelog', 'merge-changelog', 'migrate']) {
    const r = await runCli(root, [command]);
    assert.equal(r.code, 1, command);
    assert.match(r.err, new RegExp(`[«“]${command}[»”]`));
  }
  const hook = await runCli(root, ['hook', 'stop']);
  assert.equal(hook.code, 1);
  assert.equal(hook.err, `✖ ${msg('ru', 'unknown command “{name}”; see {cli} help', {
    name: 'hook', cli: loadProject(root).cfg.cli,
  })}\n`);
});

test('upgrade: a source tag list over 1 MiB is read, not cut off by ENOBUFS', (t) => {
  const src = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-many-tags-')));
  t.after(() => cleanup(src));
  runGit(src, ['init', '-q', '-b', 'main']);
  runGit(src, ['-c', 'user.email=t@e', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one']);
  const sha = runGit(src, ['rev-parse', 'HEAD']).stdout.trim();
  const refs = Array.from({ length: 20_000 }, (_, i) => `${sha} refs/tags/v0.0.${i}\n`).join('');
  writeFileSync(path.join(src, '.git', 'packed-refs'), refs);
  assert.ok(refs.length > 1 << 20, 'the ls-remote output is larger than the default spawnSync buffer');
  assert.equal(listReleaseTags(src).length, 20_000);
});

test('runnable hints in error messages name the project cli', async (t) => {
  const root = cloneProject(t, baseProject);
  const cfg = JSON.parse(read(root, 'backslop.json'));
  put(root, 'backslop.json', `${JSON.stringify({ ...cfg, lang: 'en', cli: 'npx mybs' }, null, 2)}\n`);
  for (const command of ['new', 'adr', 'mv', 'archive', 'seed', 'brief']) {
    const r = await runCli(root, [command]);
    assert.equal(r.code, 1, command);
    assert.match(r.err, /npx mybs /, `${command}: ${r.err}`);
  }
  const r = await runCli(root, ['frob']);
  assert.equal(r.code, 1);
  assert.match(r.err, /see npx mybs help$/m);
  const hints = [
    [['new', 'a'], 0, 'out', /with npx mybs mv <N> queue$/m],
    [['mv', '1', 'bogus'], 1, 'err', /Close tasks with npx mybs archive$/m],
    [['new', 'y', '--parent', '1', '--minor', '--evidence', 'e'], 0, 'out', /closed with npx mybs archive N\.k --into M$/m],
    [['new', 'z', '--parent', '1'], 0, 'out', /npx mybs mv <N> queue$/m],
    [['mv', '1.2', 'minor'], 1, 'err', /Give it with the flag: npx mybs mv N minor --evidence/],
    [['archive', '1', '--into', '2'], 1, 'err', /merge cards with npx mybs archive N and/],
    [['new', 'q1', '--queue'], 0, 'out', /BS-2/],
    [['new', 'q2', '--queue'], 0, 'out', /BS-3/],
  ];
  for (const [args, code, stream, re] of hints) {
    const h = await runCli(root, args);
    assert.equal(h.code, code, `${args.join(' ')}: ${h.err}`);
    assert.match(h[stream], re, args.join(' '));
  }
  put(root, 'docs/backlog/minor/BS-1.1-y.md', read(root, 'docs/backlog/minor/BS-1.1-y.md').replace('**Cost:** minor', '**Cost:** major'));
  put(root, 'docs/backlog/queue/BS-3-q2.md', read(root, 'docs/backlog/queue/BS-3-q2.md').replace(/\*\*Order:\*\* \d+/, '**Order:** 10'));
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 1);
  assert.match(lint.err, /fix it or npx mybs mv N\.k triage$/m);
  assert.match(lint.err, /reorder with npx mybs mv N queue --top \| --after M$/m);

  const outside = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-noproj-')));
  t.after(() => cleanup(outside));
  const unknown = await runCli(outside, ['frob']);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /backslop help$/m);
  assert.doesNotMatch(unknown.err, CYRILLIC);
});
