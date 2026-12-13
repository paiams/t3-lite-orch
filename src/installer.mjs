import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractMarkerBlock, removeMarkerBlock, upsertMarkerBlock } from './config-merge.mjs';
import {
  DEFAULT_POLICY,
  PRESETS,
  PROJECT_FIELDS,
  normalizePolicy,
  parsePolicyMd,
  projectKey,
  removeProjectOverride,
  renderPolicyMd,
  resolvePolicyForProject,
  routeWorker,
  setProjectOverride,
  updatePolicyFieldsMd,
  updatePolicyProjectOverridesMd,
  upgradeLegacyPolicyMd,
  workerCandidates,
} from './policy.mjs';
import { selectMany, selectOne } from './prompt-ui.mjs';
import { verifyGate1 } from './verify.mjs';
import {
  SUPPORTED_HOSTS,
  buildModelChoiceItems,
  discoverHosts,
  discoverT3Providers,
  fillHubQuotas,
  getDefaultHosts,
  usageHubs,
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
  if (!path.isAbsolute(file)) return;
  try {
    return fs.realpathSync.native(file);
  } catch {
    return;
  }
}

function resolveRepoRoot(project, strict = false) {
  if (!fs.existsSync(project)) return project;
  const result = spawnSync('git', ['-C', project, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (result.status === 0 && result.stdout.trim()) return path.resolve(result.stdout.trim());
  if (strict) {
    // Plain directories can use policy too. Never mistake a broken Git lookup for one.
    let dir = fs.realpathSync.native(project);
    while (true) {
      if (fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })) throw Error('Cannot resolve Git checkout: ' + project);
      if (dir === path.dirname(dir)) break;
      dir = path.dirname(dir);
    }
  }
  return project;
}

function resolveProjectOverrideTarget(repoInput) {
  const trimmed = typeof repoInput === 'string' ? repoInput.trim() : '';
  if (!trimmed) throw Error('Expected a repository path');
  const isPathTarget = trimmed === '.'
    || trimmed === '..'
    || trimmed.includes('/')
    || trimmed.includes('\\')
    || path.isAbsolute(trimmed);
  if (isPathTarget) {
    return projectKey(resolveRepoRoot(path.resolve(trimmed)));
  }
  return projectKey(trimmed);
}

function mainWorktreePath(project, strict = false) {
  // Linked checkouts have a .git file. Plain directories still support policy lookup without Git.
  if (!fs.lstatSync(path.join(project, '.git'), { throwIfNoEntry: false })?.isFile()) return;
  const result = spawnSync('git', ['-C', project, 'worktree', 'list', '--porcelain', '-z'], { encoding: 'utf8' });
  if (result.status !== 0 || !result.stdout.startsWith('worktree ')) {
    if (strict) throw Error('Cannot resolve main checkout: ' + project);
    return;
  }
  const [worktree, state] = result.stdout.split('\0', 2);
  if (state !== 'bare' && worktree.startsWith('worktree ')) return worktree.slice('worktree '.length);
}

