import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync,readFileSync,readdirSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rehearseRecovery } from "../scripts/recovery-contract.mjs";
test("restore rehearsal uses authenticated production schema fixture and all V2 migrations",t=>{
  const dir=mkdtempSync(join(tmpdir(),"jarvis-production-recovery-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,"fixture.sqlite");
  const expected=readFileSync(new URL("./fixtures/production-schema.sql",import.meta.url),"utf8");
  const db=new DatabaseSync(path);
  try{db.exec(expected);}finally{db.close();}
  const folder=new URL("../migrations/",import.meta.url);
  const migrations=readdirSync(folder).filter(name=>name.endsWith(".sql")).sort().map(name=>readFileSync(new URL(name,folder),"utf8"));
  const report=rehearseRecovery(path,expected,migrations);
  assert.equal(report.migrations,4);assert.equal(report.schemaObjects,21);
  assert.equal(report.restoreDigestVerified,true);assert.equal(report.productionQualified,false);
});
