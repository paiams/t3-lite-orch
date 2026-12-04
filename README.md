<div align="center">

# t3-lite-orch

**Lightweight native multi-agent orchestration for T3 Code: shared brain across harnesses, interactive token policy setup, evaluation-driven routing, and evidence-based verification.**

![Node 20+](https://img.shields.io/badge/node-20%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

**t3-lite-orch** is a zero-daemon orchestration layer built on [T3 Code](https://github.com/pingdotgg/t3code)'s native `delegate_task`.<br>
One shared store (`~/.t3-lite-orch/`) powers any main harness you switch to (Antigravity/Gemini, Claude Code, Codex) with zero reinstalls.<br>
It never touches `~/.codex/config.toml`, MCP configs, or API keys — never arbitrarily blocks your configured models — and never reports work as done without fresh execution evidence.

</div>

## Install

```powershell
.\install.ps1          # Windows (macOS/Linux: ./install.sh)
node bin/cli.mjs doctor
```

In an interactive terminal, the installer launches a **zero-dependency arrow-key picker** (`↑`/`↓`, `Space`, `Enter`) powered by your local T3 Code cache (`~/.t3/caches/*.json`, read-only, no secrets):
1. **Host harnesses** to connect (`Antigravity / Gemini`, `Claude Code`, `Codex`)
2. **Token & verification preset** (`balanced`, `token-saver`, `quality-first`)
3. **Models/providers to conserve** (`Tight-Quota`, optional)
4. **Preferred workhorse models/providers** (`Prefer`, optional)

> Non-interactive / preview: `node bin/cli.mjs install --yes` · `node bin/cli.mjs install --dry-run`

<br>

## Change policy anytime (no reinstall)

All routing preferences live in a single file: `~/.t3-lite-orch/cache/policy.md`.

- **Right in T3 Code chat**: just say *"Switch policy to `token-saver`"*, *"Disable orchestration on Codex only"*, or *"Pause orchestration (`Hosts: none`)"* — the agent updates `policy.md` in place.
- After a host change, the agent runs `sync` to attach or remove harness markers and skills. Ask for an orchestrator status or model scorecard to see current policy, tiers and recent outcomes.
- Keep per-project settings under `## Project Overrides` in the same policy (e.g. `- my-repo: preset=quality-first, prefer=codex/*|antigravity/gemini-*`). A linked Git worktree uses the main checkout's policy unless its own path or name has an override. Inspect the effective policy with `config --show --repo <path>`.
- **Via CLI (arrow-key wizard or flags)**:
  ```sh
  node bin/cli.mjs config                                              # arrow-key re-configuration
  node bin/cli.mjs config --preset token-saver --tight-quota "antigravity/claude-*"
  node bin/cli.mjs config --hosts antigravity                          # enable Antigravity only (Codex off)
  node bin/cli.mjs config --hosts none                                 # pause all harnesses (zero prompt tokens)
  node bin/cli.mjs config --show                                       # inspect current policy
  ```

<br>

## What you get

- Simple subtasks can use a native subagent with the same provider and settings. Use `delegate_task` for model or option selection, cross-provider runs, worktrees, background parallelism and independent review.

- **Future-proof shared brain across harnesses.**<br>
  Skills, `policy.md`, `models.md`, and `outcomes.md` live in one harness-neutral store (`~/.t3-lite-orch/`).<br>
  Connect Antigravity (`~/.gemini/GEMINI.md`), Claude Code (`~/.claude/CLAUDE.md`), and/or Codex (`~/.codex/AGENTS.md`, `config.toml` untouched) once — when a better main model arrives on another harness, just switch your main thread in T3 Code without reinstalling or losing history.

- **Evaluation-driven dynamic routing — zero arbitrary exclusions.**<br>
  Never hardcodes model IDs or blocks what you configured in T3 Code: every session queries `orchestrator_capabilities` live and treats all active models as eligible.<br>
  Active models are evaluated into capability tiers (`T0` light / `T1` standard / `T2` flagship / `T3` main) in `models.md` (30-day TTL), and calibrated by real outcomes in `outcomes.md` (3-strike category demotion + instant failover on quota/outage). Unranked/custom/local models start conservatively at `T1` and calibrate from real runs.

- **Token-aware presets (`balanced`, `token-saver`, `quality-first`).**<br>
  Control Scope Gate size, worker effort caps, and Gate 2 review strictness without editing prompt files.<br>
  Combine with `Prefer` / `Tight-Quota` / `Avoid` patterns picked straight from your T3 Code model list.

- **Root-cause debugging, targeted Red-Green & Gates 1–3.**<br>
  The `ROLE: debug` brief requires a minimal reproducer, a call trace and one hypothesis at a time. Two failed hypotheses return `BLOCKED`.<br>
  Worker reports are never trusted blindly: the orchestrator checks `git diff` file ownership, scans test diffs for weakened/skipped assertions, runs tests directly (`exit 0`), and dispatches a fresh-context `T2` reviewer (preferring a different model family when available).

- **Non-destructive & 100% offline.**<br>
  Existing prose in `GEMINI.md` / `CLAUDE.md` / `AGENTS.md` is preserved with a one-time `.t3orch.bak` original backup.<br>
  `~/.codex/config.toml` and MCP configs are never touched.

<br>

## Details

<details>
<summary><b>CLI reference</b></summary>

### Commands
```sh
node bin/cli.mjs install [options]     # install shared store, policy & harness entrypoints
node bin/cli.mjs config [options]      # update policy/hosts via arrow-key UI or flags
node bin/cli.mjs doctor                # verify store, policy, host markers, skills & T3 discovery
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync  # apply Hosts from policy.md (POSIX & PowerShell)
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv> [--json]
node bin/cli.mjs uninstall [--force]   # remove host markers & skills (--force removes ~/.t3-lite-orch cache too)
```

### Options
| Option | Behavior |
|---|---|
| `--repo <root>` | Repository to verify (or resolve effective policy with `config --show`) |
| `--base <ref>` | Git revision to compare against |
| `--owned <csv>` | Comma-separated owned paths |
| `--json` | Print verification results as JSON |
| `--preset <name>` | `balanced` \| `token-saver` \| `quality-first` |
| `--hosts <csv>` | Comma-separated host harnesses: `antigravity,claude,codex` |
| `--prefer <csv>` | Preferred models/providers (e.g. `codex/*`) |
| `--tight-quota <csv>` | Conserve for high-risk audits/failover (e.g. `antigravity/claude-*`) |
| `--avoid <csv>` | Exclude from automatic selection |
| `--interactive` | Force interactive arrow-key wizard |
| `--yes`, `-y` | Skip interactive prompts and use defaults/flags |
| `--show` | Print current `policy.md` (with `config`) |
| `--target-home <path>` | Custom home root (for isolated testing) |
| `--dry-run` | Preview planned changes without writing or deleting files |
| `--force` | Overwrite caches on install / delete caches on uninstall |
| `--skip-t3-sync` | Skip syncing `~/.t3/userdata/providers/antigravity/*/config/skills` |
| `--help`, `-h` | Show help |

</details>

<details>
<summary><b>Installed layout & safety guarantees</b></summary>

### Installed files
- `~/.t3-lite-orch/cli/` — self-contained agent backend (`sync`, `config --show --repo`, `verify`). Gate 1 `verify` deterministically checks owned-file scope across commits, the index, and local changes, fails on deleted test files, and lists changed test files so the main agent reviews their `git diff` directly.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — single source of truth (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (30-day TTL), `outcomes.md` (≤ 40 rows)
- Selected host entrypoints (non-destructive marker block + per-skill link/copy, never overwriting unrelated local skills):
  - `antigravity`: `~/.gemini/GEMINI.md`, `~/.gemini/config/skills/t3-autonomous-orchestrator`, plus `~/.t3/userdata/providers/antigravity/*/config/skills`
  - `claude`: `~/.claude/CLAUDE.md`, `~/.claude/skills/t3-autonomous-orchestrator`
  - `codex`: `~/.codex/AGENTS.md`, `~/.agents/skills/t3-autonomous-orchestrator`

### Safety guarantees & tests
- Zero runtime npm dependencies; zero personal data, secrets, or hardcoded user paths
- Never reads T3 secret stores; never touches `~/.codex/config.toml` or `mcp_config.json`
- Blocks writes through unexpected symlinks or paths outside target home
- Preserves original `<file>.t3orch.bak` backups across reinstalls, config updates, and uninstalls
- Self-test: `npm test` (isolated temp-home unit & E2E tests including arrow-key UI and symlink safety)

</details>

## License

MIT, see [LICENSE](LICENSE).
