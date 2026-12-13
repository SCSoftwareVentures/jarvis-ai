import test from "node:test";
import assert from "node:assert/strict";
import { assessInference, compactContext, inputFor, planSpecialists, selectModel } from "../src/intelligence.mjs";
import { policy } from "../src/governor.mjs";
import { first } from "../src/core.mjs";
import { syncRepository } from "../src/knowledge.mjs";
import { createReaders } from "../src/integrations.mjs";
import { aiEnv, harness, llmResponse, newChat, seedRequest } from "./fixtures/harness.mjs";
import { mockGitHub } from "./fixtures/github.mjs";

const small = "@cf/openai/gpt-oss-20b";
const large = "@cf/openai/gpt-oss-120b";

test("adaptive routing selects a smaller model for routine requests and independent review for high-risk decisions",()=>{
  assert.deepEqual(planSpecialists("Auto","Draft a short owner message"),["Executive"]);
  assert.equal(selectModel("Auto","Draft a short owner message","Executive"),small);
  assert.equal(selectModel("Auto","Review the booking feature","Development"),small);
  assert.equal(selectModel("Auto","Review a production deploy","Release"),large);
  assert.deepEqual(planSpecialists("Auto","Review tenant isolation and security"),["Cybersecurity","Independent review"]);
  assert.deepEqual(planSpecialists("Council","Marketing campaign for onboarding"),["Onboarding","Marketing","Independent review"]);
  assert.deepEqual(planSpecialists("Council","Review marketing"),["Marketing","Independent review"]);
});

test("compaction keeps recent relevant findings within bounded history and drops repetitions",()=>{
  const context = [{question:"Booking plan",answer:"Early booking note"},{question:"Unrelated question",answer:"Unrelated answer"},
    {question:"Booking plan",answer:"Newest booking note\n\nA historical block that would not help"}];
  assert.deepEqual(compactContext(context,"Booking settings",2),[{topic:"Booking plan",priorFinding:"Newest booking note"}]);
  const plan = inputFor("Auto","Review the booking feature",context,[],"Development");
  assert.doesNotMatch(JSON.stringify(plan.payload),/Unrelated answer|historical block|Early booking note/);
  assert.ok(plan.payload.max_tokens<=640);
  assert.ok(plan.bound*plan.rateIn+plan.payload.max_tokens*plan.rateOut<=298e6);
});

test("provider usage is validated and separated from token estimates and uncertain reservations",()=>{
  const plan=inputFor("Auto","Draft a short note",[],[],"Executive");
  const result=assessInference(llmResponse(plan.model,"A plain text answer",{neurons:8.75}),plan);
  assert.equal(result.state,"COMPLETE");
  assert.equal(result.providerNeurons,8.75);
  assert.equal(result.charged,11);
  assert.equal(assessInference(llmResponse(plan.model,"A note",{total_tokens:1}),plan).state,"UNCERTAIN");
  const functionCall = llmResponse(plan.model);
  functionCall.choices[0].message.tool_calls=[{name:"deploy"}];
  assert.equal(assessInference(functionCall,plan).state,"REJECTED");
});

test("council executes scoped specialist calls and a distinct evidence review",async t=>{
  const calls = [];
  const h = await harness({env:{...aiEnv,AI:{run:(model,payload)=>{
    calls.push({model,payload});
    return llmResponse(model,"Advisory stage "+calls.length+" cites evidence limits.",{neurons:8});
  }}}});t.after(h.close);
  const body=newChat("Create a marketing campaign for shop onboarding","Council");
  const result=await h.request("/api/chat",body);
  assert.equal(result.status,200);
  const answer = await result.json();
  assert.equal(answer.reviewed,true);
  assert.deepEqual(answer.stages.map(stage=>stage.role),["Onboarding","Marketing","Independent review"]);
  assert.equal(calls.length,3);
  assert.notEqual(calls[0].payload.messages[0].content,calls[1].payload.messages[0].content);
  assert.equal(JSON.parse(calls[1].payload.messages[1].content).independent_findings.length,0);
  assert.equal(JSON.parse(calls[2].payload.messages[1].content).independent_findings.length,2);
  assert.equal(calls[2].model,large);
  const usage=await (await h.request("/api/resources")).json();
  assert.equal(usage.groups.reduce((sum,row)=>sum+row.measured,0),24);
  assert.equal(usage.groups.reduce((sum,row)=>sum+row.input,0),420);
});

