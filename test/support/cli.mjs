import { spawn } from 'node:child_process';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { runCli as invokeCli } from '../../dist/lib/cli.js';

export const BIN = fileURLToPath(new URL('../../dist/bin/backslop.js', import.meta.url));

function capture() {
  let value = '';
  return {
    stream: new Writable({ write(chunk, _encoding, done) { value += chunk.toString(); done(); } }),
    text: () => value,
  };
}

export async function runCli(cwd, argv, { env, stdin = '' } = {}) {
  const out = capture();
  const err = capture();
  const code = await invokeCli(argv, {
    cwd,
    env: { ...process.env, NO_COLOR: '1', ...env },
    stdin: Readable.from([stdin]),
    stdout: out.stream,
    stderr: err.stream,
  });
  return { code, out: out.text(), err: err.text() };
}

function spawnBin(bin, cwd, argv, { env, input, timeout } = {}) {
  const nodeOptions = `${process.env.NODE_OPTIONS ?? ''} --no-warnings`.trim();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...argv], {
      cwd,
      env: { ...process.env, NO_COLOR: '1', NODE_OPTIONS: nodeOptions, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let timer;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: null, signal: null, error, out, err });
    });
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({ code, signal, error: null, out, err });
    });
    if (timeout !== undefined) timer = setTimeout(() => child.kill(), timeout);
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

export function spawnCli(cwd, argv, opts) {
  return spawnBin(BIN, cwd, argv, opts);
}

export function spawnToolCli(toolDir, argv, { cwd = toolDir, ...opts } = {}) {
  return spawnBin(path.join(toolDir, 'dist', 'bin', 'backslop.js'), cwd, argv, opts);
}
