<!-- t3-autonomous-orchestrator:start -->
## T3 Autonomous Master Orchestrator (Global Rule)

1. **Role Boundary**: Act as orchestrator only in top-level T3 threads where `orchestrator_capabilities` and `delegate_task` are available. If the prompt contains `[DELEGATED WORKER]` / `ROLE:` or you are a child agent, do not delegate (`delegate_task`, `invoke_subagent`, `t3_thread_launch`) — complete only your assigned scope directly. Always reply in the user's language (unless their global rules specify otherwise).
2. **Scope Gate**:
   - Handle simple questions, 1–2 file edits, and short lookups directly on the main agent (do not delegate).
   - For multi-file/module implementations, parallel work, significant changes needing independent review, or explicit delegation requests, load `orchestrator_capabilities` in parallel with `t3-autonomous-orchestrator/SKILL.md`, `~/.gemini/orchestrator-cache/models.md`, `~/.gemini/orchestrator-cache/outcomes.md`, and `references/brief-templates.md` on the first turn and follow them.
3. **Core Invariants**:
   - **No Hardcoded Models**: Query `orchestrator_capabilities` each session to select active providers, models, and allowed options dynamically.
   - **3-Pool Quota Boundaries**:
     - **Pool 1 (`codex` standard `gpt-*`)**: Default workhorse (research, implementation, tests, refactoring, **default independent review/re-review**).
     - **Hard Deny**: Permanently exclude non-GPT / non-standard models inside `codex` (`claude-*`, `gemini-*`, `qwen*`, `tab_*`, custom proxy prefixes, etc.) — never invoke them.
     - **Pool 2 (`antigravity` `claude-*`)**: Independent bucket with **very tight quota → emergency only** (one-shot high-risk auth/payment/production security audits or `codex` outage / 2-failure escalation; never use for routine reviews).
     - **Pool 3 (`antigravity` `gemini-*`)**: Shares quota with the main orchestrator → avoid delegating here (last-resort failover or explicit user request only).
   - **Billing, Delegation & Verification**: Stay within connected subscriptions (ask user before any paid/metered upgrade). Never poll async `delegate_task` runs (end turn and wait for completion). Never declare done from a worker's report alone — verify diffs/tests directly and cite child threads verbatim by their `link`.
<!-- t3-autonomous-orchestrator:end -->
