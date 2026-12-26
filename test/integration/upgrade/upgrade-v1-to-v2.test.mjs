import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { cleanup, put, read, runGit } from '../../support/project.mjs';
import { BIN, runCli } from '../../support/cli.mjs';
import { TOOL_VERSION } from '../../../dist/lib/version.js';

const guides = ['docs/archive/README.md', 'docs/backlog/README.md', 'docs/ROLES.md'];
const journal = 'docs/archive/LOG.md';
const config = 'backslop.json';
// Files from 3a0f99b: node bin/backslop.js init --workflow MODE --lang LANG --prefix XY2 in work/.
const fixtures = JSON.parse(gunzipSync(readFileSync(new URL('v1.1.1-fixtures.json.gz', import.meta.url))));
const posix = { skip: process.platform === 'win32' && 'POSIX shell shims require POSIX' };
let env;

before((t) => {
  if (posix.skip) return;
  const tool = mkdtempSync(path.join(os.tmpdir(), 'backslop-v1-'));
  t.after(() => cleanup(tool));
  put(tool, 'git', `#!/bin/sh\n[ "$1" = ls-remote ] || exit 1\necho 'HEAD\trefs/tags/v${TOOL_VERSION}'\n`);
  put(tool, 'npx', '#!/bin/sh\nshift 2\nexec node "$BACKSLOP_BIN" "$@"\n');
  for (const name of ['git', 'npx']) chmodSync(path.join(tool, name), 0o755);
  env = { PATH: tool + path.delimiter + process.env.PATH, BACKSLOP_BIN: BIN };
});

function checkout(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'backslop-upgrade+test-'));
  t.after(() => cleanup(dir));
  return dir;
}

function v1(t, workflow, lang = 'en') {
  const root = checkout(t);
  for (const [file, text] of Object.entries(fixtures[`${workflow}-${lang}`])) {
    put(root, file, file === guides[1] ? text.replace(' work', ' ' + path.basename(root)) : text);
  }
  return root;
}

test('binary git errors retain the git diagnostic', (t) => {
  const root = v1(t, 'recommended');
  assert.throws(() => runGit(root, ['invalid-subcommand'], { encoding: 'buffer' }), /^Error: git invalid-subcommand: .+/);
});

