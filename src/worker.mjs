import { Fault, batch, exactObject, first, query, readText, rows, unix } from "./core.mjs";
import { metering } from "./governor.mjs";
import { createReaders, providerNames, repository } from "./integrations.mjs";
import { acknowledgeUncertain, answerChat, resume, scheduledDraftInference, specialistNames, status, stop } from "./intelligence.mjs";
import { removeMemory, saveMemory, searchKnowledge } from "./knowledge.mjs";
import { decideApproval, enqueueOwner, integrationView, ownerReadAllowed, recordOutcome, recoverWorkflow, requestApproval,
  runOne, scheduledCycle, standingObjectives } from "./workflows.mjs";

const securityHeaders = {
  "Cache-Control":"private, no-store",
  "Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
    + "manifest-src 'self'; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Content-Type-Options":"nosniff",
  "X-Frame-Options":"DENY",
  "Referrer-Policy":"no-referrer",
  "Cross-Origin-Resource-Policy":"same-origin",
  "Permissions-Policy":"camera=(), geolocation=(), payment=(), microphone=(self)",
};

function json(value, code = 200) {
  return Response.json(value,{status:code,headers:securityHeaders});
}

async function ownerAccess(request,env,ctx) {
  if (typeof env.JARVIS_ACCESS_AUDIENCE!=="string" || !env.JARVIS_ACCESS_AUDIENCE
    || typeof env.JARVIS_OWNER_EMAIL!=="string" || !env.JARVIS_OWNER_EMAIL
    || typeof env.JARVIS_ORIGIN!=="string" || !env.JARVIS_ORIGIN.startsWith("https://")) {
    throw new Fault("owner_access_configuration_missing");
  }
  if (ctx.access?.aud!==env.JARVIS_ACCESS_AUDIENCE || typeof ctx.access.getIdentity!=="function") {
    throw new Fault("access_required",401);
  }
  if ((await ctx.access.getIdentity())?.email!==env.JARVIS_OWNER_EMAIL) throw new Fault("owner_required",403);
  if (new URL(request.url).origin!==env.JARVIS_ORIGIN) throw new Fault("origin_not_authorised",403);
}

async function commandInput(request,env) {
  if (request.headers.get("origin")!==env.JARVIS_ORIGIN || request.headers.get("x-jarvis-command")!=="1"
    || (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site")!=="same-origin")
    || request.headers.get("content-type")?.toLowerCase().trim()!=="application/json"
    || request.headers.has("content-encoding")) throw new Fault("request_not_authorised",403);
  let raw;
  try { raw = await readText(request.body,8192); } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault("invalid_utf8",400);
  }
  try { return JSON.parse(raw); } catch { throw new Fault("invalid_json",400); }
}

function empty(input) {
  if (!exactObject(input)) throw new Fault("invalid_input",400);
}

function assetResponse(path,method,assets) {
  const route = ["/","/business","/autopilot"].includes(path)?"/index.html":path;
  const asset = Object.hasOwn(assets,route) ? assets[route] : null;
  if (!asset) return null;
  return new Response(method==="HEAD"?null:asset.body,{headers:{
    ...securityHeaders, "Content-Type":asset.type,
    ...(route==="/sw.js" ? { "Service-Worker-Allowed":"/" } : {}),
  }});
}

