import test from "node:test";
import assert from "node:assert/strict";
import { ownerReadAllowed, runOne, scheduledCycle } from "../src/workflows.mjs";
import { createReaders } from "../src/integrations.mjs";
import { syncRepository } from "../src/knowledge.mjs";
import { first, unix } from "../src/core.mjs";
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
  const task=await first(h.db,"SELECT available,updated FROM v2_task WHERE kind='repository'");
  assert.equal(task.available,task.updated);
  const overview=await (await h.request("/api/overview")).json();
  assert.equal(overview.repository.pendingFiles,Object.keys(github.files).length);
  assert.equal(overview.repository.acquiredFiles,0);
  assert.equal((await h.request("/api/sync",{})).status,200);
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

test("public market research is an explicit owner-only capability; credentials are never sent",async t=>{
  const env={JARVIS_AUTOMATION:"disabled",JARVIS_MANUAL_READS:"enabled",JARVIS_READS:"enabled",JARVIS_MANUAL_MARKET:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture",CLOUDFLARE_READ_TOKEN:"synthetic-fixture"};
  const seen=[];
  const h=await harness({env,transport:async(url,options)=>{
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"manual");
    assert.equal(new Headers(options.headers).has("authorization"),false);
    seen.push(new URL(url).hostname);
    return new Response("<p>Online booking and appointment reminders are included.</p><p>Subscription pricing starts at $29 per month.</p>",{headers:{"content-type":"text/html"}});
  }});t.after(h.close);
  assert.equal(ownerReadAllowed({...h.env,JARVIS_MANUAL_MARKET:"disabled"},"market"),false);
  assert.equal(ownerReadAllowed(h.env,"market"),true);
  assert.equal((await h.request("/api/run",{kind:"market"},{ctx:{}})).status,401);
  const r=await h.request("/api/run",{kind:"market"});
  assert.equal(r.status,200,await r.clone().text());
  assert.equal((await r.json()).verified,true);
  assert.deepEqual(seen.sort(),["biz.booksy.com","squareup.com","www.fresha.com","www.gettimely.com"].sort());
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_market")).n,4);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM requests")).n,0);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_task WHERE origin='scheduled'")).n,0);
  const same=await h.request("/api/run",{kind:"market"});
  assert.equal(same.status,200);
  assert.equal(seen.length,4);
});

test("owner repository rate-limit backoff remains enforced",async t=>{
  const h=await harness({env:{JARVIS_AUTOMATION:"disabled",JARVIS_MANUAL_READS:"enabled",JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture"},transport:async()=>new Response(null,{status:429,headers:{"Retry-After":"3600"}})});t.after(h.close);
  assert.equal((await h.request("/api/sync",{})).status,202);
  const task=await first(h.db,"SELECT available,updated FROM v2_task WHERE kind='repository'");
  assert.ok(task.available>=task.updated+3600);
  assert.ok(task.available>unix());
});

test("financial and analytics admission requires explicit capability and product scope; live restricted Stripe only",()=>{
  const base={JARVIS_AUTOMATION:"disabled",JARVIS_MANUAL_READS:"enabled",JARVIS_READS:"enabled",JARVIS_MANUAL_FINANCE:"enabled",JARVIS_MANUAL_ANALYTICS:"enabled",STRIPE_READ_TOKEN:"rk_live_synthetic",BARBERSREWARDS_ANALYTICS_READ_TOKEN:"synthetic-fixture",BARBERSREWARDS_ANALYTICS_ORIGIN:"https://example.test"};
  assert.equal(ownerReadAllowed(base,"stripe"),false);
  assert.equal(ownerReadAllowed(base,"analytics"),false);
  const env={...base,JARVIS_STRIPE_SCOPE:"barbersrewards-saas-only",JARVIS_ANALYTICS_SCOPE:"barbersrewards-saas-only"};
  assert.equal(ownerReadAllowed(env,"stripe"),true);
  assert.equal(ownerReadAllowed(env,"analytics"),true);
  for(const key of ["rk_test_synthetic","sk_live_synthetic",undefined])assert.equal(ownerReadAllowed({...env,STRIPE_READ_TOKEN:key},"stripe"),false);
  assert.equal(ownerReadAllowed({...env,JARVIS_MANUAL_FINANCE:"disabled"},"stripe"),false);
  assert.equal(ownerReadAllowed({...env,JARVIS_MANUAL_ANALYTICS:"disabled"},"analytics"),false);
  assert.equal(ownerReadAllowed({...env,BARBERSREWARDS_ANALYTICS_ORIGIN:undefined},"analytics"),false);
  assert.equal(ownerReadAllowed({...env,JARVIS_READS:"disabled"},"stripe"),false);
  assert.equal(ownerReadAllowed({...env,JARVIS_READS:"disabled"},"analytics"),false);
  for(const kind of ["draft","payment","deploy","gmail","searchConsole"])assert.equal(ownerReadAllowed(env,kind),false);
});
