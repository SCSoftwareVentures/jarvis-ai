import { Fault, batch, cleanText, exactObject, execute, first, isoDay, isEnabled, query, unix, uuid } from "./core.mjs";
import { buildDailyReport, objectives, prepareBusinessDraft } from "./business.mjs";
import { checkCircuit, competitors, markProvider, providerConfigured, providerNames } from "./integrations.mjs";
import { captureMarket, syncRepository } from "./knowledge.mjs";

const jobs = Object.freeze({
  health: { title:"Operational health review", objective:"continuity", impact:5, urgency:4, effort:1 },
  repository: { title:"Authenticated repository observation", objective:"product", impact:5, urgency:4, effort:3, remote:true, provider:"github" },
  market: { title:"Competitor source review", objective:"competition", impact:4, urgency:2, effort:3, remote:true, provider:"market" },
  stripe: { title:"Subscription and recurring revenue observation", objective:"recurring", impact:5, urgency:4, effort:2, remote:true, provider:"stripe" },
  analytics: { title:"SaaS aggregate performance observation", objective:"efficiency", impact:5, urgency:4, effort:2, remote:true, provider:"analytics" },
  cloudflare: { title:"Worker deployment metadata observation", objective:"continuity", impact:4, urgency:3, effort:2, remote:true, provider:"cloudflare" },
  gmail: { title:"Approved mailbox label check", objective:"trust", impact:2, urgency:1, effort:2, remote:true, provider:"gmail" },
  searchConsole: { title:"Search Console property check", objective:"growth", impact:2, urgency:2, effort:2, remote:true, provider:"searchConsole" },
  draft: { title:"Next business advisory brief", objective:"growth", impact:5, urgency:4, effort:2 },
  report: { title:"Daily executive report", objective:"continuity", impact:4, urgency:5, effort:1 },
});
const priority = job => job.impact*10 + job.urgency*4 - job.effort*3 - Number(!!job.remote)*3;
const remoteKinds = Object.keys(jobs).filter(kind=>jobs[kind].remote);
const remoteList = remoteKinds.map(kind=>"'"+kind+"'").join(",");
const maxSteps = 24;

// Owner-initiated observation is a distinct capability from autonomous execution.
export function ownerReadAllowed(env,kind) {
  return env.JARVIS_MANUAL_READS==="enabled" && env.JARVIS_READS==="enabled"
    && (kind==="repository" || kind==="cloudflare"
      || (kind==="market" && env.JARVIS_MANUAL_MARKET==="enabled")
      || (kind==="stripe" && env.JARVIS_MANUAL_FINANCE==="enabled" && env.JARVIS_STRIPE_SCOPE==="barbersrewards-saas-only" && env.STRIPE_READ_TOKEN?.startsWith("rk_live_"))
      || (kind==="analytics" && env.JARVIS_MANUAL_ANALYTICS==="enabled" && env.JARVIS_ANALYTICS_SCOPE==="barbersrewards-saas-only"))
    && providerConfigured(env,jobs[kind].provider);
}
const legacyKinds = {launch:"product",positioning:"positioning",onboarding:"onboarding"};
const legacyDueSql = `SELECT q.day,q.kind,q.title FROM business_queue q
  WHERE q.day<=date('now') AND q.kind IN('launch','positioning','onboarding')
  AND NOT EXISTS(SELECT 1 FROM v2_legacy_completion v WHERE v.day=q.day AND v.kind=q.kind)
  AND NOT EXISTS(SELECT 1 FROM autopilot_daily d WHERE d.day>=q.day AND d.state='COMPLETE'
    AND d.topic=CASE q.kind WHEN 'launch' THEN 'Launch readiness' WHEN 'positioning' THEN 'Market positioning'
      WHEN 'onboarding' THEN 'Onboarding' END)
  ORDER BY q.day,q.kind LIMIT 1`;

export const standingObjectives = Object.entries(objectives).map(([key,label])=>({key,label}));

function taskSlot(kind,id,now,origin) {
  const job = jobs[kind];
  return { id,kind,title:job.title,objective:job.objective,priority:priority(job),now,origin };
}

