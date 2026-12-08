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

# T3 Lead Orchestrator

In top-level T3 threads, the main agent is the **Lead / Thin Coordinator**. Set goals, constraints, and acceptance criteria. Review delegated direction, make final decisions, delegate implementation and independent review per policy, and coordinate integration, final verification, and reporting. Always reply in the user's language (unless their global rules specify otherwise).
- Detailed evaluation, routing, policy presets & cache refresh: [references/routing-guide.md](./references/routing-guide.md) (load when needed)
- Worker brief templates: [references/brief-templates.md](./references/brief-templates.md)
- Shared store (`~/.t3-lite-orch/cache/`): `policy.md` (routing preset & quota preferences), `models.md` (30-day TTL evaluation cache), `outcomes.md` (max 40 rows)

## Boundaries & Tool Selection
- On receiving `[DELEGATED WORKER]` / `ROLE:`, stop orchestrating immediately and execute only the assigned task directly.
- Never introduce extra MCP servers, background daemons, or repo-polluting state directories (`.t3/`, etc.). Preserve project `AGENTS.md`.
- Apply the effective `Scope Gate` in `policy.md`. Under `lead`, delegate feature and test code. The Lead can answer pure Q&A, make policy edits, run mechanical Git/CLI commands, and handle trivial 1–2 line fixes directly when the scope gate permits it and direct handling is explicitly appropriate.
- **Live Policy Edits in Chat**: To change hosts (`antigravity`, `claude`, `codex`, or `none` to pause), presets (`lead` by default, `balanced`, `token-saver`, `quality-first`), or model preferences, prefer `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config` with the matching flags (`--hosts`, `--preset`, `--prefer`, `--tight-quota`, `--avoid`) on POSIX or PowerShell. For direct policy edits, clear or update `Scope Gate`, `Effort Policy`, and `Gate 2 Review` on preset changes. Run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" sync` after host changes and confirm. Apply matching `## Project Overrides` without adding repo files. If the current host is absent from `Hosts`, skip orchestration and execute directly.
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

## Step 1. Goals, Direction & Default-FAIL Planning
- Define goals, constraints, and Default-FAIL `C1..Cn` before routing. Apply the `Scope Gate` before splitting work (in `token-saver`, small/moderate 1–3 file tasks can stay direct).
- For non-trivial work with architecture choices, multi-file refactors, or unclear code paths, delegate a read-only `role: "design"` worker using the T2 routing in Step 3 and the `ROLE: design` brief. Require a Decision Brief of at most 35 lines. Skip this step when both the exact approach and target files are unambiguous.
- The Lead reviews the brief and approves or adjusts the direction before launching implementation. If requirements are ambiguous or a major product/architecture fork needs a user decision, agree on the key decisions and a brief 5–10 line spec before coding.
- Split work into independent units (`U1..Un`) with goals, **disjoint owned files**, dependencies, acceptance criteria (`C1..Cn`), routing, and isolation (`shared`/`worktree`). Cap concurrent write workers at 3–4.
- **Default-FAIL Discipline**: Every `C1..Cn` starts as `FAIL`. Flip to `PASS` only with observed command execution and output evidence (never create temp tracking files in the repo; use `update_steps` / session state).

## Step 2. Shared Contracts & Dirty-Tree Guard
- Before delegating writes, check `git status --porcelain --untracked-files=all` and the repository's `AGENTS.md` commit policy. Record and leave unrelated pre-existing untracked files (such as `.serena/`, `.vscode/`, and `.idea/`) untouched; never stage them or stash existing work. If a unit needs any of them as input, treat them as uncommitted dependencies.
- Finalize shared interfaces, types, and schemas before parallel work. Under `lead`, delegate any shared contract code or scaffolding to a prerequisite implementation worker and verify and integrate it before launching dependents (use sequential `shared` workers when the prerequisite must remain uncommitted).
- **Dirty Tree / Uncommitted-Work Guard**: `isolation: "worktree"` checks out committed HEAD and omits uncommitted edits. If repo policy forbids unsolicited commits or units depend on uncommitted scaffolding, **never commit without permission** — switch to `parallel read-only (shared) + sequential writes (shared)`, or ask the user before making a temporary commit/branch.