for (const workflow of ['recommended', 'tracker', 'docs-only']) {
  for (const lang of ['en', 'ru']) {
    for (const command of ['init', 'upgrade']) {
      test(`${command} v1.1.1 ${workflow} ${lang} refreshes the owned layout`, command === 'upgrade' ? posix : {}, async (t) => {
        const root = v1(t, workflow, lang);
        const tracking = workflow !== 'docs-only';
        const owned = [config, 'AGENTS.md', ...(tracking ? [...guides, journal] : [])];
        for (const file of owned) assert.match(read(root, file), /#v1\.1\.1/, file);
        if (tracking) {
          for (const file of guides) put(root, file, '\uFEFF' + read(root, file).replaceAll('\n', '\r\n'));
        }
        if (command === 'init') put(root, config, read(root, config).replaceAll('#v1.1.1', `#v${TOOL_VERSION}`));
        const result = await runCli(root, [command], command === 'upgrade' ? { env } : {});
        assert.equal(result.code, 0, result.out + result.err);
        for (const file of owned) {
          const text = read(root, file);
          assert.doesNotMatch(text, /#v1\.1\.1|\bmigrate\b/, file);
          assert.ok(text.includes(`#v${TOOL_VERSION}`), file);
          if (guides.includes(file)) {
            assert.ok(text.startsWith('\uFEFF'), file);
            assert.doesNotMatch(text, /(?<!\r)\n/, file);
          }
        }
        if (!tracking) for (const file of [...guides, journal]) assert.ok(!existsSync(path.join(root, file)));
        assert.equal(JSON.parse(read(root, config)).version, TOOL_VERSION);
      });
    }
  }
}

for (const command of ['init', 'upgrade']) {
  const options = command === 'upgrade' ? posix : {};
  test(`recommended ${command} keeps one-character edits in v1 guides`, options, async (t) => {
    const root = v1(t, 'recommended');
    const edits = guides.map((file) => read(root, file).replace(/^# /, '#!'));
    guides.forEach((file, i) => put(root, file, edits[i]));
    for (const args of command === 'init' ? [['init'], ['init', '--lang', 'ru']] : [['upgrade']]) {
      const result = await runCli(root, args, { env });
      assert.equal(result.code, 0, result.err);
      assert.deepEqual(guides.map((file) => read(root, file)), edits);
    }
  });

  test(`edited v1 tracker guide blocks ${command} before config writes`, options, async (t) => {
    const root = v1(t, 'tracker');
    put(root, guides[1], read(root, guides[1]).replace('Backlog', 'BackloG'));
    const files = [config, 'AGENTS.md', ...guides, journal];
    const snapshot = () => files.map((file) => read(root, file));
    const before = snapshot();
    const result = await runCli(root, [command], { env });
    assert.equal(result.code, 1, result.out + result.err);
    assert.match(result.err, /backlog\/README\.md: not an untouched workflow guide/);
    assert.deepEqual(snapshot(), before);
  });
}

test('edited v1 recommended guide blocks switching to tracker', async (t) => {
  const root = v1(t, 'recommended');
  put(root, guides[1], read(root, guides[1]).replace('Backlog', 'BackloG'));
  const files = [config, 'AGENTS.md', ...guides, journal];
  const snapshot = () => files.map((file) => read(root, file));
  const before = snapshot();
  const result = await runCli(root, ['init', '--workflow', 'tracker']);
  assert.equal(result.code, 1, result.out + result.err);
  assert.match(result.err, /backlog\/README\.md: not an untouched workflow guide/);
  assert.deepEqual(snapshot(), before);
});

for (const workflow of ['recommended', 'tracker']) {
  test(`upgrade treats an edited v1 project name as local in ${workflow}`, posix, async (t) => {
    const root = v1(t, workflow);
    const project = path.basename(root);
    const edited = read(root, guides[1]).replace(project, project + 'X');
    assert.ok(edited.includes(project + 'X'));
    put(root, guides[1], edited);
    const before = read(root, config);
    const result = await runCli(root, ['upgrade'], { env });
    assert.equal(result.code, workflow === 'tracker' ? 1 : 0, result.err);
    if (workflow === 'tracker') {
      assert.match(result.err, /backlog\/README\.md: not an untouched workflow guide/);
      assert.equal(read(root, config), before);
    }
    assert.equal(read(root, guides[1]), edited);
  });

  test(`v1 ${workflow} archive prefix edit is local`, async (t) => {
    const root = v1(t, workflow);
    for (const file of [config, ...guides, journal]) put(root, file, read(root, file).replaceAll('XY2', 'BS'));
    const edited = read(root, guides[0]).replace('BS-<number>', 'BX-<number>');
    assert.match(edited, /BX-<number>/);
    put(root, guides[0], edited);
    const result = await runCli(root, ['init']);
    assert.equal(result.code, workflow === 'tracker' ? 1 : 0, result.err);
    if (workflow === 'tracker') assert.match(result.err, /archive\/README\.md: not an untouched workflow guide/);
    assert.equal(read(root, guides[0]), edited);
  });
}

test('upgrade refuses an edited journal header before changing config', posix, async (t) => {
  const root = v1(t, 'recommended');
  const before = read(root, config);
  put(root, journal, read(root, journal).replace('Closed', 'CloseD'));
  const result = await runCli(root, ['upgrade'], { env });
  assert.equal(result.code, 1, result.err);
  assert.match(result.err, /archive\/LOG\.md: not an untouched/);
  assert.equal(read(root, config), before);
});

test('lint requests manual pin repair in an edited guide and upgrade does not loop', posix, async (t) => {
  const root = v1(t, 'recommended');
  const edited = read(root, guides[1]).replace('Backlog', 'BackloG');
  put(root, guides[1], edited);
  const first = await runCli(root, ['upgrade'], { env });
  assert.equal(first.code, 0, first.err);
  assert.equal(read(root, guides[1]), edited);
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 1, lint.err);
  assert.match(lint.err, /backlog\/README\.md: .*#v1\.1\.1.*upgrade does not rewrite it \(the guide has local edits\) — edit it by hand/);
  assert.doesNotMatch(lint.err, /upgrade rewrites it/);
  const again = await runCli(root, ['upgrade'], { env });
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /project is already on/);
});

test('upgrade refuses mismatched v1 journal commands before changing config', posix, async (t) => {
  const root = v1(t, 'recommended');
  const before = read(root, config);
  const edited = read(root, journal).replace('npx github:', 'npx --yes github:');
  assert.match(edited, /npx --yes github:/);
  put(root, journal, edited);
  const result = await runCli(root, ['upgrade'], { env });
  assert.equal(result.code, 1, result.err);
  assert.match(result.err, /archive\/LOG\.md: not an untouched/);
  assert.equal(read(root, config), before);
  assert.equal(read(root, journal), edited);
});

for (const edited of [false, true]) {
  test(`upgrade ${edited ? 'preserves an edited' : 'repairs an untouched'} v2 guide pin`, posix, async (t) => {
    const root = checkout(t);
    const init = await runCli(root, ['init']);
    assert.equal(init.code, 0, init.err);
    const original = read(root, guides[1]);
    const stale = original.replaceAll(`#v${TOOL_VERSION}`, '#v1.1.1');
    const before = edited ? stale.replace('Task queue', 'Task queuE') : stale;
    put(root, guides[1], before);
    const lint = await runCli(root, ['lint']);
    assert.equal(lint.code, 1, lint.err);
    assert.match(lint.err, edited
      ? /backlog\/README\.md: .*#v1\.1\.1.*upgrade does not rewrite it \(the guide has local edits\) — edit it by hand/
      : /backlog\/README\.md: .*#v1\.1\.1.*upgrade rewrites it/);
    const result = await runCli(root, ['upgrade'], { env });
    assert.equal(result.code, 0, result.err);
    if (edited) {
      assert.ok(result.out.includes(`project is already on v${TOOL_VERSION}`), result.out);
      assert.equal(read(root, guides[1]), before);
    } else {
      assert.match(result.out, / init\b/);
      assert.equal(read(root, guides[1]), original);
      const again = await runCli(root, ['lint']);
      assert.equal(again.code, 0, again.err);
    }
  });
}