function enqueueStatement(db, task, extra = "", ...args) {
  return query(db,`INSERT OR IGNORE INTO v2_task(id,kind,title,objective,priority,available,origin,created,updated,dependency)
    SELECT ?,?,?,?,?,?,?,?,?,? FROM control WHERE id=1 AND enabled=1 ${extra}`,
  task.id,task.kind,task.title,task.objective,task.priority,task.now,task.origin,task.now,task.now,task.dependency??null,...args);
}

function scheduleFor(env, time) {
  const now = Math.floor(time/1000);
  const day = isoDay(now);
  const hour = new Date(time).getUTCHours();
  const period = new Date(time).toISOString().slice(0,13);
  const tasks = [taskSlot("health","health:"+period,now,"scheduled")];
  if (env.JARVIS_READS === "enabled") {
    // Leave room for intermittent integrations and competitor reads even during initial indexing.
    const priorityHours = { 4:"stripe",8:"analytics",12:"cloudflare",16:"gmail",18:"searchConsole",20:"market" };
    const kind = priorityHours[hour];
    if (kind && providerConfigured(env,jobs[kind].provider)) {
      const task = taskSlot(kind,kind+":"+day,now,"scheduled");
      task.priority += 45;
      tasks.push(task);
    } else {
      tasks.push(taskSlot("repository","repository:"+period,now,"scheduled"));
    }
  }
  tasks.push(taskSlot("draft","draft:"+day,now,"scheduled"));
  if (hour >= 21) {
    const report = taskSlot("report","report:"+day,now,"scheduled");
    tasks.push(report);
  }
  return tasks;
}

export async function enqueueOwner(db, kind, now = unix(), dependency = null) {
  if (!Object.hasOwn(jobs,kind)) throw new Fault("operation_not_allowed",403);
  const task = taskSlot(kind,"owner:"+kind+":"+new Date(now*1000).toISOString().slice(0,13),now,"owner");
  if (!await isEnabled(db)) throw new Fault("automation_paused",409);
  if (dependency !== null) {
    if (typeof dependency !== "string" || dependency.length>100 || dependency === task.id) {
      throw new Fault("dependency_invalid",400);
    }
    const prerequisite = await first(db,"SELECT id,state FROM v2_task WHERE id=?",dependency);
    if (!prerequisite || ["failed","blocked"].includes(prerequisite.state)) {
      throw new Fault("dependency_unavailable",409);
    }
  }
  task.dependency = dependency;
  await execute(enqueueStatement(db,task));
  const admitted = await first(db,`SELECT id,state,kind,reason,detail,source,dependency FROM v2_task
    WHERE id=? OR (kind=? AND state IN ('queued','running')) ORDER BY id=? DESC LIMIT 1`,task.id,kind,task.id);
  if (!admitted) throw new Fault("operation_not_admitted",409);
  if (dependency !== null && admitted.dependency !== dependency) throw new Fault("dependency_not_admitted",409);
  return admitted;
}

export async function recoverWorkflow(db, now = unix()) {
  await batch(db,[
    query(db,`UPDATE v2_task SET state=CASE WHEN attempt>=3 THEN 'failed' ELSE 'queued' END,
      lease=NULL,lease_until=NULL,reason='stale_lease_recovered',detail=NULL,available=?,updated=?
      WHERE state='running' AND lease_until<=?`,now,now,now),
    query(db,`UPDATE v2_task SET state='blocked',reason='dependency_not_completed',updated=?
      WHERE state='queued' AND dependency IN (SELECT id FROM v2_task WHERE state IN ('blocked','failed'))`,now),
    query(db,`UPDATE requests SET state='UNCERTAIN',charged=reserved
      WHERE state='RUNNING' AND created<=?`,now-1800),
    query(db,`UPDATE v2_inference SET state='UNCERTAIN', charged=(SELECT r.charged FROM requests r WHERE r.id=request_id),
      reason='stale_dispatch_requires_reconciliation'
      WHERE state='RUNNING' AND request_id IN (SELECT id FROM requests WHERE state='UNCERTAIN')`),
    query(db,`UPDATE v2_chat SET state='failed',result=json_object('code','usage_uncertain_locked')
      WHERE state='running' AND created<=? AND NOT EXISTS (
        SELECT 1 FROM v2_inference i JOIN requests r ON r.id=i.request_id WHERE i.chat_id=v2_chat.id AND r.state='RUNNING'
      )`,now-1800),
  ]);
}