async function overview(env,now) {
  const db = env.LEDGER;
  const [budget,data] = await Promise.all([
    status(db,env),
    batch(db,[
      query(db,`SELECT id,kind,title,objective,state,reason,detail,source,updated,available
        FROM v2_task ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,
        CASE WHEN state='queued' THEN priority ELSE updated END DESC,updated DESC LIMIT 36`),
      query(db,`SELECT kind,title,body,sources,task_id,recorded FROM v2_artifact WHERE kind='report' ORDER BY recorded DESC LIMIT 1`),
      query(db,"SELECT provider,status,code,checked,last_verified FROM v2_integration"),
      query(db,"SELECT kind,value,source,recorded FROM v2_snapshot"),
      query(db,`SELECT branch,head,published,observed_head,observed,branches,ci,pending_head,
        (SELECT COUNT(*) FROM v2_repo_current) AS files,
        (SELECT COUNT(*) FROM v2_repo_pending) AS pendingFiles,
        (SELECT COUNT(*) FROM v2_repo_pending p JOIN v2_repo_document d ON p.path=d.path AND p.blob=d.blob AND p.kind=d.kind) AS acquiredFiles,
        (SELECT COUNT(*) FROM v2_repo_current c JOIN v2_repo_document d ON c.path=d.path AND c.blob=d.blob
          WHERE d.skipped=1) AS excluded FROM v2_repo_state WHERE id=1`),
      query(db,`SELECT state,COUNT(*) AS count FROM v2_task GROUP BY state`),
      query(db,"SELECT COUNT(*) AS pending FROM v2_approval WHERE state='pending'"),
      query(db,`SELECT t.objective,COUNT(*) AS completed,SUM(o.rating=1) AS positive
        FROM v2_task t LEFT JOIN v2_outcome o ON o.task_id=t.id WHERE t.state='complete'
        AND t.updated>=unixepoch()-2592000 GROUP BY t.objective`),
      query(db,`SELECT r.task_id,t.title,r.state,r.attempt,r.reason,r.source,r.detail,r.origin,r.recorded
        FROM v2_receipt r JOIN v2_task t ON t.id=r.task_id ORDER BY r.sequence DESC LIMIT 14`),
    ]),
  ]);
  const [tasks,reports,integrations,snapshots,repodata,counts,approval,outcomes,activity] = data;
  const progress = new Map(outcomes.map(item=>[item.objective,item]));
  const repo = repodata[0];
  return {
    version:"2.0.0", workspace:env.JARVIS_LOCAL_PREVIEW==="synthetic"?"local_verification":"owner_workspace",
    now,budget,objectives:standingObjectives.map(item=>({...item,
      completed:progress.get(item.key)?.completed??0,positive:progress.get(item.key)?.positive??0,
    })),tasks,
    counts:Object.fromEntries(counts.map(item=>[item.state,item.count])),
    latestReport:reports[0] ? {...reports[0],sources:JSON.parse(reports[0].sources)} : null,
    integrations:integrationView(env,integrations,now),
    snapshots:snapshots.map(item=>({...item,stale:now-item.recorded>172800,value:JSON.parse(item.value)})),
    repository:repo ? {...repo,
      stale:!repo.head || repo.head!==repo.observed_head || now-repo.observed>86400,
      branches:repo.branches?JSON.parse(repo.branches):null,ci:repo.ci?JSON.parse(repo.ci):null,
      url:"https://github.com/"+repository} : null,
    approvals:approval[0]?.pending ?? 0,activity,
  };
}

