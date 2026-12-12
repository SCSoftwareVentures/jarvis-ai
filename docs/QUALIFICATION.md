# Consolidated V2 qualification

## Verified work

The exact JARVIS base was `6abdee647ca4117084bea22a40cb10b22bfe3818`. Cloudflare authorised a read-only export of the newer deployed Worker. The source and hosted configuration were compared separately. Final Cloudflare metadata still reported the same Worker version at 100% and the same existing GitHub secret binding by name. The sprint performed zero hosted CI runs, merges, production changes or billable inference calls.

- 33 Node tests covered model routing, resource exhaustion, independent stage requests, usage classification, duplicate requests, invalid inputs, memory revision conflicts, scope boundaries, Git blob checks, legacy records, workflow recovery, provider failures and commercial calculations.
- The built-module workerd test exercised D1 migrations, task and receipt triggers, parallel work admission, legacy readback, measured-neuron fixtures and the emergency control with a synthetic owner.
- Three scripted browser checks passed. Chromium and WebKit exercised the iPhone 14 viewport for navigation, work receipts, memory, chat, metering and emergency controls. Chromium also passed the desktop PWA offline-isolation check. Browser data was local.
- Wrangler 4.173.1 produced the local staging dry-run bundle at 188.20 KiB, 57.78 KiB gzip, with placeholder bindings and all operating gates disabled.
- npm advisory audit reported zero known advisories in the pinned verification dependencies at the time of the check. The Worker has no third-party runtime dependencies.
- The private SaaS checkout was authenticated through GitHub. The index rehearsal examined 464 tracked entries, selected 108 files and validated 103 fetched Git blobs against their Git object IDs. Twelve files were excluded after metadata or content checks. The pinned index published after 14 checkpoints. A repeated head used no additional blobs. The HTTP envelope was synthetic. [Source-index summary](evidence/source-index-summary.json)
- Four official competitor pages were fetched with bounded read-only requests and parsed locally into attributable excerpts. Timely exposed substantive FAQ content. Prices, currencies and regional applicability require review before external use.
- Cloudflare's authenticated model catalog returned both GPT-OSS models. Cloudflare's subscription endpoint returned 403 for the available scope. Runtime model comparison, account-wide metering and first call settlement remain pending. [20B model](https://developers.cloudflare.com/workers-ai/models/gpt-oss-20b/) · [120B model](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/) · [Pricing and limits](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [Supported APIs](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)

## Paired performance results

The comparison executed the exact exported Worker and the V2 Worker through their normal fetch handlers on the same machine with isolated SQLite data. The small fixed corpus varied repeated input, cold tasks and requests requiring independent review. Model responses were controlled fixtures with a 20 ms delay each. Token counts come from applying the `o200k_base` ordinary-text tokenizer to the actual serialized prompts and fixture output. Provider framing, hidden reasoning tokens, production network and actual provider latency were outside this measurement. Token-derived neuron estimates use the published model-specific rates and exclude reservation margins. [Full measurements](evidence/benchmark.json)

| Workload | Exported Worker | V2 |
| --- | --- | --- |
| Repeated advisory and fact requests, 36 inputs | 30 calls, all 120B | 4 calls, all 20B. 12 deterministic answers and 20 reusable responses |
| Repeated workload serialized input tokens | 13,158 | 1,569 |
| Repeated workload elapsed total | 616.903 ms | 103.572 ms |
| Repeated workload p50 / p95 / p99 | 20.429 / 21.165 / 22.065 ms | 0.460 / 21.683 / 25.803 ms |
| Cold simple workload, six inputs | 6 calls, 1,139 input tokens | 6 calls, 641 input tokens |
| High-risk Council, two inputs | 2 calls, both 120B | 5 calls, all 120B, with independent review stages |
| Status p50 / p95 / p99, 1,200 samples each | 0.019 / 0.055 / 0.116 ms | 0.034 / 0.111 / 0.235 ms |
| Legacy business read p50 / p95 / p99, 1,200 each | 0.065 / 0.105 / 0.193 ms | 0.070 / 0.141 / 0.259 ms |
| V2 overview p50 / p95 / p99, 1,200 samples | No equivalent route | 0.104 / 0.310 / 0.433 ms |
| V2 indexed evidence p50 / p95 / p99, 1,200 samples | No equivalent route | 0.078 / 0.169 / 0.240 ms |
| Initial HTML, CSS and script | 13,338 bytes raw / 5,615 gzip | 52,652 bytes raw / 15,700 gzip |

The repeated workload required 86.7% fewer model calls, 88.1% fewer input tokens and 83.2% less total elapsed time under the fixture. Cold requests consumed 43.7% fewer input tokens and took 3.8% more elapsed time. Independent review increased call count and elapsed time for the two high-risk requests. V2 transfers more initial UI bytes and the compatibility reads remain below one millisecond in the local harness. Actual Workers AI latency, browser performance on a physical iPhone, and comparative reasoning quality need live acceptance. The 1–3 second and 2–5 second provider latency goals are unverified.

## Acceptance evidence

| Requirement | Result |
| --- | --- |
| Autonomous task selection | Scheduled selection, debounce, dependencies, prioritisation, blocked-state isolation and slot deduplication exercised offline. |
| Persistent completion | SQLite reopen retained task and receipts. D1 trigger and concurrent claim passed in workerd. |
| Authenticated repository intelligence | Authenticated Git checkout and substantive local index verified. The production runtime secret remains bound. New live Worker HTTP sync is pending. |
| Evidence-based business recommendations | Pinned source, freshness, official public excerpts, financial qualifiers and attributable advisory briefs were verified. No sales or retention outcome has been observed in V2. |
| Effective specialists | Dedicated role requests and independent reviewer executed separately against fixtures. Live blinded response-quality comparison is pending. |
| Persistent memory | Typed notes, same-key conflict reporting, revisioned correction/removal, lexical search and expiry exercised offline. |
| Resource efficiency | Daily and monthly admission, critical reserve, usage classifications, bounded escalation and cache savings measured locally. Shared account actuals are unavailable. |
| Performance improvements | Repeated and cold workloads measured separately. Compatibility reads and high-risk review overhead are documented. |
| Authority enforcement | Synthetic Access and origin checks, fail-closed limits, allowlisted adapters, model-tool rejection and review-only approval decisions exercised. Production Access qualification is pending. |
| Integration reporting | Disabled, disconnected, unverified, stale, authenticated failure and fixture-verified statuses exercised. Optional external adapters await runtime bindings. |
| Operational recovery | Stale claim recovery, capped retries, full reservation reconciliation and emergency controls exercised. Production schema restore rehearsal requires the authorised ledger copy. |
| iPhone usability | Chromium and WebKit iPhone 14 emulation exercised with viewport, 44 px controls, install manifest, navigation and task workflows. Physical Safari and standalone acceptance are pending. |
| Expenditure | Zero billable provider calls in the sprint. Future inference is gated on a verified hard cap and valid owner policy. |
| Production governance | Existing observed deployment remained on the reviewed version. No branch push, official CI, merge, deployment, billing change or external messaging occurred. |
| Evidence integrity | Tool observations, local executions, synthetic provider tests, estimates and outstanding checks are identified individually. |

## Outstanding work in priority order

1. Obtain the owner-approved staging D1 schema/snapshot and compare the actual legacy constraints. Rehearse migrations, restore, Cloudflare Access/session behaviour and PWA use on a physical iPhone.
2. Verify the target account's Workers plan and its free hard cap, allocating room for other applications. Run a deliberately bounded authenticated GitHub/read-only staging verification and a model usage sample only under verified capacity. Compare concurrent usage against account telemetry.
3. Verify Stripe pricing definitions, pagination requirements, Search Console property access, optional provider credentials and the SaaS aggregate contract. Extend the optional read adapters where real operating data warrants it.
4. Qualify reasoning accuracy with an owner-reviewed rubric and independently verified source examples. Evaluate provider latency and streaming only where complete settlement, secure display and cancellation semantics can be verified.
5. Obtain explicit approval for one hosted CI qualification on the exact V2 commit and review its evidence. Releases, outreach, publishing and business spend remain separately authorised operations.