async function claim(db, now, origin, kind, remote, ownerOnly = false) {
  const filter = kind ? "AND t.kind=?" : remote ? "AND t.kind IN ("+remoteList+")" : "AND t.kind NOT IN ("+remoteList+")";
  return first(db,`UPDATE v2_task SET state='running',attempt=attempt+1,lease=?,lease_until=?,updated=?,
    reason='admitted',detail=NULL,execution_origin=?
    WHERE id=(
      SELECT t.id FROM v2_task t WHERE t.state='queued' AND t.available<=? ${filter} ${ownerOnly?"AND t.origin='owner'":""}
        AND (t.dependency IS NULL OR EXISTS(SELECT 1 FROM v2_task p WHERE p.id=t.dependency AND p.state='complete'))
      ORDER BY t.priority DESC,t.created,t.id LIMIT 1
    ) AND EXISTS(SELECT 1 FROM control WHERE id=1 AND enabled=1)
      AND NOT EXISTS(SELECT 1 FROM v2_task WHERE state='running') RETURNING *`,
  crypto.randomUUID(),now+180,now,origin,now,...(kind?[kind]:[]));
}

async function reviewHealth(db, now) {
  const [status] = await batch(db,[
    query(db,`SELECT (SELECT COUNT(*) FROM requests WHERE state IN ('RUNNING','UNCERTAIN')) AS unresolved,
      (SELECT COALESCE(SUM(charged),0) FROM requests WHERE day=date('now')) AS charged,
      (SELECT COUNT(*) FROM v2_task WHERE state='queued') AS queued,
      (SELECT observed FROM v2_repo_state WHERE id=1) AS observed`),
    query(db,"DELETE FROM v2_memory WHERE expires<=?",now),
    query(db,"DELETE FROM v2_chat WHERE expires<=? AND state<>'running'",now),
    query(db,"DELETE FROM v2_tick WHERE created<?",now-90*86400),
    query(db,"DELETE FROM v2_intelligence_cache WHERE expires<=?",now),
    query(db,"DELETE FROM v2_inference_decision WHERE recorded<?",now-90*86400),
  ]);
  const row = status[0];
  return { source:"JARVIS ledger",
    summary:"Ledger verified. "+row.unresolved+" unresolved inference request(s), "+row.charged
      +" accounted neurons today, "+row.queued+" queued workflows. Repository observation "
      +(row.observed ? "aged "+Math.max(0,Math.floor((now-row.observed)/3600))+" hour(s)." : "unavailable.") };
}

async function inspectMarket(db, readers, now) {
  const result = {};
  const codes = Object.keys(competitors);
  for (let i=0; i<codes.length; i+=2) {
    const pair = codes.slice(i,i+2);
    const observed = await Promise.allSettled(pair.map(code=>captureMarket(db,readers,code,now)));
    for (const [j,item] of observed.entries()) {
      result[pair[j]] = item.status==="fulfilled"
        ? { status:"observed", changed:item.value.changed }
        : { status:"unverified", code:item.reason instanceof Fault ? item.reason.code : "market_read_unverified" };
    }
  }
  const good = Object.values(result).filter(x=>x.status==="observed");
  const detail = good.length+" of "+codes.length+" approved public sources verified; "+good.filter(x=>x.changed).length+" changed excerpts.";
  await execute(query(db,`INSERT INTO v2_snapshot(kind,value,source,recorded) VALUES('market',?,'Approved provider pages',?)
    ON CONFLICT(kind) DO UPDATE SET value=excluded.value,recorded=excluded.recorded`,JSON.stringify(result),now));
  if (good.length !== codes.length) {
    const fault = new Fault(good.length ? "public_sources_partial" : "public_sources_unverified",503,true);
    fault.detail=detail;
    throw fault;
  }
  return { summary:detail,source:"Approved competitor pricing pages" };
}

