#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { runCheckpoint, runConfig, runDoctor, runInstall, runResume, runRoute, runSync, runUninstall } from '../src/installer.mjs';
import { PRESETS, PROJECT_FIELDS, normalizeHosts } from '../src/policy.mjs';
import { runVerify } from '../src/verify.mjs';

class UsageError extends Error {}

const usage = [
  'Usage: t3-lite-orch [install|config|route|checkpoint|resume|sync|verify|doctor|uninstall] [options]',
  '  route --host ID             Suggest a worker using local T3 quota snapshots (JSON, no launch)',
  '  checkpoint                  Save a short handoff from stdin for this T3 thread and Git checkout',
  '  resume                      Recheck a checkpoint against current Git state and policy (JSON)',
  'Options:',
  '  --target-home PATH          Install/configure in a custom home directory',
  '  --preset NAME               lead | balanced | token-saver | quality-first',
  '  --hosts LIST                Comma-separated hosts: antigravity,claude,codex',
  '  --allow LIST                Limit workers to exact provider/model IDs (CSV, none, or inherit)',
  '  --fallback LIST             Preapprove worker replacements on quota/outage (exact IDs, none, or inherit)',
  '  --candidates LIST           Restrict route to supplied IDs or check policy with config --show --repo',
  '  --pin ID                    Require this exact instance/model (route)',
  '  --failed LIST               Replace failed automatic workers only within Fallback (route)',
  '  --effort VALUE              Require an advertised reasoning setting (route)',
  '  --prefer LIST               Comma-separated preferred models/providers (e.g. codex/*)',
  '  --tight-quota LIST          Comma-separated tight-quota models/providers',
  '  --avoid LIST                Comma-separated models/providers to exclude',
  '  --repo PATH                 Git checkout root or project name (name for config only)',
  '  --thread ID                 Checkpoint key (defaults to T3CODE_THREAD_ID)',
  '  --clear                     Remove only this thread and checkout checkpoint',
  '  --base REF                  Git revision to compare against (verify or checkpoint)',
  '  --owned LIST                Comma-separated owned paths/globs (verify or checkpoint)',
  '  --ignore LIST               Pre-existing untracked files (exact paths for checkpoint)',
  '  --json                      Print structured JSON output (with verify)',
  '  --strict                    Fail on test warnings (with verify)',
  '  --interactive               Force interactive arrow-key wizard',
  '  --yes, -y                   Skip interactive prompts and use defaults/flags',
  '  --show                      Show current policy (with config)',
  '  --unset                     Remove project override (with config --repo)',
  '  --dry-run                   Preview changes without modifying files',
  '  --force                     Overwrite caches on install / remove caches and handoffs on uninstall',
  '  --skip-t3-sync              Skip syncing T3 Antigravity runtime skill directories',
  '  --help, -h                  Show this help message',
].join('\n');

try {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args.shift() : 'install';
  const commands = {
    install: runInstall,
    config: runConfig,
    route: runRoute,
    checkpoint: runCheckpoint,
    resume: runResume,
    sync: runSync,
    verify: runVerify,
    doctor: runDoctor,
    uninstall: runUninstall,
  };
  if (!Object.hasOwn(commands, cmd)) throw new UsageError('Unknown command ' + cmd);

  const boolFlags = ['dry-run', 'force', 'skip-t3-sync', 'interactive', 'show', 'json', 'unset', 'strict', 'clear'];
  const projectOverrideFields = PROJECT_FIELDS.map(key => key === 'tightQuota' ? 'tight-quota' : key);
  const routeFields = ['host', 'candidates', 'pin', 'failed', 'effort'];
  const stringFlags = ['target-home', ...projectOverrideFields, 'hosts', ...routeFields, 'repo', 'base', 'owned', 'ignore', 'thread'];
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
    const configure = [...writes, ...projectOverrideFields, 'hosts', 'interactive', 'yes'];
    const configAllowed = values.show
      ? ['target-home', 'show', 'repo', ...(values.repo !== undefined ? ['candidates'] : [])]
      : values.repo !== undefined
        ? ['target-home', 'dry-run', 'repo', ...projectOverrideFields, 'unset']
        : configure;
    const handoff = ['target-home', 'repo', 'thread'];
    const allowed = {
      install: [...configure, 'force'],
      config: configAllowed,
      route: ['target-home', 'repo', ...routeFields],
      checkpoint: [...handoff, ...(values.clear ? ['clear'] : ['base', 'owned', 'ignore'])],
      resume: handoff,
      sync: writes,
      verify: ['repo', 'base', 'owned', 'ignore', 'json', 'strict'],
      doctor: common,
      uninstall: [...writes, 'force'],
    };
    for (const flag of Object.keys(values)) {
      if (!allowed[cmd].includes(flag)) throw new UsageError(`Unsupported option --${flag} for ${cmd}`);
    }
    if (values.repo !== undefined && !values.repo.trim()) throw new UsageError('Expected a repository path');
    if (cmd === 'config' && !values.show && values.repo !== undefined) {
      const hasOverrideField = projectOverrideFields.some(k => values[k] !== undefined);
      if (values.unset && hasOverrideField) {
        throw new UsageError('Cannot combine --unset with project override fields');
      }
      if (!values.unset && !hasOverrideField) {
        throw new UsageError('Specify --show, --unset, or at least one project override option (--' + projectOverrideFields.join(', --') + ') with --repo');
      }
    }
    if (values.preset !== undefined && !Object.hasOwn(PRESETS, values.preset)) {
      throw new UsageError(`Invalid policy preset: ${values.preset}`);
    }
    if (values.hosts !== undefined) {
      try {
        normalizeHosts(values.hosts);
      } catch (error) {
        throw new UsageError(error.message);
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
