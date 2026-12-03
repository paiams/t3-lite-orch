import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeMarkerBlock, upsertMarkerBlock } from './config-merge.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const orch = manifest.orchestrator;
const win = process.platform === 'win32';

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

async function run(mode, options = {}) {
  const { targetHome, dryRun = false, force = false, skipT3Sync = false } = options;
  const home = path.resolve(targetHome !== undefined ? targetHome : os.homedir());
  const gem = path.join(home, '.gemini');
  const geminiMd = path.join(gem, 'GEMINI.md');
  const skills = path.join(gem, 'config/skills');
  const skill = path.join(skills, orch.skillName);
  const cache = path.join(gem, 'orchestrator-cache');
  const markers = [orch.startMarker, orch.endMarker];
  const doctor = mode === 'doctor';
  const install = mode === 'install';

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

  const t3Root = path.join(home, '.t3/userdata/providers/antigravity');
  const t3Configs = !skipT3Sync && fs.existsSync(t3Root)
    ? fs.readdirSync(t3Root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => path.join(t3Root, entry.name, 'config'))
        .filter(dir => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory())
    : [];

  if (doctor) {
    console.log('Node', process.version, Number(process.versions.node.split('.')[0]) >= 20 ? 'OK' : 'unsupported');
    try {
      const stripped = removeMarkerBlock(read(geminiMd), ...markers);
      console.log('GEMINI.md marker', stripped.removed ? 'present' : 'missing');
    } catch (error) {
      console.log('GEMINI.md marker ERROR:', wrapFileError(geminiMd, error).message);
    }
    const checkFiles = [
      path.join(skill, 'SKILL.md'),
      path.join(skill, 'references/routing-guide.md'),
      path.join(skill, 'references/brief-templates.md'),
      path.join(cache, 'models.md'),
      path.join(cache, 'outcomes.md'),
      ...t3Configs.map(c => path.join(c, 'skills', orch.skillName, 'SKILL.md')),
    ];
    for (const f of checkFiles) console.log(f, fs.existsSync(f) ? 'present' : 'missing');
    return;
  }

  if (install) {
    let next;
    try {
      next = upsertMarkerBlock(read(geminiMd), read(path.join(root, orch.ruleBlockTemplate)), ...markers).content;
    } catch (error) {
      throw wrapFileError(geminiMd, error);
    }
    write(geminiMd, next, true);
    copyTree(path.join(root, orch.skillTemplateDir), skill, false);
    copyTree(path.join(root, orch.cacheTemplateDir), cache, !force);

    for (const config of t3Configs) {
      const dest = path.join(config, 'skills');
      checkPath(config);
      const destStat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (destStat) {
        const syncedViaLink = fs.existsSync(dest) && fs.existsSync(skills) && fs.realpathSync(dest) === fs.realpathSync(skills);
        if (syncedViaLink) {
          console.log(dest, 'already synced');
        } else if (!destStat.isSymbolicLink() && destStat.isDirectory()) {
          console.log('Sync orchestrator skill', path.join(dest, orch.skillName));
          copyTree(path.join(root, orch.skillTemplateDir), path.join(dest, orch.skillName), false);
        } else {
          console.log(dest, 'already exists');
        }
      } else {
        console.log('Sync skills', dest);
        if (!dryRun) {
          checkPath(skills);
          fs.mkdirSync(skills, { recursive: true });
          try {
            fs.symlinkSync(skills, dest, win ? 'junction' : 'dir');
          } catch {
            copyTree(path.join(root, orch.skillTemplateDir), path.join(dest, orch.skillName), false);
          }
        }
      }
    }
    console.log('Restart or open a new thread to apply changes.');
    return;
  }

  // uninstall
  let stripped;
  try {
    stripped = removeMarkerBlock(read(geminiMd), ...markers);
  } catch (error) {
    throw wrapFileError(geminiMd, error);
  }
  write(geminiMd, stripped.content, true);

  const t3CopiedSkills = t3Configs
    .map(c => path.join(c, 'skills'))
    .filter(d => {
      const stat = fs.lstatSync(d, { throwIfNoEntry: false });
      return stat && !stat.isSymbolicLink() && stat.isDirectory();
    })
    .map(d => path.join(d, orch.skillName));

  for (const dir of [...(force ? [skill, cache] : [skill]), ...t3CopiedSkills]) {
    checkPath(dir);
    if (fs.existsSync(dir)) {
      console.log((dryRun ? 'Would remove ' : 'Remove ') + dir);
      if (!dryRun) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (!force) console.log('Kept orchestrator-cache');
}

export const runInstall = options => run('install', options);
export const runUninstall = options => run('uninstall', options);
export const runDoctor = options => run('doctor', options);
