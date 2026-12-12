import { createHash } from "node:crypto";

export function makeGitBlob(content) {
  return createHash("sha1").update("blob "+Buffer.byteLength(content)+"\0").update(content).digest("hex");
}

export function mockGitHub({
  name = "chatgpt/rc8-development",
  files = {
    "README.md":"# Test workspace\nEvidence for a synthetic project.",
    "docs/ARCHITECTURE.md":"# Booking architecture\nThe booking routing component is documented.",
    "docs/marketing/PRICING-AND-FAQ.md":"# Pricing\nPlanned price A$19.99 per shop per month.",
    "migrations/0001_core.sql":"CREATE TABLE shops (id TEXT PRIMARY KEY);",
    "src/worker.ts":"export async function dispatch() { if (pathname === '/book') return {}; }",
    "tests/test_booking.py":"def test_booking():\n    assert 1",
  },
  omitActions = false,
} = {}) {
  const calls = [];
  let catalog;
  const refPath = "/git/ref/heads/"+name;
  const update = newFiles => {
    const treeEntries = Object.entries(newFiles).map(([path,content])=>({
      path, mode:"100644",type:"blob",sha:makeGitBlob(content),size:Buffer.byteLength(content),
    }));
    const tree = createHash("sha1").update(JSON.stringify(treeEntries)).digest("hex");
    const head = createHash("sha1").update("fixture commit "+tree).digest("hex");
    catalog = {files:newFiles, treeEntries,tree,head};
    return head;
  };
  update(files);
  const response = body => new Response(JSON.stringify(body),{headers:{"Content-Type":"application/json"}});
  const transport = async(url,options)=>{
    if (options.method!=="GET" || options.redirect!=="manual") throw Error("Unapproved fixture method");
    const u = new URL(url);
    const path = u.pathname.replace("/repos/SCSoftwareVentures/BarbersRewards-SaaS","");
    calls.push(path);
    if (path===refPath) return response({ref:"refs/heads/"+name,object:{type:"commit",sha:catalog.head}});
    if (path==="/branches") return response([{name,commit:{sha:catalog.head}}]);
    if (path==="/actions/runs") return omitActions ? new Response(null,{status:403}) : response({
      total_count:1,workflow_runs:[{head_sha:catalog.head,id:123,status:"completed",conclusion:"success"}],
    });
    if (path==="/git/commits/"+catalog.head) return response({sha:catalog.head,tree:{sha:catalog.tree}});
    if (path==="/git/trees/"+catalog.tree) return response({sha:catalog.tree,truncated:false,tree:catalog.treeEntries});
    const entry = catalog.treeEntries.find(item=>path==="/git/blobs/"+item.sha);
    if (entry) return response({sha:entry.sha,encoding:"base64",size:entry.size,
      content:Buffer.from(catalog.files[entry.path]).toString("base64")});
    throw Error("Unexpected fixture path");
  };
  return {transport,update,calls,get files(){return catalog.files;},get head(){return catalog.head;}};
}
