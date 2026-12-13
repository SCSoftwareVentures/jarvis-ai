import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rehearseRecovery } from "../scripts/recovery-contract.mjs";
const contract="CREATE TABLE requests(id INTEGER PRIMARY KEY,charged INTEGER NOT NULL CHECK(charged>=0)) STRICT; CREATE TRIGGER immutable_charge BEFORE UPDATE OF charged ON requests BEGIN SELECT RAISE(ABORT,'immutable settlement'); END;";
const migration="CREATE TABLE v2_receipt(id INTEGER PRIMARY KEY);";
function fixture(t,sql=contract){const dir=mkdtempSync(join(tmpdir(),"jarvis-test-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,"source.sqlite");const db=new DatabaseSync(path);db.exec(sql+" INSERT INTO requests VALUES(1,300);");db.close();return path;}
test("committed migration and restore preserve original snapshot bytes",t=>{const path=fixture(t);const before=readFileSync(path);const report=rehearseRecovery(path,contract,[migration]);assert.equal(report.restoreDigestVerified,true);assert.equal(report.productionQualified,false);assert.deepEqual(readFileSync(path),before);});
test("rejects a missing accounting trigger",t=>{const path=fixture(t,contract.split("CREATE TRIGGER")[0]);assert.throws(()=>rehearseRecovery(path,contract,[migration]),/production_schema_contract_mismatch/);});
test("rejects incompatible constraints",t=>{const path=fixture(t,contract.replace("charged>=0","charged>=-1"));assert.throws(()=>rehearseRecovery(path,contract,[migration]),/production_schema_contract_mismatch/);});
test("rejects outstanding SQLite sidecars",t=>{const path=fixture(t);writeFileSync(path+"-wal","");assert.throws(()=>rehearseRecovery(path,contract,[migration]),/requires_closed_standalone_snapshot/);});
test("failed migrations do not alter the source",t=>{const path=fixture(t);const before=readFileSync(path);assert.throws(()=>rehearseRecovery(path,contract,[migration,"SELECT * FROM nonexistent"]));assert.deepEqual(readFileSync(path),before);});
