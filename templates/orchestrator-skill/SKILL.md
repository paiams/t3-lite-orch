---
name: t3-autonomous-orchestrator
description: >-
  Use in top-level T3 Code threads with orchestrator_capabilities and
  delegate_task when delegation is requested or context isolation,
  independent parallel work, worktree separation, another model or provider,
  or policy-gated review would help.
---

# T3 Lead Orchestrator

Own the goal, acceptance criteria, decisions, integration, and final evidence. If you are a child agent or receive `[DELEGATED WORKER]` / `ROLE:`, complete the assigned scope yourself. Reply in the user's language unless their global rules specify otherwise.

## Decide whether to delegate

Apply the effective policy in `~/.t3-lite-orch/cache/policy.md`. If `Hosts` excludes the current harness, work directly. If project overrides exist, resolve them with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <checkout-root>`. For live changes, prefer `config` with the matching host, preset, or model preference flags. If editing directly, update or clear preset-derived Scope Gate, Effort Policy, and Gate 2 Review when changing presets. Run `sync` after host changes and confirm.

Direct work is a normal path for clear, self-contained tasks. Delegate when a fresh context, independent parallelism, an isolated checkout, or another model or provider offers a concrete benefit, or when policy or the user requires it. A read-only design or research worker can help resolve uncertain architecture or scope. Decide the direction and settle shared contracts before dependent work begins.

When preparing the first T3 delegation or answering a status or scorecard request, call `orchestrator_capabilities` and read `policy.md`, `models.md`, and `outcomes.md` from the shared cache. Use the [routing guide](./references/routing-guide.md) for model choice, cache updates, and preferred settings. Increase supported reasoning effort before adding prompt scaffolding or switching models for a capability gap. Ask before enabling paid or metered options to avoid unapproved charges.

Use native subagents for same-provider subtasks with inherited settings when supported. Use `delegate_task` for explicit model or option selection, cross-provider work, worktree isolation, background work, or independent review. Create top-level threads only on request.

## Delegate with clear boundaries

- Give workers the goal, base, relevant contracts, owned files, acceptance criteria, and evidence to return. Use the [brief examples](./references/brief-templates.md) as needed. Assign disjoint ownership to concurrent writers so edits can be verified and integrated independently.
- Before delegating writes, check `git status --porcelain --untracked-files=all` and the repo's commit rules. Record unrelated untracked paths and leave existing work untouched. Worktrees omit uncommitted edits. If a worker needs those edits, use sequential shared writes or get authorization to commit the prerequisite. Ask before destructive changes to protect existing work.
- Use shared isolation for read-only work and worktree isolation for independent parallel writes with committed prerequisites. Let T3 create worker checkouts. In shared isolation, workers edit only their owned files. In a worktree, workers stage and commit only owned files by explicit path and leave pushing to the Lead.
- For async runs, follow the returned `next`. Completion arrives through T3, so polling with `task_status` or timed waits adds duplicate calls. Record the executed model and evidence when the run finishes.

## Recover from failures

Debug from the observed failure and confirm its cause before changing code. Use a separate debug or research worker when context isolation or expertise helps. If blocked by ambiguity, conflicting contracts, or scope, resolve the blocking decision before retrying and involve the user when their decision is required.

Retry only with specific failure evidence and a changed approach, up to three attempts per unit to avoid repeating the same failure. Use a fresh `delegate_task` and `clientRequestId` for each retry or re-review. Send the failing command or observation, its likely cause, and the correction. Clarify an incomplete brief, raise effort for capability gaps, or use an eligible fallback for quota or outage. When verification infrastructure is missing, report the gap. After the limit, hold blocked units and their dependents while integrating independent passing work.

## Verify the candidate

- **Gate 1.** For delegated writes, run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv>` in the worker checkout. Use `--ignore <csv>` only for exact unrelated paths recorded as untracked before edits. If the CLI is unavailable, compare the committed diff, index, and working tree with the owned paths. Resolve scope violations and inspect each changed test diff for weakened assertions, skipped or focused tests, and hardcoded bypasses.
- When integration changes the candidate, verify the combined diff against the integration base without the worker-specific `--owned` list so `riskSignals` reflect the combined changes. Run relevant tests on the final candidate. If fixes change the evidence, rerun affected checks only.
- **Gate 2.** Follow the effective review policy. Under `lead`, request independent review for any `verify` `riskSignals`, a retry (`Attempt >= 2`), or a user request. Under `quality-first`, review every code change. Give a fresh read-only reviewer the candidate diff and verification evidence. Prefer a different model family when available and permitted. Fix blockers before declaring completion, re-review the affected changes in a fresh task, and reassess if blockers remain after two fix-and-review rounds.

Report which acceptance criteria the observed evidence supports, any unverified results, routing or failover decisions, and each child thread's verbatim `link`. Record material routing outcomes as described in the routing guide.
