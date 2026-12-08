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

On top of T3 Code’s multi-harness setup, delegation, and Git worktrees, **t3-lite-orch** adds a **Lead Orchestrator** workflow (`lead` by default), automatic model routing, and verification so your models work together reliably:

- **Lead Orchestrator coordination.**<br>
  The main agent acts as your lead and coordinator: it sets goals and acceptance criteria, delegates direction briefs (`ROLE: design`) when architecture or target paths need design decisions, delegates code and test implementation, brings in an independent fresh-context reviewer (`ROLE: review`) when risk signals or policy call for it, and coordinates final integration.

- **Automatic model routing across your subscriptions.**<br>
  Stop manually picking models or burning scarce quota on trivial tasks. Work is routed across Antigravity, Claude Code, and Codex using live availability and past outcomes, with automatic failover on quota limits or outages. `lead` is the default signal-based Lead preset with diff-gated review, `quality-first` pairs Lead coordination with always-on independent review and higher effort, and `balanced` or `token-saver` keep more small edits directly on main.

- **Safer parallel worktrees.**<br>
  Independent implementation tasks run in parallel Git worktrees with non-overlapping file ownership, and deterministic checks (`verify`) catch out-of-scope edits or deleted tests while surfacing diff stats and risk signals before integration.

- **Independent review and proof before “done”.**<br>
  Instead of trusting a self-reported finish, the main lead inspects test diffs and runs checks before integration, and when the active Gate 2 policy triggers (e.g. `verify` risk signals or retries under `lead`, or every code change under `quality-first`), a fresh-context reviewer (`ROLE: review`) separates `BLOCKER` vs `NIT` with at most 2 fix rounds.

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

In an interactive terminal, use `↑`/`↓`, `Space`, and `Enter` to choose your harnesses, a preset (`lead` by default, or `balanced`, `token-saver`, `quality-first`), and optional `Tight-Quota` and `Prefer` patterns. The picker reads the local T3 Code model cache (`~/.t3/caches/*.json`).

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

The preset controls delegation boundaries, reasoning effort limits, and Gate 2 review triggers: `lead` (default: Lead coordinates with signal-based design and diff-gated review triggered by `verify` `riskSignals` or retries), `quality-first` (Lead coordination with always-on independent T2 review for code changes and higher effort), `balanced` (standard routing with 1–2 file direct edits), and `token-saver` (lean effort with up to 3 small files handled on main). Use `Prefer`, `Tight-Quota`, and `Avoid` to tune model selection. For project settings, use `config --repo <path-or-name>` (or add an entry such as `- my-repo: preset=quality-first, prefer=codex/*|antigravity/gemini-*` under `## Project Overrides` in `policy.md`). A linked Git worktree inherits the main checkout’s policy unless it has a path or name override of its own.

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

### Delegation and verification

- Under the default `lead` preset, the main agent coordinates the end-to-end flow: goal setting and acceptance criteria → delegated direction brief (`ROLE: design`, skipped when the approach and target files are unambiguous) reviewed and decided by main → delegated code and test implementation (parallel worktrees when independent) → diff-gated fresh-context review (`ROLE: review`, triggered by `verify` `riskSignals`, retries, or user request; always-on for code changes under `quality-first`, classifying `BLOCKER` vs `NIT` with max 2 fix rounds) → final verification and integration coordination.
- A native subagent can handle simple subtasks with inherited settings. T3 Code’s `delegate_task` supports explicit model and option selection, cross-provider runs, worktree isolation, background runs, and independent review.
- Routing uses capability tiers (`T0` light, `T1` standard, `T2` flagship for design, complex work, and review, `T3` main lead orchestrator for goal setting, decision review, and integration). Unranked models start at `T1`. See [evaluation and routing rules](templates/orchestrator-skill/references/routing-guide.md) for calibration and eligibility.
- If an implementation worker returns `BLOCKED` on an out-of-scope dependency or interface conflict, the Lead escalates to `ROLE: design` before re-delegating; if a bug fix attempt fails, recovery switches to `ROLE: debug` (minimal reproducer, call trace, and one hypothesis at a time, returning `BLOCKED` after two failed hypotheses) with higher effort. The [orchestrator skill](templates/orchestrator-skill/SKILL.md) describes the three verification gates.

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

- `~/.t3-lite-orch/cli/` — self-contained agent backend (`sync`, `config`, `verify`, `doctor`). Gate 1 `verify` deterministically checks owned-file scope across commits, the index, and local changes, fails on deleted test files, flags added skip/focus markers (failing when `--strict` is passed), lists changed test files so the main agent reviews their `git diff` directly, and reports objective `diffStats` and `riskSignals` (neutral informational signals for Gate 2 review routing that do not alter `ok` or exit code). `doctor` reports drift across the installed CLI runtime, shared skill, host markers/copies, broken symlinks, and stale unselected hosts.
- `~/.t3-lite-orch/skills/t3-autonomous-orchestrator/` — single source of truth (`SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`)
- `~/.t3-lite-orch/cache/` — `policy.md`, `models.md` (30-day TTL), `outcomes.md` (≤ 40 rows)
- Selected host entrypoints (non-destructive marker block + per-skill link/copy, never overwriting unrelated local skills):
  - `antigravity`: `~/.gemini/GEMINI.md`, `~/.gemini/config/skills/t3-autonomous-orchestrator`, plus `~/.t3/userdata/providers/antigravity/*/config/skills`
  - `claude`: `~/.claude/CLAUDE.md`, `~/.claude/skills/t3-autonomous-orchestrator`
  - `codex`: `~/.codex/AGENTS.md`, `~/.agents/skills/t3-autonomous-orchestrator`

### Installation safeguards

- Zero runtime npm dependencies; zero personal data, secrets, or hardcoded user paths
- Never reads T3 secret stores; never touches `~/.codex/config.toml` or `mcp_config.json`
- Blocks writes through unexpected symlinks or paths outside target home
- Preserves original `<file>.t3orch.bak` backups across reinstalls, config updates, and uninstalls
- Self-test: `npm test` (isolated temp-home unit & E2E tests including arrow-key UI and symlink safety)

</details>

## License

MIT, see [LICENSE](LICENSE).
