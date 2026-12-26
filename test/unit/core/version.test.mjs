// Versions: parsing, comparison, picking the newest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_VERSION, compareVersions, latestVersion, normalizeVersion } from '../../../dist/lib/version.js';
import { ru } from '../../support/i18n.mjs';

test('parsing and normalisation: with and without v, junk is null', () => {
  assert.equal(normalizeVersion('1.2'), null);
  assert.equal(normalizeVersion('v1.2.3-beta'), null);
  assert.equal(normalizeVersion('10.0.7'), '10.0.7');
  assert.equal(normalizeVersion(' v0.1.0 '), '0.1.0');
  assert.equal(normalizeVersion('latest'), null);
});

test('comparison by numbers, not by strings; the newest of a list', () => {
  assert.equal(compareVersions('0.10.0', '0.9.0'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.1.0', '0.1.1'), -1);
  assert.throws(() => compareVersions('x', '1.0.0'), /^Error: version does not parse: “x”$/m);
  assert.equal(latestVersion(['v0.1.0', 'v0.10.0', 'v0.9.0', 'v0.2.0']), '0.10.0');
  assert.equal(latestVersion([]), null);
});

test('compareVersions: a call without a language refuses in English, with no Cyrillic', () => {
  assert.throws(() => compareVersions('x', '1.0.0'), (e) => e.message === 'version does not parse: “x”');
});

test('compareVersions: with the project language the refusal is in that language only', () => {
  assert.throws(() => compareVersions('x', '1.0.0', 'en'), (e) => e.message === 'version does not parse: “x”' && !/\p{Script=Cyrillic}/u.test(e.message));
  assert.throws(() => compareVersions('x', '1.0.0', 'ru'), (e) => e.message === ru('version does not parse: “{raw}”', { raw: 'x' }));
});
