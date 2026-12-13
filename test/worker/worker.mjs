import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "../../scripts/build.mjs";
import { legacySql, migrations } from "../fixtures/local-ledger.mjs";
import { fixtureBindings, newChat, origin } from "../fixtures/harness.mjs";

function statements(schema) {
  const db=new DatabaseSync(":memory:");
  const result=[];
  try {
    let remaining=schema.trim();
    while (remaining) {
      const sql=db.prepare(remaining).sourceSQL;
      db.exec(sql);
      result.push(sql);
      remaining=remaining.slice(sql.length).trimStart();
    }
    return result;
  } finally { db.close(); }
}

test("built module runs in workerd with D1 migrations, triggers, Access boundary and inference settlement",async t=>{
  await build();
  const root = new URL("../../dist/",import.meta.url);
  const wrapper = `import assets from "./assets.mjs";
import {createWorker} from "./src/worker.mjs";
const app=createWorker(assets,()=>{throw Error("The test Worker forbids outbound network.");});
export default {
  fetch(request,env,ctx) {
    const owner=request.headers.get("x-local-test-owner")==="synthetic";
    const fixtureAI={run(model){return {model,usage:{prompt_tokens:110,completion_tokens:25,total_tokens:135,neurons:4},
      choices:[{finish_reason:"stop",message:{role:"assistant",content:"Synthetic contract response."}}]};}};
    return app.fetch(request,{...env,AI:fixtureAI,JARVIS_SHARED_AI_POLICY:"required-v1",SHARED_AI_BROKER:{fetch:async request=>{
      if(request.redirect!=="manual"||request.method!=="POST"||request.url!=="https://shared-neurons.invalid/reserve/jarvis"||!await request.text())return new Response(null,{status:400});
      return new Response(null,{status:204});
    }}},{
      access:owner?{aud:env.JARVIS_ACCESS_AUDIENCE,getIdentity:async()=>({email:env.JARVIS_OWNER_EMAIL})}:undefined,
      waitUntil:ctx.waitUntil.bind(ctx)
    });
  }
};`;
  const moduleFiles = ["assets.mjs",...(await readdir(new URL("src/",root))).map(name=>"src/"+name)];
  const modules = [{type:"ESModule",path:fileURLToPath(new URL("local-test-worker.mjs",root)),contents:wrapper},...await Promise.all(
    moduleFiles.map(async path=>({type:"ESModule",path:fileURLToPath(new URL(path,root)),contents:await readFile(new URL(path,root),"utf8")})),
  )];
  const mf = new Miniflare(convertV4MiniflareOptions({
    host:"127.0.0.1",port:0,
    workers:[{name:"jarvis-fixture",modules,modulesRoot:fileURLToPath(root),
      compatibilityDate:"2026-12-01",
      bindings:{...fixtureBindings,JARVIS_AI_POLICY:"provider-hard-cap-verified"},
      d1Databases:{LEDGER:"jarvis-d1-fixture"}}],
  }));
  t.after(()=>mf.dispose());
  const db = await mf.getD1Database("LEDGER");
  const legacy=statements([legacySql,...migrations].join("\n"));
  for (const sql of legacy) {
    if (!sql.startsWith("PRAGMA")) await db.prepare(sql).run();
  }
  await db.prepare("INSERT INTO business_memory VALUES('old','decision','https://example.test','Prior evidence',1)").run();
  const denied=await mf.dispatchFetch(origin+"/api/overview");
  assert.equal(denied.status,401);
  const baseHeaders = {"x-local-test-owner":"synthetic"};
  const get = path=>mf.dispatchFetch(origin+path,{headers:baseHeaders});
  const post = (path,body)=>mf.dispatchFetch(origin+path,{method:"POST",headers:{
    ...baseHeaders,Origin:origin,"Content-Type":"application/json","X-Jarvis-Command":"1",
  },body:JSON.stringify(body)});
  const home=await get("/");
  assert.equal(home.status,200);
  assert.match(await home.text(),/Command centre/);
  assert.equal((await (await get("/api/business")).json()).memory[0].fact,"Prior evidence");
  const [a,b]=await Promise.all([post("/api/run",{kind:"health"}),post("/api/run",{kind:"health"})]);
  assert.ok([a.status,b.status].includes(200),JSON.stringify([a.status,b.status]));
  const receipts=await db.prepare("SELECT COUNT(*) AS n FROM v2_receipt WHERE state='complete'").first();
  assert.equal(receipts.n,1);
  const body=newChat("Draft a short private note");
  const result=await post("/api/chat",body);
  const admission=await db.prepare("SELECT state,charged,reason FROM v2_inference WHERE request_id=?").bind(body.id).first();
  assert.equal(result.status,200,JSON.stringify({response:await result.clone().text(),admission}));
  assert.equal(admission.state,"COMPLETE");
  assert.equal(admission.reason,"completed");
  assert.equal((await result.json()).kind,"advisory");
  const resources=await(await get("/api/resources")).json();
  assert.equal(resources.groups[0].measured,4);
  assert.equal(resources.groups[0].input,110);
  assert.equal((await post("/api/stop",{})).status,200);
  assert.equal((await post("/api/run",{kind:"draft"})).status,409);
});
