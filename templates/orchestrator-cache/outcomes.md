# Outcome & Escalation Ledger (Bounded ≤ 40 rows)

- Signal-Only: Log 1 line only for `escalate`, `reroute`, `failover`, repeated `BLOCKED`, or user feedback (`note`). Never log secrets or internal URLs.
- Calibration (`minOwnOutcomes=3`): After 3 `CAPABILITY`/`reroute` entries in the same category, demote that model behind peer models for that category.
- Maintenance & Retro: Prune retired models then oldest rows if > 40 rows. If the same `SPEC` gap/mistake recurs 2–3 times, suggest a 1-line rule improvement at the end of the final report.

| Date | Cat | Initial (`prov/model/eff`) | Event | Failure | Final Pick | Out | Note (≤15w) |
|---|---|---|---|---|---|---|---|
