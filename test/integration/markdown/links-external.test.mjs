import { makeProject, put } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
// `links --external` against a local node:http server: classes, exit codes, the JSON shape and the
// dropping of duplicates. The command runs in-process, so the server stays in this one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { RU } from '../../../dist/lib/i18n.js';
import { classifyStatus } from '../../../dist/lib/links.js';

// The one path the server answers by dropping the connection: a transport failure, no port race.
const RESET = '/reset';

const ROUTES = {
  '/ok': [200],
  '/moved': [301, { location: '/ok' }],
  '/missing': [404],
  '/gone': [410],
  '/forbidden': [403],
  '/limited': [429],
  '/broken': [500],
};

function startServer() {
  const seen = [];
  const state = { inFlight: 0, maxInFlight: 0 };
  const server = http.createServer((req, res) => {
    if (req.url === RESET) {
      req.socket.destroy();
      return;
    }
    seen.push({ url: req.url, agent: req.headers['user-agent'] });
    state.inFlight += 1;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    setTimeout(() => {
      const [status, headers] = ROUTES[req.url] ?? [404];
      res.writeHead(status, headers);
      res.end('body');
      state.inFlight -= 1;
    }, 20);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      base: `http://127.0.0.1:${server.address().port}`,
      seen,
      state,
      stop: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
    }));
  });
}

async function runLinks(root, args) {
  return runCli(root, ['links', ...args]);
}

// A project whose one document links the given addresses, one inline link each.
function projectWith(t, urls, lang = 'en') {
  const root = makeProject(t, { lang, git: false });
  put(root, 'docs/reference/external.md', `# External\n\n${urls.map((u, i) => `[link ${i}](${u})`).join('\n\n')}\n`);
  return root;
}

async function withServer(body) {
  const server = await startServer();
  try {
    await body(server);
  } finally {
    await server.stop();
  }
}

for (const [path, cls, status, code] of [
  ['/ok', 'ok', 200, 0],
  ['/moved', 'ok', 200, 0],
  ['/missing', 'dead', 404, 1],
  ['/gone', 'dead', 410, 1],
  ['/forbidden', 'unverified', 403, 2],
  ['/limited', 'unverified', 429, 2],
  ['/broken', 'unverified', 500, 2],
]) {
  test(`links --external: ${path} is ${cls} and the run exits ${code}`, async (t) => {
    await withServer(async ({ base, seen }) => {
      const root = projectWith(t, [`${base}${path}`]);
      const r = await runLinks(root, ['--external']);
      assert.equal(r.code, code, r.err);
      const dead = cls === 'dead' ? 1 : 0;
      const unverified = cls === 'unverified' ? 1 : 0;
      assert.equal(r.out, `${cls} ${status} ${base}${path}\nlinks: 1 urls, ${dead} dead, ${unverified} unverified\n`);
      assert.equal(r.err, '');
      assert.equal(seen[0].agent, 'backslop-links');
      assert.equal(seen.length, path === '/moved' ? 2 : 1, 'a redirect is followed with one more request');
    });
  });
}

test('links --external: a dropped connection is unverified with the error, exit 2', async (t) => {
  await withServer(async ({ base }) => {
    const root = projectWith(t, [`${base}${RESET}`]);
    const r = await runLinks(root, ['--external']);
    assert.equal(r.code, 2, r.err);
    assert.equal(r.out, `unverified UND_ERR_SOCKET ${base}${RESET}\nlinks: 1 urls, 0 dead, 1 unverified\n`);
  });
});

test('links --external: the run goes one URL at a time, in document order, and a dead one wins over the rest', async (t) => {
  await withServer(async ({ base, seen, state }) => {
    const closed = `${base}${RESET}`;
    const paths = ['/ok', '/moved', '/missing', '/gone', '/forbidden', '/limited', '/broken'];
    const root = projectWith(t, [...paths.map((p) => `${base}${p}`), closed]);
    const r = await runLinks(root, ['--external']);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(r.out.trimEnd().split('\n').map((l) => l.split(' ')[0]), [
      'ok', 'ok', 'dead', 'dead', 'unverified', 'unverified', 'unverified', 'unverified', 'links:',
    ]);
    assert.deepEqual(r.out.trimEnd().split('\n').slice(0, -1).map((l) => l.split(' ')[2]),
      [...paths.map((p) => `${base}${p}`), closed], 'result URLs follow document order');
    assert.deepEqual(seen.map((request) => request.url), ['/ok', '/moved', '/ok', ...paths.slice(2)],
      'requests follow document order, including the redirect');
    assert.match(r.out, /\nlinks: 8 urls, 2 dead, 4 unverified\n$/);
    assert.equal(state.maxInFlight, 1, 'requests overlapped');
  });
});

