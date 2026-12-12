---
name: t3-autonomous-orchestrator
description: >-
  Use in top-level T3 Code threads with orchestrator_capabilities and
  delegate_task when delegation is requested or context isolation,
  independent parallel work, worktree separation, another model or provider,
  policy-gated review or recovery of interrupted work would help.
---

# T3 Lead Orchestrator

Own the goal, acceptance criteria, integration, and final result. Children complete their assigned scope directly. Apply the effective `~/.t3-lite-orch/cache/policy.md` including project overrides; work directly if the current host is excluded.

## Choose the work split

Keep a feedback loop in one context when each observation changes the next decision. Within host and project rules, delegate when requested or required, or on your own when parallel work, independent evidence, checkout isolation or another model justifies the handoff. Split by dependencies. Give each worker the goal, constraints, acceptance criteria and evidence to return. Leave the method open and invite contrary evidence. See [optional briefs](./references/brief-templates.md).

Use the [routing guide](./references/routing-guide.md) for every child, including native workers and replacements. Check `orchestrator_capabilities` for T3 delegation. Choose context and effort together even with a single eligible model. Carry forward the user's model, spending, data and approval limits. If the policy cannot be resolved, hold delegation.

## Protect existing work

Before delegating writes, check repository rules and `git status --porcelain --untracked-files=all`. Record the base commit, owned paths and pre-existing changes. Use disjoint ownership and T3 worktrees for independent parallel writes. Worktrees omit uncommitted prerequisites: work directly if shared edits cannot be isolated, or obtain permission to commit prerequisites first. In worktrees, commit only explicitly named owned files; leave pushing to the Lead. Preserve unrelated changes and ask before destructive actions.

## Continue interrupted work

When redoing work would be costly, leave a short [checkpoint](./references/brief-templates.md#checkpoint) in the current thread at a meaningful milestone. A hard stop can prevent a final update. Keep secrets and private context out of shared caches.

- **Worker interrupted, Lead running.** Identify the failure. Follow the host's completion instructions. Cancel any T3 delegate being replaced with `task_cancel` if still active. Confirm the old writer has stopped before another takes over. Check partial writes with Gate 1 in the original checkout against its recorded base and ownership. Preserve verified results and flag unchecked edits. Give an authorized successor only the remaining goal, constraints and necessary evidence. A fresh worktree omits uncommitted edits. If no permitted route remains, report the blocker and checkpoint.
- **Lead interrupted.** Only the host or user can restart or resume it. On authorized resumption, recover the goal and constraints from the thread, check current policy, outstanding tasks and actual checkout state against the checkpoint. Recheck stale evidence and continue from the last confirmed result. Honor cancellations and pending approvals.

## Verify the result

The full candidate includes changes since the base commit, staged and unstaged edits, and relevant untracked files. Distinguish pre-existing work even when HEAD equals the base.

- **Gate 1.** For delegated writes, run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv>` in the worker checkout. Use `--ignore <csv>` only for exact unrelated paths recorded as untracked before edits. If the CLI is unavailable, compare the full candidate with the owned paths. Resolve scope violations and inspect each changed test diff for weakened assertions, skipped or focused tests, and hardcoded bypasses.
- When integration changes the candidate, verify the combined diff against the integration base without the worker-specific `--owned` list. Run relevant tests on the final candidate. If fixes change the evidence, rerun affected checks only.
- **Gate 2.** Honor user and project requirements and the effective `Gate 2 Review` rule. Under the default `lead` policy, judge remaining risk from the diff and test coverage, not flags or retries alone. Missing stats do not mean low risk. For independent review, give a fresh read-only reviewer the full candidate, acceptance criteria and evidence. Resolve blockers and recheck affected behavior.

Fix local issues directly when feasible. Retry only when a changed approach, input or authorized route could change the outcome. Respect host retry rules and the ceiling of three delegated attempts per unit. Finish independent work and report any gap. Ask before substituting a different outcome.

Report results, meaningful limitations and child thread links. Mention any model substitution or unmet requirement.
