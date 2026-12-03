<div align="center">

# t3-lite-orch

**Lightweight native multi-agent orchestration for T3 Code: Gemini leads, Codex workers build and verify.**

![Node 20+](https://img.shields.io/badge/node-20%2B-3fb950?labelColor=black&style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/deps-zero-58a6ff?labelColor=black&style=flat-square)
![Offline Install](https://img.shields.io/badge/install-100%25%20offline-e3b341?labelColor=black&style=flat-square)
![Cross Platform](https://img.shields.io/badge/os-Windows%20%7C%20macOS%20%7C%20Linux-bc8cff?labelColor=black&style=flat-square)
![License MIT](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)

[English](README.md) | [한국어](README.ko.md)

**t3-lite-orch** is a zero-daemon orchestration layer built on [T3 Code](https://github.com/pingdotgg/t3code)'s native `delegate_task`.<br>
Talk to your main thread (Gemini) as usual; only multi-file or review-worthy work fans out to Codex workers.<br>
It never touches `config.toml`, MCP configs, or API keys — and never reports work as done without fresh execution evidence.

</div>

## Install

```powershell
.\install.ps1          # Windows (macOS/Linux: ./install.sh)
node bin/cli.mjs doctor
```

> Preview changes first with `node bin/cli.mjs install --dry-run` · 100% offline, finishes in under a second, active on your next thread.

<br>

## What you get

- **Quota-aware 3-pool routing.**<br>
  Never hardcodes model IDs: every session queries `orchestrator_capabilities` live for active providers, models, and allowed options.<br>
  Defaults are tuned for the author's setup (**1× Google AI Pro + 3× ChatGPT Plus**) — high-capacity Codex GPT (Pool 1) handles research, implementation, tests, and default independent reviews, while tight-quota Antigravity Claude (Pool 2) is reserved strictly for high-risk security audits or failover.

- **Fast on small edits, disciplined on big ones.**<br>
  Simple questions and 1–2 file edits stay on the main agent with zero delegation overhead (**Scope Gate**).<br>
  Ambiguous features or architectural forks pause once to align on 2–3 key decisions before writing code (**Conditional Entry Gate**).

- **Root-cause debugging & targeted Red-Green.**<br>
  Bug fixes require minimal reproduction, call-path tracing, and single-hypothesis verification — two consecutive failed patches trigger an immediate stop to rethink assumptions.<br>
  Bug fixes, security/auth, parsers, and config-merge logic verify a failing regression test (Red) before passing (Green).

- **Evidence before "done" (Gates 1–3).**<br>
  Worker reports are never trusted blindly: the orchestrator physically checks `git diff` file ownership, scans test diffs for weakened/skipped assertions, and runs verification commands directly (`exit 0`).<br>
  Significant changes go through a fresh-context independent reviewer (Pool 1 flagship GPT by default).

- **Non-destructive & 100% offline.**<br>
  Installs only the marker block in `~/.gemini/GEMINI.md`, the `t3-autonomous-orchestrator` skill, lightweight caches (`models.md`, `outcomes.md`), and syncs T3 Antigravity skill directories automatically.<br>
  Existing `GEMINI.md` prose is preserved with a one-time `.t3orch.bak` original backup; `~/.codex/config.toml` and MCP configs are untouched.

<br>

## Customize for your setup

Treat this repo as **a starting template to adapt to your own subscriptions and quotas**.

- **Author's baseline**: 1× Google AI Pro (Gemini orchestrator + Claude emergency spare) + 3× ChatGPT Plus (Codex Pool 1 workhorse).
- **Plenty of Claude quota?** Promote Pool 2 (Claude) as your default Gate 2 cross-family reviewer in `SKILL.md` and `routing-guide.md`.
- **Single provider only?** Keep a single-pool light/standard/flagship tier matrix in `routing-guide.md`.
- **Custom proxies or experimental model prefixes?** Add or adjust blocked prefixes in the `Hard Deny` list (`gemini-rule-block.md`, `routing-guide.md`).
- **Response language**: All templates are written in English for token efficiency and explicitly instruct agents to **reply in the user's language**.
- After editing templates, run `node bin/cli.mjs install --force` to reapply them locally.

<br>

## Details

<details>
<summary><b>Install options & CLI</b></summary>

### Platform install
- **Windows (PowerShell 5.1 / 7)**: `.\install.ps1` *(if blocked by execution policy: `powershell -ExecutionPolicy Bypass -File .\install.ps1`)*
- **macOS / Linux**: `chmod +x install.sh && ./install.sh`
- **Direct CLI** (requires Node.js 20+):
  ```sh
  node bin/cli.mjs install                 # install orchestrator files & sync T3
  node bin/cli.mjs doctor                  # verify markers, skills, caches, and T3 sync
  node bin/cli.mjs uninstall               # remove marker block & skill (preserves user prose & caches)
  ```

### CLI options
| Option | Behavior |
|---|---|
| `--target-home <path>` | Install into a custom root instead of `os.homedir()` (useful for isolated testing) |
| `--dry-run` | Print planned operations without writing or deleting files |
| `--force` | Overwrite existing `orchestrator-cache` on install / also delete `orchestrator-cache` on uninstall |
| `--skip-t3-sync` | Skip syncing `~/.t3/userdata/providers/antigravity/*/config/skills` |
| `--help`, `-h` | Show CLI usage |

</details>

<details>
<summary><b>Reference (files & safety)</b></summary>

### Installed files
- `~/.gemini/GEMINI.md` — non-destructive upsert inside `<!-- t3-autonomous-orchestrator:start/end -->`
- `~/.gemini/config/skills/t3-autonomous-orchestrator/` — `SKILL.md`, `references/routing-guide.md`, `references/brief-templates.md`
- `~/.gemini/orchestrator-cache/` — `models.md` (30-day TTL), `outcomes.md` (bounded ≤ 40 rows)
- `~/.t3/userdata/providers/antigravity/*/config/skills` — automatically linked/synced when detected

### Files to edit when customizing
| Goal | File(s) |
|---|---|
| Always-on 3-pool boundaries & Scope Gate | [templates/gemini-rule-block.md](templates/gemini-rule-block.md) |
| Tier matrix, Gate 2 default pool, failover rules | [templates/orchestrator-skill/SKILL.md](templates/orchestrator-skill/SKILL.md), [templates/orchestrator-skill/references/routing-guide.md](templates/orchestrator-skill/references/routing-guide.md) |
| Worker & reviewer brief templates | [templates/orchestrator-skill/references/brief-templates.md](templates/orchestrator-skill/references/brief-templates.md) |
| Model benchmark & priority notes | [templates/orchestrator-cache/models.md](templates/orchestrator-cache/models.md) |

### Safety guarantees & tests
- Zero personal data, secrets, or hardcoded user paths; zero runtime npm dependencies
- Never touches `~/.codex/config.toml` or `mcp_config.json`
- Preserves the first pre-modification backup at `<file>.t3orch.bak` across reinstalls and uninstalls
- Self-test: `npm test` (isolated temp-home unit & E2E tests)

</details>

## License

MIT, see [LICENSE](LICENSE).
