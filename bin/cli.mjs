#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { runConfig, runDoctor, runInstall, runSync, runUninstall } from '../src/installer.mjs';
import { PRESETS, VALID_HOSTS, normalizeList } from '../src/policy.mjs';
import { runVerify } from '../src/verify.mjs';

class UsageError extends Error {}

const usage = [
  'Usage: t3-lite-orch [install|config|sync|verify|doctor|uninstall] [options]',
  'Options:',
  '  --target-home PATH          Install/configure in a custom home directory',
  '  --preset NAME               balanced | token-saver | quality-first',
  '  --hosts LIST                Comma-separated hosts: antigravity,claude,codex',
  '  --prefer LIST               Comma-separated preferred models/providers (e.g. codex/*)',
  '  --tight-quota LIST          Comma-separated tight-quota models/providers',
  '  --avoid LIST                Comma-separated models/providers to exclude',
  '  --repo PATH                 Git repository root (with verify, or config --show)',
  '  --base REF                  Base Git revision to compare against (with verify)',
  '  --owned LIST                Comma-separated owned paths/globs (with verify)',
  '  --json                      Print structured JSON output (with verify)',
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
    sync: runSync,
    verify: runVerify,
    doctor: runDoctor,
    uninstall: runUninstall,
  };
  if (!Object.hasOwn(commands, cmd)) throw new UsageError('Unknown command ' + cmd);

  const boolFlags = ['dry-run', 'force', 'skip-t3-sync', 'interactive', 'show', 'json'];
  const stringFlags = ['target-home', 'preset', 'hosts', 'prefer', 'tight-quota', 'avoid', 'repo', 'base', 'owned'];
  const { values } = parseArgs({
    args,
    options: {
      ...Object.fromEntries(boolFlags.map(k => [k, { type: 'boolean' }])),
      ...Object.fromEntries(stringFlags.map(k => [k, { type: 'string' }])),
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values['target-home'] === '') throw new UsageError('Expected a target home path');
  if (values.help) {
    console.log(usage);
  } else {
    const common = ['target-home', 'skip-t3-sync'];
    const writes = [...common, 'dry-run'];
    const configure = [...writes, 'preset', 'hosts', 'prefer', 'tight-quota', 'avoid', 'interactive', 'yes'];
    const allowed = {
      install: [...configure, 'force'],
      config: values.show ? ['target-home', 'show', 'repo'] : configure,
      sync: writes,
      verify: ['repo', 'base', 'owned', 'json'],
      doctor: common,
      uninstall: [...writes, 'force'],
    };
    for (const flag of Object.keys(values)) {
      if (!allowed[cmd].includes(flag)) throw new UsageError(`Unsupported option --${flag} for ${cmd}`);
    }
    if (values.repo === '') throw new UsageError('Expected a repository path');
    if (values.preset !== undefined && !Object.hasOwn(PRESETS, values.preset)) {
      throw new UsageError(`Invalid policy preset: ${values.preset}`);
    }
    if (values.hosts !== undefined) {
      const hosts = normalizeList(values.hosts).map(host => (host === 'gemini' ? 'antigravity' : host));
      if (hosts.some(host => !VALID_HOSTS.includes(host))) {
        throw new UsageError(`Invalid policy hosts: ${values.hosts}`);
      }
    }
    const camelOptions = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]),
    );
    await commands[cmd](camelOptions);
  }
} catch (error) {
  const isUsage = error instanceof UsageError || error?.code?.startsWith?.('ERR_PARSE_ARGS_');
  console.error(isUsage ? `${error.message}\n${usage}` : error.message);
  process.exitCode = 1;
}