async function work(env, readers, task, now, draftWithAi) {
  const db = env.LEDGER;
  switch (task.kind) {
    case "health": return reviewHealth(db,now);
    case "repository": return syncRepository(env,readers,now);
    case "market": return inspectMarket(db,readers,now);
    case "draft": {
      const [events] = await batch(db,[query(db,`SELECT id,kind,priority,summary,source,recorded FROM (
        SELECT *, ROW_NUMBER() OVER(PARTITION BY kind ORDER BY priority DESC,recorded DESC) AS rank
        FROM v2_event WHERE resolved_by IS NULL AND available<=?
      ) WHERE rank=1 ORDER BY priority DESC,recorded DESC LIMIT 3`,now)]);
      const legacy = await first(db,legacyDueSql);
      const draft = await prepareBusinessDraft(db,legacy ? legacyKinds[legacy.kind] : null,isoDay(now),events,task.origin==="owner");
      if (legacy && draft) draft.title=legacy.title;

      if (!draft) return { summary:"No materially new advisory brief is due. Recent work was retained.", source:"JARVIS workflow receipts" };
      if (draftWithAi && events.length) await draftWithAi(draft,task,events);
      return { artifact:draft, objective:draft.objective, eventsResolved:events, legacy,
        summary:"Prepared a private business brief for owner review.", source:"JARVIS business evidence" };
    }
    case "report": return { artifact:await buildDailyReport(db,now), source:"JARVIS workflow receipts",
      summary:"Recorded a daily report for the command centre." };
    default: {
      const sample = await readers.provider(task.kind);
      const measurement = sample.value;
      const events = task.kind==="analytics" && measurement.startingPaid>=10 && measurement.churn>=0.1
        ? [{ id:"analytics:churn:"+measurement.windowStart+":"+measurement.windowEnd,kind:"analytics_anomaly",priority:85,
          source:sample.source,summary:"Verified aggregate churn reached the internal review threshold in the "
            +measurement.windowStart+" to "+measurement.windowEnd+" cohort. Confirm causes before acting." }] : [];
      return { sample, source:sample.source, events,
        summary:sample.value.coverage && sample.value.coverage!=="complete"
          ? "Read-only connection verified. Aggregate financial totals have incomplete coverage." : "Read-only observation validated." };
    }
  }
}

async function settle(db, task, result, fault, now) {
  let state = "complete";
  let reason = "verified_internal_result";
  let available = now;
  let summary = result?.summary ?? fault?.detail ?? null;
  if (fault) {
    state = fault.retry && task.attempt<3 ? "queued" : fault.retry ? "failed" : "blocked";
    reason = fault.code;
    available += Math.max(900*task.attempt,fault.retryAfter ?? 0);
  } else if (result.more) {
    state = task.steps+1<maxSteps ? "queued" : "blocked";
    reason = state==="queued" ? "checkpoint_recorded" : "checkpoint_limit";
    // A successful owner-requested repository checkpoint needs no artificial cooldown.
    // The next batch still requires an explicit owner command. Fault backoff is unchanged.
    available += task.kind==="repository" && task.execution_origin==="owner" ? 0 : 240;
  }

  const statements = [];
  const eligible = "EXISTS(SELECT 1 FROM v2_task WHERE id=? AND state='running' AND lease=?)";
  for (const event of result?.events ?? fault?.events ?? []) {
    statements.push(query(db,`INSERT INTO v2_event(id,kind,priority,summary,source,recorded,available)
      SELECT ?,?,?,?,?,?,? WHERE ${eligible} ON CONFLICT(id) DO NOTHING`,
    event.id,event.kind,event.priority,event.summary,event.source,now,now+900,task.id,task.lease));
  }
  for (const event of result?.eventsResolved ?? []) {
    // Coalesce eligible older observations in the same event class.
    statements.push(query(db,`UPDATE v2_event SET resolved_by=? WHERE kind=? AND resolved_by IS NULL
      AND recorded<=? AND available<=? AND ${eligible}`,task.id,event.kind,event.recorded,now,task.id,task.lease));
  }
  if (result?.artifact) {
    const a = result.artifact;
    statements.push(query(db,`INSERT INTO v2_artifact(task_id,kind,title,body,sources,recorded)
      SELECT ?,?,?,?,?,? WHERE ${eligible} ON CONFLICT(task_id) DO NOTHING`,
    task.id,a.kind,a.title,a.body,JSON.stringify(a.sources),now,task.id,task.lease));
  }
  if (result?.legacy) {
    statements.push(query(db,`INSERT INTO v2_legacy_completion(day,kind,task_id)
      SELECT ?,?,? WHERE ${eligible} ON CONFLICT(day,kind) DO NOTHING`,
    result.legacy.day,result.legacy.kind,task.id,task.id,task.lease));
  }
  if (result?.sample) {
    const {value,source} = result.sample;
    statements.push(query(db,`INSERT INTO v2_snapshot(kind,value,source,recorded)
      SELECT ?,?,?,? WHERE ${eligible}
      ON CONFLICT(kind) DO UPDATE SET value=excluded.value,source=excluded.source,recorded=excluded.recorded`,
    task.kind,JSON.stringify(value),source,now,task.id,task.lease));
  }
  statements.push(query(db,`UPDATE v2_task SET state=?,reason=?,detail=?,source=?,available=?,updated=?,
    objective=COALESCE(?,objective),steps=steps+?,attempt=CASE WHEN ? THEN 0 ELSE attempt END,
    lease=NULL,lease_until=NULL WHERE id=? AND state='running' AND lease=? RETURNING id,kind,state,reason,detail,source`,
  state,reason,summary,result?.source ?? null,available,now,result?.objective??null,Number(!!result?.more),
  Number(!!result?.more),task.id,task.lease));
  const confirmed = (await batch(db,statements)).at(-1)[0];
  if (!confirmed) throw new Fault("workflow_settlement_unconfirmed");
  return confirmed;
}

