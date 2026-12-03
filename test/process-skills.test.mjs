import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PROBE_WORDS, REPO, ruTwinLine } from './helpers.mjs';

const LAYERS = [['en', ['en']], ['ru', []]];
const template = (layer, ...rel) => readFileSync(path.join(REPO, 'templates', ...layer, ...rel), 'utf8');

test('skills: the acceptance recipe of backslop-task commits the draft with --cleanup=verbatim', () => {
  for (const [lang, layer] of LAYERS) {
    const text = template(layer, 'skills', 'backslop-task', 'SKILL.md');
    for (const suffix of ['-N', '']) {
      assert.ok(text.includes(`git commit --cleanup=verbatim -F "$(git rev-parse --git-dir)/BACKSLOP_DRAFT${suffix}"`), `${lang}: the recipe names the flag`);
    }
    assert.doesNotMatch(text, /git commit -F/, `${lang}: no commit of the draft without the flag`);
  }
});

test('fold publication: both workflows point to the exact-commit check', () => {
  for (const [lang, layer] of LAYERS) {
    const guide = template(layer, 'docs', 'archive', 'README.md');
    const tracker = template(layer, 'tracker', 'docs', 'backlog', 'README.md');
    const anchor = tracker.match(/\.\.\/archive\/README\.md#([^)]*)/);
    assert.ok(anchor, `${lang}: tracker mode does not point to the publication check`);
    const heading = guide.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3))
      .find((line) => line.toLowerCase().replaceAll(' ', '-') === anchor[1]);
    assert.ok(heading, `${lang}: the tracker guide's anchor has no target`);
    for (const rel of ['agents-section.md', 'skills/backslop-task/SKILL.md', 'skills/backslop-batch/SKILL.md']) {
      const text = template(layer, ...rel.split('/'));
      const pointer = text.split('\n').find((line) => line.includes(heading) && line.includes('`{{docs}}/archive/README.md`'));
      assert.ok(pointer, `${lang} ${rel}: no pointer to the publication check`);
      if (!rel.includes('backslop-batch')) {
        assert.match(text, /fold N > .*\/BACKSLOP_DRAFT-N"/);
        assert.match(text, /`\{\{cli\}\} show N.k`/);
      }
    }
  }
  const reference = readFileSync(path.join(REPO, 'docs/reference/02-cli.md'), 'utf8');
  assert.match(reference, /archive\/README\.md#verify-before-publication/);
  assert.match(reference, /exact final commit/);
  assert.match(reference, /neither a zero `show` exit nor green `lint` proves byte completeness/);
});

test('skills: the acceptance recipe of backslop-task carries the attachment branch: squash, fold, commit the draft', () => {
  for (const [lang, layer] of LAYERS) {
    const text = template(layer, 'skills', 'backslop-task', 'SKILL.md');
    const branch = text.split('\n').find((line) => line.includes('git commit -m "{{prefix}}-N: '));
    assert.ok(branch, `${lang}: the recipe has no squash commit for an attachment`);
    const squash = branch.indexOf('git commit -m "{{prefix}}-N: ');
    const fold = branch.indexOf('{{cli}} fold N >', squash);
    const draft = branch.indexOf('git commit --cleanup=verbatim -F', fold);
    assert.ok(fold !== -1 && draft !== -1, `${lang}: the attachment branch does not run the fold and commit the draft after the squash`);
  }
  // Code points spell the Russian clause: Cyrillic lives in templates/ only.
  const ruWords = [
    [1092, 1072, 1081, 1083, 44], [1082, 1086, 1090, 1086, 1088, 1099, 1081], 'git',
    [1080, 1075, 1085, 1086, 1088, 1080, 1088, 1091, 1077, 1090, 44],
    [1074, 1083, 1086, 1078, 1077, 1085, 1080, 1077, 1084], [1085, 1077],
    [1089, 1095, 1080, 1090, 1072, 1077, 1090, 1089, 1103, 44], [1077, 1089, 1083, 1080], 'git',
    [1085, 1077], [1080, 1075, 1085, 1086, 1088, 1080, 1088, 1091, 1077, 1090],
    [1089, 1072, 1084], [1082, 1072, 1090, 1072, 1083, 1086, 1075],
    [1079, 1072, 1076, 1072, 1095, 1080]
  ];
  const ignoreRule = {
    en: 'a file that git ignores is not one, unless git ignores the task directory itself',
    ru: ruWords.map((word) => (typeof word === 'string' ? word : String.fromCodePoint(...word))).join(' '),
  };
  for (const [lang, layer] of LAYERS) {
    const branch = template(layer, 'skills', 'backslop-task', 'SKILL.md').split('\n').find((line) => line.includes('git commit -m "{{prefix}}-N: '));
    assert.ok(branch.includes(ignoreRule[lang]), `${lang}: the branch must say a file git ignores is not an attachment unless the task directory is ignored`);
  }
  assert.match(template(['en'], 'skills', 'backslop-task', 'SKILL.md'), /Do not commit between steps 1 and 3\*\* \(except in the attachment branch below\)/, 'the no-commit rule names its exception');
});

test('skills: the batch skill names the probe only with the probe field, in the brief sentence', () => {
  const rel = 'skills/backslop-batch/SKILL.md';
  const anchor = 'The brief text is assembled by a command';
  for (const [lang, layer] of LAYERS) {
    const text = template(layer, ...rel.split('/'));
    const line = lang === 'ru' ? ruTwinLine(rel, anchor) : text.split('\n').find((l) => l.includes(anchor));
    assert.ok(line, `${lang}: the brief sentence is found`);
    const [fixed, declared] = line.split('`probe`');
    assert.doesNotMatch(fixed, PROBE_WORDS, `${lang}: the fixed sections list no probe`);
    assert.match(declared, PROBE_WORDS, `${lang}: the probe items come with the probe field`);
    assert.doesNotMatch(text.replace(line, ''), PROBE_WORDS, `${lang}: the rest of the skill, the review table included, names no probe`);
  }
});

test('backslop-batch: text merge options choose conflicting hunks and preserve other edits', () => {
  const en = template(['en'], 'skills', 'backslop-batch', 'SKILL.md').split('\n')
    .find((line) => line.startsWith('2. You resolve conflicts.'));
  assert.match(en, /ordinary text merges/);
  assert.match(en, /choose one side of conflicting hunks while preserving nonconflicting edits from both sides/);
  assert.match(en, /cannot resolve a semantic conflict/);
  const ru = ruTwinLine('skills/backslop-batch/SKILL.md', '2. You resolve conflicts.');
  const nonconflicting = String.fromCodePoint(1085, 1077, 1082, 1086, 1085, 1092, 1083, 1080, 1082, 1090, 1091, 1102, 1097, 1080, 1077);
  assert.ok(ru.includes(nonconflicting), 'ru: the instruction preserves nonconflicting edits');
  for (const token of ['`-X theirs`', '`-X ours`', '`git show HEAD:', '`git show <']) {
    assert.ok(en.includes(token) && ru.includes(token), `both instructions name ${token}`);
  }
});

test('backslop-batch: account for the cherry-pick tail after a conflict', () => {
  const rel = 'skills/backslop-batch/SKILL.md';
  const anchor = 'After a cherry-pick conflict';
  const en = template(['en'], ...rel.split('/')).split('\n').find((line) => line.includes(anchor));
  const ru = ruTwinLine(rel, anchor);
  assert.match(en, /check the sequencer state and account for every remaining intended task SHA before acceptance/);
  assert.match(en, /`git cherry-pick --quit` abandons the sequence; it does not apply the remaining commits/);
  assert.match(en, /apply the remaining changes explicitly/);
  assert.match(ru, /sequencer.*SHA/);
  assert.match(ru, /`git cherry-pick --quit`.*\u043d\u0435 \u043f\u0440\u0438\u043c\u0435\u043d\u044f\u0435\u0442/);
  assert.match(ru, /\u043f\u0440\u0438\u043c\u0435\u043d\u0438 \u043e\u0441\u0442\u0430\u0432\u0448\u0438\u0435\u0441\u044f \u0438\u0437\u043c\u0435\u043d\u0435\u043d\u0438\u044f \u044f\u0432\u043d\u043e/);
});

test('seed: the Russian adr-backfill reference puts the survey wording in a parenthesis', () => {
  const line = ruTwinLine('skills/backslop-seed/references/adr-backfill.md', 'Show the owner the complete list of candidates');
  assert.match(line, /\([^()]*AGENTS\.md\)/, 'the pointer to the owner-talk wording is a parenthesis, one voice per sentence');
});

test('templates: lint fails without the link to an ADR, not without a table row', () => {
  // Code points spell the Russian for "without the link": Cyrillic lives in templates/ only.
  const word = (...codes) => String.fromCodePoint(...codes);
  const bez = word(1073, 1077, 1079);
  const link = word(1089, 1089, 1099, 1083, 1082, 1080);
  const withoutLink = new RegExp(`${bez} ${link},? \`\\{\\{cli\\}\\} lint\``);
  for (const [rel, anchor] of [['docs/README.md', 'Create a new ADR with'], ['skills/backslop-seed/references/adr-backfill.md', 'in the same pass; without']]) {
    const en = template(['en'], ...rel.split('/')).split('\n').find((line) => line.includes(anchor));
    assert.match(en, /without the link, `\{\{cli\}\} lint` fails/, `en ${rel}: the claim is about the link`);
    assert.doesNotMatch(en, /without (the row|it)/, `en ${rel}: no claim about a row`);
    assert.match(ruTwinLine(rel, anchor), withoutLink, `ru ${rel}: the claim is about the link`);
  }
});
