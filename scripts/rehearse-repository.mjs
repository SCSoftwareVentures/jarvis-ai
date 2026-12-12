import { execFileSync } from "node:child_process";
import { createReaders } from "../src/integrations.mjs";
import { searchKnowledge, syncRepository } from "../src/knowledge.mjs";
import { first, unix } from "../src/core.mjs";
import { harness } from "../test/fixtures/harness.mjs";

const [directory,branch="chatgpt/rc8-development"] = process.argv.slice(2);
if (!directory) throw Error("Pass the path of an authorised, fully materialised BarbersRewards SaaS checkout.");
const gitBytes = (...args)=>execFileSync("git",["-C",directory,...args],{
  maxBuffer:2*1024*1024,env:{...process.env,GIT_NO_LAZY_FETCH:"1",GIT_TERMINAL_PROMPT:"0"},
});
const git = (...args)=>gitBytes(...args).toString("utf8");
const head=git("rev-parse","HEAD").trim();
const tree=git("rev-parse","HEAD^{tree}").trim();
const entries=git("ls-tree","-rlz",head).split("\0").filter(Boolean).map(entry=>{
  const match=entry.match(/^(\d+) (\S+) ([a-f0-9]{40})\s+(\d+|-)\t([\s\S]+)$/);
  if (!match) throw Error("Unexpected Git tree entry");
  return {mode:match[1],type:match[2],sha:match[3],size:Number(match[4]),path:match[5]};
});
const h=await harness({env:{JARVIS_READS:"enabled",GITHUB_READ_TOKEN:"synthetic-fixture",JARVIS_GITHUB_BRANCH:branch}});
let uniqueReads=0;
const body=value=>new Response(JSON.stringify(value),{headers:{"Content-Type":"application/vnd.github+json"}});
const readers=createReaders(h.env,(url,options)=>{
  if (options.method!=="GET") throw Error("Unexpected adapter method");
  const parsed = new URL(url);
  const path=parsed.pathname.replace("/repos/SCSoftwareVentures/BarbersRewards-SaaS","");
  if (path==="/git/ref/heads/"+branch) return body({ref:"refs/heads/"+branch,object:{sha:head,type:"commit"}});
  if (path==="/git/commits/"+head) return body({sha:head,tree:{sha:tree}});
  if (path==="/branches" || path==="/actions/runs") return new Response(null,{status:403});
  if (path==="/git/trees/"+tree) return body({sha:tree,truncated:false,tree:entries});
  if (path.startsWith("/git/blobs/")) {
    const sha=path.split("/").at(-1);
    if (!entries.some(entry=>entry.sha===sha)) throw Error("Blob was not listed at this commit");
    const bytes=gitBytes("cat-file","blob",sha);
    uniqueReads++;
    return body({sha,encoding:"base64",size:bytes.length,content:bytes.toString("base64")});
  }
  throw Error("Unexpected fixture API route");
});
try {
  const now=unix();
  let checkpoint=0;
  let result;
  do {result=await syncRepository(h.env,readers,now+checkpoint++*300);} while (result.more && checkpoint<25);
  if (result.more) throw Error("Repository source rehearsal failed to reach a published index.");
  const repeat=await syncRepository(h.env,readers,now+checkpoint*300);
  const counts=await h.db.prepare("SELECT kind,COUNT(*) AS files,SUM(skipped) AS excluded FROM v2_repo_document GROUP BY kind ORDER BY kind").all();
  const matches=await searchKnowledge(h.db,"booking migration loyalty billing",now+checkpoint*300);
  const state=await first(h.db,"SELECT head,ci FROM v2_repo_state");
  if (state.head!==head || matches.repository.length===0 || !repeat.summary.includes("unchanged")) throw Error("Publication verification failed.");
  console.log(JSON.stringify({head,tree,branch,treeEntries:entries.length,checkpoints:checkpoint,
    pinnedBlobReads:uniqueReads, counts:counts.results,matches:matches.repository.length,
    repeatedHead:repeat.summary, ci:JSON.parse(state.ci).status,
    boundary:"Authenticated local Git checkout, simulated HTTP response envelope. No repository text exported."},null,2));
} finally {h.close();}
