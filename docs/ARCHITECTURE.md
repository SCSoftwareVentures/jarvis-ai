# Architecture and defensive assessment

## Baseline and data boundary

The initial `jarvis-ai` checkout was `6abdee647ca4117084bea22a40cb10b22bfe3818`. Its three files implemented an earlier personal assistant, browser-local tasks and memory, and a separate Worker forwarding to OpenAI. The original files remain in Git history. The V2 tree removes those two inactive entry points to make the Cloudflare module Worker the sole build output.

The production export came from Cloudflare's Worker Script Content API. The deployment reported version `b0ea7db3-ea70-4cae-b608-f6986f441878` at 100% before and after the read. The exported `worker.mjs` had SHA-256 `36b002a0a7fc33daee2476140f6191652523d49f211249cdc87c61f062c9490c`. The deployed code already had owner-scoped Cloudflare Access, one D1 ledger, Workers AI, an inference admission ceiling, hourly and daily cron triggers, a PWA, private drafting, competitor HEAD metadata and GitHub branch/Actions metadata. Its Council pathway used one inference call. The export stays in private scratch space and contains original deployment configuration and dated private operating context.

V2 preserves the deployed host/owner/audience checks, the ledger binding name, the shared inference request IDs and state transitions, the emergency switch, previous read APIs, deployed PWA identity and scheduled operating windows. The V2 scheduler reads due legacy queue items and records their fulfillment in an additive mapping. It keeps prior facts, briefs, observations, audit receipts and the original queue rows. The separate shop application and both remote repositories received no changes.

## Components

| Component | Operational purpose | Sources and outputs |
| --- | --- | --- |
| Worker and command centre | Owner Access, bounded same-origin commands, history and one responsive PWA | Receipts, resource ledger, work, approvals, reports, knowledge |
| Executive workflow | Deterministic priority based on objective impact, urgency, effort and external-read cost, with one active task per kind | Twelve standing objectives, dependency gates, due work, verification, retry and lease receipts |
| Adapters | Fixed-scope reads with timeout, bounded responses, schema checks and provider health | GitHub, Cloudflare, Stripe, Gmail, Search Console, SaaS aggregates and four official competitor pages |
| Repository knowledge | Authenticate branch and commit, stage a bounded index, verify Git blob identities and publish atomically | Source symbols and routes, documentation, migrations, workflows, test definitions, branch inventory and exact-commit CI |
| Owner memory | Revisioned typed notes, same-key deduplication, explicit corrections, retention and lexical retrieval | Business facts, preferences, plans, conversations, work, outcomes, relationships, research, feedback and incidents |
| Evidence handling | Bind conclusions to source URLs, commit/day and freshness | Current source takes precedence in adviser instructions, stale records remain visible with status |
| Workflow artefacts | Prepare private acquisition, positioning, marketing, onboarding, product, retention and executive reports | Internal drafts, authorisation records, source excerpts and owner-attributed outcomes |
| Intelligence | Route concise tasks to 20B, reserve 120B for complexity, higher risk and independent review | Separate, bounded model invocations, role-specific prompt contracts, attributable stages |
| Governor | Atomic budget admission with a fixed shared ceiling, reservations, explicit uncertainty and conservative settlement | Estimated token-based neurons, provider-reported neurons where available, usage by model/specialist/workflow, avoided calls and limits |
| Recovery | Preserve execution history, recover stale leases and reconcile uncertain inference | Full-reservation acknowledgement, resume interlock, applied migration and rollback history |

Repository scope is limited to one configured branch's content and a first-page inventory of branch heads. Repo evidence uses a curated allowlist of files and bounded excerpts. A release document records what that document claims. Checked-in tests establish source presence. An Actions result is scoped to its commit and run. Deployment metadata belongs to the queried Worker. Commercial validation requires attributable outcomes.

The scheduler handles distinct UTC slots with durable uniqueness. It runs up to one external-read workflow and two local workflows per admitted scheduled event. Provider reads use explicit paths and bounded responses. Internal drafts consume coalesced evidence events after a 15-minute debounce. Routine drafts rotate only when a comparable recent brief is absent. Optional model review consumes newly observed events, up to three grouped signals per brief. A completed advisory artefact resolves those events. Unavailable inference still allows the deterministic brief and records any authorised call's actual outcome in the inference ledger.

GitHub loads the tree only for a new observed head. Each checkpoint ingests at most eight missing blobs in pairs. The previously published index remains available until the replacement is complete and is marked stale when its observed head differs. Actions permissions can fail independently of Contents permissions. Date and subject visibility are limited to the indexed paths and the receipts displayed in the command centre.

## Defensive assessment

| Boundary | Control and local evidence |
| --- | --- |
| Owner and session | Runtime-supplied `ctx.access` audience and identity gate every request, including assets. Header impersonation and wrong-owner fixtures receive 401/403. Cloudflare Access owns session duration and reauthentication. |
| Commands | Origin, same-site request metadata where present, custom header, exact content type, UTF-8 decoding, JSON shape and byte limits. Unsafe or unknown operations cannot be dispatched. |
| External data | Fixed provider origins and routes, scoped credential lookup, manual redirect handling and response validation. Public HTML contributes bounded excerpts. Source, model output and memory reach the browser through text nodes. |
| Model authority | Inference receives data and a narrowly scoped role prompt, without executable tools or credentials. Tool directives in responses are rejected. Action approvals are deterministic owner records. |
| Usage and replay | Shared D1 admission serialises inference. A crash or uncertain outcome holds the full reservation. A timed-out call may finish at the provider and cannot be assumed cancelled. Idempotent chat replay, task leases and receipt triggers guard retries. |
| Persistence | Namespaced additive migrations, foreign keys and transactional artefact and receipt settlement. Scoped retention removes expired owner notes, temporary cache and chat output without deleting prior operational receipts. |
| Privacy | No customer-mail bodies, raw billing records, screenshots or source objects are persisted by adapters. Owner notes carry their category and revision. Only relevant owner objectives/preferences enter model context by default. The service worker caches only CSS and an offline notice. |
| Isolation | JARVIS is a private single-owner system using its own ledger. No business tenant ID can select a SaaS tenant or access a SaaS database. The optional analytics adapter accepts an aggregate contract. |

Source secret scanning and minimisation are backstops. Production release qualification still requires the owner to verify scoped provider credentials, Cloudflare Access and session behaviour, deployed D1 compatibility, provider/account limits, and physical iPhone acceptance.
