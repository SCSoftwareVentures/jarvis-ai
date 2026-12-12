ALTER TABLE v2_inference ADD COLUMN provider_neurons REAL;
ALTER TABLE v2_inference ADD COLUMN workflow_id TEXT REFERENCES v2_task(id);
ALTER TABLE v2_inference ADD COLUMN estimated_neurons REAL;
CREATE INDEX v2_inference_created ON v2_inference(created);
CREATE INDEX v2_inference_state ON v2_inference(state);

CREATE TABLE v2_intelligence_cache (
  key TEXT PRIMARY KEY,
  answer TEXT NOT NULL CHECK(json_valid(answer)),
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX v2_intelligence_cache_expiry ON v2_intelligence_cache(expires);

CREATE TABLE v2_inference_decision (
  id TEXT PRIMARY KEY,
  disposition TEXT NOT NULL CHECK(disposition IN ('deterministic','cache','reasoning')),
  avoided INTEGER NOT NULL CHECK(avoided IN (0,1)),
  avoided_tokens INTEGER,
  avoided_accounted INTEGER,
  recorded INTEGER NOT NULL
);
CREATE INDEX v2_inference_decision_recent ON v2_inference_decision(recorded);

CREATE TABLE v2_event (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('repository_changed','competitor_changed','analytics_anomaly')),
  priority INTEGER NOT NULL CHECK(priority BETWEEN 0 AND 100),
  summary TEXT NOT NULL,
  source TEXT NOT NULL,
  recorded INTEGER NOT NULL,
  available INTEGER NOT NULL,
  resolved_by TEXT REFERENCES v2_task(id)
);
CREATE INDEX v2_event_pending ON v2_event(available,priority DESC) WHERE resolved_by IS NULL;

-- Approved advisory work queued by the deployed Worker stays in its original
-- table. This map records the V2 completion without changing legacy records.
CREATE TABLE v2_legacy_completion (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  task_id TEXT NOT NULL UNIQUE REFERENCES v2_task(id),
  PRIMARY KEY(day,kind)
);
