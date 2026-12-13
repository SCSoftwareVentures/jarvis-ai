import test from "node:test";
import assert from "node:assert/strict";
import { inputFor, selectModel } from "../src/intelligence.mjs";
import { responseProfile, mayEscalate, unsupportedCitations, groundingSummary } from "../src/response-policy.mjs";
import { aiEnv, harness, llmResponse, newChat } from "./fixtures/harness.mjs";
import { first } from "../src/core.mjs";

test("long and short advisory profiles preserve the hard reservation and small-model routing",()=>{
  const request="Create a comprehensive marketing strategy for BarbersRewards SaaS.";
  const plan=inputFor("Marketing",request,[],[],"Marketing");
  assert.equal(selectModel("Marketing",request,"Marketing"),"@cf/openai/gpt-oss-20b");
  assert.equal(plan.profile.tier,"extended");
  assert.equal(plan.payload.max_tokens,3200);
  assert.match(plan.payload.messages[0].content,/Never assert current product features/);
  for(const [mode,q,role] of [["Quick",request,"Marketing"],["Auto","Review the booking feature","Development"],["Council",request,"Independent review"],["Cybersecurity","Provide a comprehensive security review","Cybersecurity"]]) {
    const p=inputFor(mode,q,[],[],role);
    assert.ok(p.bound*p.rateIn+p.payload.max_tokens*p.rateOut<=298e6);
    assert.ok(p.payload.max_tokens>=420);
  }
  assert.equal(responseProfile("Quick",request,"Marketing").tier,"compact");
  assert.equal(mayEscalate(plan.profile,"Marketing",1,null,{partial:true,state:"REJECTED",reason:"truncated"},true),false);
});

test("comprehensive marketing output uses one measured call instead of automatic duplicate reasoning",async t=>{
  let calls=0;
  const h=await harness({env:{...aiEnv,AI:{run(model,payload){
    calls++;
    assert.equal(payload.max_tokens,3200);
    return llmResponse(model,"## Proposed campaign\n\nVerify offers before use.",{prompt_tokens:266,completion_tokens:3200,total_tokens:3466},"length");
  }}}});t.after(h.close);
  const response=await h.request("/api/chat",newChat("Create a comprehensive marketing strategy for BarbersRewards SaaS.","Marketing"));
  assert.equal(response.status,200);
  const answer=await response.json();
  assert.equal(answer.partial,true);
  assert.equal(answer.grounding.status,"proposal_only");
  assert.equal(answer.stages.length,1);
  assert.equal(calls,1);
  const ledger=await first(h.db,"SELECT COUNT(*) AS n, SUM(charged) AS charged FROM requests");
  assert.equal(ledger.n,1);
  assert.ok(ledger.charged>0&&ledger.charged<=300);
});

test("unknown citations are flagged; owner notes and stale sources do not verify commercial facts",async t=>{
  assert.deepEqual(unsupportedCitations("A [E1], [E9] and [E9]",["E1"]),["E9"]);
  const evidence=[{id:"E1",kind:"owner_preference",stale:false},{id:"E2",kind:"release_document",stale:true,url:"https://example.test"}];
  assert.equal(groundingSummary(evidence,new Set(["E1","E2"]),new Set()).status,"proposal_only");
  assert.equal(groundingSummary([{id:"E3",kind:"repository_source",stale:false,url:"https://example.test"}],new Set(["E3"]),new Set()).freshSources,1);
  const h=await harness({env:{...aiEnv,AI:{run:model=>llmResponse(model,"Unverified example [E9].")}}});t.after(h.close);
  const result=await (await h.request("/api/chat",newChat("Create a marketing campaign","Marketing"))).json();
  assert.deepEqual(result.grounding.unsupportedCitations,["E9"]);
  assert.equal(result.grounding.status,"proposal_only");
});