function hasExplicitPolicyFlags(options) {
  return options.hosts !== undefined || PROJECT_FIELDS.some(k => options[k] !== undefined);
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

  return { preset, hosts, prefer, tightQuota };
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
  const handoffs = path.join(store, 'handoffs');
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

  function safeLstat(targetPath) {
    try {
      return fs.lstatSync(targetPath, { throwIfNoEntry: false }) || null;
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    }
  }

  function readLinkTarget(linkPath) {
    try {
      return fs.readlinkSync(linkPath).replace(/^\\\\\?\\/, '');
    } catch {
      return '';
    }
  }

  function compareTree(sourceDir, destDir, relPrefix = '') {
    try {
      const destStat = safeLstat(destDir);
      if (!destStat) {
        return { status: 'missing', reasons: [`missing ${relPrefix || path.basename(destDir)}`] };
      }
      if (destStat.isSymbolicLink()) {
        return { status: 'drifted', reasons: [`unexpected symlink ${relPrefix || destDir}`] };
      }
      if (!destStat.isDirectory()) {
        return { status: 'drifted', reasons: [`unexpected file type ${relPrefix || destDir}`] };
      }
      const reasons = [];
      function walk(src, dst, prefix) {
        const srcEntries = fs.readdirSync(src, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        const srcNames = new Set(srcEntries.map(entry => entry.name));
        for (const entry of srcEntries) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          const from = path.join(src, entry.name);
          const to = path.join(dst, entry.name);
          const toStat = safeLstat(to);
          if (!toStat) {
            reasons.push(`missing ${rel}`);
            continue;
          }
          if (toStat.isSymbolicLink()) {
            reasons.push(`unexpected symlink ${rel}`);
            continue;
          }
          if (entry.isDirectory()) {
            if (!toStat.isDirectory()) reasons.push(`unexpected file type ${rel}`);
            else walk(from, to, rel);
          } else if (entry.isFile()) {
            if (!toStat.isFile()) reasons.push(`unexpected file type ${rel}`);
            else if (fs.readFileSync(from, 'utf8') !== fs.readFileSync(to, 'utf8')) {
              reasons.push(`modified ${rel}`);
            }
          }
        }
        const dstEntries = fs.readdirSync(dst, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of dstEntries) {
          if (!srcNames.has(entry.name)) {
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            reasons.push(`extra ${rel}`);
          }
        }
      }
      walk(sourceDir, destDir, relPrefix);
      return reasons.length === 0
        ? { status: 'up-to-date', reasons: [] }
        : { status: 'drifted', reasons };
    } catch (error) {
      return { status: 'error', reasons: [error.message] };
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

  function loadExistingPolicy(parseOptions, raw = read(policyFile)) {
    if (!raw) return null;
    try {
      return parsePolicyMd(raw, parseOptions);
    } catch (error) {
      throw wrapFileError(policyFile, error);
    }
  }

  function applyPolicyFlags(basePolicy, wizard) {
    const flags = { ...options, ...wizard };
    const next = { ...basePolicy };
    if (flags.preset !== undefined && (!wizard || flags.preset !== basePolicy.preset)) {
      delete next.scopeGate;
      delete next.effortPolicy;
      delete next.reviewPolicy;
    }
    for (const key of ['hosts', ...PROJECT_FIELDS]) {
      if (flags[key] !== undefined) next[key] = flags[key];
    }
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
    const nodeOk = Number(process.versions.node.split('.')[0]) >= 22;
    console.log('Node', process.version, nodeOk ? 'OK' : 'unsupported');
    let issues = nodeOk ? 0 : 1;
    let activeHosts = DEFAULT_POLICY.hosts;
    let policyClean = false;
    let rawPolicy = '';
    let policyReadError = null;
    try {
      rawPolicy = read(policyFile);
    } catch (error) {
      policyReadError = error;
    }
    if (policyReadError) {
      console.log('policy.md ERROR:', wrapFileError(policyFile, policyReadError).message);
      issues++;
    } else if (rawPolicy) {
      try {
        const parsed = parsePolicyMd(rawPolicy, { requireHosts: true });
        activeHosts = parsed.hosts;
        policyClean = true;
        console.log('policy.md', `present (preset: ${parsed.preset}, hosts: ${parsed.hosts.join(', ') || 'none'})`);
      } catch (error) {
        console.log('policy.md ERROR:', wrapFileError(policyFile, error).message);
        issues++;
      }
    } else {
      console.log('policy.md missing');
      issues++;
    }

    const cacheFiles = [
      path.join(storeCache, 'models.md'),
      path.join(storeCache, 'outcomes.md'),
    ];
    const coreFiles = [
      path.join(storeCli, 'bin/cli.mjs'),
      path.join(storeSkill, 'SKILL.md'),
      path.join(storeSkill, 'references/routing-guide.md'),
      path.join(storeSkill, 'references/brief-templates.md'),
      ...cacheFiles,
    ];
    for (const f of coreFiles) console.log(f, fs.existsSync(f) ? 'present' : 'missing');
    for (const f of cacheFiles) {
      if (!fs.existsSync(f)) issues++;
    }

    if (isSelfCliRuntime()) {
      console.log('CLI runtime: self');
    } else {
      try {
        const cliStat = safeLstat(storeCli);
        if (!cliStat) {
          console.log('CLI runtime: missing');
          issues++;
        } else if (cliStat.isSymbolicLink() || !cliStat.isDirectory()) {
          const kind = cliStat.isSymbolicLink() ? 'unexpected symlink' : 'unexpected file type';
          console.log(`CLI runtime: drifted (${kind} at ${storeCli})`);
          issues++;
        } else {
          const cliReasons = [];
          for (const dir of ['bin', 'src', 'templates']) {
            const cmp = compareTree(path.join(root, dir), path.join(storeCli, dir), dir);
            if (cmp.status !== 'up-to-date') cliReasons.push(...cmp.reasons);
          }
          const srcManifest = path.join(root, 'manifest.json');
          const destManifest = path.join(storeCli, 'manifest.json');
          const manifestStat = safeLstat(destManifest);
          if (!manifestStat) cliReasons.push('missing manifest.json');
          else if (manifestStat.isSymbolicLink()) cliReasons.push('unexpected symlink manifest.json');
          else if (!manifestStat.isFile()) cliReasons.push('unexpected file type manifest.json');
          else if (read(srcManifest) !== read(destManifest)) cliReasons.push('modified manifest.json');

          for (const entry of fs.readdirSync(storeCli, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (!cliTopLevelEntries.has(entry.name)) cliReasons.push(`extra ${entry.name}`);
          }
          if (cliReasons.length === 0) {
            console.log('CLI runtime: up to date');
          } else {
            console.log(`CLI runtime: drifted (${cliReasons.join(', ')})`);
            issues++;
          }
        }
      } catch (error) {
        console.log('CLI runtime ERROR:', wrapFileError(storeCli, error).message);
        issues++;
      }
    }

    const storeSkillCmp = compareTree(skillTemplateDir, storeSkill);
    if (storeSkillCmp.status === 'up-to-date') {
      console.log('Store skill: up to date');
    } else if (storeSkillCmp.status === 'missing') {
      console.log('Store skill: missing');
      issues++;
    } else {
      console.log(`Store skill: drifted (${storeSkillCmp.reasons.join(', ')})`);
      issues++;
    }

    function inspectSkillEntry(skillParent, { allowedParentTargets = [] } = {}) {
      const skillDir = path.join(skillParent, orch.skillName);
      const skillMd = path.join(skillDir, 'SKILL.md');
      try {
        checkPath(path.dirname(skillParent), true);
      } catch (error) {
        const status = fs.existsSync(skillMd) ? 'present' : 'missing';
        return { label: `${status} (${error.message})`, ok: false };
      }
      const parentStat = safeLstat(skillParent);
      if (!parentStat) return { label: 'missing', ok: false };
      if (parentStat.isSymbolicLink()) {
        const target = readLinkTarget(skillParent);
        if (!fs.existsSync(skillParent)) {
          return { label: `missing (broken symlink: ${skillParent}${target ? ' -> ' + target : ''})`, ok: false };
        }
        if (!allowedParentTargets.some(allowed => isLinkedTo(skillParent, allowed))) {
          const status = fs.existsSync(skillMd) ? 'present' : 'missing';
          return { label: `${status} (unexpected symlink: ${skillParent}${target ? ' -> ' + target : ''})`, ok: false };
        }
        if (isLinkedTo(skillParent, storeSkills)) {
          return fs.existsSync(skillMd) && safeLstat(skillMd)?.isFile()
            ? { label: 'present (linked)', ok: true }
            : { label: 'missing', ok: false };
        }
      } else if (!parentStat.isDirectory()) {
        return { label: `missing (unexpected file at ${skillParent})`, ok: false };
      }

      const dirStat = safeLstat(skillDir);
      if (!dirStat) return { label: 'missing', ok: false };
      if (dirStat.isSymbolicLink()) {
        const target = readLinkTarget(skillDir);
        if (!fs.existsSync(skillDir)) {
          return { label: `missing (broken symlink: ${skillDir}${target ? ' -> ' + target : ''})`, ok: false };
        }
        if (!isLinkedTo(skillDir, storeSkill)) {
          const status = fs.existsSync(skillMd) ? 'present' : 'missing';
          return { label: `${status} (unexpected symlink: ${skillDir}${target ? ' -> ' + target : ''})`, ok: false };
        }
        return fs.existsSync(skillMd) && safeLstat(skillMd)?.isFile()
          ? { label: 'present (linked)', ok: true }
          : { label: 'missing', ok: false };
      }
      if (!dirStat.isDirectory()) {
        return { label: `missing (unexpected file at ${skillDir})`, ok: false };
      }
      const cmp = compareTree(skillTemplateDir, skillDir);
      if (cmp.status === 'up-to-date') {
        return { label: 'present (synced copy)', ok: true };
      }
      const mdStat = safeLstat(skillMd);
      if (!mdStat) {
        return { label: `missing (drifted copy: ${cmp.reasons.join(', ')})`, ok: false };
      }
      if (!mdStat.isFile()) {
        return { label: `missing (unexpected file at ${skillMd})`, ok: false };
      }
      return { label: `present (drifted copy: ${cmp.reasons.join(', ')})`, ok: false };
    }

    const expectedRuleBlock = upsertMarkerBlock('', ruleBlock, ...markers).content.trim().replace(/\r\n/g, '\n');
    for (const hostId of activeHosts) {
      const host = HOST_BY_ID[hostId];
      const rulePath = path.join(home, host.ruleRelPath);
      try {
        checkPath(rulePath);
        const rawRule = read(rulePath);
        const existingBlock = extractMarkerBlock(rawRule, ...markers);
        if (existingBlock === null) {
          console.log(`${hostId} marker (${rulePath}) missing`);
          issues++;
        } else if (existingBlock.replace(/\r\n/g, '\n') === expectedRuleBlock) {
          console.log(`${hostId} marker (${rulePath}) present (up to date)`);
        } else {
          console.log(`${hostId} marker (${rulePath}) present (drifted — run "t3-lite-orch install" to update)`);
          issues++;
        }
      } catch (error) {
        console.log(`${hostId} marker ERROR:`, wrapFileError(rulePath, error).message);
        issues++;
      }
      const skillParent = path.join(home, host.skillParentRelPath);
      const hostSkill = path.join(skillParent, orch.skillName, 'SKILL.md');
      const skillStatus = inspectSkillEntry(skillParent);
      console.log(hostSkill, skillStatus.label);
      if (!skillStatus.ok) issues++;
    }

    if (activeHosts.includes('antigravity') && !skipT3Sync) {
      const geminiSkills = path.join(home, HOST_BY_ID.antigravity.skillParentRelPath);
      const t3Configs = listT3Configs();
      if (t3Configs.length === 0) {
        console.log('T3 Antigravity sync: no local provider path detected');
      }
      for (const c of t3Configs) {
        const destSkills = path.join(c, 'skills');
        const f = path.join(destSkills, orch.skillName, 'SKILL.md');
        const skillStatus = inspectSkillEntry(destSkills, { allowedParentTargets: [geminiSkills, storeSkills] });
        console.log(f, skillStatus.label);
        if (!skillStatus.ok) issues++;
      }
    }

    if (policyClean) {
      const inactiveHosts = SUPPORTED_HOSTS.map(h => h.id).filter(id => !activeHosts.includes(id));
      for (const hostId of inactiveHosts) {
        const host = HOST_BY_ID[hostId];
        const rulePath = path.join(home, host.ruleRelPath);
        if (fs.existsSync(rulePath)) {
          try {
            const stripped = removeMarkerBlock(read(rulePath), ...markers);
            if (stripped.removed) {
              console.log(`Stale ${hostId} marker (${rulePath}) — run "t3-lite-orch sync" to clean up`);
              issues++;
            }
          } catch (error) {
            console.log(`Stale ${hostId} marker (${rulePath}: ${error.message}) — run "t3-lite-orch sync" to clean up`);
            issues++;
          }
        }
        const skillParent = path.join(home, host.skillParentRelPath);
        if (safeLstat(skillParent)?.isDirectory()) {
          const skillDir = path.join(skillParent, orch.skillName);
          const skillStat = safeLstat(skillDir);
          if (skillStat) {
            const broken = skillStat.isSymbolicLink() && !fs.existsSync(skillDir);
            console.log(`Stale ${hostId} skill (${skillDir}${broken ? ', broken symlink' : ''}) — run "t3-lite-orch sync" to clean up`);
            issues++;
          }
        }
        if (hostId === 'antigravity' && !skipT3Sync) {
          for (const c of listT3Configs()) {
            const destSkills = path.join(c, 'skills');
            const destStat = safeLstat(destSkills);
            if (destStat?.isSymbolicLink() && isLinkedTo(destSkills, storeSkills)) {
              const broken = !fs.existsSync(destSkills);
              console.log(`Stale antigravity skill (${destSkills}${broken ? ', broken symlink' : ''}) — run "t3-lite-orch sync" to clean up`);
              issues++;
            } else if (destStat?.isDirectory()) {
              const t3SkillDir = path.join(destSkills, orch.skillName);
              const t3SkillStat = safeLstat(t3SkillDir);
              if (t3SkillStat) {
                const broken = t3SkillStat.isSymbolicLink() && !fs.existsSync(t3SkillDir);
                console.log(`Stale antigravity skill (${t3SkillDir}${broken ? ', broken symlink' : ''}) — run "t3-lite-orch sync" to clean up`);
                issues++;
              }
            }
          }
        }
      }
    }

    const providers = discoverT3Providers(home);
    const modelCount = providers.reduce((sum, p) => sum + p.models.length, 0);
    console.log('T3 cache discovery:', `${providers.length} active provider(s), ${modelCount} model(s)`);
    console.log(issues === 0 ? 'Drift check: OK' : `Drift check: ${issues} issue(s) detected`);
    return;
  }

  function checkoutPolicy(policy, strict = false) {
    const project = path.resolve(options.repo ?? '.');
    if (strict && !fs.statSync(project, { throwIfNoEntry: false })?.isDirectory()) throw Error('Expected an existing checkout directory: ' + project);
    const toplevel = policy.projects ? resolveRepoRoot(project, strict) : project;
    const mainWorktree = policy.projects && mainWorktreePath(toplevel, strict);
    return resolvePolicyForProject(policy, toplevel, { mainWorktree, canonicalPath });
  }

  function currentPolicy() {
    checkPath(policyFile);
    const raw = read(policyFile);
    const policy = loadExistingPolicy({ requireHosts: true }, raw);
    if (!policy) throw Error('No policy.md found at ' + policyFile);
    return { effective: checkoutPolicy(policy, true), raw };
  }

  if (mode === 'route') {
    const { effective } = currentPolicy();
    const hubFile = path.join(storeCache, 'usage-hubs.json');
    let hubs;
    if (targetHome === undefined && effective.hosts.includes(options.host) && fs.existsSync(hubFile)) {
      assertWritableFile(hubFile);
      let mapping;
      try { mapping = JSON.parse(read(hubFile)); }
      catch { throw Error('Cannot read usage-hubs.json as JSON'); }
      hubs = usageHubs(mapping);
    }
    const providers = discoverT3Providers(home, { routing: true, hubs });
    let result = routeWorker(effective, providers, options);
    if (hubs?.size && result.target && await fillHubQuotas(providers, result.choices)) {
      result = routeWorker(effective, providers, options);
    }
    console.log(JSON.stringify(result, null, 2));
    if (!result.target) process.exitCode = 1;
    return result;
  }

  if (mode === 'checkpoint' || mode === 'resume') {
    const thread = (options.thread ?? process.env.T3CODE_THREAD_ID)?.trim();
    if (!thread) throw Error('Specify --thread outside a T3 thread.');
    const repo = canonicalPath(resolveRepoRoot(path.resolve(options.repo ?? '.')));
    if (!repo) throw Error('Git checkout not found.');
    const digest = text => createHash('sha256').update(text).digest('hex');
    const key = digest(JSON.stringify([win ? repo.toLowerCase() : repo, thread]));
    const file = path.join(handoffs, key + '.json');
    assertWritableFile(file);
    const saved = fs.existsSync(file) ? JSON.parse(read(file)) : undefined;
    if (saved !== undefined && (saved?.key !== key || typeof saved.note !== 'string' ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(saved.base) ||
        [saved.owned, saved.ignore].some(value => value !== undefined && typeof value !== 'string'))) {
      throw Error('Invalid checkpoint for this checkout and thread.');
    }
    if (!saved && (mode === 'resume' || options.clear)) throw Error('No checkpoint for this checkout and thread.');
    if (options.clear) {
      fs.unlinkSync(file);
      console.log('Cleared checkpoint.');
      return;
    }

    const owned = options.owned ?? saved?.owned;
    const ignore = options.ignore ?? saved?.ignore;
    let policyHash, result;
    try {
      const { raw, effective } = currentPolicy();
      policyHash = digest(JSON.stringify([raw, renderPolicyMd(effective)]));
      result = verifyGate1({ repo, base: options.base ?? saved?.base, owned, ignore, snapshot: true, strict: true });
    } catch (error) {
      if (mode !== 'resume') throw error;
      console.error(error.message);
      const report = {
        status: 'blocked', reason: policyHash ? 'verification-unavailable' : 'policy-unavailable',
        note: saved.note, savedAt: saved.savedAt, base: saved.base, owned,
      };
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = 1;
      return report;
    }
    const { base, head, branch, digest: workHash } = result.snapshot;
    if (saved && (base !== saved.base || owned !== saved.owned || ignore !== saved.ignore)) {
      throw Error('Checkpoint base and ownership are fixed. Use a separate thread or clear the completed checkpoint.');
    }
    if (!saved && ignore !== undefined && ignore.split(',').some(item => !result.ignoredUntracked.includes(item.trim()))) {
      throw Error('Only exact pre-existing untracked paths can be ignored.');
    }
    if (mode === 'checkpoint') {
      if (stdin.isTTY) throw Error('Pipe a short, non-sensitive handoff to checkpoint on stdin.');
      let note = '';
      stdin.setEncoding('utf8');
      for await (const chunk of stdin) {
        note += chunk;
        if (Buffer.byteLength(note) > 8192) throw Error('Checkpoint note exceeds 8192 bytes.');
      }
      note = note.trim();
      if (!note || note.includes('\0')) throw Error('Expected a non-empty text checkpoint.');
      write(file, JSON.stringify({ key, savedAt: new Date().toISOString(), base, head, branch,
        owned, ignore, workHash, policyHash, note }) + '\n');
      console.log('Checkpoint saved. ' + result.summary);
      if (!workHash) console.error('Incomplete worktree fingerprint. Recheck the current changes before continuing.');
      if (!result.ok || !workHash) process.exitCode = 1;
      return;
    }

    const policyChanged = saved.policyHash !== policyHash;
    const workChanged = !workHash || saved.workHash !== workHash || saved.head !== head || saved.branch !== branch;
    const status = !result.ok ? 'blocked' : workChanged || policyChanged ? 'review' : 'unchanged';
    const report = {
      status, savedAt: saved.savedAt, note: saved.note, base, owned, head, branch, workChanged, policyChanged,
      changedFiles: result.changedFiles, changedTestFiles: result.changedTestFiles, ignoredUntracked: result.ignoredUntracked,
      outOfScope: result.outOfScope, deletedTestFiles: result.deletedTestFiles,
      testWarnings: result.testWarnings.map(({ file, rule }) => ({ file, rule })),
    };
    console.log(JSON.stringify(report, null, 2));
    if (status !== 'unchanged') process.exitCode = 1;
    return report;
  }

  if (mode === 'config') {
    const rawExisting = read(policyFile);
    const existing = loadExistingPolicy({ requireHosts: options.candidates !== undefined }, rawExisting);
    if (options.candidates !== undefined && !existing) throw Error('No policy.md found at ' + policyFile);
    if (show) {
      if (rawExisting) {
        if (options.repo) {
          const effective = checkoutPolicy(existing, options.candidates !== undefined);
          const lines = [renderPolicyMd(effective).trimEnd()];
          if (options.candidates !== undefined) {
            const { eligible, fallback } = workerCandidates(effective, options.candidates);
            lines.push('', '## Supplied candidates (Hosts, Allow, Avoid and Fallback only)', '',
              '- Within policy: ' + (eligible.join(', ') || 'none'),
              '- Worker replacements: ' + (fallback.join(', ') || 'none'));
          }
          console.log(lines.join('\n'));
        } else {
          console.log(rawExisting.trimEnd());
        }
      } else {
        console.log('No policy.md found at ' + policyFile + '. Run "t3-lite-orch install" first.');
      }
      return;
    }

    const base = existing || normalizePolicy({ ...DEFAULT_POLICY, hosts: getDefaultHosts(home, discoverT3Providers(home)) });
    if (options.repo !== undefined) {
      const patch = {};
      for (const key of PROJECT_FIELDS) {
        if (options[key] !== undefined) patch[key] = options[key];
      }
      if (patch.tightQuota === undefined && options['tight-quota'] !== undefined) patch.tightQuota = options['tight-quota'];

      if (options.unset) {
        if (Object.keys(patch).length > 0) {
          throw Error('Cannot combine --unset with project override fields');
        }
        if (!existing) {
          console.log('No policy.md found at ' + policyFile + '. Run "t3-lite-orch install" first.');
          return;
        }
        const targetKey = resolveProjectOverrideTarget(options.repo);
        const { policy: nextPolicy, removed, matchedKey } = removeProjectOverride(existing, targetKey, { canonicalPath });
        if (!removed) {
          console.log('No project override found for ' + targetKey);
          return;
        }
        assertWritableFile(policyFile);
        write(policyFile, updatePolicyProjectOverridesMd(rawExisting, nextPolicy));
        console.log((dryRun ? 'Would remove project override ' : 'Removed project override ') + matchedKey + ' from ' + policyFile);
        return;
      }

      const targetKey = resolveProjectOverrideTarget(options.repo);
      const nextPolicy = setProjectOverride(base, targetKey, patch, { canonicalPath });
      assertWritableFile(policyFile);
      write(policyFile, updatePolicyProjectOverridesMd(rawExisting, nextPolicy));
      console.log((dryRun ? 'Would update project override for ' : 'Updated project override for ') + targetKey + ' in ' + policyFile);
      return;
    }
    let nextPolicy;
    const explicit = hasExplicitPolicyFlags(options);
    const shouldPrompt = interactive || (!explicit && !yes && !dryRun && isTTY);

    if (shouldPrompt) {
      const wizardPolicy = await runWizard({ home, currentPolicy: base, stdin, stdout });
      if (!wizardPolicy) {
        console.log('Cancelled.');
        return { cancelled: true };
      }
      nextPolicy = applyPolicyFlags(base, wizardPolicy);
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
      renderedPolicy: updatePolicyFieldsMd(rawExisting, nextPolicy),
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
    const existing = loadExistingPolicy({}, rawExistingPolicy);
    const providers = discoverT3Providers(home);
    const defaultHosts = getDefaultHosts(home, providers);
    const explicit = hasExplicitPolicyFlags(options);
    const shouldPrompt = interactive || (!explicit && !yes && !dryRun && isTTY && !existing);

    let targetPolicy;
    let upgradedPolicy;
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
      targetPolicy = applyPolicyFlags(base, wizardPolicy);
      shouldWritePolicy = true;
    } else if (explicit) {
      targetPolicy = applyPolicyFlags(existing || normalizePolicy({ ...DEFAULT_POLICY, hosts: defaultHosts }));
    } else if (existing && !force) {
      targetPolicy = existing;
      upgradedPolicy = upgradeLegacyPolicyMd(rawExistingPolicy, existing.preset);
      shouldWritePolicy = upgradedPolicy !== rawExistingPolicy;
      if (shouldWritePolicy) console.log(dryRun ? 'Would upgrade legacy policy defaults' : 'Upgrading legacy policy defaults');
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
      renderedPolicy: upgradedPolicy ?? updatePolicyFieldsMd(force ? '' : rawExistingPolicy, targetPolicy),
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
  if (!force) {
    console.log('Kept ' + storeCache);
    if (fs.existsSync(handoffs)) console.log('Kept ' + handoffs);
  }
}

export const runInstall = options => run('install', options);
export const runConfig = options => run('config', options);
export const runCheckpoint = options => run('checkpoint', options);
export const runResume = options => run('resume', options);
export const runRoute = options => run('route', options);
export const runSync = options => run('sync', options);
export const runUninstall = options => run('uninstall', options);
export const runDoctor = options => run('doctor', options);
