import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { qualifyLedger, runQualification } from "../scripts/qualify-ledger.mjs";
const sql="CREATE TABLE control(id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL);INSERT INTO control VALUES(1,1);"
  +"CREATE TABLE requests(id TEXT PRIMARY KEY,day TEXT NOT NULL,state TEXT NOT NULL,charged INTEGER NOT NULL DEFAULT 0);"
  +"CREATE INDEX requests_day ON requests(day);CREATE TABLE extra(id INTEGER PRIMARY KEY,body BLOB);";
function pair(t){const baseline=new DatabaseSync(":memory:");const db=new DatabaseSync(":memory:");for(const item of [baseline,db])item.exec(sql);t.after(()=>{db.close();baseline.close()});return {db,baseline};}
const migration="CREATE TABLE v2_example(id INTEGER PRIMARY KEY);";
test("preserves legacy schema and records and rolls back rehearsal",t=>{const {db,baseline}=pair(t);db.exec("INSERT INTO extra VALUES(1,x'0102'); INSERT INTO requests VALUES('a',date('now'),'COMPLETE',2);");assert.deepEqual(qualifyLedger(db,baseline,[migration]),{passed:true,legacyTables:3,migrations:1,legacyRecords:3,rolledBack:true});assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='v2_example'").get(),undefined);});
test("rejects altered legacy schema or records and rolls back",t=>{const {db,baseline}=pair(t);assert.throws(()=>qualifyLedger(db,baseline,["UPDATE control SET enabled=0"]),/legacy_data_changed/);assert.equal(db.prepare("SELECT enabled FROM control").get().enabled,1);assert.throws(()=>qualifyLedger(db,baseline,["ALTER TABLE control ADD COLUMN other TEXT"]),/legacy_schema_changed/);});
test("rejects incompatible index, pending requests and partial migration",t=>{const {db,baseline}=pair(t);db.exec("DROP INDEX requests_day");assert.throws(()=>qualifyLedger(db,baseline,[migration]),/legacy_index_mismatch/);db.exec("CREATE INDEX requests_day ON requests(day); INSERT INTO requests VALUES('a',date('now'),'UNCERTAIN',0)");assert.throws(()=>qualifyLedger(db,baseline,[migration]),/unsettled_or_future_request/);db.exec("DELETE FROM requests; CREATE TABLE v2_example(id INTEGER)");assert.throws(()=>qualifyLedger(db,baseline,[migration]),/already_migrated_or_partial/);});
test("rehearses the actual checked-in migration sequence on the legacy fixture",()=>{const result=runQualification();assert.equal(result.passed,true);assert.equal(result.migrations,4);assert.equal(result.scope,"synthetic_fixture");assert.equal(result.productionQualified,false);});