test("controlled escalation occurs at most once after a smaller model reaches its output limit",async t=>{
  const calls=[];
  const h=await harness({env:{...aiEnv,AI:{run:(model)=>{
    calls.push(model);
    return llmResponse(model,model===small?"Partial draft":"Reviewed complete draft",{},model===small?"length":"stop");
  }}}});t.after(h.close);
  const ordinary=await (await h.request("/api/chat",newChat("Draft a short private customer onboarding message","Chat"))).json();
  assert.deepEqual(calls,[small,large]);
  assert.equal(ordinary.partial,false);
  assert.match(ordinary.answer,/complete draft/);
  calls.length=0;
  const quick=await (await h.request("/api/chat",newChat("Draft a short note","Quick"))).json();
  assert.deepEqual(calls,[small]);
  assert.equal(quick.partial,true);
});

test("single flight and replay checks prevent a provider call after interruption or concurrent retries",async t=>{
  let release;
  let started;
  const gotCall = new Promise(resolve=>{started=resolve;});
  const h = await harness({env:{...aiEnv,AI:{run:model=>{
    started();
    return new Promise(resolve=>{release=()=>resolve(llmResponse(model));});
  }}}});t.after(h.close);
  const body = newChat("Draft a short growth plan");
  const first = h.request("/api/chat",body);
  await gotCall;
  assert.equal((await h.request("/api/chat",body)).status,409);
  assert.equal((await h.request("/api/chat",newChat("Write another private note"))).status,409);
  release();
  assert.equal((await first).status,200);
  const replay = await (await h.request("/api/chat",body)).json();
  assert.equal(replay.cached,true);
  assert.equal((await h.request("/api/chat",{...body,question:"Different question"})).status,409);
  assert.equal(h.db.database.prepare("SELECT COUNT(*) AS n FROM requests").get().n,1);
});

test("allowance preserves 6000 local, 10000 provider, shared reserve, monthly cap and critical headroom",async t=>{
  const configured = policy({...aiEnv,JARVIS_AI_DAILY_ALLOCATION:"5000",JARVIS_AI_OTHER_DAILY_RESERVE:"6500"});
  assert.equal(configured.daily,3500);
  assert.equal(configured.providerDailyAllowance,10000);
  assert.equal(policy({...aiEnv,JARVIS_AI_DAILY_ALLOCATION:"10000"}).daily,0);
  const h=await harness({env:{...aiEnv,JARVIS_AI_MONTHLY_ALLOCATION:"1000",JARVIS_AI_CRITICAL_RESERVE:"350"}});
  t.after(h.close);
  await seedRequest(h.db,{charged:400});
  const blocked=await h.request("/api/chat",newChat("Draft a short work note"));
  assert.equal(blocked.status,429);
  const critical=await h.request("/api/chat",newChat("Review a security review","Cybersecurity"));
  assert.equal(critical.status,200);
  assert.equal((await critical.json()).stages.length,2);
  const resources=await (await h.request("/api/resources")).json();
  assert.equal(resources.warning,"critical_capacity_only");
  assert.equal(resources.providerAccountRemaining,null);
  assert.equal(resources.estimatedMonthlySpendUsd,0);
});

test("uncertain provider calls retain full reservation, never retry and leave non-AI operations functional",async t=>{
  let calls=0;
  const h=await harness({env:{...aiEnv,AI:{run:async()=>{calls++;throw Error("Synthetic delivery failure");}}}});
  t.after(h.close);
  const body=newChat("Draft a short note");
  const a=await h.request("/api/chat",body);
  assert.equal((await a.json()).code,"usage_uncertain_locked");
  assert.equal((await h.request("/api/chat",body)).status,409);
  assert.equal((await h.request("/api/chat",newChat("Draft a different short note"))).status,429);
  assert.equal(calls,1);
  assert.deepEqual(await first(h.db,"SELECT state,charged FROM requests"),{state:"UNCERTAIN",charged:300});
  assert.equal((await h.request("/api/run",{kind:"health"})).status,200);
});

