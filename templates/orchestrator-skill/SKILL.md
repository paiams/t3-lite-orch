---
name: t3-autonomous-orchestrator
description: >-
  Autonomous multi-agent orchestration protocol for T3 Code with Gemini as the
  Master Orchestrator. Use in top-level T3 Code threads when
  orchestrator_capabilities and delegate_task are available and the task spans
  multiple files or subsystems, benefits from parallel worktree execution,
  requires independent review, or explicitly requests delegation. Do NOT use
  for trivial single-file fixes, quick lookups, or inside delegated worker
  threads.
---

# T3 Autonomous Master Orchestrator

The main orchestrator autonomously handles decomposition, direct-vs-delegate decisions, dynamic model/effort routing, parallel isolation, failure recovery, and 3-stage verification in top-level T3 threads. Always reply in the user's language (unless their global rules specify otherwise).
- Detailed routing, options & cache refresh: [references/routing-guide.md](./references/routing-guide.md) (load when needed)
- Worker brief templates: [references/brief-templates.md](./references/brief-templates.md)
- Local caches: `~/.gemini/orchestrator-cache/models.md` (30-day TTL), `~/.gemini/orchestrator-cache/outcomes.md` (max 40 rows)

## Boundaries & Tool Selection
- On receiving `[DELEGATED WORKER]` / `ROLE:`, stop orchestrating immediately and execute only the assigned task directly.
- Never introduce extra MCP servers, background daemons, or repo-polluting state directories (`.t3/`, etc.). Preserve project `AGENTS.md`.
- Handle simple tasks and tiny review fixes (1–2 lines) directly on the main agent.
- Use `delegate_task` for cross-provider runs, explicit model/option selection, `isolation: "worktree"`, background parallelism, and independent review (use `t3_thread_launch`/`create_threads` only when the user explicitly asks for new top-level threads).

---

## Step 0. First-Turn Parallel Load & 3-Pool Classification
On the first turn of an orchestrated task, invoke these 4 calls in parallel:
1. `orchestrator_capabilities` (keep only providers with `canRunChildTask: true` and `constraints: []`)
2. `read_file`: `~/.gemini/orchestrator-cache/models.md`
3. `read_file`: `~/.gemini/orchestrator-cache/outcomes.md`
4. `read_file`: `references/brief-templates.md`

Classify and reconcile cache:
- **Pool 1** (`codex` standard `gpt-*` only; immediately drop non-GPT `claude-*`/`gemini-*`/`qwen*`/`tab_*`/custom proxy prefixes) / **Pool 2** (`antigravity` `claude-*`, independent tight-quota bucket) / **Pool 3** (`antigravity` `gemini-*`, avoid delegating).
- Only when an unlisted Pool 1–3 model appears or `Updated` exceeds 30 days, run 1–2 `search_web` queries directly on the main agent following `routing-guide.md` priority (`arena.ai` → `tbench.ai` → official vendor domains; ignore third-party blogs) and update `models.md`.
- Require explicit user approval before enabling paid providers, metered APIs, or paid fast tiers.

## Step 1. Decomposition & Default-FAIL Planning
- **Conditional Entry Gate**: Only when requirements are ambiguous or have 2+ major architectural forks, pause before coding to agree on 2–3 key decisions and a brief 5–10 line spec. Pass clear instructions straight through.
- Split work into independent units (`U1..Un`) with goals, **disjoint owned files**, dependencies, acceptance criteria (`C1..Cn`), routing, and isolation (`shared`/`worktree`). Cap concurrent write workers at 3–4.
- **Default-FAIL Discipline**: Every `C1..Cn` starts as `FAIL`. Flip to `PASS` only with observed command execution and output evidence (never create temp tracking files in the repo; use `update_steps` / session state).

## Step 2. Shared Contracts & Dirty-Tree Guard
- Before delegating, check `git status --porcelain` and the repository's `AGENTS.md` commit policy.
- Finalize interfaces, types, and schemas shared across parallel units on the main agent first.
- **Dirty Tree / Uncommitted-Work Guard**: `isolation: "worktree"` checks out committed HEAD and omits uncommitted edits. If repo policy forbids unsolicited commits or units depend on uncommitted scaffolding, **never commit without permission** — switch to `parallel read-only (shared) + sequential writes (shared)`, or ask the user before making a temporary commit/branch.

## Step 3. Dynamic Routing (No Hardcoded Models)
- Combine `models.md` relative ranking with `outcomes.md` field calibration (demote a model within its pool for a category after 3 `CAPABILITY`/`reroute` records).
- **T0 (research, grep fan-out, boilerplate, simple checks)**: Pool 1 fast/light GPT + `low`
- **T1 (clear-spec implementation, unit tests, localized bugs)**: Pool 1 standard GPT + `low`–`medium`
- **T2 (multi-file architecture, deep debugging, security, independent review)**: **Pool 1 flagship GPT + `high`–`xhigh` by default** / Pool 2 `claude-*` (`high`) is **banned from routine calls due to tight quota** (exception: one-shot high-risk auth/payment/production security audits, `codex` failover, or explicit user request)
- **T3 (ambiguous high-difficulty design, integration orchestration)**: Main agent directly
- Escalate Pool 1 `reasoningEffort` before switching models or pools. Pass `target.options` as `[{"id":"<opt>","value":"<val>"}]`.