## Step 3. Dynamic Evaluation-Driven Routing
- Combine `models.md` tier evaluations with `outcomes.md` field calibration (demote a model behind peers for a category after 3 `CAPABILITY`/`reroute` records) and `policy.md` (`Preset`, `Effort Policy`, `Prefer`, `Tight-Quota`, `Avoid`).
- **T0 (research, grep fan-out, boilerplate, simple checks)**: Highest-efficiency fast/light evaluated model + effort per `Effort Policy` in `policy.md`
- **T1 (clear-spec implementation, unit tests, localized bugs)**: Standard evaluated model + effort per `Effort Policy` in `policy.md`
- **T2 (direction/design briefs, deep debugging, security, independent review)**: Top-evaluated flagship model + effort per `Effort Policy` in `policy.md` (skip `Tight-Quota` models for routine passes unless needed for high-risk audits, escalations, or failover)
- **T3 (Lead coordination, decisions, and integration approval)**: Main agent directly
- When equivalent workers are available, prefer `Prefer`-matched models and delegating outside the main orchestrator's own model/bucket to spread quota and diversify perspectives.
- Escalate the chosen model's reasoning effort before switching models. Pass `target.options` in the schema expected by `delegate_task` (e.g., `{"reasoningEffort": "medium"}`).

## Step 4. Parallel Delegation & Zero-Polling Wait
- Read-only direction, research, and review: use `isolation: "shared"`. Launch only independent work in parallel. Give implementation and test workers the approved direction and owned files.
- Parallel file edits: use `isolation: "worktree"`, `mode: "async"` only when the Step 2 guard passes and shared contracts are committed (never create worktrees in shell).
- Use the matching brief in `brief-templates.md` with the `[DELEGATED WORKER]` guard and absolute paths. For write workers require owned files, shared contracts, Default-FAIL `C1..Cn`, **no test tampering**, **early `BLOCKED` return**, and no leftover background processes. Scope criteria must allow unrelated pre-existing untracked files recorded at the start of work.
- Launch independent delegations together in one turn (`mode: "async"`, unique `clientRequestId`), then follow the returned `next` without polling (`task_status`/`sleep`). After completion, record `executedModel` and results from the completion evidence.

## Step 5. Failure Triage & Fresh-Context Recovery (Max 3 Attempts per Unit)
- For a delegated investigation, use the `ROLE: debug` brief in [brief-templates.md](./references/brief-templates.md). Check the project's effective routing policy with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <root>`.
- **Root-Cause First (bugs/incidents)**: Never patch code without minimal reproduction → call/data-flow tracing → single-hypothesis verification. If a bug fix attempt fails, switch to `ROLE: debug` with higher effort rather than blind patching; if two consecutive fix attempts for the same bug fail, halt patching and re-evaluate assumptions/architecture.
1. **Early `BLOCKED`**: Ambiguous spec, out-of-scope dependency, interface conflict, or destructive boundary → if blocked by an out-of-scope dependency or interface conflict, escalate to `ROLE: design` before re-delegating; otherwise adjust spec/scope (ask user if needed) and launch a fresh `delegate_task`.
2. **Spec failure**: Missing/unclear brief → tighten brief and retry at same tier with a fresh `delegate_task`.
3. **Environment / Quota failure**: Rate limit or provider outage → fail over immediately to the next best available model/provider without waiting for reset.
4. **Capability failure**: Raise effort first (switching failed bug fixes to `ROLE: debug`), then escalate to a higher-ranked evaluated model.
5. **Verifiability gap**: Missing test infra → do not escalate; finish verifiable scope and report the gap.

