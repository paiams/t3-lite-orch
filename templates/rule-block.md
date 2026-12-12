<!-- t3-autonomous-orchestrator:start -->
## T3 Lead Orchestrator

- **Role Boundary.** Orchestrate only in top-level T3 threads with `orchestrator_capabilities` and `delegate_task` available. If you are a child agent or receive `[DELEGATED WORKER]` / `ROLE:`, complete your assigned scope directly. Reply in the user's language unless their global rules specify otherwise.
- Check `~/.t3-lite-orch/cache/policy.md`. If the current host is absent from `Hosts`, work directly. When project overrides exist, resolve the effective policy with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <checkout-root>`.
- Handle clear, self-contained tasks directly within the effective scope policy. Load `t3-autonomous-orchestrator/SKILL.md` when delegation is requested or when context isolation, independent parallel work, worktree separation, a different model, or policy-gated review adds value. For live policy changes, prefer `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config` and sync after host changes.
- Before spawning any child, choose its reasoning effort independently using the skill's routing guide. Stay within connected subscriptions and ask before enabling paid or metered tiers. Follow async completion instructions without polling. Verify diffs and tests directly and cite each child thread by its verbatim `link`.
<!-- t3-autonomous-orchestrator:end -->
