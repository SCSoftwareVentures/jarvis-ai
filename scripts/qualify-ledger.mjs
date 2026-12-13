import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const fixture = new URL("../test/fixtures/legacy.sql",import.meta.url);
const productionFixture = new URL("../test/fixtures/production-schema.sql",import.meta.url);
const migrationDir = new URL("../migrations/",import.meta.url);
const quote = value => '"'+value.replaceAll('"','""')+'"';
const schema = db => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
const columns = (db,table) => db.prepare("PRAGMA table_info("+quote(table)+")").all();
const indexes = (db,table) => db.prepare("PRAGMA index_list("+quote(table)+")").all().map(index=>({
  unique:index.unique,partial:index.partial,columns:db.prepare("PRAGMA index_info("+quote(index.name)+")").all().map(col=>col.name),
}));
const foreignKeys = (db,table) => db.prepare("PRAGMA foreign_key_list("+quote(table)+")").all().map(({id,...key})=>key);
function fingerprint(db,table) {
  const names=columns(db,table).map(c=>quote(c.name));
  const stmt=db.prepare("SELECT * FROM "+quote(table)+" ORDER BY "+names.map(name=>name+" COLLATE BINARY").join(","));
  stmt.setReadBigInts(true);
  const hash=createHash("sha256");let count=0;
  for(const row of stmt.iterate()) {
    hash.update(JSON.stringify(Object.values(row),(_,v)=>typeof v==="bigint"?{integer:String(v)}:v instanceof Uint8Array?{blob:Buffer.from(v).toString("base64")}:typeof v==="number"&&!Number.isFinite(v)?{number:String(v)}:v)+"\n");count++;
  }
  return {count,digest:hash.digest("hex")};
}
function checkIntegrity(db) {
  if(db.prepare("PRAGMA integrity_check(1)").get().integrity_check!=="ok") throw Error("integrity_check_failed");
  if(db.prepare("PRAGMA foreign_key_check").get()) throw Error("foreign_key_check_failed");
}
export function qualifyLedger(db,baseline,migrations) {
  db.exec("PRAGMA foreign_keys=ON");
  checkIntegrity(db);
  const before=schema(db);
  if(before.some(item=>item.name.startsWith("v2_"))) throw Error("already_migrated_or_partial");
  const tables=schema(baseline).filter(item=>item.type==="table").map(item=>item.name);
  for(const name of tables) {
    const actual=columns(db,name);
    for(const expected of columns(baseline,name)) {
      const found=actual.find(col=>col.name===expected.name);
      if(!found||found.type.toUpperCase()!==expected.type.toUpperCase()||found.pk!==expected.pk||found.notnull<expected.notnull||(expected.dflt_value!==null&&found.dflt_value!==expected.dflt_value)) throw Error("legacy_column_mismatch:"+name+"."+expected.name);
    }
    const actualIndexes=indexes(db,name).map(index=>JSON.stringify(index));
    for(const index of indexes(baseline,name)) if(!actualIndexes.includes(JSON.stringify(index))) throw Error("legacy_index_mismatch:"+name);
    const actualKeys=foreignKeys(db,name).map(key=>JSON.stringify(key));
    for(const key of foreignKeys(baseline,name)) if(!actualKeys.includes(JSON.stringify(key))) throw Error("legacy_foreign_key_mismatch:"+name);
  }
  if(db.prepare("SELECT COUNT(*) AS n FROM control WHERE id=1 AND enabled IN(0,1)").get().n!==1) throw Error("invalid_control_row");
  if(db.prepare("SELECT 1 FROM requests WHERE state IN('RUNNING','UNCERTAIN') OR day>date('now') LIMIT 1").get()) throw Error("unsettled_or_future_request");
  const allTables=before.filter(item=>item.type==="table").map(item=>item.name);
  const prior=allTables.map(name=>fingerprint(db,name));
  db.exec("BEGIN IMMEDIATE");
  try {
    for(const migration of migrations) db.exec(migration);
    checkIntegrity(db);
    const after=schema(db);
    for(const item of before) {
      const match=after.find(row=>row.type===item.type&&row.name===item.name);
      if(JSON.stringify(match)!==JSON.stringify(item)) throw Error("legacy_schema_changed:"+item.name);
    }
    for(const [i,name] of allTables.entries()) if(JSON.stringify(fingerprint(db,name))!==JSON.stringify(prior[i])) throw Error("legacy_data_changed:"+name);
    db.exec("ROLLBACK");
  } catch(error) {if(db.isTransaction)db.exec("ROLLBACK");throw error;}
  return {passed:true,legacyTables:allTables.length,migrations:migrations.length,legacyRecords:prior.reduce((n,row)=>n+row.count,0),rolledBack:true};
}
export function runQualification(source) {
  const baseline=new DatabaseSync(":memory:");let db;let directory;
  try {
    baseline.exec(readFileSync(source?productionFixture:fixture,"utf8"));
    if(source) {
      const path=resolve(source);
      if(!statSync(path).isFile()||["-wal","-shm","-journal"].some(suffix=>existsSync(path+suffix))) throw Error("requires_closed_standalone_snapshot");
      directory=mkdtempSync(join(tmpdir(),"jarvis-ledger-"));
      const target=join(directory,"snapshot.sqlite");copyFileSync(path,target);db=new DatabaseSync(target);
    } else {db=new DatabaseSync(":memory:");db.exec(readFileSync(fixture,"utf8"));}
    const migrations=readdirSync(migrationDir).filter(name=>name.endsWith(".sql")).sort().map(name=>readFileSync(new URL(name,migrationDir),"utf8"));
    return {...qualifyLedger(db,baseline,migrations),scope:source?"offline_snapshot":"synthetic_fixture",productionQualified:false};
  } finally {db?.close();baseline.close();if(directory)rmSync(directory,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if(process.argv.length>3) {console.error("Usage: node scripts/qualify-ledger.mjs [closed-snapshot.sqlite]");process.exitCode=1;}
  else try {console.log(JSON.stringify(runQualification(process.argv[2]),null,2));}catch(error){console.error("Qualification failed: "+error.message);process.exitCode=1;}
}