## Step 4. Parallel Delegation & Zero-Polling Wait
- Read-only research and reviews: parallel with `isolation: "shared"`.
- Parallel file edits: use `isolation: "worktree"`, `mode: "async"` only when the working tree is clean and shared contracts are committed (never create worktrees in shell).
- Every brief must follow `brief-templates.md`: `[DELEGATED WORKER]` guard, absolute paths, owned files, shared contracts, Default-FAIL `C1..Cn`, **no test tampering**, **early `BLOCKED` return**, and no leftover background processes.
- Launch independent delegations together in one turn (`mode: "async"`, unique `clientRequestId`), then end your turn without polling (`task_status`/`sleep`). After completion wakes you, read `task_status` to record `executedModel` and results.

## Step 5. Failure Triage & Fresh-Context Recovery (Max 3 Attempts per Unit)
- **Root-Cause First (bugs/incidents)**: Never patch code without minimal reproduction → call/data-flow tracing → single-hypothesis verification. If two consecutive fix attempts for the same bug fail, halt patching and re-evaluate assumptions/architecture.
1. **Early `BLOCKED`**: Ambiguous spec, out-of-scope dependency, or destructive boundary → adjust spec/scope (ask user if needed) and launch a fresh `delegate_task`.
2. **Spec failure**: Missing/unclear brief → tighten brief and retry at same tier with a fresh `delegate_task`.
3. **Environment / Quota failure**: Rate limit or outage → fail over immediately without waiting for reset (`Pool 1 → Pool 2 → Pool 3`).
4. **Capability failure**: Raise effort first, then escalate one step in model/pool.
5. **Verifiability gap**: Missing test infra → do not escalate; finish verifiable scope and report the gap.

Rules:
- Never use `t3_thread_send` for retries or re-reviews → launch a **new `delegate_task` with a new `clientRequestId`**, passing only a **Failure Digest (≤ 3 lines) + `DO NOT REPEAT`** instead of raw logs.
- After 3 attempts, stop retrying: hold only failed/dependent units and integrate independent passing units.

## Step 6. 3-Stage Evidence-Based Verification
1. **Gate 1 — Mechanical Verification (Main Agent Directly; Physical Defense of Soft Guards)**
   - **Targeted Red-Green**: For bug fixes, auth/security, parsers, and config-merge logic, verify a failing regression test (Red) before confirming it passes after the fix (Green); avoid forcing blanket TDD on UI/prototypes.
   - **Owned-File Scope Check**: Compare `git diff --name-only <base>..<branch>` (or `git status --porcelain`) against `FILES YOU OWN`. Revert or exclude out-of-scope edits.
   - **Test-Tampering Check**: Inspect `git diff` on test paths (`*test*`, `*spec*`, `tests/`) for deleted/weakened assertions, `skip`/`xfail`, or hardcoded bypasses.
   - Merge worktree branches sequentially (resolve conflicts semantically), then run tests/lint/build directly on the main agent to confirm `exit 0` → mark matching `C1..Cn` as `PASS`.
2. **Gate 2 — Independent Review (Required for Security, Auth, Data Risk, or Multi-Module Changes)**
   - **Default**: Launch a fresh `role: "review"` on a **Pool 1 flagship GPT (`high`+, Fresh Context)** distinct from the implementer (read-only, `file:line` evidence + `SHIP | FIX-FIRST`). Fix minor findings directly on the main agent.
   - **Exception (Pool 2 `antigravity/claude-*`)**: Tight quota — **do not use for routine reviews or re-reviews**. Reserve for one-shot high-risk auth/payment/production security/irreversible data changes or after 2 unresolved Pool 1 passes (`sonnet` first, `opus` last resort).
3. **Gate 3 — Final Integration Check (Ship Gate)**
   - Re-run core verification on final HEAD. If review fixes change behavior, cap at 1 fix round + 1 fresh re-review.

## Step 7. Closing Checklist & Final Report
Before writing the final reply, verify:
1. Every `C1..Cn` has observed execution evidence for `PASS` (explicitly label anything unverified).
2. If this run had a `CAPABILITY` escalation, `QUOTA` failover, repeated `BLOCKED`, or reroute, append 1 line to `outcomes.md` (prune retired/oldest rows if over 40).
3. If the same `SPEC` gap or mistake recurs 2+ times, append a 1-line improvement suggestion at the end of the reply without editing rules unasked.

Include in the final report: execution strategy (provider, model, options rationale), verbatim `link` for every child thread, changed files, direct main-agent verification results, and any failures, failovers, or unverified limits.
