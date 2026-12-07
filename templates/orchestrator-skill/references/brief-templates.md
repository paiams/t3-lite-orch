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
- Git scope: never run `git add -A`, `git add .`, or `git stash`. Leave pre-existing untracked local tool/IDE/MCP directories (e.g., `.serena/`, `.vscode/`, `.idea/`) untouched — do not delete, `.gitignore`, stage, or block on them. In `worktree`, stage and commit only owned files explicitly (`git add -- <owned-files>`, never push); in `shared`, edit only owned files.

ACCEPTANCE CRITERIA (Default-FAIL: PASS only with observed execution evidence)
- C1 [run]: <condition> — `<command>`
- C2: <scope/static condition — check owned/committed diff (e.g., `git diff --name-only <base>..HEAD` or `git status --porcelain -- <owned-files>`), never require empty raw `git status --porcelain` across unrelated untracked tool dirs>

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

## 5. Debug / Root-Cause Worker
Invoke `delegate_task` with `role: "implementation"` (when fixing within owned files) or `role: "research"` (when tracing read-only).

```text
[DELEGATED WORKER — DO NOT ORCHESTRATE OR SPAWN SUBAGENTS]
ROLE: debug | UNIT: <D1>

OBJECTIVE: <expected behavior and observed failure>
CONTEXT: Root <absolute path> | Base <sha> | Owned files <paths> | Reproduction input <input>
1. Reproduce the failure with the smallest input and record the command and output.
2. Trace the call and data flow to the first divergence from expected behavior.
3. Test one hypothesis at a time. Record its prediction and the observed result.
4. After two failed hypotheses, stop and return Status: BLOCKED with the missing evidence.
5. Once confirmed, fix within owned files and rerun the reproducer and relevant tests.
CONSTRAINTS: No test tampering or leftover processes. Return BLOCKED if the fix exceeds scope.

REPORT BACK
Status: DONE | BLOCKED
Reproducer and trace: <command, output, path:line of divergence>
Hypotheses: <prediction and observation for each>
Fix and verification: <files, commit if applicable, commands and results>
Blocking question: <question or none>
```
