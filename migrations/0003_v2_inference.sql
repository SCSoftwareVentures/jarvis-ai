CREATE TABLE v2_chat (
  id TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('running','complete','failed')),
  result TEXT CHECK(result IS NULL OR json_valid(result)),
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX v2_chat_retention ON v2_chat(expires);
CREATE TABLE v2_inference (
  request_id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES v2_chat(id) ON DELETE CASCADE,
  specialist TEXT NOT NULL,
  model TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('RUNNING','COMPLETE','REJECTED','UNCERTAIN')),
  charged INTEGER NOT NULL,
  elapsed INTEGER,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  reason TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX v2_inference_chat ON v2_inference(chat_id);
