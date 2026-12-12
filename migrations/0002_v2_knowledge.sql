CREATE TABLE v2_memory (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  content TEXT NOT NULL CHECK(length(content)<=2000),
  revision INTEGER NOT NULL DEFAULT 1,
  updated INTEGER NOT NULL,
  expires INTEGER,
  UNIQUE(kind,key)
);
CREATE INDEX v2_memory_recency ON v2_memory(updated DESC);
CREATE INDEX v2_memory_expiry ON v2_memory(expires) WHERE expires IS NOT NULL;

-- The published tree is switched atomically only when a bounded sync finishes.
-- Documents are keyed by path and Git blob SHA, so unchanged objects are reused.
CREATE TABLE v2_repo_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  branch TEXT,
  head TEXT,
  published INTEGER,
  observed_head TEXT,
  observed INTEGER,
  branches TEXT CHECK(branches IS NULL OR json_valid(branches)),
  ci TEXT CHECK(ci IS NULL OR json_valid(ci)),
  pending_head TEXT,
  pending_branch TEXT
);
INSERT INTO v2_repo_state(id) VALUES (1);

CREATE TABLE v2_repo_pending (
  path TEXT PRIMARY KEY,
  blob TEXT NOT NULL,
  kind TEXT NOT NULL
);
CREATE TABLE v2_repo_document (
  path TEXT NOT NULL,
  blob TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  skipped INTEGER NOT NULL DEFAULT 0 CHECK(skipped IN (0,1)),
  PRIMARY KEY(path,blob)
);
CREATE TABLE v2_repo_current (
  path TEXT PRIMARY KEY,
  blob TEXT NOT NULL,
  FOREIGN KEY(path,blob) REFERENCES v2_repo_document(path,blob)
);
CREATE TABLE v2_market (
  provider TEXT NOT NULL,
  day TEXT NOT NULL,
  url TEXT NOT NULL,
  digest TEXT NOT NULL,
  notes TEXT NOT NULL CHECK(json_valid(notes)),
  changed INTEGER NOT NULL CHECK(changed IN (0,1)),
  checked INTEGER NOT NULL,
  PRIMARY KEY(provider,day)
);
CREATE INDEX v2_market_history ON v2_market(provider,checked DESC);
