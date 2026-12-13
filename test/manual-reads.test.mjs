import test from "node:test";
import assert from "node:assert/strict";
import { ownerReadAllowed, runOne, scheduledCycle } from "../src/workflows.mjs";
import { createReaders } from "../src/integrations.mjs";
import { syncRepository } from "../src/knowledge.mjs";
import { first } from "../src/core.mjs";
import { harness, fixtureContext } from "./fixtures/harness.mjs";
import { mockGitHub } from "./fixtures/github.mjs";

test("owner read capability is opt-in, configured-provider-only, and not autonomous authority",()=>{
  const env={JARVIS_AUTOMATION:"disabled",JARVIS_MANUAL_READS:"enabled",JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture"};
  assert.equal(ownerReadAllowed(env,"repository"),true);
  for(const kind of ["draft","health","report","payment","deploy","__proto__","stripe","market","analytics","gmail","searchConsole","cloudflare",undefined]) assert.equal(ownerReadAllowed(env,kind),false);
  assert.equal(ownerReadAllowed({...env,JARVIS_MANUAL_READS:"disabled"},"repository"),false);
  assert.equal(ownerReadAllowed({...env,JARVIS_READS:"disabled"},"repository"),false);
  assert.equal(ownerReadAllowed({...env,GITHUB_READ_TOKEN:undefined},"repository"),false);
});

test("owner-only remote read uses genuine workflow admission without enabling scheduled work",async t=>{
  const github=mockGitHub();
  const h=await harness({env:{JARVIS_AUTOMATION:"disabled",JARVIS_MANUAL_READS:"enabled",JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture"},transport:github.transport});t.after(h.close);
  const readers=createReaders(h.env,github.transport);
  await assert.rejects(runOne(h.env,readers,{kind:"repository",origin:"scheduled"}),e=>e.code==="automation_not_enabled");
  assert.deepEqual(await scheduledCycle({cron:"15 * * * *",scheduledTime:Date.now()},h.env,readers),[]);
  assert.equal((await h.request("/api/sync",{}, {ctx:{}})).status,401);
  assert.equal((await h.request("/api/sync",{}, {headers:{Origin:"https://other.example.test"}})).status,403);
  for(const kind of ["draft","health","report","stripe","deploy"])assert.equal((await h.request("/api/run",{kind})).status,409);
  const response=await h.request("/api/sync",{});
  assert.equal(response.status,202,await response.clone().text());
  assert.equal((await response.json()).state,"queued");
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM requests")).n,0);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_task WHERE origin='scheduled'")).n,0);
  await h.request("/api/stop",{});
  assert.equal((await h.request("/api/sync",{})).status,409);
});

test("same-head partial curated index expands rather than treating the snapshot as complete",async t=>{
  const github=mockGitHub();
  const h=await harness({env:{JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture"}});t.after(h.close);
  const readers=createReaders(h.env,github.transport);
  await syncRepository(h.env,readers);
  await syncRepository(h.env,readers);
  const original=await first(h.db,"SELECT COUNT(*) AS n FROM v2_repo_current");
  assert.ok(original.n>1);
  h.db.database.exec("DELETE FROM v2_repo_current WHERE path<>'README.md'");
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_repo_current")).n,1);
  assert.equal((await syncRepository(h.env,readers)).more,true);
  await syncRepository(h.env,readers);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_repo_current")).n,original.n);
});

test("manual Cloudflare observation records deployment metadata only; no AI or scheduled work",async t=>{
  let calls=0;
  const env={JARVIS_AUTOMATION:"disabled",JARVIS_MANUAL_READS:"enabled",JARVIS_READS:"enabled",CLOUDFLARE_READ_TOKEN:"synthetic-fixture",CLOUDFLARE_ACCOUNT_ID:"a".repeat(32),CLOUDFLARE_WORKER_NAME:"fixture-worker"};
  const h=await harness({env,transport:async(url,options)=>{
    calls++;
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"manual");
    assert.equal(new URL(url).pathname,"/client/v4/accounts/"+"a".repeat(32)+"/workers/scripts/fixture-worker/deployments");
    return Response.json({success:true,result:{deployments:[{versions:[{version_id:"1451c577-17bb-4092-a1e5-64a2083cb4af",percentage:100}]}]}});
  }});t.after(h.close);
  assert.equal(ownerReadAllowed(h.env,"cloudflare"),true);
  const response=await h.request("/api/run",{kind:"cloudflare"});
  assert.equal(response.status,200,await response.clone().text());
  assert.equal((await response.json()).verified,true);
  assert.equal(calls,1);
  assert.equal((await first(h.db,"SELECT status FROM v2_integration WHERE provider='cloudflare'")).status,"verified");
  assert.equal(JSON.parse((await first(h.db,"SELECT value FROM v2_snapshot WHERE kind='cloudflare'")).value).versions[0].percentage,100);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM requests")).n,0);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_task WHERE origin='scheduled'")).n,0);
});
