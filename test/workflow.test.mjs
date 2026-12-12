import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { first, unix } from "../src/core.mjs";
import { createReaders } from "../src/integrations.mjs";
import { enqueueOwner, recoverWorkflow, runOne, scheduledCycle } from "../src/workflows.mjs";
import { harness } from "./fixtures/harness.mjs";

const latestTick = () => {
  const stamp = new Date();
  stamp.setUTCMinutes(15,0,0);
  if (stamp.getTime()>Date.now()) stamp.setUTCHours(stamp.getUTCHours()-1);
  return stamp;
};

test("scheduled trigger chooses eligible work, ignores duplicate slots and persists receipts across restart",async t=>{
  const temp = mkdtempSync(join(tmpdir(),"jarvis-workflow-"));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const path = join(temp,"ledger.sqlite");
  const h = await harness({database:{path}});
  const stamp = latestTick().getTime();
  const now = Math.floor(stamp/1000)+10;
  const trigger = {cron:"15 * * * *",scheduledTime:stamp};
  try {
    const reader = createReaders(h.env,()=>assert.fail("network access"));
    const [firstRun,secondRun] = await Promise.all([
      scheduledCycle(trigger,h.env,reader,now),scheduledCycle(trigger,h.env,reader,now),
    ]);
    assert.equal(firstRun.length+secondRun.length,1);
    assert.equal((firstRun[0]??secondRun[0]).kind,"health");
    assert.equal((firstRun[0]??secondRun[0]).state,"complete");
    assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_receipt")).n,3);
  } finally { h.close(); }
  const reopened = await harness({database:{path}});
  try {
    assert.equal((await first(reopened.db,"SELECT state FROM v2_task")).state,"complete");
    assert.equal((await first(reopened.db,"SELECT state FROM v2_receipt ORDER BY sequence DESC")).state,"complete");
  } finally { reopened.close(); }
});

test("does not admit invalid, wrong-minute or missed scheduled events",async t=>{
  const h = await harness();t.after(h.close);
  const now = unix();
  for (const event of [
    {cron:"* * * * *",scheduledTime:Date.now()},
    {cron:"15 * * * *",scheduledTime:Date.now()-3600000},
    {cron:"0 21 * * *",scheduledTime:NaN},
    {cron:"15 * * * *",scheduledTime:new Date().setUTCMinutes(16,0,0)},
  ]) assert.deepEqual(await scheduledCycle(event,h.env,{},now),[]);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_task")).n,0);
});

test("a blocked dependency cannot starve independent work",async t=>{
  const h = await harness();t.after(h.close);
  const now = unix();
  const prerequisite = await enqueueOwner(h.db,"stripe",now);
  const dependent = await enqueueOwner(h.db,"draft",now,prerequisite.id);
  await enqueueOwner(h.db,"health",now);
  assert.equal(await runOne(h.env,{}, {kind:"draft",now}),null);
  const failed = await runOne(h.env,createReaders(h.env),{kind:"stripe",now});
  assert.equal(failed.state,"blocked");
  await recoverWorkflow(h.db,now);
  assert.equal((await first(h.db,"SELECT state FROM v2_task WHERE id=?",dependent.id)).state,"blocked");
  assert.equal((await runOne(h.env,{}, {kind:"health",now})).state,"complete");
});

test("atomic claims allow a single worker, stale leases recover and retries stop",async t=>{
  const h = await harness();t.after(h.close);
  const now = unix();
  const task = await enqueueOwner(h.db,"health",now);
  const attempts = await Promise.all([runOne(h.env,{}, {kind:"health",now}),runOne(h.env,{}, {kind:"health",now})]);
  assert.equal(attempts.filter(Boolean).length,1);
  h.db.database.prepare(`UPDATE v2_task SET state='running',attempt=2,lease='synthetic',lease_until=?
    WHERE id=?`).run(now-1,task.id);
  await recoverWorkflow(h.db,now);
  assert.equal((await first(h.db,"SELECT state FROM v2_task WHERE id=?",task.id)).state,"queued");
  h.db.database.prepare("UPDATE v2_task SET state='running',attempt=3,lease='synthetic',lease_until=? WHERE id=?").run(now-1,task.id);
  await recoverWorkflow(h.db,now);
  assert.equal((await first(h.db,"SELECT state FROM v2_task WHERE id=?",task.id)).state,"failed");
});

