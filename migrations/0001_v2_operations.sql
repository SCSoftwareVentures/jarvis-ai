-- Apply to a verified JARVIS LEDGER clone first. Existing Access, control, request,
-- autopilot and business tables belong to the deployed Worker and stay in place.
CREATE TABLE v2_task (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK(state IN ('queued','running','complete','blocked','failed')),
  priority INTEGER NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 0,
  steps INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL,
  dependency TEXT REFERENCES v2_task(id),
  lease TEXT,
  lease_until INTEGER,
  origin TEXT NOT NULL DEFAULT 'scheduled' CHECK(origin IN ('scheduled','owner')),
  execution_origin TEXT CHECK(execution_origin IN ('scheduled','owner')),
  reason TEXT,
  detail TEXT,
  source TEXT,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  CHECK((state='running' AND lease IS NOT NULL AND lease_until IS NOT NULL)
        OR (state<>'running' AND lease IS NULL AND lease_until IS NULL))
);
CREATE UNIQUE INDEX v2_task_single_runner ON v2_task((1)) WHERE state='running';
CREATE UNIQUE INDEX v2_task_active_kind ON v2_task(kind) WHERE state IN ('queued','running');
CREATE INDEX v2_task_queue ON v2_task(state, available, priority DESC);
CREATE INDEX v2_task_updated ON v2_task(updated DESC, id);

CREATE TABLE v2_receipt (
  sequence INTEGER PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES v2_task(id),
  state TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  step INTEGER NOT NULL,
  reason TEXT,
  detail TEXT,
  source TEXT,
  origin TEXT NOT NULL,
  recorded INTEGER NOT NULL
);
CREATE INDEX v2_receipt_recent ON v2_receipt(recorded DESC, sequence DESC);
CREATE TRIGGER v2_task_enqueued AFTER INSERT ON v2_task BEGIN
  INSERT INTO v2_receipt(task_id,state,attempt,step,reason,origin,recorded)
  VALUES(NEW.id,NEW.state,NEW.attempt,NEW.steps,'selected',NEW.origin,NEW.updated);
END;
CREATE TRIGGER v2_task_transition AFTER UPDATE OF state ON v2_task
WHEN OLD.state<>NEW.state BEGIN
  INSERT INTO v2_receipt(task_id,state,attempt,step,reason,detail,source,origin,recorded)
  VALUES(NEW.id,NEW.state,NEW.attempt,NEW.steps,NEW.reason,NEW.detail,NEW.source,COALESCE(NEW.execution_origin,NEW.origin),NEW.updated);
END;

CREATE TABLE v2_tick (
  slot TEXT PRIMARY KEY,
  created INTEGER NOT NULL
);
CREATE TABLE v2_integration (
  provider TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  code TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  checked INTEGER NOT NULL,
  last_verified INTEGER,
  retry_after INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE v2_snapshot (
  kind TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK(json_valid(value)),
  source TEXT NOT NULL,
  recorded INTEGER NOT NULL
);
CREATE TABLE v2_artifact (
  task_id TEXT PRIMARY KEY REFERENCES v2_task(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL CHECK(length(body)<=16000),
  sources TEXT NOT NULL CHECK(json_valid(sources)),
  recorded INTEGER NOT NULL
);
CREATE INDEX v2_artifact_recent ON v2_artifact(kind,recorded DESC);

CREATE TABLE v2_outcome (
  task_id TEXT PRIMARY KEY REFERENCES v2_task(id),
  rating INTEGER NOT NULL CHECK(rating IN (-1,0,1)),
  evidence TEXT NOT NULL,
  recorded INTEGER NOT NULL
);
CREATE TABLE v2_approval (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','denied')),
  created INTEGER NOT NULL,
  decided INTEGER
);
CREATE INDEX v2_approval_state ON v2_approval(state,created DESC);
CREATE TABLE v2_audit (
  sequence INTEGER PRIMARY KEY,
  action TEXT NOT NULL,
  reference TEXT,
  recorded INTEGER NOT NULL DEFAULT (unixepoch())
);
