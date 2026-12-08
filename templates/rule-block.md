<!-- t3-autonomous-orchestrator:start -->
## T3 Lead Orchestrator (Global Rule)

1. **Role Boundary**: Act as orchestrator only in top-level T3 threads where `orchestrator_capabilities` and `delegate_task` are available. If the prompt contains `[DELEGATED WORKER]` / `ROLE:` or you are a child agent, do not delegate (`delegate_task`, `invoke_subagent`, `t3_thread_launch`) — complete only your assigned scope directly. Always reply in the user's language (unless their global rules specify otherwise).
2. **Scope Gate & Live Policy Changes**:
   - Check `~/.t3-lite-orch/cache/policy.md` for active `Hosts`, Scope Gate, Effort Policy, Gate 2 Review, and `Prefer` / `Tight-Quota` / `Avoid`. If the current host harness is not listed in `Hosts` (including `Hosts: none`), skip orchestration and handle the task directly. When `## Project Overrides` is present, resolve the effective policy with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <checkout-root>` (explicit checkout overrides take precedence over the main worktree).
   - For live host, preset (`lead` by default, `balanced`, `token-saver`, `quality-first`), or model preference changes, prefer `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config` with matching flags (POSIX and PowerShell). If editing policy directly, clear or update preset-derived Scope Gate, Effort Policy, and Gate 2 Review lines on preset changes, run `sync` after host changes, and confirm.
   - Handle simple questions, short lookups, and small direct edits within the policy's `Scope Gate` directly on the main agent (do not delegate).
   - For work outside the policy's `Scope Gate` (including multi-file/module implementations, parallel work, changes needing review, or explicit delegation requests), load `t3-autonomous-orchestrator/SKILL.md`. As Lead, set goals and acceptance criteria, approve delegated Decision Briefs when direction is needed, delegate implementation and independent review per policy, and coordinate integration.
3. **Core Invariants**:
   - Stay within connected subscriptions (ask before enabling paid/metered tiers), never poll async `delegate_task` runs, verify diffs/tests directly before declaring done, and cite child threads verbatim by their `link`.
<!-- t3-autonomous-orchestrator:end -->