test("health, reports and drafts remain available while AI credentials are absent",async t=>{
  const h = await harness();t.after(h.close);
  for (const kind of ["health","draft","report"]) {
    const response = await h.request("/api/run",{kind});
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
  }
  const work = await (await h.request("/api/work")).json();
  assert.equal(work.artifacts.length,2);
  assert.match(work.artifacts.find(item=>item.kind==="report").body,/Prepared a private business brief/);
  const draft = work.artifacts.find(item=>item.kind==="advisory");
  assert.equal((await h.request("/api/outcome",{taskId:draft.task_id,rating:1,evidence:"Owner assessment with documented measurement"})).status,200);
  assert.equal((await h.request("/api/outcome",{taskId:"missing",rating:1,evidence:"Out of scope"})).status,409);
});

test("debounced events are coalesced and each consumed once by a durable brief",async t=>{
  const h = await harness();t.after(h.close);
  const now = unix();
  const insert = h.db.database.prepare(`INSERT INTO v2_event(id,kind,priority,summary,source,recorded,available) VALUES(?,?,?,?,?,?,?)`);
  insert.run("e1","repository_changed",55,"An indexed release changed","https://example.test/source",now-40,now-30);
  insert.run("e2","repository_changed",65,"A newer indexed release changed","https://example.test/source2",now-20,now-10);
  insert.run("e3","competitor_changed",45,"A source requires later review","https://example.test/market",now,now+60);
  await enqueueOwner(h.db,"draft",now);
  let reasons = 0;
  const result = await runOne(h.env,{}, {kind:"draft",now,draftWithAi:async(_draft,_task,events)=>{
    reasons++;
    assert.deepEqual(events.map(event=>event.id),["e2"]);
  }});
  assert.equal(result.state,"complete");
  assert.equal(reasons,1);
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM v2_event WHERE resolved_by IS NOT NULL")).n,2);
  assert.match((await first(h.db,"SELECT body FROM v2_artifact")).body,/A newer indexed release/);
  assert.equal((await first(h.db,"SELECT resolved_by FROM v2_event WHERE id='e3'")).resolved_by,null);
});

test("rate-limited read records diagnostic data and independently completes health work",async t=>{
  const h = await harness({env:{JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture"},
    transport:async()=>new Response("sensitive provider body",{status:429,headers:{"Retry-After":"3600"}})});
  t.after(h.close);
  assert.equal((await h.request("/api/sync",{})).status,202);
  const result = await first(h.db,"SELECT status,code,retry_after FROM v2_integration WHERE provider='github'");
  assert.equal(result.code,"provider_rate_limited");
  assert.ok(result.retry_after>=unix()+3595);
  assert.equal((await h.request("/api/run",{kind:"health"})).status,200);
  const data=await(await h.request("/api/overview")).text();
  assert.ok(!data.includes("sensitive provider body"));
});

test("an approved legacy queue item is fulfilled by a V2 artifact without changing its original record",async t=>{
  const h=await harness();t.after(h.close);
  h.db.database.prepare("INSERT INTO business_queue(day,kind,title) VALUES(date('now'),'onboarding',?)").run("Prior onboarding brief");
  assert.equal((await h.request("/api/run",{kind:"draft"})).status,200);
  const work=await(await h.request("/api/work")).json();
  assert.equal(work.artifacts[0].title,"Prior onboarding brief");
  assert.equal((await first(h.db,"SELECT COUNT(*) AS n FROM business_queue")).n,1);
  const previous=await(await h.request("/api/business")).json();
  assert.equal(previous.tasks[0].state,"COMPLETE");
});
