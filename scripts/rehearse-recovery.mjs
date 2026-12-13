import { readFileSync,readdirSync } from "node:fs";
import { rehearseRecovery } from "./recovery-contract.mjs";
try {
  if(process.argv.length!==3)throw Error("Usage: node scripts/rehearse-recovery.mjs <closed-authorised-snapshot.sqlite>");
  const contract=readFileSync(new URL("../test/fixtures/production-schema.sql",import.meta.url),"utf8");
  const folder=new URL("../migrations/",import.meta.url);
  const migrations=readdirSync(folder).filter(name=>name.endsWith(".sql")).sort().map(name=>readFileSync(new URL(name,folder),"utf8"));
  console.log(JSON.stringify(rehearseRecovery(process.argv[2],contract,migrations),null,2));
} catch(error) {console.error("Recovery rehearsal failed: "+error.message);process.exitCode=1;}
