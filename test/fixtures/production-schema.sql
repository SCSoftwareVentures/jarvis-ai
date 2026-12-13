-- Read-only Cloudflare schema evidence, 2026-12-13. Application objects only.
-- No live records. Control row below is synthetic.
PRAGMA foreign_keys=ON;
CREATE TABLE autopilot_daily(day TEXT PRIMARY KEY NOT NULL CHECK(length(day)=10),request_id TEXT UNIQUE NOT NULL REFERENCES requests(id),topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 100),state TEXT NOT NULL CHECK(state IN('RUNNING','COMPLETE','REJECTED','UNCERTAIN')),charged INTEGER NOT NULL CHECK(charged BETWEEN 0 AND 300),created INTEGER NOT NULL,reason TEXT,brief TEXT,CHECK((state='COMPLETE')=(brief IS NOT NULL)),CHECK(brief IS NULL OR length(brief)<=4000),CHECK(state<>'RUNNING' OR (charged=300 AND reason IS NULL)),CHECK(state<>'UNCERTAIN' OR charged=300)) STRICT;
CREATE TABLE business_decision(hour TEXT PRIMARY KEY NOT NULL CHECK(length(hour)=17), kind TEXT NOT NULL CHECK(kind IN('paused','blocked','budget','launch','positioning','onboarding','evidence','market','rotation')), title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 150), reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 250), recorded INTEGER NOT NULL) STRICT;
CREATE TABLE business_memory (key TEXT PRIMARY KEY NOT NULL CHECK(length(key) BETWEEN 1 AND 100), kind TEXT NOT NULL CHECK(kind IN ('repository','market')), source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND 500), fact TEXT NOT NULL CHECK(length(fact) BETWEEN 1 AND 500), recorded INTEGER NOT NULL) STRICT;
CREATE TABLE business_queue (day TEXT PRIMARY KEY NOT NULL CHECK(length(day)=10), kind TEXT NOT NULL CHECK(kind IN ('launch','positioning','onboarding')), title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120)) STRICT;
CREATE TABLE business_receipt(id TEXT PRIMARY KEY NOT NULL CHECK(length(id) BETWEEN 1 AND 120),title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 150),detail TEXT NOT NULL CHECK(length(detail) BETWEEN 1 AND 2500),source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND 500),origin TEXT NOT NULL CHECK(origin IN('scheduled','operator')),created INTEGER NOT NULL) STRICT;
CREATE TABLE control (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN(0,1))) STRICT;
CREATE TABLE github_sync_claim(id TEXT PRIMARY KEY NOT NULL CHECK(length(id) BETWEEN 1 AND 100),created INTEGER NOT NULL) STRICT;
CREATE TABLE market_observation(name TEXT NOT NULL CHECK(name IN('Square','Fresha','Booksy')),day TEXT NOT NULL CHECK(length(day)=10),source TEXT NOT NULL CHECK(length(source) BETWEEN 1 AND 500),status INTEGER NOT NULL CHECK(status BETWEEN 0 AND 599),validator TEXT CHECK(validator IS NULL OR length(validator)<=512),changed INTEGER NOT NULL CHECK(changed IN(0,1)),checked INTEGER NOT NULL,PRIMARY KEY(name,day)) STRICT;
CREATE TABLE requests (id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36), day TEXT NOT NULL, reserved INTEGER NOT NULL CHECK(reserved=300), state TEXT NOT NULL CHECK(state IN('RUNNING','COMPLETE','REJECTED','UNCERTAIN')), created INTEGER NOT NULL, charged INTEGER NOT NULL DEFAULT 300 CHECK(charged BETWEEN 0 AND 300)) STRICT;
CREATE INDEX business_memory_kind_recorded ON business_memory(kind,recorded DESC);
CREATE INDEX business_receipt_title_created ON business_receipt(title,created DESC);
CREATE INDEX request_day ON requests(day);
CREATE UNIQUE INDEX single_pending ON requests((1)) WHERE state IN('RUNNING','UNCERTAIN');
CREATE TRIGGER autopilot_final BEFORE UPDATE ON autopilot_daily WHEN OLD.state<>'RUNNING' OR NEW.state='RUNNING' OR NEW.charged>OLD.charged BEGIN SELECT RAISE(ABORT,'immutable result'); END;
CREATE TRIGGER autopilot_identity BEFORE UPDATE OF day,request_id,topic,created ON autopilot_daily BEGIN SELECT RAISE(ABORT,'immutable identity'); END;
CREATE TRIGGER business_memory_immutable BEFORE UPDATE ON business_memory BEGIN SELECT RAISE(ABORT,'append-only evidence'); END;
CREATE TRIGGER business_receipt_immutable BEFORE UPDATE ON business_receipt BEGIN SELECT RAISE(ABORT,'immutable receipt'); END;
CREATE TRIGGER business_receipt_no_delete BEFORE DELETE ON business_receipt BEGIN SELECT RAISE(ABORT,'immutable receipt'); END;
CREATE TRIGGER immutable_accounting BEFORE UPDATE OF id,day,reserved,created ON requests BEGIN SELECT RAISE(ABORT,'immutable accounting'); END;
CREATE TRIGGER immutable_charge BEFORE UPDATE OF charged ON requests WHEN OLD.state <> 'RUNNING' OR NEW.state NOT IN('COMPLETE','REJECTED','UNCERTAIN') OR NEW.charged > OLD.charged OR (NEW.state='UNCERTAIN' AND NEW.charged<>300) BEGIN SELECT RAISE(ABORT,'immutable settlement'); END;
CREATE TRIGGER immutable_history BEFORE DELETE ON requests BEGIN SELECT RAISE(ABORT,'immutable history'); END;
INSERT INTO control VALUES(1,1);
