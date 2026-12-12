import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { get_encoding } from "tiktoken";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { aiEnv, harness, llmResponse, newChat } from "../test/fixtures/harness.mjs";
import { localLedger } from "../test/fixtures/local-ledger.mjs";
import { mockGitHub } from "../test/fixtures/github.mjs";
import { createReaders } from "../src/integrations.mjs";
import { syncRepository } from "../src/knowledge.mjs";
import { digest } from "../src/core.mjs";
import { readAssets } from "./build.mjs";

const delay = Number(process.env.JARVIS_BENCH_STUB_MS ?? 20);
if (!Number.isFinite(delay) || delay<0 || delay>100) throw Error("Synthetic delay must be between 0 and 100 ms.");
const quote = [
  "What is the current CI status?","What can JARVIS do?",
  "Explain booking architecture","Explain booking migration scope","Describe booking test coverage",
  "Describe the planned pricing and billing workflow",
];
const repeated = Array.from({length:36},(_,i)=>newChat(quote[i%quote.length]));
const cold = [
  "Draft a short note asking Sam to review the brief",
  "Draft a short note asking the owner to review the schedule",
  "Draft a short note thanking a colleague for their review",
  "Summarize this sentence in six words: the meeting has been moved to next week",
  "Shorten the wording: the results are available after the team has reviewed the report",
  "Polish this sentence: this summary can be reviewed later this week",
].map(question=>newChat(question));
const highRisk = [
  newChat("Review the qualification evidence before a production deploy.","Council"),
  newChat("Review tenant isolation and billing controls before a production deploy.","Council"),
];

function percentiles(samples) {
  const sorted=samples.slice().sort((a,b)=>a-b);
  const at=p=>Number(sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*p)-1)].toFixed(3));
  return {samples:sorted.length,p50:at(0.5),p95:at(0.95),p99:at(0.99)};
}
async function measure(count,warm,call) {
  for (let i=0;i<warm;i++) {const response=await call(i);await response.arrayBuffer();}
  const times=[];
  for (let i=0;i<count;i++) {
    const start=performance.now();
    const response=await call(i);
    await response.arrayBuffer();
    if (response.status!==200) throw Error("Unexpected HTTP "+response.status);
    times.push(performance.now()-start);
  }
  return percentiles(times);
}
function fixtureAi(captured) {
  return { async run(model,payload) {
    const text="Private advisory. Check the relevant source and review any acceptance gaps before a release or external action.";
    captured.push({model,input:JSON.stringify(payload.messages),output:text,bound:payload.max_tokens});
    if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
    return llmResponse(model,text);
  }};
}
const tokenizer = get_encoding("o200k_base");
function tokenCount(capture) {
  return capture.map(stage=>[tokenizer.encode_ordinary(stage.input).length,tokenizer.encode_ordinary(stage.output).length]);
}
async function exercise(revision) {
  const workloads={};
  workloads.status=await measure(1200,80,()=>revision.request("/api/status"));
  workloads.legacyBusiness=await measure(1200,80,()=>revision.request("/api/business"));
  if (revision.v2) {
    workloads.overview=await measure(1200,80,()=>revision.request("/api/overview"));
    workloads.evidenceSearch=await measure(1200,80,()=>revision.request("/api/knowledge?q=booking"));
  }
  for (const [key,work] of Object.entries({repeated,cold,highRisk})) {
    const first=revision.captured.length;
    const times=[];
    const responseKinds={};
    for (const item of work) {
      const start=performance.now();
      const response=await revision.request("/api/chat",item);
      const body=await response.json();
      if (response.status!==200) throw Error(key+" HTTP "+response.status+" "+body.code);
      const kind=body.cached?"cached":body.kind??(body.ms===0?"deterministic":"charged");
      responseKinds[kind]=(responseKinds[kind]??0)+1;
      times.push(performance.now()-start);
    }
    const used=revision.captured.slice(first);
    const tokens=tokenCount(used);
    const sum=(values)=>values.reduce((total,value)=>total+value,0);
    workloads[key]={
      latencyMs:percentiles(times), wallMs:Number(sum(times).toFixed(3)), responseKinds,
      providerCalls:used.length, model20b:used.filter(item=>item.model==="@cf/openai/gpt-oss-20b").length,
      model120b:used.filter(item=>item.model==="@cf/openai/gpt-oss-120b").length,
      promptBytes:sum(used.map(item=>Buffer.byteLength(item.input))),
      promptTokens:tokens?sum(tokens.map(row=>row[0])):null,
      outputTokens:tokens?sum(tokens.map(row=>row[1])):null,
      estimatedTokenNeurons:tokens?Number(sum(tokens.map(([i,o],index)=>
        (used[index].model==="@cf/openai/gpt-oss-20b"?i*18182+o*27273:i*31818+o*68182)/1e6)).toFixed(3)):null,
    };
  }
  return workloads;
}

const v2Captured=[];
const fixture=mockGitHub();
const v2=await harness({env:{...aiEnv,JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture",AI:fixtureAi(v2Captured)}});
const output={ method:{statusSamples:1200, corpus:"Synthetic owner prompts, Git fixtures and provider replies",
  syntheticDelayMs:delay, tokeniser:"o200k_base ordinary text for serialized prompts and fixture replies; excludes provider framing and hidden reasoning"},
  v2:null, baseline:null, assetTransfer:{} };
try {
  const reader=createReaders(v2.env,fixture.transport);
  await syncRepository(v2.env,reader);
  await syncRepository(v2.env,reader);
  output.v2=await exercise({...v2,captured:v2Captured,v2:true});
  const assets=await readAssets();
  const v2UI=["/index.html","/app.js","/style.css"].map(path=>assets[path].body);
  output.assetTransfer.v2={
    coreBytes:v2UI.reduce((n,s)=>n+Buffer.byteLength(s),0),
    gzipBytes:v2UI.reduce((n,s)=>n+gzipSync(s).length,0),
  };
} finally {v2.close();}

const path=process.env.JARVIS_BASELINE_WORKER;
if (path) {
  const source=await readFile(path,"utf8");
  const identity=source.match(/const AUD="([^"]+)",OWNER="([^"]+)",ORIGIN="([^"]+)"/);
  if (!identity) throw Error("The production Worker export does not match the expected baseline.");
  output.method.baselineExportSha256=await digest(await readFile(path));
  const baseline=(await import(pathToFileURL(resolve(path)).href)).default;
  const ledger=localLedger({v2:false});
  const captured=[];
  const [aud,email,origin]=identity.slice(1);
  const env={LEDGER:ledger,AI:fixtureAi(captured)};
  const ctx={access:{aud,getIdentity:async()=>({email})},waitUntil:()=>{}};
  const request=(route,body)=>baseline.fetch(new Request(origin+route,body===undefined?{}:{
    method:"POST",headers:{Origin:origin,"Content-Type":"application/json","X-Jarvis-Command":"1"},body:JSON.stringify(body),
  }),env,ctx);
  try {
    output.baseline=await exercise({request,captured,v2:false});
    const ui=await Promise.all(["/","/app.js","/style.css"].map(async route=>(await request(route)).text()));
    output.assetTransfer.baseline={coreBytes:ui.reduce((n,s)=>n+Buffer.byteLength(s),0),gzipBytes:ui.reduce((n,s)=>n+gzipSync(s).length,0)};
  } finally {ledger.close();}
}
tokenizer.free();
console.log(JSON.stringify(output,null,2));