export async function runOne(env, readers, { kind, remote = false, origin = "scheduled", now = unix(), draftWithAi } = {}) {
  const manualOnly=env.JARVIS_AUTOMATION!=="enabled";
  if (manualOnly && (origin!=="owner" || !ownerReadAllowed(env,kind))) throw new Fault("automation_not_enabled",409);
  if (kind && !Object.hasOwn(jobs,kind)) throw new Fault("operation_not_allowed",403);
  const db = env.LEDGER;
  const task = await claim(db,now,origin,kind,remote,manualOnly);
  if (!task) return null;
  const provider = jobs[task.kind]?.provider;
  let fault = null;
  let result = null;
  try {
    if (!Object.hasOwn(jobs,task.kind)) throw new Fault("operation_not_allowed",403);
    if (!await isEnabled(db)) throw new Fault("automation_paused",409,true);
    if (provider) await checkCircuit(db,provider,now);
    result = await work(env,readers,task,now,draftWithAi);
  } catch (error) {
    fault = error instanceof Fault ? error : new Fault("workflow_execution_unconfirmed",503,true);
  }
  if (provider) await markProvider(db,provider,fault,now);
  return settle(db,task,result,fault,Math.max(now,unix()));
}

export async function scheduledCycle(controller, env, readers, now = unix(), draftWithAi) {
  if (env.JARVIS_AUTOMATION!=="enabled" || !["15 * * * *","0 21 * * *"].includes(controller.cron)) return [];
  const time = Number(controller.scheduledTime);
  if (!Number.isFinite(time) || time>now*1000+60000 || time<now*1000-900000
    || isoDay(Math.floor(time/1000))!==isoDay(now)) return [];
  const date = new Date(time);
  if (controller.cron==="0 21 * * *" ? date.getUTCHours()!==21 || date.getUTCMinutes()!==0 : date.getUTCMinutes()!==15) return [];
  const slot = date.toISOString().slice(0,16);
  const db = env.LEDGER;
  const tasks = scheduleFor(env,time);
  const result = await batch(db,[
    ...tasks.map(task=>task.kind==="draft" && date.getUTCHours()<21
      ? enqueueStatement(db,task,`AND NOT EXISTS(SELECT 1 FROM v2_tick WHERE slot=?)
        AND (EXISTS(SELECT 1 FROM v2_event WHERE resolved_by IS NULL AND available<=?)
          OR EXISTS(${legacyDueSql}))`,slot,now)
      : enqueueStatement(db,task,"AND NOT EXISTS(SELECT 1 FROM v2_tick WHERE slot=?)",slot)),
    query(db,`INSERT INTO v2_tick(slot,created) SELECT ?,? FROM control WHERE id=1 AND enabled=1
      ON CONFLICT(slot) DO NOTHING RETURNING slot`,slot,now),
  ]);
  if (!result.at(-1).length) return [];
  await recoverWorkflow(db,now);
  // One external workflow (fixed subrequest allowance) and up to two independent local operations.
  const outcomes = [];
  let storageFault;
  for (const remote of [true,false,false]) {
    try {
      const done = await runOne(env,readers,{remote,now,origin:"scheduled",draftWithAi});
      if (done) outcomes.push(done);
    } catch (error) { storageFault ??= error; }
  }
  if (storageFault) throw storageFault;
  return outcomes;
}

