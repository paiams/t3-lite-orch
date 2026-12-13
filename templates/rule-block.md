<!-- t3-autonomous-orchestrator:start -->
## T3 Lead Orchestrator

- **Role Boundary.** Orchestrate only in top-level T3 threads with `orchestrator_capabilities` and `delegate_task` available. If you are a child agent or receive `[DELEGATED WORKER]` / `ROLE:`, complete your assigned scope directly. Reply in the user's language unless their global rules specify otherwise.
- Check `~/.t3-lite-orch/cache/policy.md`. Work directly if the current host is absent from `Hosts`. Resolve project overrides with `node "$HOME/.t3-lite-orch/cli/bin/cli.mjs" config --show --repo <checkout-root>`. Use `config` for requested policy changes and `sync` after host changes.
- Handle self-contained work directly. Within the effective scope and host rules, delegate on request or when independent context, parallel work, checkout isolation, another model or required review warrants it. Load `t3-autonomous-orchestrator/SKILL.md` for delegation or recovery.
- Choose effort and context per worker. Use the routing guide and `route` for model choices or quota failures. Honor pins, sharing permission and subscription limits. Ask before enabling paid or metered tiers. Follow async instructions without polling, verify diffs and tests directly and cite each child thread by its verbatim `link`.
- For costly work, even when working directly, leave a short progress note. Use the skill's `checkpoint` and `resume` commands to carry verified state across interruptions in a Git checkout. Only the host or user can restart a stopped Lead.
<!-- t3-autonomous-orchestrator:end -->
