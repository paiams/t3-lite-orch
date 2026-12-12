<div align="center">

# t3-lite-orch

**Lightweight multi-agent orchestration for T3 Code.**

![Node 22+](https://img.shields.io/badge/node-22%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

Keep working in [T3 Code](https://github.com/pingdotgg/t3code). **t3-lite-orch** uses T3 Code’s built-in delegation to route work to your configured models, run independent tasks in parallel, and verify the results.<br>
Antigravity (Gemini), Claude Code, and Codex share the same policy and run history.

</div>

## Install

```sh
npx t3-lite-orch install
```

The installer uses Node.js 22+. Pick your harnesses, policy preset, and model preferences in the terminal.

[Install options and reference ↓](#details)

<br>

## What you get

**t3-lite-orch** is a lightweight policy layer for T3 Code. It gives agents your resource preferences, isolated workspaces and evidence about changes without prescribing how to solve each task.

- **Lead Orchestrator coordination.**<br>
  The Lead owns the outcome and integration. It can work directly or split work by context, dependencies and the benefits of parallel execution.

- **Automatic model routing across your subscriptions.**<br>
  Save the models workers may use and the replacements you approve for quota failures separately for each project. The Lead skips ranking for an explicit or sole eligible model. If a requested model is unavailable, it reports the problem and holds the switch.

- **Safer parallel worktrees.**<br>
  Independent implementation tasks run in parallel Git worktrees with non-overlapping file ownership, and deterministic checks (`verify`) catch out-of-scope edits or deleted tests while surfacing diff stats and risk signals before integration.

- **Streamlined verification and review before “done”.**<br>
  Gate 1 checks delegated changes and integration diffs. The Lead inspects test changes and runs relevant tests. Gate 2 adds independent review when required or when a fresh perspective can reduce remaining risk.

- **Consistent behavior across every harness.**<br>
  Switch between Antigravity, Claude Code, and Codex in T3 Code without losing your routing rules, project overrides, or model history—and tune the policy mid-chat (e.g., “Switch policy to `token-saver`”).

<br>

## Details

<details>
<summary><b>Install options</b></summary>

For an offline install from source, clone the repository and run `node bin/cli.mjs install` (or `.\install.ps1` in Windows PowerShell / `bash install.sh` on macOS and Linux):

```sh
git clone https://github.com/paiams/t3-lite-orch.git
cd t3-lite-orch
node bin/cli.mjs install
```

In an interactive terminal, use `↑`/`↓`, `Space`, and `Enter` to choose your harnesses, a preset (`lead` by default, or `balanced`, `token-saver`, `quality-first`), and optional `Tight-Quota` and `Prefer` patterns. The picker reads the local T3 Code model cache (`~/.t3/caches/*.json`). Reinstalling refreshes the CLI and skills and upgrades unchanged legacy stock policy defaults in `policy.md` while preserving custom rules and `## Project Overrides`.

```sh
npx t3-lite-orch install --dry-run  # preview changes
npx t3-lite-orch install --yes      # install with defaults or supplied flags
npx t3-lite-orch doctor             # check the installation
```

</details>

<details>
<summary><b>Reference</b></summary>

### Routing policy

T3 Code can edit `~/.t3-lite-orch/cache/policy.md` in chat. Try “Disable orchestration on Codex only” or “Pause orchestration (`Hosts: none`)”. After a host change, the agent runs `sync` to apply it. Ask for an orchestrator status or model scorecard to see the active policy, model tiers, and recent outcomes.

The preset controls delegation judgment, reasoning effort, and Gate 2 review triggers:

- `lead` (default) — Match effort to the task. Honor user and project review requirements; otherwise use the diff and test coverage to judge whether independent review helps. Neither `riskSignals` nor retries alone trigger review.
- `quality-first` — Defaults to higher effort and independent T2 review for every code change. Customize `Effort Policy` and `Gate 2 Review` independently.
- `balanced` — Focused direct edits on main, delegating when parallelism, context isolation, or cross-model routing helps; risk-based review.
- `token-saver` — Keeps work on main by default, delegating only when parallelism, worktree isolation, or specialized routing clearly outweighs handoff cost; lean effort.

### Using multiple subscriptions

[T3 delegation](https://t3.codes/docs/subagents) supports `@model` mentions and isolated worktrees. [Project settings](https://t3.codes/docs/project-settings) can enable or disable providers. To reuse a choice across tasks or distinguish two accounts with the same driver, save exact `providerInstanceId/model` IDs. The examples use fictitious instances `one` and `two`.

```sh
node bin/cli.mjs config --repo . --allow "one/model,two/model" --prefer "one/*"
# Only if you approve two/model as a replacement on quota loss or outage
node bin/cli.mjs config --repo . --fallback "two/model"
# Simulate one running out of quota by supplying the remaining candidates
node bin/cli.mjs config --show --repo . --candidates "two/model,other/model"
```

Only `two/model` appears under both `Within policy` and `Worker replacements`. Before saving `Fallback`, the replacement list is empty. `--candidates` checks supplied IDs against `Hosts: none`, `Allow`, `Avoid` and `Fallback` offline. The Lead checks model pins and free-form rules separately. Use [T3 Usage](https://t3.codes/docs/usage) or confirmed user information for quota. The CLI cannot query balances, enforce billing limits or launch workers.

- `Allow` restricts workers to listed IDs. Omitting it adds no filter. `Fallback` records approved replacements for automatically selected workers interrupted by quota or outage. Omitting it grants no standing permission. Both accept exact IDs only. `none` blocks the corresponding action and `inherit` removes that setting at the current scope.
- `Prefer` favors a model, `Tight-Quota` conserves it and `Avoid` excludes it from automatic choices. These three accept patterns like `one/*` and `one/model-*`. A named model stays pinned. Host restrictions, unclear data sharing permission or uncertain charges prevent a switch.
- Omit `--repo` for global settings. Presets and preferences use the Git root path, then its name, falling back to the main checkout for linked worktrees. Each of `Allow` and `Fallback` intersects all matching lists across global, root path, name and worktree scopes. Put model limits that must survive preset changes in `--allow`. Changing presets resets custom `Scope Gate` text.
- When editing `policy.md`, put global `Allow` and `Fallback` fields once each before the first subsection. Under `## Project Overrides` use one line per project, e.g. `- my-repo: allow=one/model|two/model, fallback=two/model`.

```sh
node bin/cli.mjs config
node bin/cli.mjs config --preset token-saver --tight-quota "antigravity/claude-*"
node bin/cli.mjs config --hosts antigravity
node bin/cli.mjs config --hosts none
node bin/cli.mjs config --show
node bin/cli.mjs config --show --repo .
node bin/cli.mjs config --repo . --preset quality-first --prefer "codex/*"
node bin/cli.mjs config --repo . --unset
```

### Delegation, interruptions and verification

- Keep experiments together when each result determines the next step. The Lead can split independent investigations or disjoint edits when the benefit justifies the handoff. Retry only with a reason to expect a different result, up to three delegated attempts per unit.
- Choose [effort and context per worker](templates/orchestrator-skill/references/routing-guide.md) even with one model. Use fixed effort for bounded checks. Consider `persistent` for a worker running experiments or a Lead integrating them when observations can change decisions. Codex full-history forks inherit effort. Overrides need fresh context and explicit effort. T3 delegates need supported options and the relevant facts in their task.
- **Worker interrupted.** The Lead checks that the writer stopped and inspects partial changes against the original base and ownership. Preserve verified results and pass the remaining question and evidence to an authorized replacement. If blocked, leave the reason and resumption point.
- **Lead interrupted.** Only the host or user can resume it. [T3 portable handoffs](https://t3.codes/docs/portable-handoffs) may omit history and exclude attachments. For costly work, leave a short [checkpoint](templates/orchestrator-skill/references/brief-templates.md#checkpoint) in the thread with constraints, the last verified result, artifact locations and the next question. On resumption, reconcile current policy, actual changes and running tasks.
- `verify` reports evidence, not a review verdict. Review the full candidate: commits since the base, staged and unstaged changes, and relevant untracked files. A mechanical rename may not need review; a one-line change to authorization might. See the [orchestrator skill](templates/orchestrator-skill/SKILL.md).

Offline checks cannot establish savings in user intervention or cost. Whether the smaller C+ policy and verification setup retains the benefits of the full package remains a [hypothesis to test (Korean)](docs/decisions/2026-12-12-orchestration.ko.md).

### CLI reference

```sh
node bin/cli.mjs install [options]     # install shared store, policy & harness entrypoints
node bin/cli.mjs config [options]      # update policy/hosts via arrow-key UI or flags
node bin/cli.mjs doctor                # verify store, policy, drift, host markers, skills & T3 discovery
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync  # apply Hosts from policy.md (POSIX & PowerShell)
node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> [--owned <csv>] [--ignore <csv>] [--strict] [--json]
node bin/cli.mjs uninstall [--force]   # remove host markers & skills (--force removes ~/.t3-lite-orch cache too)
```

| Option | Behavior |
|---|---|
| `--repo <root>` | Git repository path (with `verify` or `config`) or project name (with `config`) |
| `--base <ref>` | Git revision to compare against |
| `--owned <csv>` | Comma-separated owned paths (omit to inspect the full integrated diff) |
| `--ignore <csv>` | Comma-separated pre-existing untracked paths to ignore |
| `--strict` | Fail `verify` on detected test skip/focus markers |
| `--json` | Print verification results as JSON |
| `--preset <name>` | `lead` \| `balanced` \| `token-saver` \| `quality-first` |
| `--hosts <csv>` | Comma-separated host harnesses (`antigravity,claude,codex`) or `none` |
| `--allow <csv>` | Exact instance/model IDs for workers, `none` or `inherit` |
| `--fallback <csv>` | Approved worker replacement IDs for quota or outage, `none` or `inherit` |
| `--candidates <csv>` | Check supplied IDs or `none` offline with `config --show --repo` only |
| `--prefer <csv>` | Preferred models/providers (e.g. `codex/*`) |
| `--tight-quota <csv>` | Conserve for high-risk audits/failover (e.g. `antigravity/claude-*`) |
| `--avoid <csv>` | Exclude from automatic selection |
| `--interactive` | Force interactive arrow-key wizard |
| `--yes`, `-y` | Skip interactive prompts and use defaults/flags |
| `--show` | Print current `policy.md` (with `config`) |
| `--unset` | Remove a matching project override (with `config --repo`) |
| `--target-home <path>` | Custom home root (for isolated testing) |
| `--dry-run` | Preview planned changes without writing or deleting files |
| `--force` | Overwrite caches on install / delete caches on uninstall |
| `--skip-t3-sync` | Skip syncing `~/.t3/userdata/providers/antigravity/*/config/skills` |
| `--help`, `-h` | Show help |

### Installed files

- `~/.t3-lite-orch/cli/` — self-contained agent backend (`sync`, `config`, `verify`, `doctor`). Gate 1 `verify` fails on out-of-scope changes or deleted tests, lists test files for inspection, and warns on added skip/focus markers (`--strict` fails on warnings). `diffStats` and `riskSignals` never determine `ok` or the exit code. If stats fail, JSON reports `diffStats: null`, `diffStatsError` and partial signals. `doctor` checks the installed CLI, shared skill, host markers and copies, broken symlinks, and stale unselected hosts.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — single source of truth (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (optional model notes), `outcomes.md` (≤ 40 rows)
- Selected host entrypoints (non-destructive marker block + per-skill link/copy, never overwriting unrelated local skills):
  - `antigravity`: `~/.gemini/GEMINI.md`, `~/.gemini/config/skills/t3-autonomous-orchestrator`, plus `~/.t3/userdata/providers/antigravity/*/config/skills`
  - `claude`: `~/.claude/CLAUDE.md`, `~/.claude/skills/t3-autonomous-orchestrator`
  - `codex`: `~/.codex/AGENTS.md`, `~/.agents/skills/t3-autonomous-orchestrator`

### Installation safeguards

- Zero runtime npm dependencies; zero personal data, secrets, or hardcoded user paths
- Never reads T3 secret stores; never touches `~/.codex/config.toml` or `mcp_config.json`
- Blocks writes through unexpected symlinks or paths outside target home
- Upgrades unchanged legacy stock policy defaults on reinstall while preserving custom rules and `## Project Overrides`
- Preserves original `<file>.t3orch.bak` backups across reinstalls, config updates, and uninstalls
- Self-test: `npm test` (isolated temp-home unit & E2E tests including arrow-key UI and symlink safety)

</details>

## License

MIT, see [LICENSE](LICENSE).