async function legacyBusiness(env) {
  const db = env.LEDGER;
  const [gate,memory,tasks,decision,market,receipts,kpis] = await batch(db,[
    query(db,"SELECT enabled FROM control WHERE id=1"),
    query(db,"SELECT kind,fact,source FROM business_memory ORDER BY recorded DESC,key DESC LIMIT 20"),
    query(db,`SELECT q.day,q.title,CASE WHEN EXISTS(SELECT 1 FROM v2_legacy_completion c WHERE c.day=q.day AND c.kind=q.kind) OR EXISTS(
      SELECT 1 FROM autopilot_daily d WHERE d.day>=q.day AND d.state='COMPLETE'
        AND d.topic=CASE q.kind WHEN 'launch' THEN 'Launch readiness' WHEN 'positioning' THEN 'Market positioning'
        WHEN 'onboarding' THEN 'Onboarding' END
      ) THEN 'COMPLETE' WHEN q.day<date('now') THEN 'OVERDUE' ELSE 'QUEUED' END AS state
      FROM business_queue q ORDER BY q.day LIMIT 30`),
    query(db,"SELECT hour,kind,title,reason FROM business_decision ORDER BY hour DESC LIMIT 1"),
    query(db,"SELECT name,day,status,validator,changed FROM market_observation WHERE day=(SELECT MAX(day) FROM market_observation) ORDER BY name"),
    query(db,`SELECT title,detail,source,origin,datetime(created,'unixepoch')||' UTC' AS stamp
      FROM business_receipt ORDER BY created DESC,id DESC LIMIT 12`),
    query(db,`SELECT
      (SELECT COUNT(*) FROM business_receipt WHERE origin='scheduled' AND title='Hourly operational review'
        AND date(created,'unixepoch')=date('now')) AS hourly,
      (SELECT COUNT(*) FROM autopilot_daily WHERE day=date('now') AND state='COMPLETE') AS daily,
      (SELECT COUNT(*) FROM requests WHERE state IN('RUNNING','UNCERTAIN')) AS pending,
      (SELECT COALESCE(SUM(charged),0) FROM requests WHERE day=date('now')) AS charged,
      (SELECT datetime(MAX(created),'unixepoch') FROM business_receipt WHERE title='Authenticated GitHub metadata sync') AS lastSync,
      (SELECT MAX(0,unixepoch('now')-MAX(created)) FROM business_receipt WHERE title='Authenticated GitHub metadata sync') AS syncAge`),
  ]);
  return {enabled:gate[0]?.enabled===1,memory,tasks,decision:decision[0]??null,market,receipts,kpis:kpis[0],
    githubConfigured:typeof env.GITHUB_READ_TOKEN==="string"&&!!env.GITHUB_READ_TOKEN};
}

async function readApi(path, url, env) {
  const db = env.LEDGER;
  if (url.search && path!=="/api/knowledge") throw new Fault("unexpected_query",400);
  switch (path) {
    case "/api/status": return status(db,env);
    case "/api/overview": return overview(env,unix());
    case "/api/business": return legacyBusiness(env);
    case "/api/autopilot": {
      const [gate,runs] = await batch(db,[
        query(db,"SELECT enabled FROM control WHERE id=1"),
        query(db,"SELECT day,topic,state,charged,reason,brief FROM autopilot_daily ORDER BY day DESC LIMIT 14"),
      ]);
      return {enabled:gate[0]?.enabled===1,runs};
    }
    case "/api/work": {
      const [artifacts, market, outcomes, approvals] = await batch(db,[
        query(db,`SELECT task_id,kind,title,body,sources,recorded FROM v2_artifact
          ORDER BY recorded DESC,task_id LIMIT 18`),
        query(db,`SELECT provider,day,url,changed,checked,notes FROM v2_market m
          WHERE day=(SELECT MAX(day) FROM v2_market x WHERE x.provider=m.provider) ORDER BY provider`),
        query(db,"SELECT task_id,rating,evidence,recorded FROM v2_outcome ORDER BY recorded DESC LIMIT 30"),
        query(db,"SELECT id,kind,summary,state,created,decided FROM v2_approval ORDER BY state='pending' DESC,created DESC LIMIT 30"),
      ]);
      return {
        artifacts:artifacts.map(entry=>({...entry,sources:JSON.parse(entry.sources)})),
        market:market.map(entry=>({...entry,notes:JSON.parse(entry.notes)})),
        outcomes,approvals,
      };
    }
    case "/api/knowledge": {
      const text = url.searchParams.get("q") ?? "";
      if (text.length>200 || [...url.searchParams].length>1 || (url.search&&!url.searchParams.has("q"))) {
        throw new Fault("search_input_invalid",400);
      }
      if (text.trim()) return searchKnowledge(db,text,unix(),12);
      return { terms:[],repository:[],memory:await rows(query(db,`SELECT id,kind,key,content,revision,updated,expires
        FROM v2_memory WHERE expires>unixepoch() ORDER BY updated DESC,id LIMIT 60`)) };
    }
    case "/api/recovery": {
      const [unresolved,specialists,audit] = await batch(db,[
        query(db,`SELECT id,state,created,reserved FROM requests WHERE state IN ('RUNNING','UNCERTAIN')
          ORDER BY created LIMIT 20`),
        query(db,`SELECT specialist,model,COUNT(*) AS calls,SUM(state='COMPLETE') AS completed,
          SUM(charged) AS charged,ROUND(AVG(elapsed)) AS mean_ms FROM v2_inference
          GROUP BY specialist,model ORDER BY calls DESC LIMIT 35`),
        query(db,"SELECT action,reference,recorded FROM v2_audit ORDER BY sequence DESC LIMIT 20"),
      ]);
      return {unresolved,specialists,audit};
    }
    case "/api/resources": return metering(env);
    case "/api/options": return {specialists:specialistNames,providers:providerNames};
    default: throw new Fault("route_not_found",404);
  }
}

