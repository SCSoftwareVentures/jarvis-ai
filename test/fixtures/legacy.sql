-- Synthetic, minimal compatibility fixture derived from statements in the
-- exported Worker. This is not a production schema or a migration.
PRAGMA foreign_keys = ON;

CREATE TABLE control (id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
INSERT INTO control VALUES(1,1);
CREATE TABLE requests (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, reserved INTEGER NOT NULL, state TEXT NOT NULL
    CHECK(state IN ('RUNNING','COMPLETE','REJECTED','UNCERTAIN')),
  created INTEGER NOT NULL, charged INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX requests_day ON requests(day);
CREATE INDEX requests_state ON requests(state);
CREATE TABLE autopilot_daily (
  day TEXT PRIMARY KEY, request_id TEXT UNIQUE REFERENCES requests(id), topic TEXT NOT NULL,
  state TEXT NOT NULL, charged INTEGER NOT NULL, reason TEXT, brief TEXT, created INTEGER NOT NULL
);
CREATE TABLE business_memory (key TEXT PRIMARY KEY, kind TEXT, source TEXT, fact TEXT, recorded INTEGER);
CREATE TABLE business_receipt (id TEXT PRIMARY KEY,title TEXT,detail TEXT,source TEXT,origin TEXT,created INTEGER);
CREATE TABLE business_queue (day TEXT, kind TEXT, title TEXT);
CREATE TABLE business_decision (hour TEXT PRIMARY KEY, kind TEXT, title TEXT, reason TEXT, recorded INTEGER);
CREATE TABLE market_observation (
  name TEXT, day TEXT, source TEXT, status INTEGER, validator TEXT, changed INTEGER, checked INTEGER,
  PRIMARY KEY(name,day)
);
CREATE TABLE github_sync_claim(id TEXT PRIMARY KEY, created INTEGER NOT NULL);
