# RC11 shared neuron admission candidate

Base JARVIS V2.19 candidate: b428f52e0fe639135d673f25599507eb0d212558. Not deployed. Existing monthly, critical-reserve, one-in-flight and stop controls remain. Inference additionally requires JARVIS_SHARED_AI_POLICY=required-v1 and SHARED_AI_LEDGER. A permanent 300-neuron claim is consumed immediately before dispatch, and any denied claim prevents inference. Local settlement remains separate. Maximum 20 stages per UTC day, potentially less capacity than previous usage-based accounting. No fallback.

The shared ledger requires the RC10 ci/style-flux-neurons.sql and RC11 ci/rc11-shared-neurons.sql from BarbersRewards-SaaS; the exact shared client is identical. Both applications must use the same independently custodied dedicated database. No daily policy means deny. Three-minute UTC rollover lock. No refunds.

Account free plan, actual usage, coverage of legacy AI Workers, independent authority and provisioning remain unverified. This is cooperative shared D1 authority, not protection from privileged database writers or a rogue direct AI binding. No changes to deployed JARVIS or any account resource. Source syntax and policy checks passed; complete integration and native regression qualification remain outstanding. No CI started.
