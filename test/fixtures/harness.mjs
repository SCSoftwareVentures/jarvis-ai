import { localLedger } from "./local-ledger.mjs";
import { createWorker } from "../../src/worker.mjs";
import { readAssets } from "../../scripts/build.mjs";
import { query, execute } from "../../src/core.mjs";

const access = Object.freeze({aud:"synthetic-audience",getIdentity:async()=>({email:"owner@example.test"})});
export const origin = "https://jarvis.example.test";
export const fixtureContext = {access,waitUntil:()=>{}};
export const fixtureBindings = {
  JARVIS_ORIGIN:origin, JARVIS_OWNER_EMAIL:"owner@example.test", JARVIS_ACCESS_AUDIENCE:access.aud,
  JARVIS_AUTOMATION:"enabled",JARVIS_LOCAL_PREVIEW:"synthetic",
};

export async function harness(options = {}) {
  const db = localLedger(options.database);
  const env = {...fixtureBindings,...options.env,LEDGER:db};
  const worker = createWorker(options.assets ?? await readAssets(),
    options.transport ?? (()=>{ throw new Error("External network unavailable in the isolated fixture"); }));
  async function request(path,body,overrides = {}) {
    const method = overrides.method ?? (body===undefined?"GET":"POST");
    return worker.fetch(new Request(origin+path,{
      method,
      headers:method==="POST"?{"Origin":origin,"Content-Type":"application/json","X-Jarvis-Command":"1",...overrides.headers}:overrides.headers,
      ...(body===undefined?{}:{body:overrides.raw?body:JSON.stringify(body)}),
    }),env,overrides.ctx??fixtureContext);
  }
  return {db,env,worker,request,close:db.close};
}

export function llmResponse(model, text = "A reviewed recommendation with clear evidence limits.", usage = {}, finish = "stop") {
  return {model,usage:{prompt_tokens:140,completion_tokens:35,total_tokens:175,...usage},
    choices:[{finish_reason:finish,message:{role:"assistant",content:text}}]};
}

export const aiEnv = {
  JARVIS_AI_POLICY:"provider-hard-cap-verified",
  JARVIS_SHARED_AI_POLICY:"required-v1",
  // Existing local-ledger tests isolate provider admission; this is not a real broker.
  SHARED_AI_BROKER:{fetch:async()=>new Response(null,{status:204})},
  AI:{run:async(model)=>llmResponse(model)},
};

export const newChat = (question,mode = "Auto",context = []) => ({id:crypto.randomUUID(),question,mode,context});

export async function seedRequest(db,{id = crypto.randomUUID(),state = "COMPLETE",day = "today",
  charged = 0,reserved = 300,age = 0} = {}) {
  await execute(query(db,`INSERT INTO requests(id,day,reserved,state,created,charged)
    VALUES(?,CASE WHEN ?='today' THEN date('now') ELSE ? END,?,?,unixepoch()-?,?)`,id,day,day,reserved,state,age,charged));
  return id;
}
