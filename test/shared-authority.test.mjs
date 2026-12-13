import test from "node:test";
import assert from "node:assert/strict";
import { policy } from "../src/governor.mjs";
import { aiEnv, harness, llmResponse, newChat } from "./fixtures/harness.mjs";
test("shared service capability is mandatory; direct database cannot substitute",()=>{
  const env={...aiEnv,SHARED_AI_BROKER:undefined,SHARED_AI_LEDGER:{prepare(){}}};
  assert.equal(policy(env).daily,0);
  assert.equal(policy(aiEnv).daily,6000);
});
test("shared reservation precedes actual JARVIS inference in the fixture",async t=>{
  const events=[];
  const h=await harness({env:{...aiEnv,SHARED_AI_BROKER:{async fetch(r){
    assert.equal(r.url,"https://shared-neurons.invalid/reserve/jarvis");
    assert.equal(r.method,"POST");assert.equal(r.redirect,"manual");events.push("claim:"+await r.text());
    return new Response(null,{status:204});
  }},AI:{run(model){events.push("inference");return llmResponse(model)}}}});t.after(h.close);
  const body=newChat("Draft a short private customer onboarding message","Quick");
  assert.equal((await h.request("/api/chat",body)).status,200);
  assert.deepEqual(events,["claim:"+body.id,"inference"]);
});
test("shared denial never calls provider or refunds an uncertain provider reservation",async t=>{
  let calls=0,claims=0;
  const h=await harness({env:{...aiEnv,SHARED_AI_BROKER:{async fetch(){claims++;return new Response(null,{status:409})}},AI:{run(model){calls++;return llmResponse(model)}}}});t.after(h.close);
  const body=newChat("Draft a short private customer onboarding message","Quick");
  const result=await h.request("/api/chat",body);
  assert.equal(result.status,502);assert.equal(calls,0);assert.equal(claims,1);
  const row=h.db.database.prepare("SELECT state,charged FROM requests WHERE id=?").get(body.id);
  assert.equal(row.state,"REJECTED");assert.equal(row.charged,0);
});

test("redirects and unexpected broker responses fail closed without inference or retry",async t=>{
  for(const status of [200,301,302,303,307,308,503]){
    let calls=0,claims=0;
    const h=await harness({env:{...aiEnv,SHARED_AI_BROKER:{async fetch(request){
      claims++;assert.equal(request.redirect,"manual");
      return new Response(null,{status,headers:status>=300&&status<400?{location:"https://redirect.invalid/"}:{}});
    }},AI:{run(model){calls++;return llmResponse(model)}}}});
    try{
      const body=newChat("Draft a short private customer onboarding message","Quick");
      const response=await h.request("/api/chat",body);
      assert.equal(response.status,502);
      assert.equal(claims,1);assert.equal(calls,0);
      const row=h.db.database.prepare("SELECT state,charged,reason FROM v2_inference WHERE request_id=?").get(body.id);
      assert.equal(row.state,"REJECTED");assert.equal(row.charged,0);
      assert.equal(row.reason,"shared_budget_unavailable_or_denied");
    }finally{h.close();}
  }
});
