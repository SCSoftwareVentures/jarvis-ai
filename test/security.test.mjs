import test from "node:test";
import assert from "node:assert/strict";
import { harness, origin, fixtureContext, newChat, seedRequest } from "./fixtures/harness.mjs";
import { first } from "../src/core.mjs";

async function setup(t, options) { const h = await harness(options); t.after(h.close);return h; }

test("owner Access is required for assets, recovery and data; client-supplied identity headers have no authority",async t=>{
  const h = await setup(t);
  for (const path of ["/","/app.js","/api/overview","/api/recovery","/sw.js"]) {
    const response = await h.request(path,undefined,{ctx:{},headers:{"Cf-Access-Authenticated-User-Email":"owner@example.test"}});
    assert.equal(response.status,401);
  }
  assert.equal((await h.request("/",undefined,{ctx:{access:{...fixtureContext.access,aud:"other"}}})).status,401);
  assert.equal((await h.request("/",undefined,{ctx:{access:{...fixtureContext.access,getIdentity:async()=>({email:"wrong@example.test"})}}})).status,403);
  assert.equal((await h.worker.fetch(new Request("https://wrong.example.test"),h.env,fixtureContext)).status,403);
  const root = await h.request("/");
  assert.equal(root.status,200);
  assert.match(root.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  assert.equal(root.headers.get("cache-control"),"private, no-store");
  assert.equal((await h.request("/",undefined,{method:"HEAD"})).body,null);
});

test("owner commands reject cross-origin, missing header, content encoding, malformed JSON and large bodies",async t=>{
  const h = await setup(t);
  for (const headers of [{Origin:"https://wrong.example.test"},{"X-Jarvis-Command":""},{"Sec-Fetch-Site":"cross-site"},
    {"Content-Type":"text/plain"},{"Content-Encoding":"gzip"}]) {
    assert.equal((await h.request("/api/stop",{},{headers})).status,403);
  }
  assert.equal((await h.request("/api/stop","{",{raw:true})).status,400);
  assert.equal((await h.request("/api/stop",{body:"x".repeat(8200)})).status,413);
  assert.equal((await h.request("/api/stop?force=1",{})).status,405);
  assert.equal((await h.request("/api/stop",{unknown:true})).status,400);
  assert.equal((await first(h.db,"SELECT enabled FROM control")).enabled,1);
});

test("deterministic operations avoid AI even with a hostile, unused binding",async t=>{
  const h = await setup(t,{env:{AI:{run:()=>assert.fail("deterministic call reached AI")}}});
  const status = await h.request("/api/chat",newChat("What can JARVIS do?"));
  assert.equal(status.status,200);
  assert.equal((await status.json()).kind,"deterministic");
  const price = await h.request("/api/chat",newChat("What is BarbersRewards SaaS pricing?"));
  assert.match((await price.json()).answer,/unavailable/);
  assert.equal((await h.request("/api/chat",newChat("Draft a campaign for the business"))).status,409);
});

test("owner approvals record decisions without providing execution permission",async t=>{
  const h = await setup(t,{transport:()=>assert.fail("approval executed a provider request")});
  const id = crypto.randomUUID();
  const input = {id,kind:"outreach",summary:"Review a private outreach draft"};
  assert.equal((await h.request("/api/approvals",input)).status,201);
  assert.equal((await h.request("/api/approvals",input)).status,201);
  assert.equal((await h.request("/api/approvals/decision",{id,state:"approved"})).status,200);
  assert.equal((await h.request("/api/approvals/decision",{id,state:"denied"})).status,409);
  for (const kind of ["publish","send","payment","deploy","shell","__proto__"]) {
    assert.equal((await h.request("/api/run",{kind})).status,403);
  }
  assert.equal((await h.request("/api/payment",{})).status,404);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_approval")).n,1);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_audit")).n,1);
});

test("stop blocks new tasks and resume requires aged uncertain usage to be acknowledged at full reservation",async t=>{
  const h = await setup(t);
  const id = await seedRequest(h.db,{state:"RUNNING",age:1810});
  assert.equal((await h.request("/api/stop",{})).status,200);
  assert.equal((await h.request("/api/run",{kind:"health"})).status,409);
  assert.equal((await h.request("/api/resume",{})).status,409);
  assert.equal((await h.request("/api/reconcile",{id,confirmFullReservation:false})).status,400);
  const result = await h.request("/api/reconcile",{id,confirmFullReservation:true});
  assert.equal(result.status,200);
  assert.equal((await result.json()).charged,300);
  assert.equal((await h.request("/api/resume",{})).status,200);
  assert.equal((await first(h.db,"SELECT state FROM requests WHERE id=?",id)).state,"REJECTED");
});

test("authenticated application routes preserve previous history and PWA install identity",async t=>{
  const h = await setup(t);
  h.db.database.exec(`INSERT INTO business_memory VALUES('prior','decision','https://example.test/','Previous owner decision',1)`);
  const response = await h.request("/api/business");
  assert.equal(response.status,200);
  assert.equal((await response.json()).memory[0].fact,"Previous owner decision");
  const manifest = await (await h.request("/manifest.webmanifest")).json();
  assert.equal(manifest.id,"/");
  assert.equal(manifest.start_url,"/business");
  assert.equal(manifest.display,"standalone");
  assert.equal((await h.request("/business")).status,200);
  assert.equal((await h.request("/autopilot")).status,200);
  assert.equal((await h.request("/api/options",undefined,{headers:{Origin:origin}})).status,200);
});
