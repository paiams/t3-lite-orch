# Orchestrator Routing Policy

Edit this policy with `t3-lite-orch config` or in chat.

- Preset: balanced
- Scope Gate: Handle simple questions and edits to 1–2 files directly on main.
- Effort Policy: T0: low. T1: low–medium. T2: high–xhigh. Escalate effort before switching models.
- Gate 2 Review: Require review for security, auth, data risk, or multi-module changes.
- Hosts: antigravity
- Prefer: none
- Tight-Quota: none
- Avoid: none
