import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,readFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localLedger } from "./fixtures/local-ledger.mjs";
import { acknowledgeUncertain } from "../src/intelligence.mjs";
import { metering } from "../src/governor.mjs";
import { runQualification } from "../scripts/qualify-ledger.mjs";

const fixture=readFileSync(new URL("./fixtures/production-schema.sql",import.meta.url),"utf8");
const id="00000000-0000-4000-8000-000000000001";
const id2="00000000-0000-4000-8000-000000000002";
function setup(t){
  const dir=mkdtempSync(join(tmpdir(),"jarvis-production-schema-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,"fixture.sqlite");
  const db=new DatabaseSync(path);
  try {db.exec(fixture);} finally {db.close();}
  return path;
}
test("actual schema fixture admits additive migrations without modifying snapshot",t=>{
  const path=setup(t);
  const before=readFileSync(path);
  const result=runQualification(path);
  assert.equal(result.passed,true);assert.equal(result.migrations,4);
  assert.deepEqual(readFileSync(path),before);
});
test("production immutable charge permits state-only reconciliation at full reservation",async t=>{
  const path=setup(t);const ledger=localLedger({path});t.after(()=>ledger.close());
  const db=ledger.database;
  db.exec("UPDATE control SET enabled=0");
  db.prepare("INSERT INTO requests(id,day,reserved,state,created) VALUES(?,date('now'),300,'UNCERTAIN',0)").run(id);
  db.prepare("INSERT INTO v2_chat(id,digest,state,created,expires) VALUES(?,'fixture','failed',0,10000)").run(id);
  db.prepare("INSERT INTO v2_inference(request_id,chat_id,specialist,model,state,charged,created) VALUES(?,?,'Executive','fixture','UNCERTAIN',300,0)").run(id,id);
  assert.throws(()=>db.prepare("UPDATE requests SET charged=reserved,state='REJECTED' WHERE id=?").run(id),/immutable settlement/);
  const result=await acknowledgeUncertain(ledger,id,2000);
  assert.deepEqual(result,{id,charged:300});
  assert.equal(db.prepare("SELECT state FROM v2_inference WHERE request_id=?").get(id).state,"REJECTED");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM v2_audit").get().n,1);
  await assert.rejects(()=>acknowledgeUncertain(ledger,id,2000),/reconciliation_not_admitted/);
});
test("production default charge does not double count running reservations",async t=>{
  const path=setup(t);const ledger=localLedger({path});t.after(()=>ledger.close());
  const db=ledger.database;
  db.prepare("INSERT INTO requests(id,day,reserved,state,created) VALUES(?,date('now'),300,'COMPLETE',0)").run(id);
  db.prepare("INSERT INTO requests(id,day,reserved,state,created) VALUES(?,date('now'),300,'RUNNING',0)").run(id2);
  const m=await metering({LEDGER:ledger,JARVIS_AI_POLICY:"provider-hard-cap-verified",JARVIS_SHARED_AI_POLICY:"required-v1",SHARED_AI_BROKER:{fetch(){throw Error("not called");}},AI:{run(){throw Error("not called");}}});
  assert.equal(m.dailySettled,300);assert.equal(m.inflight,300);
  assert.equal(m.dailyCharged,600);assert.equal(m.monthlyCharged,600);
  assert.equal(m.localRemaining,5400);assert.equal(m.warning,"inference_in_progress");
});
