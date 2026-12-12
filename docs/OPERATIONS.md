# Migration, deployment and recovery

## Local qualification

Use the scripts in the root README. Normal tests use in-memory or temporary local SQLite. workerd starts only on loopback for its integration test. The headless browser tests use the synthetic local server, with no provider credentials or production routes. The preview can show real fixture operations and receipts and always identifies itself as local verification.

`npm run bench` measures local routes and multi-prompt workloads with a fixed synthetic inference delay. For the paired benchmark, privately export the approved baseline Worker module and set `JARVIS_BASELINE_WORKER` to its local path. Keep the export outside Git. To rerun the authorised-source rehearsal, pass a fully materialised read-only BarbersRewards checkout to `node scripts/rehearse-repository.mjs`. The HTTP envelope in that rehearsal is synthetic and the Git objects are local. Its JSON output contains identities and coverage, with no source text.

## Additive migration inventory

| File | Adds |
| --- | --- |
| `0001_v2_operations.sql` | Task state, immutable transition receipts, scheduler slots, integration status, artefacts, outcomes, approvals and audit controls |
| `0002_v2_knowledge.sql` | Revisioned owner memory, staged and published Git indexes, competitor excerpts |
| `0003_v2_inference.sql` | Replay state and per-call specialist/token settlement |
| `0004_v2_resource_governor.sql` | Measured and estimated neurons, event batching, bounded cache and legacy queue completion mapping |

The deployed D1 database is a required dependency. V2 uses its existing `control`, `requests`, `autopilot_daily`, `business_memory`, `business_receipt`, `business_queue`, `business_decision` and `market_observation` tables. `test/fixtures/legacy.sql` is a minimal synthetic compatibility contract derived from the exported JavaScript's SQL. Use it for local tests. Obtain the actual schema from an owner-approved backup or schema export and compare columns, constraints, indexes and historical records on a disposable clone before applying any migration. Use a dedicated Wrangler migration history table for the additive V2 files. The migrations are ordered and expect exactly-once application via a migration ledger.

Before cutover, capture the existing Worker version/deployment, routes, triggers, secret binding names and D1 time-travel bookmark or an authorised backup. Validate restore in an isolated environment. Ensure there are no pending inference reservations and stop the old writer under owner approval. A simultaneous rollout must not run old and new scheduled writers against the same ledger. Preserve the existing encrypted `GITHUB_READ_TOKEN` by keeping the binding on its Worker. Never re-create it from a value in source or copy it between systems.

## Staging preparation and approval gates

1. Inspect the signed-off commit and build output. Copy `wrangler.staging.example.jsonc` to a local ignored staging file. Set only the approved staging name, its independent D1 clone and its exact HTTPS host. Keep routes and schedules disabled while checking schema and bindings.
2. Configure the owner and audience through authorised runtime bindings `JARVIS_OWNER_EMAIL` and `JARVIS_ACCESS_AUDIENCE`. Verify the deployed Access application supplies runtime identity, and test rejection for another user, an incorrect audience and an unmatched host. Enable approved routes only after this passes.
3. Apply and verify the V2 migrations on the isolated clone after owner approval. Validate legacy reads and queued items, task persistence, stop/recovery and access. Exercise the PWA on a physical iPhone, including background resume, Safe Area, dictation permissions and installed launch.
4. Keep `JARVIS_AI_POLICY=disabled` until Billing Read or equivalent owner evidence confirms a hard provider cap for the target account. Review other workloads, use the narrower owner allocation, and verify token and neuron accounting against authoritative usage where available before enabling costly paths. No paid mode is implemented.
5. Enable `JARVIS_AUTOMATION` and `JARVIS_READS` independently against approved scope in staging. Confirm runtime GitHub access using the encrypted binding. Qualify signed-in finance observations only for authorised billing data. Enable the existing schedules `15 * * * *` and `0 21 * * *` only after schedule ownership is approved. Optional `JARVIS_DRAFT_INFERENCE=enabled` affects meaningful event briefs after the AI policy gate.
6. One owner-approved hosted CI run can then qualify the exact V2 commit. A hosted CI run, repository publication, merge, deployment and billing changes are held separately. Record the run ID, expected checks, commit, environment and deployment decision.

## Inference limits and recovery

The application ceiling is 6,000 accounted neurons daily. Cloudflare publishes a shared 10,000-neuron daily free allowance, resetting at 00:00 UTC. The effective limit is the smallest applicable ceiling after subtracting the configured allowance for other workloads. Default values are 6,000 for `JARVIS_AI_DAILY_ALLOCATION`, 4,000 for `JARVIS_AI_OTHER_DAILY_RESERVE`, 186,000 for `JARVIS_AI_MONTHLY_ALLOCATION` and 600 for `JARVIS_AI_CRITICAL_RESERVE`. Limits apply only with an attested provider hard cap and a valid AI binding. Missing or invalid policy fails closed.

Each dispatch reserves 300 neurons. The governor validates token use against the configured rate and records provider-reported neuron figures separately when supplied. A known outcome settles to the larger of the token estimate or provider figure, plus a small margin, within the reservation. Unknown usage keeps the full reservation. Per-day admission also caps accepted calls and avoids midnight rollover. Other workloads' actual usage and account-wide remaining capacity are unavailable to the Worker, so the dashboard displays both clamps and only calculates its own remaining capacity.

Emergency stop disables new automation, outbound reads and inference. A previously dispatched call or read can settle. A stale read workflow lease can be recovered after three minutes. Running inference older than 30 minutes can be marked uncertain, and the stopped owner can acknowledge the full reservation in Systems before resuming. Review the provider ledger where possible and keep the original amount charged. Uncertain calls are never replayed. A resumed task checks its idempotency key and existing checkpoints.

## Rollback

If the owner approves rollback, stop V2 scheduling, record the last V2 receipts, confirm the shared ledger control and inference state, and restore the recorded prior Worker deployment and schedule. Keep V2 tables and records. The prior Worker ignores the new namespaces and reads the same legacy records and shared accounting/control state. Avoid rollback that restores an older copy of the ledger while preserving a newer Worker, since it can lose completion and usage evidence. Use D1 point-in-time restore only for genuine data recovery under owner approval after comparing the recovery point and preserving intervening receipts where possible.
