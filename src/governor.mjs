import { Fault, batch, execute, first, query, unix } from "./core.mjs";

export const dailyCeiling = 6000;
export const providerDailyAllowance = 10000;
export const reservation = 300;

function integer(value, fallback, min, max) {
  if (value===undefined) return fallback;
  return /^\d{1,8}$/.test(value) && Number(value)>=min && Number(value)<=max ? Number(value) : null;
}

export function policy(env) {
  const allocation = integer(env.JARVIS_AI_DAILY_ALLOCATION,6000,0,dailyCeiling);
  const monthly = integer(env.JARVIS_AI_MONTHLY_ALLOCATION,186000,0,dailyCeiling*31);
  const other = integer(env.JARVIS_AI_OTHER_DAILY_RESERVE,4000,0,providerDailyAllowance);
  const reserve = integer(env.JARVIS_AI_CRITICAL_RESERVE,600,0,3000);
  const configured = [allocation,monthly,other,reserve].every(Number.isSafeInteger);
  const attested = env.JARVIS_AI_POLICY==="provider-hard-cap-verified" && typeof env.AI?.run==="function"
    && env.JARVIS_SHARED_AI_POLICY==="required-v1" && typeof env.SHARED_AI_LEDGER?.prepare==="function";
  const daily = configured && attested ? Math.min(allocation,Math.max(0,providerDailyAllowance-other)) : 0;
  return {
    providerDailyAllowance, daily, monthly:configured && attested ? monthly : 0,
    otherWorkloadReserve:other,
    critical:configured ? Math.min(reserve,Math.floor(daily/2),Math.floor(monthly/2)) : 0,
    providerHardCapAttested:attested, spendLimitUsd:0,
  };
}

export function inferenceLimit(env) {
  const budget = policy(env);
  return Math.min(budget.daily,budget.monthly)>=reservation ? budget.daily : 0;
}

const reserve = `INSERT INTO requests(id,day,reserved,state,created)
  SELECT ?,date('now'),300,'RUNNING',unixepoch('now')
  WHERE EXISTS(SELECT 1 FROM control WHERE id=1 AND enabled=1)
    AND NOT EXISTS(SELECT 1 FROM requests WHERE state IN('RUNNING','UNCERTAIN') OR day>date('now'))
    AND (SELECT COALESCE(SUM(charged),0) FROM requests WHERE day=date('now'))<=?-300
    AND (SELECT COALESCE(SUM(charged),0) FROM requests WHERE day>=date('now','start of month'))<=?-300
    AND (SELECT COUNT(*) FROM requests WHERE day=date('now'))<150
    AND unixepoch('now')<unixepoch('now','start of day','+1 day')-45
  ON CONFLICT(id) DO NOTHING RETURNING id`;

export async function admitInference(env,id,chatId,specialist,model,critical,workflowId = null) {
  const db = env.LEDGER;
  if (!inferenceLimit(env)) throw new Fault("inference_disabled",409);
  const budget = policy(env);
  const hold = critical ? 0 : budget.critical;
  const [admitted, detail] = await batch(db,[
    query(db,reserve,id,budget.daily-hold,budget.monthly-hold),
    query(db,`INSERT INTO v2_inference(request_id,chat_id,specialist,model,workflow_id,state,charged,created)
      SELECT id,?,?,?,?,'RUNNING',reserved,created FROM requests r WHERE id=? AND state='RUNNING' AND changes()=1
      ON CONFLICT(request_id) DO NOTHING RETURNING request_id`,chatId,specialist,model,workflowId,id),
  ]);
  if (!admitted.length) throw new Fault("limit_busy_replay_or_disabled",429);
  if (!detail.length) throw new Fault("inference_admission_unconfirmed");
}

export async function noteDecision(db,id,kind,original = null) {
  const now = unix();
  // Cap per-day telemetry even if a client repeatedly requests deterministic reads.
  await execute(query(db,`INSERT INTO v2_inference_decision(id,disposition,avoided,avoided_tokens,avoided_accounted,recorded)
    SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM v2_inference_decision WHERE recorded>=unixepoch('now','start of day'))<2000
    ON CONFLICT(id) DO NOTHING`,id,kind,Number(kind!=="reasoning"),
  original?.stages?.some(entry=>Number.isInteger(entry.promptTokens))
    ? original.stages.reduce((total,stage)=>total+(stage.promptTokens??0)+(stage.outputTokens??0),0) : null,
  original?.stages?.length ? original.stages.reduce((total,stage)=>total+(stage.charged??0),0) : null,now));
}