test('links --external: unverified answers without a dead one exit 2, an ok one does not hide them', async (t) => {
  await withServer(async ({ base }) => {
    const root = projectWith(t, [`${base}/ok`, `${base}/limited`]);
    const r = await runLinks(root, ['--external']);
    assert.equal(r.code, 2, r.err);
    assert.match(r.out, /links: 2 urls, 0 dead, 1 unverified\n$/);
  });
});

test('links --external --json prints one document with the counts and a row per URL', async (t) => {
  await withServer(async ({ base }) => {
    const closed = `${base}${RESET}`;
    const root = projectWith(t, [`${base}/ok`, `${base}/missing`, `${base}/limited`, closed]);
    const r = await runLinks(root, ['--external', '--json']);
    assert.equal(r.code, 1, r.err);
    assert.deepEqual(JSON.parse(r.out), {
      total: 4,
      ok: 1,
      dead: 1,
      unverified: 2,
      results: [
        { url: `${base}/ok`, class: 'ok', status: 200, error: null },
        { url: `${base}/missing`, class: 'dead', status: 404, error: null },
        { url: `${base}/limited`, class: 'unverified', status: 429, error: null },
        { url: closed, class: 'unverified', status: null, error: 'UND_ERR_SOCKET' },
      ],
    });
  });
});

test('links --external drops duplicates by URL without the fragment and skips every other link', async (t) => {
  await withServer(async ({ base, seen }) => {
    const root = projectWith(t, [`${base}/ok#first`, `${base}/ok#second`, `${base}/ok`, 'mailto:a@example.com', '../README.md', '#top']);
    put(root, 'docs/reference/other.md', `# Other\n\n<${base}/ok#third>\n\n[ref][r]\n\n[r]: ${base}/ok#fourth\n`);
    put(root, 'docs/reference/code.md', `# Code\n\n\`[x](${base}/missing)\`\n`);
    const r = await runLinks(root, ['--external']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, `ok 200 ${base}/ok\nlinks: 1 urls, 0 dead, 0 unverified\n`);
    assert.deepEqual(seen.map((s) => s.url), ['/ok']);
  });
});

test('links --external on documents without an external link prints zero and exits 0', async (t) => {
  const root = projectWith(t, ['../README.md']);
  const r = await runLinks(root, ['--external']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'links: 0 urls, 0 dead, 0 unverified\n');
});

test('links --external speaks the project language in the summary line and keeps the rows', async (t) => {
  await withServer(async ({ base }) => {
    const root = projectWith(t, [`${base}/gone`], 'ru');
    const r = await runLinks(root, ['--external']);
    assert.equal(r.code, 1, r.err);
    const summary = RU.messages['links: {urls} urls, {dead} dead, {unverified} unverified']
      .replace('{urls}', '1').replace('{dead}', '1').replace('{unverified}', '0');
    assert.equal(r.out, `dead 410 ${base}/gone\n${summary}\n`);
  });
});

test('links without --external is a usage error and requests nothing', async (t) => {
  await withServer(async ({ base, seen }) => {
    const root = projectWith(t, [`${base}/ok`]);
    let r = await runLinks(root, []);
    assert.equal(r.code, 1);
    assert.equal(r.out, '');
    assert.match(r.err, /^✖ links needs --external: local links are checked by .+ lint\n$/);
    r = await runLinks(root, ['--json']);
    assert.equal(r.code, 1);
    assert.equal(r.out, '');
    assert.deepEqual(seen, []);
  });
});

test('classifyStatus follows the class table', async (t) => {
  const classes = { ok: [200, 204, 301, 399], unverified: [401, 403, 408, 429, 500, 503, 599], dead: [400, 404, 410, 451] };
  for (const [cls, statuses] of Object.entries(classes)) {
    for (const status of statuses) assert.equal(classifyStatus(status), cls, String(status));
  }
});