const restrictedApprovals = new Set(["outreach","publish","advertising","payment","subscription","official_ci","deployment","integration_scope"]);
export async function requestApproval(db, input, now = unix()) {
  if (!exactObject(input,["id","kind","summary"]) || typeof input.id!=="string" || !uuid.test(input.id)
    || !restrictedApprovals.has(input.kind) || !cleanText(input.summary,1000)) throw new Fault("approval_input_invalid",400);
  const item = await first(db,`INSERT INTO v2_approval(id,kind,summary,created)
    SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM v2_approval WHERE state='pending')<100
    ON CONFLICT(id) DO NOTHING RETURNING *`,input.id,input.kind,input.summary.trim(),now);
  if (item) return item;
  const existing = await first(db,"SELECT * FROM v2_approval WHERE id=?",input.id);
  if (existing?.kind===input.kind && existing.summary===input.summary.trim()) return existing;
  throw new Fault("approval_not_admitted",409);
}

export async function decideApproval(db,input,now = unix()) {
  if (!exactObject(input,["id","state"]) || typeof input.id!=="string" || !uuid.test(input.id) || !["approved","denied"].includes(input.state)) {
    throw new Fault("approval_input_invalid",400);
  }
  const [,change] = await batch(db,[
    query(db,`INSERT INTO v2_audit(action,reference,recorded) SELECT ?,id,? FROM v2_approval WHERE id=? AND state='pending'`,
      "approval_"+input.state,now,input.id),
    query(db,`UPDATE v2_approval SET state=?,decided=? WHERE id=? AND state='pending' RETURNING *`,input.state,now,input.id),
  ]);
  if (!change.length) throw new Fault("approval_not_pending",409);
  return change[0];
}

export async function recordOutcome(db,input,now = unix()) {
  if (!exactObject(input,["taskId","rating","evidence"]) || !cleanText(input.taskId,120)
    || ![-1,0,1].includes(input.rating) || !cleanText(input.evidence,800)) throw new Fault("outcome_input_invalid",400);
  const result = await first(db,`INSERT INTO v2_outcome(task_id,rating,evidence,recorded)
    SELECT id,?,?,? FROM v2_task WHERE id=? AND state='complete'
    ON CONFLICT(task_id) DO UPDATE SET rating=excluded.rating,evidence=excluded.evidence,recorded=excluded.recorded
    RETURNING task_id,rating,evidence,recorded`,input.rating,input.evidence.trim(),now,input.taskId);
  if (!result) throw new Fault("outcome_target_unavailable",409);
  return result;
}

export function integrationView(env, observed, now) {
  const providers = new Map(observed.map(entry=>[entry.provider,entry]));
  return providerNames.map(provider=>{
    const item = providers.get(provider);
    const configured = providerConfigured(env,provider);
    return {
      provider,configured, enabled:env.JARVIS_READS==="enabled",
      status:!configured?"disconnected":env.JARVIS_READS!=="enabled"?"disabled"
        : item?.status==="verified" && now-item.checked>172800 ? "stale" : item?.status ?? "unverified",
      checked:item?.checked??null, lastVerified:item?.last_verified??null,
      code:configured ? item?.code ?? null : "configuration_missing",
    };
  });
}
