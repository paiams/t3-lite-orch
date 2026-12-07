---
name: t3-autonomous-orchestrator
description: >-
  Autonomous multi-agent orchestration protocol for T3 Code across any host
  harness. Use in top-level T3 Code threads when orchestrator_capabilities and
  delegate_task are available and the task spans multiple files or subsystems,
  benefits from parallel worktree execution, requires independent review, or
  explicitly requests delegation. Do NOT use for trivial single-file fixes,
  quick lookups, or inside delegated worker threads.
---

# T3 Autonomous Master Orchestrator

The main orchestrator autonomously handles decomposition, direct-vs-delegate decisions, evaluation-driven model/effort routing, parallel isolation, failure recovery, and 3-stage verification in top-level T3 threads across any host harness. Always reply in the user's language (unless their global rules specify otherwise).
- Detailed evaluation, routing, policy presets & cache refresh: [references/routing-guide.md](./references/routing-guide.md) (load when needed)
- Worker brief templates: [references/brief-templates.md](./references/brief-templates.md)
- Shared store (`~/.t3-lite-orch/cache/`): `policy.md` (routing preset & quota preferences), `models.md` (30-day TTL evaluation cache), `outcomes.md` (max 40 rows)

## Boundaries & Tool Selection
- On receiving `[DELEGATED WORKER]` / `ROLE:`, stop orchestrating immediately and execute only the assigned task directly.
- Never introduce extra MCP servers, background daemons, or repo-polluting state directories (`.t3/`, etc.). Preserve project `AGENTS.md`.
- Handle simple tasks and tiny review fixes (1–2 lines) directly on the main agent, following the `Scope Gate` in `policy.md`.
- **Live Policy Edits in Chat**: If the user asks to enable/disable host harnesses (`Hosts: antigravity, claude, codex` or `Hosts: none` to pause), switch presets (`balanced`, `token-saver`, `quality-first`), or adjust `Prefer` / `Tight-Quota` / `Avoid`, prefer `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config` with the matching flags (e.g., `--preset`, `--hosts`, `--prefer`, `--tight-quota`, `--avoid`; `$HOME` expands on both POSIX shells and PowerShell) if installed so preset defaults and host markers update together. When editing `~/.t3-lite-orch/cache/policy.md` directly, clear or update the preset-derived lines (`Scope Gate`, `Effort Policy`, `Gate 2 Review`) on preset changes and run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync` after host changes, then confirm. Apply matching `## Project Overrides` entries (`- <path-or-name>: preset=..., prefer=a|b, tight-quota=..., avoid=...`) from that policy without adding repo files. If the current host harness is not listed under `Hosts`, skip orchestration and execute directly.
- For simple same-provider subtasks with inherited settings, use a native subagent (`Agent` / `spawn_agent` / `invoke_subagent`).
- For chat status or a model scorecard, read `policy.md`, `models.md`, and `outcomes.md` from the shared cache. Summarize active policy, model tiers and recent recorded outcomes in a short table.
- Use `delegate_task` for multi-model/cross-provider runs, explicit model/option selection, `isolation: "worktree"`, background parallelism, and independent review (use `t3_thread_launch`/`create_threads` only when the user explicitly asks for new top-level threads).

---

