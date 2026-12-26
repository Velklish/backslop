#!/usr/bin/env node
import process from 'node:process';
import { runCli } from '../lib/cli.js';

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 26) {
  process.stderr.write('backslop requires Node.js 26 or newer.\n');
  process.exit(1);
}

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
