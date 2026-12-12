# Integration and authority inventory

## Data providers

| Adapter | Data available | Runtime prerequisites | Qualification |
| --- | --- | --- | --- |
| GitHub | Selected branch head, first 50 branch refs, pinned Git objects, workflow run metadata | Existing `GITHUB_READ_TOKEN` scoped to BarbersRewards SaaS. Contents and Metadata read, plus Actions read for exact-commit CI. Optional `JARVIS_GITHUB_BRANCH` defaults to the RC8 development ref. | Secret binding confirmed by name. GitHub connector and authenticated Git checkout worked. Index ran offline against materialised Git objects. The new Cloudflare runtime connector has not run. |
| Cloudflare | Target Worker's deployment version metadata | `CLOUDFLARE_READ_TOKEN` with target Workers metadata read, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKER_NAME` | Separate Codex connection read deployed baseline metadata and model catalog. V2 adapter fixture passed. |
| Stripe | Current AUD MRR and ARR, paid-invoice accounts, distinct trial accounts | Restricted `STRIPE_READ_TOKEN`, subscriptions, prices and invoice read permissions. Live and test scopes are validated separately. | Fixture only. More than 50 subscriptions, unsupported pricing and mixed currency suppress commercial totals where coverage is incomplete. |
| Gmail | Total and unread count of one allowed label | `GMAIL_READ_ACCESS_TOKEN` with narrow Gmail read/metadata scope and `GMAIL_READ_LABEL_ID` | Fixture only. An expired or invalid OAuth token requires reauthorisation. Message bodies, recipients and sending are outside the adapter. |
| Search Console | Property access health | `SEARCH_CONSOLE_READ_ACCESS_TOKEN` with read-only Webmasters scope and exact `SEARCH_CONSOLE_PROPERTY` | Fixture only. Search performance data is outside the current adapter. |
| SaaS analytics | Aggregate commercial observations and cohort calculations | Owner-approved `BARBERSREWARDS_ANALYTICS_ORIGIN` and `BARBERSREWARDS_ANALYTICS_READ_TOKEN`. Implement the aggregate contract at `GET /api/jarvis/v1/aggregates`. | Fixture only. Existing SaaS branches were inspected read-only. No service or SaaS source was changed to add the endpoint. |
| Public research | Substantive price and capability excerpts with source day, locale caveat and change fingerprint | `JARVIS_READS=enabled`, approved URLs in the adapter | All four official pages fetched and parsed in the task environment. Timely provided FAQ/capability excerpts without a usable price. No V2 production observation ran. |
| Workers AI | Model results, per-call usage where supplied, local accounting | `AI`, a verified provider hard cap, and positive owner-configured allocations | Both GPT-OSS IDs observed in the account's model catalog. Runtime inference was exercised with synthetic responses. Account billing plan verification returned 403 requiring Billing Read. |
| CRM | No adapter configured | A specific business requirement and approved read scope | No CRM is required by the current workflows. |

Read status progresses from disconnected, disabled or unverified to verified after response validation. Authentication, authorisation, rate limits, response limits, redirects and timeouts have distinct outcomes. The latest good sample stays timestamped and its age can make it stale. No integration status is inferred from the presence of a binding.

The SaaS aggregate endpoint accepts a read-only bearer and returns `schemaVersion: 1`, `currency: "AUD"`, inclusive ISO `windowStart` and `windowEnd`, and optional aggregate integers `startingPaid`, `churned`, `trialsEligible`, `trialsConverted`, `newPaid`, `revenueCents`, `priorRevenueCents`, `operatingCostCents`, `acquisitionCostCents` and `variableCostCents`. Null and zero-denominator metrics are unavailable. The upstream owner must verify period, cohort and attribution definitions. Lifetime value is a steady-state estimate derived from revenue per starting paid account, contribution margin and the verified churn fraction.

## Authority matrix

| Operation | Decision maker and authority | Result |
| --- | --- | --- |
| Read authenticated views | Cloudflare Access owner and configured origin | Owner-only output |
| Schedule or dispatch named local jobs | Code allowlist, active control and automation configuration | Internal receipts and artefacts |
| Read an approved integration | Code allowlist, active control, enabled reads and encrypted binding | Provider observation only |
| Run a specialist | Code-selected role and model, owner policy, D1 admission | Advisory text and usage evidence |
| Preserve or correct memory | Owner command with validated ID and revision | Owner record and correction |
| Stop, acknowledge usage, resume | Owner command and state guards | Control audit entry |
| Record business outcome | Owner command against a complete task | Owner-attributed evidence changes bounded brief prioritisation |
| Request or decide external action | Owner approval record | Review decision for an independent authorised channel |
| Send, publish, advertise or charge | Separate explicit owner authorisation outside this build | No executor in V2 |
| Trigger hosted CI, merge, deploy, change provider plans or credentials | Separate explicit owner authorisation | No executor in V2 |
| Extend tools or grant access | Owner-controlled configuration and code review | Model outputs carry zero authority |

The initial growth scope is Australian independent shops. Outreach drafts and competitive comparisons are private review material. Before sending, the authorised operator must establish the applicable consent basis, accurate sender identification and a functioning unsubscribe process. Public source locality, provider price applicability and live product claims need separate confirmation.
