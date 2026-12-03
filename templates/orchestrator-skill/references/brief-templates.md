# Self-Contained Brief Templates

Delegated workers do not see parent history. Pass only the essential context and guards using these compact templates.

## 1. Implementation / Test Worker
```text
[DELEGATED WORKER — DO NOT ORCHESTRATE OR SPAWN SUBAGENTS]
ROLE: implementation (or test) | UNIT: <U1>

OBJECTIVE: <1–2 sentence target outcome>

CONTEXT
- Root: <absolute path> | Isolation: <worktree|shared> | Base: <sha/branch>
- Contracts: <file paths and interface/IO contracts>
- Sibling units (do NOT edit): <paths or none>

FILES YOU OWN (do NOT edit outside this list)
- <path list>

CONSTRAINTS
- Do NOT spawn subagents, orchestrate, add unspecified dependencies, or leave background processes running.
- No test tampering: never delete existing tests, weaken assertions, add skip/xfail, or hardcode bypasses.
- Early BLOCKED: if specs are ambiguous, contracts conflict, changes exceed owned files, or destructive actions are needed, do NOT guess — return `Status: BLOCKED` + `Blocking Question` immediately.
- worktree: commit to current branch when done (never push) / shared: edit only owned files (never run `git add -A/.` or `stash`).

ACCEPTANCE CRITERIA (Default-FAIL: PASS only with observed execution evidence)
- C1 [run]: <condition> — `<command>`
- C2: <static/scope condition>

REPORT BACK (concise)
1. Status: DONE | BLOCKED | PARTIAL
2. Branch & Commit SHA (if applicable)
3. Files Changed: <paths or none>
4. Verification Evidence:
   - C1: PASS|FAIL — `<command>` → exit <code>, 1–2 key output lines
   - C2: PASS|FAIL — <evidence>
5. Background Processes: none
6. Blocking Question / Unverified: <1–2 line question or none>
```

## 2. Research Worker (Read-Only)
```text
[DELEGATED WORKER — DO NOT ORCHESTRATE OR SPAWN SUBAGENTS]
ROLE: research | UNIT: <R1>

OBJECTIVE: <1–2 sentence research question>
CONTEXT: Root `<absolute path>` | Scope `<dirs/files/symbols>`
CONSTRAINTS: Read-only (no file edits), no subagents, no guessing (`path:line` evidence required).

REPORT BACK (≤ 30 lines)
1. Summary Answer
2. Findings (with `path:line`)
3. Gaps / Could Not Verify
```

## 3. Independent Review (Gate 2 — fresh `delegate_task` required)
```text
[DELEGATED WORKER — DO NOT ORCHESTRATE OR SPAWN SUBAGENTS]
ROLE: review | UNIT: <REV-1>

OBJECTIVE: Report only real defects affecting behavior, security, or contracts with evidence (read-only; do NOT modify files).
CONTEXT
- Root: <absolute path> | Range: <base..head or file list>
- Goal & Criteria: <summary>
- Checks Already Run: <commands & results>
- Prior Round (for re-reviews): <previous findings & fixes>

CHECKLIST: (1) Missing requirements (2) Edge cases, regressions, concurrency (3) Security, permissions, data integrity (4) Test effectiveness & anti-tampering (deleted/weakened/skipped tests)
CONSTRAINTS: Read-only (no edits, commits, or pushes), no subagents, `file:line` evidence required.

REPORT BACK
1. Diff Scope Verified: `<range>` (<n> commits, <m> files)
2. Defects (`None` or `[High|Medium|Low] path:line — explanation/impact`)
3. Could Not Verify
4. Verdict: SHIP | FIX-FIRST
```

## 4. Retry Context Block (insert right after `CONTEXT` in a fresh `delegate_task`)
```text
RETRY CONTEXT (Attempt <2|3> of 3 — Fresh Context)
- Prev Failure: <BLOCKED | SPEC | ENV/QUOTA | CAPABILITY> | Prev Model: <provider>/<model> (<effort>)
- Failure Digest (≤ 3 lines, no raw log dumps): <root cause, failing command, error gist>
- DO NOT REPEAT: <1–2 lines describing the failed approach or forbidden path>
- Correction: <tightened spec, resolved blocking decision, or fix direction>
```
