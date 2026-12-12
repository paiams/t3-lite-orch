---
name: t3-autonomous-orchestrator
description: >-
  Use in top-level T3 Code threads with orchestrator_capabilities and
  delegate_task when delegation is requested or context isolation,
  independent parallel work, worktree separation, another model or provider,
  or policy-gated review would help.
---

# T3 Lead Orchestrator

Own the goal, acceptance criteria, integration, and final result. Children complete their assigned scope directly. Apply the effective `~/.t3-lite-orch/cache/policy.md` including project overrides; work directly if the current host is excluded.

## Choose the work split

Work directly unless delegation is requested, required, or offers a concrete advantage such as independent context, parallelism, checkout isolation, or another model. Split by the context and dependencies each part needs, not fixed roles. Give workers the goal, relevant constraints, completion criteria, and evidence to return. Leave the method open and invite workers to flag assumptions contradicted by evidence. See [optional briefs](./references/brief-templates.md).

Before delegating, use the [routing guide](./references/routing-guide.md) to choose each child's reasoning effort, including native subagents. Explicitly set a different effort when the task warrants it. For T3 delegation, check `orchestrator_capabilities`. Honor model restrictions and spending limits. A sole or explicit model skips ranking, not effort selection.

## Protect existing work

Before delegating writes, check repository rules and `git status --porcelain --untracked-files=all`. Record the base commit, owned paths and pre-existing changes. Use disjoint ownership and T3 worktrees for independent parallel writes. Worktrees omit uncommitted prerequisites: work directly if shared edits cannot be isolated, or obtain permission to commit prerequisites first. In worktrees, commit only explicitly named owned files; leave pushing to the Lead. Preserve unrelated changes and ask before destructive actions.

## Verify the result

The full candidate includes changes since the base commit, staged and unstaged edits, and relevant untracked files. Distinguish pre-existing work even when HEAD equals the base.

- **Gate 1.** For delegated writes, run `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" verify --repo <root> --base <base> --owned <csv>` in the worker checkout. Use `--ignore <csv>` only for exact unrelated paths recorded as untracked before edits. If the CLI is unavailable, compare the full candidate with the owned paths. Resolve scope violations and inspect each changed test diff for weakened assertions, skipped or focused tests, and hardcoded bypasses.
- When integration changes the candidate, verify the combined diff against the integration base without the worker-specific `--owned` list. Run relevant tests on the final candidate. If fixes change the evidence, rerun affected checks only.
- **Gate 2.** Honor user and project requirements and the effective `Gate 2 Review` rule. Under the default `lead` policy, judge remaining risk from the diff and test coverage, not flags or retries alone. Missing stats do not mean low risk. For independent review, give a fresh read-only reviewer the full candidate, acceptance criteria and evidence. Resolve blockers and recheck affected behavior.

If a method fails, change approach within scope. Fix local issues directly or re-delegate with specific failure evidence and a changed approach (at most three delegated attempts per unit). Follow the T3 retry protocol. If a dependency blocks part of the goal, finish independent work and report the gap. Ask before substituting a different outcome.

Report results, meaningful limitations and child thread links. Mention any model substitution or unmet requirement.
