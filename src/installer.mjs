import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeMarkerBlock, upsertMarkerBlock } from './config-merge.mjs';
import {
  DEFAULT_POLICY,
  PRESETS,
  normalizeList,
  normalizePolicy,
  parsePolicyMd,
  renderPolicyMd,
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
  const storeSkills = path.join(store, 'skills');
  const storeSkill = path.join(storeSkills, orch.skillName);
  const storeCache = path.join(store, 'cache');
  const policyFile = path.join(storeCache, 'policy.md');
  const markers = [orch.startMarker, orch.endMarker];
  const ruleBlock = read(path.join(root, orch.ruleBlockTemplate));
  const skillTemplateDir = path.join(root, orch.skillTemplateDir);
  const cacheTemplateDir = path.join(root, orch.cacheTemplateDir);

  function checkPath(file) {
    let p = path.resolve(file);
    while (p !== home) {
      if (path.relative(home, p).startsWith('..') || path.dirname(p) === p) {
        throw Error('Outside target home: ' + file);
      }
      if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw Error('Unexpected symlink: ' + p);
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
    fs.writeFileSync(file, content, { mode: 0o600 });
  }

  function copyTree(source, dest, keep) {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const from = path.join(source, entry.name);
      const to = path.join(dest, entry.name);
      if (entry.isDirectory()) copyTree(from, to, keep);
      else if (!keep || !fs.existsSync(to)) write(to, read(from));
    }
  }

  function isLinkedTo(linkPath, targetPath) {
    try {
      return fs.existsSync(linkPath)
        && fs.existsSync(targetPath)
        && fs.realpathSync(linkPath) === fs.realpathSync(targetPath);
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
      if (destStat && !destStat.isSymbolicLink() && destStat.isDirectory()) {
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

  function reconcileHosts(targetHosts, { pruneUnselected = false } = {}) {
    const unselected = pruneUnselected
      ? SUPPORTED_HOSTS.map(h => h.id).filter(id => !targetHosts.includes(id))
      : [];
    // Preflight marker validation before mutating any host files
    for (const id of unselected) {
      const rulePath = path.join(home, HOST_BY_ID[id].ruleRelPath);
      if (!fs.existsSync(rulePath)) continue;
      try {
        removeMarkerBlock(read(rulePath), ...markers);
      } catch (error) {
        throw wrapFileError(rulePath, error);
      }
    }
    for (const id of targetHosts) {
      const rulePath = path.join(home, HOST_BY_ID[id].ruleRelPath);
      try {
        upsertMarkerBlock(read(rulePath), ruleBlock, ...markers);
      } catch (error) {
        throw wrapFileError(rulePath, error);
      }
    }
    for (const id of unselected) uninstallHost(id);
    for (const id of targetHosts) installHost(id);
  }

  function loadExistingPolicy() {
    const raw = read(policyFile);
    if (!raw) return null;
    try {
      return parsePolicyMd(raw);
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

  function copyCacheFiles() {
    for (const entry of fs.readdirSync(cacheTemplateDir, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name === 'policy.md') continue;
      const from = path.join(cacheTemplateDir, entry.name);
      const to = path.join(storeCache, entry.name);
      if (!force && fs.existsSync(to)) continue;
      write(to, read(from));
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
        console.log(rawExisting.trimEnd());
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
    if (hostsChanged && fs.existsSync(storeSkill)) {
      reconcileHosts(nextPolicy.hosts, { pruneUnselected: true });
    }
    write(policyFile, renderPolicyMd(nextPolicy));
    console.log('Updated policy at ' + policyFile);
    return;
  }

  if (mode === 'install') {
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

    copyTree(skillTemplateDir, storeSkill, false);
    copyCacheFiles();

    reconcileHosts(targetPolicy.hosts, { pruneUnselected: shouldPrompt || options.hosts !== undefined });

    if (shouldWritePolicy) {
      write(policyFile, renderPolicyMd(targetPolicy));
    }

    console.log('Restart or open a new thread to apply changes.');
    return;
  }

  // uninstall
  for (const host of SUPPORTED_HOSTS) uninstallHost(host.id);
  const dirsToRemove = force ? [store] : [storeSkill];
  for (const dir of dirsToRemove) {
    checkPath(dir);
    if (fs.existsSync(dir)) {
      console.log((dryRun ? 'Would remove ' : 'Remove ') + dir);
      if (!dryRun) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (!force) console.log('Kept ' + storeCache);
}

export const runInstall = options => run('install', options);
export const runConfig = options => run('config', options);
export const runUninstall = options => run('uninstall', options);
export const runDoctor = options => run('doctor', options);
