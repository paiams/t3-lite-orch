# Optional Worker Briefs

T3 delegates and fresh-context native workers receive only the task text from the parent. Include relevant user constraints, decisions and references they need to finish and verify the work. Share only material the destination may receive.

## Implementation or test

```text
[DELEGATED WORKER]
ROLE: implementation (or test)

Goal: <outcome>
Context: <absolute root, base SHA, shared contracts and dependencies>
Owned paths: <files this worker can change>
Completion: <acceptance criteria, commands, and expected behavior>

Work within the owned paths. Record unrelated untracked paths before edits with
git ls-files --others --exclude-standard and leave them untouched.
Do not stash work, weaken or skip tests, hardcode bypasses, start subagents,
or add dependencies outside the brief. Clean up any processes you start.
In a worktree, stage by explicit path (git add -- <owned-files>) and commit
only owned files. Leave pushing to the Lead. In shared isolation, edit only
owned files.

Return status (DONE, PARTIAL, or BLOCKED), branch and commit if applicable,
changed files, pre-existing untracked paths, and evidence for each criterion
(command, exit code, and relevant output). Identify unverified items and
confirm process cleanup. If a contract conflicts or you need to exceed scope
or perform a destructive action, return Status: BLOCKED with a Blocking Question.
```

## Research

```text
[DELEGATED WORKER]
ROLE: research

Answer <question> using <absolute root, base, and relevant paths or sources>.
Work read-only and clean up any processes you start. Return the answer,
supporting path:line references or source links, and what remains unverified.
```

## Design

```text
[DELEGATED WORKER]
ROLE: design

Recommend a direction for <decision> using <absolute root, base, scope, and
requirements>. Work read-only and clean up any processes you start.
Return a Decision Brief with the recommendation, trade-offs, relevant
path:line evidence, and any decisions the Lead needs to make. If suggesting
parallel work, identify disjoint owned paths and dependencies.
```

## Independent review

```text
[DELEGATED WORKER]
ROLE: review

Review <absolute checkout root> against <goal and acceptance criteria>.
Include commits from <base SHA> through HEAD, staged and unstaged changes,
and relevant untracked files, even if HEAD equals the base.
Distinguish pre-existing changes: <paths and baseline, or none>.
Evidence: <verify output, changed test files, and test results>.
Work read-only and clean up any processes you start. Check for regressions,
scope violations, and weakened, skipped, or bypassed tests in the test diff.
Return reviewed scope, path:line findings tagged [BLOCKER] or [NIT], evidence
gaps, and Verdict: SHIP | FIX-FIRST. For a re-review, include the prior findings
and applied fixes in a fresh task.
```

## Checkpoint

For expensive work, a short thread update can also serve as a handoff. Reuse existing evidence and omit irrelevant fields.

```text
Goal and limits: <outcome, model/effort constraints, spending, data and approval boundaries>
State: <checkout, original base, owned paths, pre-existing work, partial edits and active tasks>
Verified: <command/result and artifact location or thread link>
Open: <failed worker IDs and cause, unchecked work, next question and what would change the decision>
```

## Debug

Invoke `delegate_task` with `role: "implementation"` for a fix or `role: "research"` for a read-only investigation.

```text
[DELEGATED WORKER]
ROLE: debug

Investigate <expected behavior and observed failure>.
Context: <absolute root, base, relevant inputs, and owned paths if fixing>
Confirm the root cause before patching. If fixing, follow the implementation
constraints and verify with the reproducer and relevant tests. Work read-only
when investigating without owned paths. Clean up any processes you start.
Report the reproduction command and result, where the behavior diverges,
and any fix and verification evidence. If you cannot establish the cause
with available evidence or need to exceed scope, return Status: BLOCKED
with a Blocking Question.
```
