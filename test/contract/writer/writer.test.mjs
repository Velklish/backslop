import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../../dist/lib/config.js';
import { templateParity } from '../../../dist/lib/templates.js';
import { REPO, cleanup, makeProject, put, runGit } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { ruRe } from '../../support/i18n.mjs';

const SKILL = 'backslop-writer';
const SKILLS_DIR = path.join(REPO, 'skills');
const WRITER_REFUSALS = [
  '{config}: writer must be an object with optional style and currency arrays',
  '{config}: writer.{field} is unknown; expected style or currency',
  '{config}: writer.{field} must be an array of glob strings',
  '{config}: writer.{field}[{i}] must be a non-empty glob string',
];

function emptyRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-writer-')));
  t.after(() => cleanup(root));
  runGit(root, ['init', '-q', '-b', 'main']);
  return root;
}

describe('Writer', { concurrency: 3 }, () => {
  test('writer skill keeps the simplified checklist layout and focused review contract', () => {
    assert.deepEqual(templateParity(), []);
    const text = readFileSync(path.join(SKILLS_DIR, SKILL, 'SKILL.md'), 'utf8');
    assert.match(text, /references\/checklist\.md/);
    assert.match(text, /\n[1-4]\. /);
    assert.doesNotMatch(text, /Release Mode|Audit Mode|Currency Ledger|backslop-techdoc|backslop-humanizer/);
    const list = readFileSync(path.join(SKILLS_DIR, SKILL, 'references/checklist.md'), 'utf8');
    assert.match(list, /^# /m);
    assert.equal(list.trim().split('\n').filter((line) => line.startsWith('- ')).length, 7);
  });

  test('project-scoped init does not copy the static writer package into a project', async (t) => {
    const root = emptyRepo(t);
    const r = await runCli(root, ['init', '--lang', 'en', '--cli', 'node bs.js']);
    assert.equal(r.code, 0, r.err);
    assert.equal(existsSync(path.join(root, 'skills')), false);
    assert.ok(existsSync(path.join(SKILLS_DIR, SKILL, 'SKILL.md')));
  });

  test('config: writer refusals name each field in English and Russian', async (t) => {
    const root = makeProject(t, { lang: 'ru', git: false });
    for (const lang of ['en', 'ru']) {
      for (const [writer, field] of [
        [null, 'writer'],
        [[], 'writer'],
        [{ extra: [] }, 'writer.extra'],
        [{ style: 'docs/**' }, 'writer.style'],
        [{ currency: null }, 'writer.currency'],
        [{ style: [false] }, 'writer.style[0]'],
        [{ currency: ['bin/**', 7] }, 'writer.currency[1]'],
        [{ style: [' '] }, 'writer.style[0]'],
      ]) {
        put(root, 'backslop.json', `${JSON.stringify({
          prefix: 'BS', docs: 'docs', gates: [], lang, writer,
        })}\n`);
        const r = await runCli(root, ['status']);
        assert.equal(r.code, 1, `${lang}: accepted ${JSON.stringify(writer)}`);
        assert.ok(r.err.includes(field), `${lang}: missing ${field} in ${r.err}`);
        assert.match(r.err, lang === 'en' ? /must be|is unknown/ : new RegExp(WRITER_REFUSALS.map((en) => ruRe(en).source).join('|')));
      }
    }
  });

  test('config: writer accepts style and currency arrays and refuses named bad fields', async (t) => {
    const root = makeProject(t, { lang: 'ru', git: false });
    const setConfig = (patch) => put(root, 'backslop.json', `${JSON.stringify({
      prefix: 'BS', docs: 'docs', gates: [], lang: 'en', ...patch,
    }, null, 2)}\n`);
    setConfig({ writer: { style: ['guides/**'], currency: ['bin/**', 'templates/skills/**'] } });
    assert.deepEqual(loadConfig(root).writer, { style: ['guides/**'], currency: ['bin/**', 'templates/skills/**'] });

    setConfig({ writer: { style: [], extra: ['docs/**'] } });
    assert.throws(() => loadConfig(root), /writer\.extra is unknown/);
    let r = await runCli(root, ['status']);
    assert.equal(r.code, 1);
    assert.match(r.err, /^✖ backslop\.json: writer\.extra is unknown/);

    setConfig({ writer: { currency: ['bin/help.mjs', 7] } });
    assert.throws(() => loadConfig(root), /writer\.currency\[1\] must be a non-empty glob string/);
    r = await runCli(root, ['status']);
    assert.equal(r.code, 1);
    assert.match(r.err, /^✖ backslop\.json: writer\.currency\[1\] must be a non-empty glob string/);

    setConfig({ writer: { style: 'docs/**' } });
    assert.throws(() => loadConfig(root), /writer\.style must be an array/);
  });
});