test("evidence-keyed cache avoids inference, holds when budget is exhausted and invalidates with commit changes",async t=>{
  let calls=0;
  const github=mockGitHub();
  const h=await harness({env:{...aiEnv,JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture",AI:{
    run:model=>{calls++;return llmResponse(model);}
  }}});t.after(h.close);
  const reader=createReaders(h.env,github.transport);
  await syncRepository(h.env,reader);
  await syncRepository(h.env,reader);
  const question="Explain booking architecture";
  assert.equal((await h.request("/api/chat",newChat(question))).status,200);
  h.env.JARVIS_AI_MONTHLY_ALLOCATION="0";
  const cache=await (await h.request("/api/chat",newChat(question))).json();
  delete h.env.JARVIS_AI_MONTHLY_ALLOCATION;
  assert.equal(cache.cached,true);
  assert.equal(cache.stages.length,0);
  assert.equal(calls,1);
  github.update({...github.files,"docs/ARCHITECTURE.md":"# Booking architecture\nBooking code now follows a second verified path."});
  await syncRepository(h.env,reader);
  await syncRepository(h.env,reader);
  assert.equal((await h.request("/api/chat",newChat(question))).status,200);
  assert.equal(calls,2);
  const consumption=await (await h.request("/api/resources")).json();
  assert.equal(consumption.cache.find(row=>row.disposition==="cache").estimatedTokens,175);
});

test("metering exposes unresolved admissions across accounting periods and emergency stop",async t=>{
  const h=await harness({env:aiEnv});t.after(h.close);
  const oldDay=new Date(Date.now()-40*86400000).toISOString().slice(0,10);
  const id=await seedRequest(h.db,{state:"UNCERTAIN",day:oldDay,age:40*86400,charged:300});
  const read=async()=> (await h.request("/api/resources")).json();
  let meter=await read();
  assert.equal(meter.warning,"usage_uncertain_locked");
  assert.equal(meter.admission.pendingUncertain,1);
  assert.equal(meter.localRemaining,6000);
  h.db.database.prepare("UPDATE requests SET state='RUNNING' WHERE id=?").run(id);
  meter=await read();
  assert.equal(meter.warning,"inference_in_progress");
  assert.equal(meter.admission.pendingRunning,1);
  h.db.database.prepare("UPDATE requests SET state='COMPLETE',day=date('now','+1 day') WHERE id=?").run(id);
  assert.equal((await read()).warning,"ledger_date_unconfirmed");
  h.db.database.exec("DELETE FROM requests");
  for(let i=0;i<150;i++) await seedRequest(h.db);
  assert.equal((await read()).warning,"daily_request_limit");
  h.db.database.exec("UPDATE control SET enabled=0 WHERE id=1");
  assert.equal((await read()).warning,"inference_disabled");
});

test("operational budget answers never dispatch inference, including a stopped system",async t=>{
  const h=await harness({env:{...aiEnv,AI:{run:()=>assert.fail("deterministic budget reached provider")}}});t.after(h.close);
  const answer=await (await h.request("/api/chat",newChat("What is the inference budget?"))).json();
  assert.equal(answer.kind,"deterministic");
  assert.match(answer.answer,/6000 daily/);
  assert.match(answer.answer,/Account-wide provider consumption is unavailable/);
  await h.request("/api/stop",{});
  const stopped=await (await h.request("/api/chat",newChat("Can JARVIS reason right now?"))).json();
  assert.match(stopped.answer,/inference disabled/);
});
test("short high-risk questions retain the full specialist and evidence contract",()=>{
  const plan=inputFor("Auto","Draft a short note about expenditure",[],[{id:"E1",kind:"owner_preference",text:"Owner review required"}],"Executive");
  assert.equal(plan.model,large);
  assert.match(plan.payload.messages[0].content,/Separate repository evidence/);
  assert.deepEqual(plan.evidenceIds,["E1"]);
  assert.deepEqual(planSpecialists("Auto","Draft a short note about expenditure"),["Executive","Independent review"]);
});
