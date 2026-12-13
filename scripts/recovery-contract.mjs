import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const schema = db => db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE substr(name,1,7)<>'sqlite_' AND substr(name,1,4)<>'_cf_' ORDER BY type,name").all();
const canonical = db => JSON.stringify(schema(db).map(({type,name,tbl_name,sql})=>[type,name,tbl_name,sql?.trim().replace(/;$/,"")]));
export function assertSchemaContract(db, expected) {
  if (canonical(db)!==canonical(expected)) throw Error("production_schema_contract_mismatch");
}
function inspect(db) {
  if (db.prepare("PRAGMA integrity_check(1)").get().integrity_check!=="ok") throw Error("integrity_check_failed");
  if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("foreign_key_check_failed");
}
export function rehearseRecovery(source, expectedSql, migrations) {
  if (!Array.isArray(migrations)||!migrations.length) throw Error("missing_migrations");
  const path=resolve(source);
  if (!statSync(path).isFile()||["-wal","-shm","-journal"].some(suffix=>existsSync(path+suffix))) throw Error("requires_closed_standalone_snapshot");
  const initial=hash(path);
  const directory=mkdtempSync(join(tmpdir(),"jarvis-recovery-"));
  const backup=join(directory,"backup.sqlite"), candidate=join(directory,"candidate.sqlite");
  let db, expected;
  try {
    copyFileSync(path,backup);copyFileSync(backup,candidate);
    if(hash(backup)!==initial||hash(candidate)!==initial)throw Error("snapshot_copy_mismatch");
    expected=new DatabaseSync(":memory:");expected.exec(expectedSql);
    db=new DatabaseSync(candidate);db.exec("PRAGMA foreign_keys=ON");inspect(db);assertSchemaContract(db,expected);
    db.exec("BEGIN IMMEDIATE");
    try {for(const sql of migrations)db.exec(sql);inspect(db);db.exec("COMMIT");}
    catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
    db.close();db=undefined;
    if(hash(candidate)===initial)throw Error("migration_not_observed");
    for(const suffix of ["-wal","-shm","-journal"])if(existsSync(candidate+suffix))throw Error("candidate_not_closed");
    copyFileSync(backup,candidate);
    if(hash(candidate)!==initial)throw Error("restore_digest_mismatch");
    db=new DatabaseSync(candidate,{readOnly:true});inspect(db);assertSchemaContract(db,expected);
    if(hash(path)!==initial)throw Error("source_changed_during_rehearsal");
    return {passed:true,scope:"offline_sqlite_copy",migrations:migrations.length,schemaObjects:schema(expected).length,restoreDigestVerified:true,sourceUnchanged:true,productionQualified:false};
  } finally {db?.close();expected?.close();rmSync(directory,{recursive:true,force:true});}
}