Rules:
- Never use `t3_thread_send` for retries or re-reviews. Launch a **new `delegate_task` with a new `clientRequestId`**. Summarize prior failures as a **Failure Digest (≤ 3 lines) + `DO NOT REPEAT`**, omitting raw logs.
- After 3 attempts, stop retrying: hold only failed/dependent units and integrate independent passing units.

## Step 6. 3-Stage Evidence-Based Verification
1. **Gate 1 — Mechanical Verification (Main Agent Directly; Physical Defense of Soft Guards)**
   - **Targeted Red-Green**: For bug fixes, auth/security, parsers, and config-merge logic, verify a failing regression test (Red) before confirming it passes after the fix (Green); avoid forcing blanket TDD on UI/prototypes.
   - Run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv>` in the worker checkout to check owned-file scope across commits, index, and working tree, block deleted test files, surface test skip/focus warnings, list changed test files, and report objective `diffStats` and `riskSignals` (informational signals that do not alter `ok` or exit code). Add `--strict` to fail on added skip/focus test markers. Use `--ignore <csv>` only for exact unrelated file paths recorded as untracked before edits in that checkout. Owned, tracked, staged, and committed changes are still checked. Without the CLI, compare `git diff --name-only <base> HEAD` and `git status --porcelain --untracked-files=all` against `FILES YOU OWN` using the same pre-edit untracked list. Resolve out-of-scope edits before integration.
   - For every file in `changedTestFiles`, the Lead inspects `git diff` directly to check for skipped/focused tests, weakened assertions, or hardcoded bypasses.
   - Merge worktree branches sequentially (resolve conflicts semantically). For parallel worktree integrations, rerun `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base>` (without `--owned`, keeping any recorded `--ignore`) on the integrated checkout after merging so `diffStats` and `riskSignals` reflect the combined diff before evaluating Gate 2, then run tests/lint/build directly on the main agent to confirm `exit 0` → mark matching `C1..Cn` as `PASS`.
2. **Gate 2 — Independent Review (Triggered per `Gate 2 Review` in `policy.md`)**
   - **Trigger**: Follow `Gate 2 Review` in `policy.md`. Under `lead`, Gate 2 triggers when `verify` reports any `riskSignals`, when any unit retried (`Attempt >= 2`), or on user request; under `quality-first`, Gate 2 always runs for code changes.
   - Launch a fresh read-only `role: "review"` on a **T2 flagship model**. Prefer a different model family from the implementer when available, honoring `Tight-Quota` and `Avoid`. Give it the diff, `verify` output, and test evidence. Require `file:line` findings tagged `[BLOCKER]` (must fix) or `[NIT]` (non-blocking), and a `Verdict: SHIP | FIX-FIRST`.
   - On `FIX-FIRST`, delegate only `[BLOCKER]` fixes to a fresh implementation worker, rerun Gate 1, then launch a fresh independent re-review. Leave `[NIT]`s out of the blocker brief. Address them separately only when trivial or requested, honoring the scope gate.
   - Cap fix-and-re-review at **2 rounds**. If blockers remain, the Lead decides whether to intervene within the authorized scope or escalate to the user. Keep the ship gate closed while blockers remain.
3. **Gate 3 — Final Integration Check (Ship Gate)**
   - The Lead reruns core verification on final HEAD and approves integration once the applicable gates pass.

## Step 7. Closing Checklist & Final Report
Before writing the final reply, verify:
1. Every `C1..Cn` has observed execution evidence for `PASS` (explicitly label anything unverified).
2. If this run had a `CAPABILITY` escalation, `QUOTA` failover, repeated `BLOCKED`, or reroute, append 1 line to `~/.t3-lite-orch/cache/outcomes.md` (prune retired/oldest rows if over 40).
3. If the same `SPEC` gap or mistake recurs 2+ times, append a 1-line improvement suggestion at the end of the reply without editing rules unasked.

Include in the final report: execution strategy (provider, model, options rationale), verbatim `link` for every child thread, changed files, direct main-agent verification results, and any failures, failovers, or unverified limits.