async function writeApi(path,input,env,ctx,transport) {
  const db = env.LEDGER;
  switch (path) {
    case "/api/chat": {
      const work = answerChat(env,input);
      if (typeof ctx.waitUntil === "function") ctx.waitUntil(work.then(()=>{},()=>{}));
      return json(await work);
    }
    case "/api/stop": empty(input); await stop(db); return json({stopped:true});
    case "/api/resume": empty(input); await recoverWorkflow(db); await resume(db); return json({resumed:true});
    case "/api/reconcile": {
      if (!exactObject(input,["id","confirmFullReservation"]) || input.confirmFullReservation!==true) {
        throw new Fault("reconciliation_confirmation_required",400);
      }
      await recoverWorkflow(db);
      return json(await acknowledgeUncertain(db,input.id));
    }
    case "/api/memory": return json(await saveMemory(db,input));
    case "/api/memory/remove": {
      if (!exactObject(input,["id","revision"])) throw new Fault("memory_input_invalid",400);
      await removeMemory(db,input.id,input.revision);
      return json({removed:true});
    }
    case "/api/approvals": return json(await requestApproval(db,input),201);
    case "/api/approvals/decision": return json(await decideApproval(db,input));
    case "/api/outcome": return json(await recordOutcome(db,input));
    case "/api/sync":
    case "/api/run": {
      if (path==="/api/sync") empty(input);
      else if (!exactObject(input,["kind"],["dependency"]) || typeof input.kind!=="string") throw new Fault("invalid_input",400);
      const kind = path==="/api/sync"?"repository":input.kind;
      if (env.JARVIS_AUTOMATION!=="enabled" && !ownerReadAllowed(env,kind)) throw new Fault("automation_not_enabled",409);
      await recoverWorkflow(db);
      const item = await enqueueOwner(db,kind,unix(),input.dependency??null);
      const result = item.state==="queued"
        ? await runOne(env,createReaders(env,transport),{kind,origin:"owner",draftWithAi:env.JARVIS_AUTOMATION==="enabled"?scheduledDraftInference(env):null}) ?? item
        : item;
      return json({...result,verified:result.state==="complete",code:result.reason??result.state},
        result.state==="complete"?200:["queued","running"].includes(result.state)?202:409);
    }
    default: throw new Fault("route_not_found",404);
  }
}

export function createWorker(assets, transport = fetch) {
  return {
    async fetch(request,env,ctx) {
      try {
        await ownerAccess(request,env,ctx);
        const url = new URL(request.url);
        if (["GET","HEAD"].includes(request.method)) {
          if (!url.pathname.startsWith("/api/")) {
            const response = assetResponse(url.pathname,request.method,assets);
            if (response) return response;
            throw new Fault("route_not_found",404);
          }
          const response = json(await readApi(url.pathname,url,env));
          return request.method==="HEAD" ? new Response(null,{headers:response.headers,status:response.status}) : response;
        }
        if (request.method!=="POST" || url.search || !url.pathname.startsWith("/api/")) throw new Fault("method_not_allowed",405);
        return await writeApi(url.pathname,await commandInput(request,env),env,ctx,transport);
      } catch (error) {
        return error instanceof Fault ? json({code:error.code},error.status) : json({code:"service_unavailable"},503);
      }
    },
    scheduled(controller,env) {
      return scheduledCycle(controller,env,createReaders(env,transport),unix(),scheduledDraftInference(env));
    },
  };
}