export async function metering(env,now = unix()) {
  const db = env.LEDGER;
  const [usage, groups, cache, tasks, admission] = await batch(db,[
    query(db,`SELECT
      COALESCE(SUM(CASE WHEN day=date('now') AND state<>'RUNNING' THEN CASE WHEN state='UNCERTAIN' THEN reserved ELSE charged END END),0) AS dailySettled,
      COALESCE(SUM(CASE WHEN day=date('now') AND state='RUNNING' THEN reserved END),0) AS inflight,
      COALESCE(SUM(CASE WHEN state='UNCERTAIN' AND day=date('now') THEN reserved END),0) AS uncertain,
      COALESCE(SUM(CASE WHEN state<>'RUNNING' THEN CASE WHEN state='UNCERTAIN' THEN reserved ELSE charged END END),0) AS monthlySettled,
      COALESCE(SUM(CASE WHEN state='RUNNING' THEN reserved END),0) AS monthlyInflight
      FROM requests WHERE day>=date('now','start of month')`),
    query(db,`SELECT model,specialist,COUNT(*) AS calls,COALESCE(SUM(prompt_tokens),0) AS input,
      COALESCE(SUM(completion_tokens),0) AS output,SUM(provider_neurons) AS measured,
      SUM(estimated_neurons) AS estimated,COALESCE(SUM(charged),0) AS accounted,
      SUM(state='UNCERTAIN') AS uncertain,SUM(state='COMPLETE') AS completed,ROUND(AVG(elapsed)) AS averageMs
      FROM v2_inference WHERE created>=unixepoch('now','start of day') GROUP BY model,specialist`),
    query(db,`SELECT disposition,COUNT(*) AS count,SUM(avoided) AS avoided,SUM(avoided_tokens) AS estimatedTokens,
      SUM(avoided_accounted) AS estimatedNeurons FROM v2_inference_decision
      WHERE recorded>=unixepoch('now','start of day') GROUP BY disposition`),
    query(db,`SELECT 'workflow' AS category,kind,COUNT(*) AS count,NULL AS accounted FROM v2_task WHERE state='complete' AND updated>=unixepoch('now','start of day')
      GROUP BY kind UNION ALL SELECT 'inference',COALESCE(t.kind,'owner_advisory'),COUNT(*),SUM(i.charged)
      FROM v2_inference i LEFT JOIN v2_task t ON t.id=i.workflow_id
      WHERE i.created>=unixepoch('now','start of day') GROUP BY 2`),
    query(db,`SELECT EXISTS(SELECT 1 FROM control WHERE id=1 AND enabled=1) AS enabled,
      (SELECT COUNT(*) FROM requests WHERE state='RUNNING') AS pendingRunning,
      (SELECT COUNT(*) FROM requests WHERE state='UNCERTAIN') AS pendingUncertain,
      EXISTS(SELECT 1 FROM requests WHERE day>date('now')) AS futureDated,
      (SELECT COUNT(*) FROM requests WHERE day=date('now')) AS dailyRequests,
      unixepoch('now')>=unixepoch('now','start of day','+1 day')-45 AS rolloverLocked`),
  ]);
  const limits = policy(env);
  const stats = usage[0];
  const gate = admission[0];
  const dailyCharged = stats.dailySettled+stats.inflight;
  const monthlyCharged = stats.monthlySettled+stats.monthlyInflight;
  const localRemaining = Math.max(0,limits.daily-dailyCharged);
  const monthlyRemaining = Math.max(0,limits.monthly-monthlyCharged);
  return { now,limits,...stats,dailyCharged,monthlyCharged,localRemaining,monthlyRemaining,
    providerAccountRemaining:null,estimatedMonthlySpendUsd:0,
    providerRemainingReason:"Account-wide usage from other workloads is unavailable to this Worker.",
    admission:gate,
    warning:!gate.enabled||limits.daily===0||limits.monthly===0?"inference_disabled"
      : gate.pendingUncertain?"usage_uncertain_locked"
        : gate.pendingRunning?"inference_in_progress"
          : gate.futureDated?"ledger_date_unconfirmed"
            : gate.dailyRequests>=150?"daily_request_limit"
              : gate.rolloverLocked?"utc_rollover_locked"
      : Math.min(localRemaining,monthlyRemaining)<reservation?"allocation_exhausted"
        : Math.min(localRemaining,monthlyRemaining)<limits.critical+reservation?"critical_capacity_only":null,
    groups,cache,tasks };
}
