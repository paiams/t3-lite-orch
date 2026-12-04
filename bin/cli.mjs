#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { runConfig, runDoctor, runInstall, runUninstall } from '../src/installer.mjs';

const usage = [
  'Usage: t3-lite-orch [install|config|doctor|uninstall] [options]',
  'Options:',
  '  --target-home PATH          Install/configure in a custom home directory',
  '  --preset NAME               balanced | token-saver | quality-first',
  '  --hosts LIST                Comma-separated hosts: antigravity,claude,codex',
  '  --prefer LIST               Comma-separated preferred models/providers (e.g. codex/*)',
  '  --tight-quota LIST          Comma-separated tight-quota models/providers',
  '  --avoid LIST                Comma-separated models/providers to exclude',
  '  --interactive               Force interactive arrow-key wizard',
  '  --yes, -y                   Skip interactive prompts and use defaults/flags',
  '  --show                      Show current policy (with config)',
  '  --dry-run                   Preview changes without modifying files',
  '  --force                     Overwrite caches on install / remove caches on uninstall',
  '  --skip-t3-sync              Skip syncing T3 Antigravity runtime skill directories',
  '  --help, -h                  Show this help message',
].join('\n');

try {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args.shift() : 'install';
  const commands = {
    install: runInstall,
    config: runConfig,
    doctor: runDoctor,
    uninstall: runUninstall,
  };
  if (!Object.hasOwn(commands, cmd)) throw Error('Unknown command ' + cmd);

  const boolFlags = ['dry-run', 'force', 'skip-t3-sync', 'interactive', 'show'];
  const stringFlags = ['target-home', 'preset', 'hosts', 'prefer', 'tight-quota', 'avoid'];
  const { values } = parseArgs({
    args,
    options: {
      ...Object.fromEntries(boolFlags.map(k => [k, { type: 'boolean' }])),
      ...Object.fromEntries(stringFlags.map(k => [k, { type: 'string' }])),
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values['target-home'] === '') throw Error('Expected a target home path');
  if (values.help) {
    console.log(usage);
  } else {
    const camelOptions = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]),
    );
    await commands[cmd](camelOptions);
  }
} catch (error) {
  console.error(error.message + '\n' + usage);
  process.exitCode = 1;
}
