import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { removeMarkerBlock, upsertMarkerBlock } from './config-merge.mjs';
import {
  DEFAULT_POLICY,
  PRESETS,
  normalizeList,
  normalizePolicy,
  parsePolicyMd,
  renderPolicyMd,
  resolvePolicyForProject,
} from './policy.mjs';
import { selectMany, selectOne } from './prompt-ui.mjs';
import {
  SUPPORTED_HOSTS,
  buildModelChoiceItems,
  discoverHosts,
  discoverT3Providers,
  getDefaultHosts,
} from './t3-discovery.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const orch = manifest.orchestrator;
const win = process.platform === 'win32';
const HOST_BY_ID = Object.fromEntries(SUPPORTED_HOSTS.map(h => [h.id, h]));

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return '';
  }
}

function wrapFileError(file, error) {
  return Error(`${error.message} (${file})`, { cause: error });
}

function canonicalPath(file) {
  if (path.isAbsolute(file) && fs.existsSync(file)) return fs.realpathSync.native(file);
}

function resolveRepoRoot(project) {
  if (!fs.existsSync(project)) return project;
  const result = spawnSync('git', ['-C', project, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (result.status !== 0) return project;
  const toplevel = result.stdout.trim();
  return toplevel ? path.resolve(toplevel) : project;
}

function mainWorktreePath(project) {
  // Linked checkouts have a .git file. Plain directories still support policy lookup without Git.
  if (!fs.lstatSync(path.join(project, '.git'), { throwIfNoEntry: false })?.isFile()) return;
  const result = spawnSync('git', ['-C', project, 'worktree', 'list', '--porcelain', '-z'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const [worktree, state] = result.stdout.split('\0', 2);
  if (state !== 'bare' && worktree.startsWith('worktree ')) return worktree.slice('worktree '.length);
}

function hasExplicitPolicyFlags(options) {
  return ['preset', 'hosts', 'prefer', 'tightQuota', 'avoid'].some(k => options[k] !== undefined);
}

function mergeCustomOptions(baseItems, existingValues) {
  const seen = new Set(baseItems.map(item => item.value));
  const extra = existingValues
    .filter(value => !seen.has(value))
    .map(value => ({ value, label: `  ${value} (custom)`, detail: value }));
  return [...baseItems, ...extra];
}

async function runWizard({ home, currentPolicy, stdin, stdout }) {
  const providers = discoverT3Providers(home);
  const hostItems = discoverHosts(home, providers);
  const hostOptions = hostItems.map(h => ({
    value: h.id,
    label: h.label,
    detail: h.detected ? 'detected' : undefined,
  }));
  const initialHosts = currentPolicy?.hosts !== undefined
    ? currentPolicy.hosts
    : getDefaultHosts(home, providers);

  const hosts = await selectMany({
    title: '1/4 Select active host harnesses (uncheck all to pause orchestration):',
    options: hostOptions,
    initialValues: initialHosts,
    allowEmpty: true,
    stdin,
    stdout,
  });
  if (hosts === null) return null;

  const presetOptions = Object.values(PRESETS).map(p => ({
    value: p.id,
    label: p.label,
    detail: p.description,
  }));
  const preset = await selectOne({
    title: '2/4 Select token & verification preset:',
    options: presetOptions,
    initialValue: currentPolicy?.preset || DEFAULT_POLICY.preset,
    stdin,
    stdout,
  });
  if (preset === null) return null;

  const modelChoices = buildModelChoiceItems(providers);
  let tightQuota = currentPolicy?.tightQuota ?? [];
  let prefer = currentPolicy?.prefer ?? [];

  if (modelChoices.length > 0) {
    const tightOptions = mergeCustomOptions(modelChoices, tightQuota);
    const chosenTight = await selectMany({
      title: '3/4 Select models/providers to conserve (Tight-Quota — press Enter to skip):',
      options: tightOptions,
      initialValues: tightQuota,
      allowEmpty: true,
      stdin,
      stdout,
    });
    if (chosenTight === null) return null;
    tightQuota = chosenTight;

    const preferOptions = mergeCustomOptions(modelChoices, prefer);
    const chosenPrefer = await selectMany({
      title: '4/4 Select preferred workhorse models/providers (Prefer — press Enter to skip):',
      options: preferOptions,
      initialValues: prefer,
      allowEmpty: true,
      stdin,
      stdout,
    });
    if (chosenPrefer === null) return null;
    prefer = chosenPrefer;
  } else {
    console.log('No active T3 Code model cache detected; skipping model picker (run "t3-lite-orch config" later to pick models).');
  }

  return normalizePolicy({
    preset,
    hosts,
    prefer,
    tightQuota,
    avoid: currentPolicy?.avoid ?? [],
    ...(currentPolicy?.projects ? { projects: currentPolicy.projects } : {}),
  });
}

async function run(mode, options = {}) {
  const {
    targetHome,
    dryRun = false,
    force = false,
    skipT3Sync = false,
    interactive = false,
    yes = false,
    show = false,
    stdin = process.stdin,
    stdout = process.stdout,
  } = options;
  const home = path.resolve(targetHome !== undefined ? targetHome : os.homedir());
  const store = path.join(home, orch.storeDir || '.t3-lite-orch');
  const storeCli = path.join(store, orch.cliDir || 'cli');
  const storeSkills = path.join(store, 'skills');
  const storeSkill = path.join(storeSkills, orch.skillName);
  const storeCache = path.join(store, 'cache');
  const policyFile = path.join(storeCache, 'policy.md');
  const markers = [orch.startMarker, orch.endMarker];
  const ruleBlock = read(path.join(root, orch.ruleBlockTemplate));
  const skillTemplateDir = path.join(root, orch.skillTemplateDir);
  const cacheTemplateDir = path.join(root, orch.cacheTemplateDir);

  function checkPath(file, directory = false) {
    const target = path.resolve(file);
    let p = target;
    while (p !== home) {
      if (path.relative(home, p).startsWith('..') || path.dirname(p) === p) {
        throw Error('Outside target home: ' + file);
      }
      const stat = fs.lstatSync(p, { throwIfNoEntry: false });
      if (stat?.isSymbolicLink()) {
        throw Error('Unexpected symlink: ' + p);
      }
      if (stat && (directory || p !== target) && !stat.isDirectory()) {
        throw Error('Expected directory: ' + p);
      }
      p = path.dirname(p);
    }
  }

  function write(file, content, backup = false) {
    checkPath(file);
    const previous = read(file);
    if (previous === content) return;
    console.log((dryRun ? 'Would write ' : 'Write ') + file);
    if (dryRun) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (backup && previous) {
      const bak = file + '.t3orch.bak';
      if (!fs.existsSync(bak)) {
        checkPath(bak);
        fs.copyFileSync(file, bak);
      }
    }
    const existingStat = fs.lstatSync(file, { throwIfNoEntry: false });
    const fileMode = existingStat ? (existingStat.mode & 0o777) : 0o600;
    const tmp = `${file}.t3orch.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    checkPath(tmp);
    try {
      fs.writeFileSync(tmp, content, { mode: fileMode });
      if (existingStat && !win) fs.chmodSync(tmp, fileMode);
      fs.renameSync(tmp, file);
    } catch (error) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {}
      throw error;
    }
  }

  function copyTree(source, dest, preflight = false) {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const from = path.join(source, entry.name);
      const to = path.join(dest, entry.name);
      if (preflight) {
        checkPath(to);
        const stat = fs.lstatSync(to, { throwIfNoEntry: false });
        if (!stat) continue;
        if (entry.isDirectory() ? !stat.isDirectory() : !stat.isFile()) {
          throw Error('Unexpected file type at skill path: ' + to);
        }
      }
      if (entry.isDirectory()) copyTree(from, to, preflight);
      else if (!preflight) write(to, read(from));
    }
  }

  function pruneStale(source, dest) {
    if (!fs.existsSync(dest)) return;
    checkPath(dest);
    const sourceNames = new Set(fs.readdirSync(source));
    for (const entry of fs.readdirSync(dest, { withFileTypes: true })) {
      const target = path.join(dest, entry.name);
      if (!sourceNames.has(entry.name)) {
        checkPath(target);
        console.log((dryRun ? 'Would remove ' : 'Remove ') + target);
        if (!dryRun) fs.rmSync(target, { recursive: true, force: true });
      } else if (entry.isDirectory()) {
        pruneStale(path.join(source, entry.name), target);
      }
    }
  }

  function isSelfCliRuntime() {
    const resolvedRoot = fs.existsSync(root) ? fs.realpathSync.native(root) : path.resolve(root);
    const resolvedCli = fs.existsSync(storeCli) ? fs.realpathSync.native(storeCli) : path.resolve(storeCli);
    return win ? resolvedRoot.toLowerCase() === resolvedCli.toLowerCase() : resolvedRoot === resolvedCli;
  }

  const cliTopLevelEntries = new Set(['bin', 'src', 'templates', 'manifest.json']);

  function assertWritableFile(file) {
    checkPath(file);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw Error('Unexpected file type at path: ' + file);
  }

  function getCacheCopyTargets() {
    const targets = [];
    for (const entry of fs.readdirSync(cacheTemplateDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const to = path.join(storeCache, entry.name);
      if (!force && fs.existsSync(to)) continue;
      targets.push({ from: path.join(cacheTemplateDir, entry.name), to });
    }
    return targets;
  }

  function preflightStore(shouldWritePolicy, cacheTargets) {
    if (!isSelfCliRuntime()) {
      for (const dir of ['bin', 'src', 'templates']) {
        copyTree(path.join(root, dir), path.join(storeCli, dir), true);
      }
      assertWritableFile(path.join(storeCli, 'manifest.json'));
      if (fs.existsSync(storeCli)) {
        checkPath(storeCli, true);
        for (const entry of fs.readdirSync(storeCli, { withFileTypes: true })) {
          if (!cliTopLevelEntries.has(entry.name)) {
            checkPath(path.join(storeCli, entry.name));
          }
        }
      }
    }
    copyTree(skillTemplateDir, storeSkill, true);
    for (const { to } of cacheTargets) assertWritableFile(to);
    if (shouldWritePolicy) assertWritableFile(policyFile);
  }

  function installCliRuntime() {
    if (isSelfCliRuntime()) return;
    for (const dir of ['bin', 'src', 'templates']) {
      const srcDir = path.join(root, dir);
      const destDir = path.join(storeCli, dir);
      copyTree(srcDir, destDir, false);
      pruneStale(srcDir, destDir);
    }
    write(path.join(storeCli, 'manifest.json'), read(path.join(root, 'manifest.json')));
    if (fs.existsSync(storeCli)) {
      for (const entry of fs.readdirSync(storeCli, { withFileTypes: true })) {
        if (cliTopLevelEntries.has(entry.name)) continue;
        const target = path.join(storeCli, entry.name);
        checkPath(target);
        console.log((dryRun ? 'Would remove ' : 'Remove ') + target);
        if (!dryRun) fs.rmSync(target, { recursive: true, force: true });
      }
    }
  }

  function isLinkedTo(linkPath, targetPath) {
    try {
      if (fs.existsSync(linkPath) && fs.existsSync(targetPath)) {
        if (fs.realpathSync(linkPath) === fs.realpathSync(targetPath)) return true;
      }
      const stat = fs.lstatSync(linkPath, { throwIfNoEntry: false });
      if (!stat?.isSymbolicLink()) return false;
      const rawTarget = path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath));
      const expected = path.resolve(targetPath);
      return win ? rawTarget.toLowerCase() === expected.toLowerCase() : rawTarget === expected;
    } catch {
      return false;
    }
  }

  function syncSkillEntry(destSkill, targetSkill) {
    const parent = path.dirname(destSkill);
    checkPath(parent);
    const stat = fs.lstatSync(destSkill, { throwIfNoEntry: false });
    if (stat) {
      if (stat.isSymbolicLink()) {
        if (isLinkedTo(destSkill, targetSkill)) {
          console.log(destSkill, 'already synced');
          return;
        }
        throw Error('Unexpected symlink: ' + destSkill);
      }
      if (stat.isDirectory()) {
        console.log((dryRun ? 'Would sync ' : 'Sync ') + destSkill);
        copyTree(skillTemplateDir, destSkill, false);
        pruneStale(skillTemplateDir, destSkill);
        return;
      }
      throw Error('Unexpected file at skill path: ' + destSkill);
    }
    console.log((dryRun ? 'Would link ' : 'Link ') + destSkill);
    if (dryRun) return;
    fs.mkdirSync(parent, { recursive: true });
    try {
      fs.symlinkSync(targetSkill, destSkill, win ? 'junction' : 'dir');
    } catch {
      copyTree(skillTemplateDir, destSkill, false);
    }
  }

  function removeSkillEntry(destSkill) {
    const parent = path.dirname(destSkill);
    if (!fs.existsSync(parent)) return;
    checkPath(parent);
    if (!fs.lstatSync(parent).isDirectory()) return;
    const stat = fs.lstatSync(destSkill, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isSymbolicLink()) {
      console.log((dryRun ? 'Would unlink ' : 'Unlink ') + destSkill);
      if (!dryRun) fs.rmSync(destSkill, { force: true });
      return;
    }
    checkPath(destSkill);
    console.log((dryRun ? 'Would remove ' : 'Remove ') + destSkill);
    if (!dryRun) fs.rmSync(destSkill, { recursive: true, force: true });
  }

  function listT3Configs() {
    const t3Root = path.join(home, '.t3/userdata/providers/antigravity');
    if (skipT3Sync || !fs.existsSync(t3Root)) return [];
    try {
      checkPath(t3Root);
    } catch {
      return [];
    }
    return fs.readdirSync(t3Root, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => path.join(t3Root, entry.name, 'config'))
      .filter(dir => {
        const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
        return stat && !stat.isSymbolicLink() && stat.isDirectory();
      });
  }

  function syncAntigravityT3() {
    const geminiSkills = path.join(home, HOST_BY_ID.antigravity.skillParentRelPath);
    for (const config of listT3Configs()) {
      checkPath(config);
      const destSkills = path.join(config, 'skills');
      const destStat = fs.lstatSync(destSkills, { throwIfNoEntry: false });
      if (destStat?.isSymbolicLink()) {
        if (isLinkedTo(destSkills, geminiSkills) || isLinkedTo(destSkills, storeSkills)) {
          console.log(destSkills, 'already synced');
        } else {
          console.log(destSkills, 'already exists');
        }
      } else {
        syncSkillEntry(path.join(destSkills, orch.skillName), storeSkill);
      }
    }
  }

  function removeAntigravityT3() {
    for (const config of listT3Configs()) {
      const destSkills = path.join(config, 'skills');
      const destStat = fs.lstatSync(destSkills, { throwIfNoEntry: false });
      if (destStat?.isSymbolicLink()) {
        if (isLinkedTo(destSkills, storeSkills)) {
          console.log((dryRun ? 'Would unlink ' : 'Unlink ') + destSkills);
          if (!dryRun) fs.rmSync(destSkills, { force: true });
        }
      } else if (destStat?.isDirectory()) {
        removeSkillEntry(path.join(destSkills, orch.skillName));
      }
    }
  }

  function installHost(hostId) {
    const host = HOST_BY_ID[hostId];
    const rulePath = path.join(home, host.ruleRelPath);
    let next;
    try {
      next = upsertMarkerBlock(read(rulePath), ruleBlock, ...markers).content;
    } catch (error) {
      throw wrapFileError(rulePath, error);
    }
    write(rulePath, next, true);
    syncSkillEntry(path.join(home, host.skillParentRelPath, orch.skillName), storeSkill);
    if (hostId === 'antigravity') syncAntigravityT3();
  }

  function uninstallHost(hostId) {
    const host = HOST_BY_ID[hostId];
    const rulePath = path.join(home, host.ruleRelPath);
    if (fs.existsSync(rulePath)) {
      let stripped;
      try {
        stripped = removeMarkerBlock(read(rulePath), ...markers);
      } catch (error) {
        throw wrapFileError(rulePath, error);
      }
      if (stripped.removed) write(rulePath, stripped.content, true);
    }
    removeSkillEntry(path.join(home, host.skillParentRelPath, orch.skillName));
    if (hostId === 'antigravity') removeAntigravityT3();
  }

  function preflightHosts(targetHosts, { pruneUnselected = false } = {}) {
    const unselected = pruneUnselected
      ? SUPPORTED_HOSTS.map(h => h.id).filter(id => !targetHosts.includes(id))
      : [];
    // Preflight marker & destination path validation before mutating any host files
    for (const id of unselected) {
      const host = HOST_BY_ID[id];
      const rulePath = path.join(home, host.ruleRelPath);
      if (fs.existsSync(rulePath)) {
        checkPath(rulePath);
        try {
          removeMarkerBlock(read(rulePath), ...markers);
        } catch (error) {
          throw wrapFileError(rulePath, error);
        }
      }
      const skillParent = path.join(home, host.skillParentRelPath);
      if (fs.existsSync(skillParent)) checkPath(skillParent);
    }
    for (const id of targetHosts) {
      const host = HOST_BY_ID[id];
      const rulePath = path.join(home, host.ruleRelPath);
      checkPath(rulePath);
      try {
        upsertMarkerBlock(read(rulePath), ruleBlock, ...markers);
      } catch (error) {
        throw wrapFileError(rulePath, error);
      }
      checkSkillDestination(path.join(home, host.skillParentRelPath));
    }
    if (targetHosts.includes('antigravity')) {
      for (const config of listT3Configs()) {
        const dir = path.join(config, 'skills');
        const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (stat?.isSymbolicLink()) continue;
        if (stat && !stat.isDirectory()) throw Error('Unexpected file at skill path: ' + dir);
        checkSkillDestination(dir);
      }
    }
    function checkSkillDestination(skillParent) {
      checkPath(skillParent, true);
      const destSkill = path.join(skillParent, orch.skillName);
      const destStat = fs.lstatSync(destSkill, { throwIfNoEntry: false });
      if (destStat) {
        if (destStat.isSymbolicLink() && !isLinkedTo(destSkill, storeSkill)) {
          throw Error('Unexpected symlink: ' + destSkill);
        }
        if (!destStat.isSymbolicLink() && !destStat.isDirectory()) {
          throw Error('Unexpected file at skill path: ' + destSkill);
        }
        if (destStat.isDirectory()) copyTree(skillTemplateDir, destSkill, true);
      }
    }
    return unselected;
  }

  function reconcileHosts(targetHosts, { pruneUnselected = false, ensureStoreSkill = false, unselected } = {}) {
    const toRemove = unselected ?? preflightHosts(targetHosts, { pruneUnselected });
    if (ensureStoreSkill && targetHosts.length > 0 && !fs.existsSync(storeSkill)) {
      copyTree(skillTemplateDir, storeSkill, false);
    }
    for (const id of toRemove) uninstallHost(id);
    for (const id of targetHosts) installHost(id);
  }

  function loadExistingPolicy(parseOptions) {
    const raw = read(policyFile);
    if (!raw) return null;
    try {
      return parsePolicyMd(raw, parseOptions);
    } catch (error) {
      throw wrapFileError(policyFile, error);
    }
  }

  function applyPolicyFlags(basePolicy) {
    const next = { ...basePolicy };
    if (options.preset !== undefined) {
      next.preset = options.preset;
      delete next.scopeGate;
      delete next.effortPolicy;
      delete next.reviewPolicy;
    }
    if (options.hosts !== undefined) next.hosts = normalizeList(options.hosts);
    if (options.prefer !== undefined) next.prefer = normalizeList(options.prefer);
    if (options.tightQuota !== undefined) next.tightQuota = normalizeList(options.tightQuota);
    if (options.avoid !== undefined) next.avoid = normalizeList(options.avoid);
    return normalizePolicy(next);
  }

  function copyCacheFiles(cacheTargets) {
    for (const { from, to } of cacheTargets) {
      write(to, read(from));
    }
  }

  function writePolicyAndReconcile({
    renderedPolicy,
    previousRawPolicy,
    policyExisted,
    shouldWritePolicy = true,
    reconcile,
  }) {
    if (shouldWritePolicy) write(policyFile, renderedPolicy);
    if (!reconcile) return;
    try {
      reconcile();
    } catch (error) {
      if (shouldWritePolicy && !dryRun) {
        try {
          if (policyExisted) write(policyFile, previousRawPolicy);
          else fs.rmSync(policyFile, { force: true });
        } catch {}
      }
      throw error;
    }
  }

  const isTTY = Boolean(stdin?.isTTY && stdout?.isTTY);

  if (mode === 'doctor') {
    console.log('Node', process.version, Number(process.versions.node.split('.')[0]) >= 20 ? 'OK' : 'unsupported');
    let activeHosts = DEFAULT_POLICY.hosts;
    const rawPolicy = read(policyFile);
    if (rawPolicy) {
      try {
        const parsed = parsePolicyMd(rawPolicy);
        activeHosts = parsed.hosts;
        console.log('policy.md', `present (preset: ${parsed.preset}, hosts: ${parsed.hosts.join(', ') || 'none'})`);
      } catch (error) {
        console.log('policy.md ERROR:', wrapFileError(policyFile, error).message);
      }
    } else {
      console.log('policy.md missing');
    }

    const coreFiles = [
      path.join(storeCli, 'bin/cli.mjs'),
      path.join(storeSkill, 'SKILL.md'),
      path.join(storeSkill, 'references/routing-guide.md'),
      path.join(storeSkill, 'references/brief-templates.md'),
      path.join(storeCache, 'models.md'),
      path.join(storeCache, 'outcomes.md'),
    ];
    for (const f of coreFiles) console.log(f, fs.existsSync(f) ? 'present' : 'missing');

    for (const hostId of activeHosts) {
      const host = HOST_BY_ID[hostId];
      const rulePath = path.join(home, host.ruleRelPath);
      try {
        const stripped = removeMarkerBlock(read(rulePath), ...markers);
        console.log(`${hostId} marker (${rulePath})`, stripped.removed ? 'present' : 'missing');
      } catch (error) {
        console.log(`${hostId} marker ERROR:`, wrapFileError(rulePath, error).message);
      }
      const hostSkill = path.join(home, host.skillParentRelPath, orch.skillName, 'SKILL.md');
      console.log(hostSkill, fs.existsSync(hostSkill) ? 'present' : 'missing');
    }

    if (activeHosts.includes('antigravity') && !skipT3Sync) {
      const t3Configs = listT3Configs();
      if (t3Configs.length === 0) {
        console.log('T3 Antigravity sync: no local provider path detected');
      }
      for (const c of t3Configs) {
        const f = path.join(c, 'skills', orch.skillName, 'SKILL.md');
        console.log(f, fs.existsSync(f) ? 'present' : 'missing');
      }
    }

    const providers = discoverT3Providers(home);
    const modelCount = providers.reduce((sum, p) => sum + p.models.length, 0);
    console.log('T3 cache discovery:', `${providers.length} active provider(s), ${modelCount} model(s)`);
    return;
  }

  if (mode === 'config') {
    const rawExisting = read(policyFile);
    const existing = loadExistingPolicy();
    if (show) {
      if (rawExisting) {
        if (options.repo) {
          const project = path.resolve(options.repo);
          const toplevel = existing.projects ? resolveRepoRoot(project) : project;
          const mainWorktree = existing.projects && mainWorktreePath(toplevel);
          const fallbacks = [toplevel !== project ? toplevel : null, mainWorktree].filter(Boolean);
          console.log(renderPolicyMd(resolvePolicyForProject(existing, project, { mainWorktree: fallbacks, canonicalPath })).trimEnd());
        } else {
          console.log(rawExisting.trimEnd());
        }
      } else {
        console.log('No policy.md found at ' + policyFile + '. Run "t3-lite-orch install" first.');
      }
      return;
    }

    const base = existing || normalizePolicy({ ...DEFAULT_POLICY, hosts: getDefaultHosts(home, discoverT3Providers(home)) });
    let nextPolicy;
    const explicit = hasExplicitPolicyFlags(options);
    const shouldPrompt = interactive || (!explicit && !yes && !dryRun && isTTY);

    if (shouldPrompt) {
      const wizardPolicy = await runWizard({ home, currentPolicy: base, stdin, stdout });
      if (!wizardPolicy) {
        console.log('Cancelled.');
        return { cancelled: true };
      }
      nextPolicy = wizardPolicy.preset === base.preset
        ? normalizePolicy({ ...base, ...wizardPolicy })
        : wizardPolicy;
    } else if (explicit) {
      nextPolicy = applyPolicyFlags(base);
    } else {
      console.log((rawExisting || renderPolicyMd(base)).trimEnd());
      return;
    }

    const hostsChanged = shouldPrompt || options.hosts !== undefined;
    const shouldReconcileHosts = hostsChanged && fs.existsSync(storeSkill);
    assertWritableFile(policyFile);
    const unselected = shouldReconcileHosts
      ? preflightHosts(nextPolicy.hosts, { pruneUnselected: true })
      : undefined;
    const policyExisted = fs.existsSync(policyFile);
    writePolicyAndReconcile({
      renderedPolicy: renderPolicyMd(nextPolicy),
      previousRawPolicy: rawExisting,
      policyExisted,
      reconcile: shouldReconcileHosts ? () => reconcileHosts(nextPolicy.hosts, { unselected }) : null,
    });
    console.log('Updated policy at ' + policyFile);
    return;
  }

  if (mode === 'sync') {
    const existing = loadExistingPolicy({ requireHosts: true });
    if (!existing) {
      throw Error('No policy.md found at ' + policyFile + '. Run "t3-lite-orch install" first.');
    }
    reconcileHosts(existing.hosts, { pruneUnselected: true, ensureStoreSkill: true });
    console.log('Synced hosts: ' + (existing.hosts.join(', ') || 'none'));
    return;
  }

  if (mode === 'install') {
    const rawExistingPolicy = read(policyFile);
    const existing = loadExistingPolicy();
    const providers = discoverT3Providers(home);
    const defaultHosts = getDefaultHosts(home, providers);
    const explicit = hasExplicitPolicyFlags(options);
    const shouldPrompt = interactive || (!explicit && !yes && !dryRun && isTTY && !existing);

    let targetPolicy;
    let shouldWritePolicy = !existing || explicit || force;
    if (shouldPrompt) {
      const base = existing || normalizePolicy({ ...DEFAULT_POLICY, hosts: defaultHosts });
      const wizardPolicy = await runWizard({
        home,
        currentPolicy: base,
        stdin,
        stdout,
      });
      if (!wizardPolicy) {
        console.log('Cancelled.');
        return { cancelled: true };
      }
      targetPolicy = wizardPolicy.preset === base.preset
        ? normalizePolicy({ ...base, ...wizardPolicy })
        : wizardPolicy;
      shouldWritePolicy = true;
    } else if (explicit) {
      targetPolicy = applyPolicyFlags(existing || normalizePolicy({ ...DEFAULT_POLICY, hosts: defaultHosts }));
    } else if (existing && !force) {
      targetPolicy = existing;
    } else {
      targetPolicy = normalizePolicy({ ...DEFAULT_POLICY, hosts: existing?.hosts || defaultHosts });
    }

    const cacheTargets = getCacheCopyTargets();
    const pruneUnselected = shouldPrompt || options.hosts !== undefined;
    preflightStore(shouldWritePolicy, cacheTargets);
    const unselected = preflightHosts(targetPolicy.hosts, { pruneUnselected });

    installCliRuntime();
    copyTree(skillTemplateDir, storeSkill, false);
    pruneStale(skillTemplateDir, storeSkill);
    copyCacheFiles(cacheTargets);

    const policyExisted = fs.existsSync(policyFile);
    writePolicyAndReconcile({
      renderedPolicy: shouldWritePolicy ? renderPolicyMd(targetPolicy) : '',
      previousRawPolicy: rawExistingPolicy,
      policyExisted,
      shouldWritePolicy,
      reconcile: () => reconcileHosts(targetPolicy.hosts, { unselected }),
    });

    console.log('Restart or open a new thread to apply changes.');
    return;
  }

  // uninstall
  const dirsToRemove = force ? [store] : [storeSkill, storeCli];
  for (const dir of dirsToRemove) checkPath(dir);
  reconcileHosts([], { pruneUnselected: true });
  for (const dir of dirsToRemove) {
    if (fs.existsSync(dir)) {
      console.log((dryRun ? 'Would remove ' : 'Remove ') + dir);
      if (!dryRun) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (!force) console.log('Kept ' + storeCache);
}

export const runInstall = options => run('install', options);
export const runConfig = options => run('config', options);
export const runSync = options => run('sync', options);
export const runUninstall = options => run('uninstall', options);
export const runDoctor = options => run('doctor', options);