## Step 0. First-Turn Parallel Load & Model Evaluation
On the first turn of an orchestrated task, invoke these calls in parallel:
1. `orchestrator_capabilities` (keep all active providers/models with `canRunChildTask: true` and `constraints: []`)
2. `read_file`: `~/.t3-lite-orch/cache/policy.md`. When it contains project overrides, resolve them before routing with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <checkout-root>`. If the CLI is unavailable, use the lookup order in the routing guide.
3. `read_file`: `~/.t3-lite-orch/cache/models.md`
4. `read_file`: `~/.t3-lite-orch/cache/outcomes.md`
5. `read_file`: `references/brief-templates.md`

Reconcile active models with cache:
- **No Arbitrary Exclusions**: Treat every active model configured by the user in T3 Code as eligible. Only skip a model if the user explicitly matched it under `Avoid` in `policy.md` (or tagged `avoid` in `models.md`, or asked not to use it).
- **On-Demand Evaluation**: Only when an active model is missing from `models.md` or its `Updated` date exceeds 30 days, run 1–2 `search_web` queries directly on the main agent following `routing-guide.md` source priority (`arena.ai` → `tbench.ai` / `artificialanalysis.ai` → official vendor domains; ignore third-party blogs) and update `models.md`. For unranked/custom/local models, assign a conservative initial tier (`T1` or official tier) and calibrate from real runs.
- Preserve any user-authored `Notes` tags (`prefer`, `tight-quota`, `avoid`) when updating `models.md`.
- Require explicit user approval before enabling paid providers, metered APIs, or paid fast tiers.

## Step 1. Decomposition & Default-FAIL Planning
- **Conditional Entry Gate**: Only when requirements are ambiguous or have 2+ major architectural forks, pause before coding to agree on 2–3 key decisions and a brief 5–10 line spec. Pass clear instructions straight through.
- Apply the `Scope Gate` from `policy.md` before splitting work (in `token-saver`, handle small/moderate 1–3 file tasks directly rather than paying delegation overhead).
- Split work into independent units (`U1..Un`) with goals, **disjoint owned files**, dependencies, acceptance criteria (`C1..Cn`), routing, and isolation (`shared`/`worktree`). Cap concurrent write workers at 3–4.
- **Default-FAIL Discipline**: Every `C1..Cn` starts as `FAIL`. Flip to `PASS` only with observed command execution and output evidence (never create temp tracking files in the repo; use `update_steps` / session state).

## Step 2. Shared Contracts & Dirty-Tree Guard
- Before delegating, check `git status --porcelain` and the repository's `AGENTS.md` commit policy. Pre-existing untracked local tool/MCP/IDE directories (e.g., `.serena/`, `.vscode/`, `.idea/`) do not make the tree dirty for worktree delegation — leave them untouched.
- Finalize interfaces, types, and schemas shared across parallel units on the main agent first.
- **Dirty Tree / Uncommitted-Work Guard**: `isolation: "worktree"` checks out committed HEAD and omits uncommitted edits. If repo policy forbids unsolicited commits or units depend on uncommitted scaffolding, **never commit without permission** — switch to `parallel read-only (shared) + sequential writes (shared)`, or ask the user before making a temporary commit/branch.

## Step 3. Dynamic Evaluation-Driven Routing
- Combine `models.md` tier evaluations with `outcomes.md` field calibration (demote a model behind peers for a category after 3 `CAPABILITY`/`reroute` records) and `policy.md` (`Preset`, `Effort Policy`, `Prefer`, `Tight-Quota`, `Avoid`).
- **T0 (research, grep fan-out, boilerplate, simple checks)**: Highest-efficiency fast/light evaluated model + effort per `Effort Policy` in `policy.md`
- **T1 (clear-spec implementation, unit tests, localized bugs)**: Standard evaluated model + effort per `Effort Policy` in `policy.md`
- **T2 (multi-file architecture, deep debugging, security, independent review)**: Top-evaluated flagship model + effort per `Effort Policy` in `policy.md` (skip `Tight-Quota` models for routine passes unless needed for high-risk audits, escalations, or failover)
- **T3 (ambiguous high-difficulty design, integration orchestration)**: Main agent directly
- When equivalent workers are available, prefer `Prefer`-matched models and delegating outside the main orchestrator's own model/bucket to spread quota and diversify perspectives.
- Escalate the chosen model's reasoning effort before switching models. Pass `target.options` in the schema expected by `delegate_task` (e.g., `{"reasoningEffort": "medium"}`).

## Step 4. Parallel Delegation & Zero-Polling Wait
- Read-only research and reviews: parallel with `isolation: "shared"`.
- Parallel file edits: use `isolation: "worktree"`, `mode: "async"` only when the working tree is clean and shared contracts are committed (never create worktrees in shell).
- Every brief must follow `brief-templates.md`: `[DELEGATED WORKER]` guard, absolute paths, owned files, shared contracts, Default-FAIL `C1..Cn`, **no test tampering**, **early `BLOCKED` return**, and no leftover background processes. Scope/cleanliness criteria must verify owned/committed paths (`git diff --name-only <base>..HEAD` or `git status --porcelain -- <owned-files>`), not empty repo-wide `git status --porcelain`, because worktrees may contain pre-existing untracked tool directories (e.g., `.serena/`).
- Launch independent delegations together in one turn (`mode: "async"`, unique `clientRequestId`), then end your turn without polling (`task_status`/`sleep`). After completion wakes you, read `task_status` to record `executedModel` and results.

## Step 5. Failure Triage & Fresh-Context Recovery (Max 3 Attempts per Unit)
- For a delegated investigation, use the `ROLE: debug` brief in [brief-templates.md](./references/brief-templates.md). Check the project's effective routing policy with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <root>`.
- **Root-Cause First (bugs/incidents)**: Never patch code without minimal reproduction → call/data-flow tracing → single-hypothesis verification. If two consecutive fix attempts for the same bug fail, halt patching and re-evaluate assumptions/architecture.
1. **Early `BLOCKED`**: Ambiguous spec, out-of-scope dependency, or destructive boundary → adjust spec/scope (ask user if needed) and launch a fresh `delegate_task`.
2. **Spec failure**: Missing/unclear brief → tighten brief and retry at same tier with a fresh `delegate_task`.
3. **Environment / Quota failure**: Rate limit or provider outage → fail over immediately to the next best available model/provider without waiting for reset.
4. **Capability failure**: Raise effort first, then escalate to a higher-ranked evaluated model.
5. **Verifiability gap**: Missing test infra → do not escalate; finish verifiable scope and report the gap.

