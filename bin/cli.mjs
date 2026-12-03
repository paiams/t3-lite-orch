#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { runInstall, runUninstall, runDoctor } from '../src/installer.mjs';

const usage = 'Usage: t3-lite-orch [install|doctor|uninstall] [--target-home PATH] [--dry-run] [--force] [--skip-t3-sync]';
try {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args.shift() : 'install';
  const commands = { install: runInstall, doctor: runDoctor, uninstall: runUninstall };
  if (!Object.hasOwn(commands, cmd)) throw Error('Unknown command ' + cmd);

  const flags = ['dry-run', 'force', 'skip-t3-sync'];
  const { values } = parseArgs({
    args,
    options: {
      ...Object.fromEntries(flags.map(k => [k, { type: 'boolean' }])),
      'target-home': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values['target-home'] === '') throw Error('Expected a target home path');
  if (values.help) {
    console.log(usage);
  } else {
    await commands[cmd](
      Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v])),
    );
  }
} catch (error) {
  console.error(error.message + '\n' + usage);
  process.exitCode = 1;
}