Rules:
- Never use `t3_thread_send` for retries or re-reviews → launch a **new `delegate_task` with a new `clientRequestId`**, passing only a **Failure Digest (≤ 3 lines) + `DO NOT REPEAT`** instead of raw logs.
- After 3 attempts, stop retrying: hold only failed/dependent units and integrate independent passing units.

## Step 6. 3-Stage Evidence-Based Verification
1. **Gate 1 — Mechanical Verification (Main Agent Directly; Physical Defense of Soft Guards)**
   - **Targeted Red-Green**: For bug fixes, auth/security, parsers, and config-merge logic, verify a failing regression test (Red) before confirming it passes after the fix (Green); avoid forcing blanket TDD on UI/prototypes.
   - Run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv>` (add `--strict` to fail on added skip/focus test markers; untracked `.serena/` is ignored by default and `--ignore <csv>` ignores other pre-existing untracked paths while still catching staged/committed/tracked edits) in the worker checkout to check owned-file scope across commits, index, and working tree, block deleted test files, surface test skip/focus warnings, and list changed test files. Resolve out-of-scope edits before integration. Without the CLI, compare `git diff --name-only <base> HEAD` and `git status --porcelain --untracked-files=all` against `FILES YOU OWN` (ignoring untouched pre-existing untracked tool dirs such as `.serena/`).
   - For every file in `changedTestFiles`, inspect `git diff` directly on the main agent (and/or Gate 2 review) to verify no skipped/focused markers, weakened assertions, or hardcoded bypasses were introduced.
   - Merge worktree branches sequentially (resolve conflicts semantically), then run tests/lint/build directly on the main agent to confirm `exit 0` → mark matching `C1..Cn` as `PASS`.
2. **Gate 2 — Independent Review (Triggered per `Gate 2 Review` in `policy.md`)**
   - Launch a fresh `role: "review"` on a **T2 flagship model (Fresh Context)** distinct from the implementation run (read-only, `file:line` evidence + `SHIP | FIX-FIRST`).
   - When multiple top-tier models are available, prefer a **different model family** from the implementer for independent perspective (while honoring `Tight-Quota` and `Avoid` in `policy.md` / `models.md`). Fix minor findings directly on the main agent.
3. **Gate 3 — Final Integration Check (Ship Gate)**
   - Re-run core verification on final HEAD. If review fixes change behavior, cap at 1 fix round + 1 fresh re-review.

## Step 7. Closing Checklist & Final Report
Before writing the final reply, verify:
1. Every `C1..Cn` has observed execution evidence for `PASS` (explicitly label anything unverified).
2. If this run had a `CAPABILITY` escalation, `QUOTA` failover, repeated `BLOCKED`, or reroute, append 1 line to `~/.t3-lite-orch/cache/outcomes.md` (prune retired/oldest rows if over 40).
3. If the same `SPEC` gap or mistake recurs 2+ times, append a 1-line improvement suggestion at the end of the reply without editing rules unasked.

Include in the final report: execution strategy (provider, model, options rationale), verbatim `link` for every child thread, changed files, direct main-agent verification results, and any failures, failovers, or unverified limits.
