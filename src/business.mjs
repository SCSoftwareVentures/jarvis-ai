import { batch, isoDay, query } from "./core.mjs";

export const objectives = Object.freeze({
  acquisition: "Acquire paying Australian independent barbershops",
  recurring: "Increase monthly recurring revenue",
  efficiency: "Improve customer acquisition efficiency",
  retention: "Increase customer retention",
  onboarding: "Improve shop owner onboarding",
  product: "Improve product quality and reliability",
  features: "Identify commercially valuable features",
  cost: "Reduce operational expenditure",
  competition: "Improve competitive positioning",
  growth: "Identify new growth opportunities",
  trust: "Maintain customer trust",
  continuity: "Protect business continuity",
});

const playbooks = {
  growth: {
    title: "Australian independent shop acquisition", objective: "acquisition",
    segments: "Start with single-location independents and owner-operated teams that already collect repeat-visit information. Treat the segment as a hypothesis until shop owners confirm the problem.",
    draft: "Private outreach draft for an eligible contact — Hi, I’m working on BarbersRewards, a loyalty and repeat-visit product for independent shops. How do you currently track customers who come back? If you’re open to a short conversation, I’d like to learn where the process takes time.",
    action: "Compare inbound opt-in, trade partner referrals and permissioned owner interviews. Use the same discovery questions about manual loyalty, time at checkout and repeat visits.",
    evaluate: "Record opt-in source, eligible conversations, qualified shops and trial-to-paid outcomes by cohort. Add acquisition cost only when attribution and spend are known.",
    guard: "Obtain permission before sending. Record the consent basis, identify the sender, include a functional unsubscribe and review claims against the current evidence.",
  },
  marketing: {
    title: "Marketing and conversion brief", objective: "efficiency",
    segments: "Focus the first landing-page experiment on whether owners understand the loyalty workflow and what is available today.",
    draft: "Website draft for review — Give regulars a reason to come back. BarbersRewards is designed for independent barbershops that want a clear, simple way to recognise repeat visits.",
    action: "Schedule draft reviews over three weeks: owner problem and FAQ in week one, an approved product walkthrough in week two, and a single CTA experiment in week three. Confirm availability before choosing the CTA.",
    evaluate: "Use eligible visits, CTA starts and completed onboarding as a funnel. Compare like-for-like periods and report sample sizes before interpreting changes.",
    guard: "Keep drafts private until approved. Verify claims and search data before publishing, and exclude fabricated testimonials, discounts and launch dates.",
  },
  onboarding: {
    title: "First-shop onboarding", objective: "onboarding",
    segments: "Prepare one checklist for an owner setting up a single shop. Verify the steps against the release under review.",
    draft: "Owner checklist draft — Confirm shop and contact details. Preview the customer experience. Set up your loyalty offer and check it on a staff device. Verify billing and launch eligibility before inviting customers.",
    action: "Review the sign-up and first-use steps with a permissioned test shop. Capture time to first usable setup and any step at which the owner seeks help.",
    evaluate: "Track eligible starts, step completion, first configured shop and time to first staff use. Record why owners paused rather than assuming intent.",
    guard: "Use synthetic shop data for qualification. Check which capabilities are documented, tested and authorised in the actual target release.",
  },
  retention: {
    title: "Customer success and retention", objective: "retention",
    segments: "Start with owners who opted in to product support and can explain the repeat-visit workflow in their own words.",
    draft: "Private support draft — How is the loyalty setup working at checkout? If anything adds time for your team, I’d like to hear where. Reply with the step that takes the most effort.",
    action: "Draft a support handover covering blocked onboarding, staff friction and recovery from interrupted set-up. Review recurring findings before changing product copy.",
    evaluate: "Use a defined paid cohort for retention. Track support resolution time, onboarding follow-through and cancellation reasons where authorised.",
    guard: "Confirm support and marketing contact permissions separately. Keep customer records and identifiable feedback out of reports unless explicitly authorised.",
  },
  product: {
    title: "Product and release evidence", objective: "product",
    segments: "Prioritise changes that remove a documented owner or staff obstacle. Ask whether a candidate also protects continuity or limits operating cost.",
    draft: "Proposed acceptance checklist — Identify the exact source commit. Trace the change to an owner or staff need. Verify the normal path, permission boundary, retry and rollback locally. Attach the relevant test results.",
    action: "Review the indexed source and migration changes. Prioritise reliability and onboarding work with verified evidence over unmeasured feature ideas.",
    evaluate: "Track source presence, offline tests, hosted qualification and deployment as separate dates and identities. Require owner evidence for commercial validation.",
    guard: "No CI, release announcement or deployment is authorised by this brief.",
  },
  positioning: {
    title: "Competitive positioning review", objective: "competition",
    segments: "Compare total workflow fit for independent shops. Check whether competitor pages are local to Australia and date each price observation.",
    draft: "Sales objection draft — If you already use a booking product, the useful question is whether the loyalty and repeat-visit workflow suits your team. Let’s compare the steps your staff would use and what each product currently supports.",
    action: "Compare the official sources on booking, reminders, fees and loyalty. Flag changed source excerpts for human review before making a public comparison.",
    evaluate: "Record objections heard in authorised conversations and which evidence addresses them. Track agreement to a next step independently of revenue.",
    guard: "A change in page text may reflect locale, A/B content or editing. Confirm the exact claim with the provider before marketing use.",
  },
};

export async function prepareBusinessDraft(db, kind, day, events = [], force = false) {
  const [outcomes, history, repo, market] = await batch(db,[
    query(db,`SELECT t.objective,SUM(o.rating) AS rating FROM v2_outcome o JOIN v2_task t ON t.id=o.task_id
      WHERE o.recorded>=unixepoch()-2592000 GROUP BY t.objective`),
    query(db,"SELECT title,MAX(recorded) AS last FROM v2_artifact WHERE kind='advisory' GROUP BY title"),
    query(db,"SELECT head,observed_head,published,ci FROM v2_repo_state WHERE id=1"),
    query(db,`SELECT provider,url,changed,day,notes FROM v2_market m
      WHERE day=(SELECT MAX(day) FROM v2_market x WHERE x.provider=m.provider) ORDER BY provider`),
  ]);
  const head = repo[0];
  const ratings = new Map(outcomes.map(x=>[x.objective,x.rating]));
  const completed = new Map(history.map(x=>[x.title,x.last]));
  const rank = item => {
    const prior = completed.get(item.title);
    const ageDays = prior ? Math.floor((Date.parse(day+"T00:00:00Z")/1000-prior)/86400) : 14;
    const impact = item.objective === "acquisition" ? 4 : 2;
    const urgency = item.objective === "competition" && market.some(entry=>entry.day>=day && entry.changed) ? 5 : 0;
    return impact + Math.min(14,ageDays) + urgency + Math.max(-3,Math.min(3,ratings.get(item.objective) ?? 0));
  };
  const candidates = Object.values(playbooks).filter(item=>force || events.length
    || (completed.get(item.title)??0)<Date.parse(day+"T00:00:00Z")/1000-14*86400);
  const item = playbooks[kind] ?? candidates.sort((a,b)=>rank(b)-rank(a) || a.title.localeCompare(b.title))[0];
  if (!item) return null;
  const sources = [];
  const context = [];
  if (head?.head) {
    const link = "https://github.com/SCSoftwareVentures/BarbersRewards-SaaS/commit/"+head.head;
    sources.push(link);
    context.push("Source index: "+head.head+" ("+isoDay(head.published)+"). "
      + (head.head !== head.observed_head ? "A different branch head was observed. Recheck the candidate." : "Deployment requires its own evidence."));
  } else context.push("No authenticated source index is available in this workspace.");
  if (item.objective === "competition" || item.objective === "acquisition") {
    for (const source of market) {
      sources.push(source.url);
      const excerpts = JSON.parse(source.notes);
      const excerpt = excerpts.pricing[0] ?? excerpts.capabilities[0];
      if (excerpt) context.push(source.provider+" ("+source.day+") source excerpt: "+excerpt);
    }
  }
  return {
    kind:"advisory", title:item.title, objective:item.objective, sources:[...new Set([...sources,...events.map(event=>event.source)])],
    body:[...events.map(event=>event.summary),item.segments,item.draft,item.action,item.evaluate,item.guard,...context].join("\n\n"),
  };
}

export async function buildDailyReport(db, now) {
  const [activity, failures, approvals, pending, changes, drafts] = await batch(db,[
    query(db,`SELECT t.title,r.detail,r.source FROM v2_receipt r JOIN v2_task t ON t.id=r.task_id
      WHERE r.state='complete' AND r.recorded>=? AND t.kind<>'report' ORDER BY r.sequence DESC LIMIT 8`,now-86400),
    query(db,`SELECT title,state,reason FROM v2_task WHERE state IN ('blocked','failed')
      AND updated>=? ORDER BY updated DESC,id LIMIT 6`,now-86400),
    query(db,"SELECT kind,summary FROM v2_approval WHERE state='pending' ORDER BY created DESC LIMIT 5"),
    query(db,"SELECT title,objective FROM v2_task WHERE state='queued' ORDER BY priority DESC,created LIMIT 4"),
    query(db,"SELECT provider,url,day FROM v2_market WHERE changed=1 AND checked>=? ORDER BY checked DESC LIMIT 4",now-86400),
    query(db,`SELECT t.objective,o.rating,o.evidence FROM v2_outcome o JOIN v2_task t ON t.id=o.task_id
      WHERE o.recorded>=? ORDER BY o.recorded DESC LIMIT 5`,now-86400),
  ]);
  const section = (label, lines, fallback) => label+"\n"+(lines.length ? lines.map(line=>"• "+line).join("\n") : fallback);
  return {
    kind:"report", title:"Daily executive report · "+isoDay(now),
    body:[
      section("Completed",activity.map(x=>x.title+" — "+(x.detail ?? "Receipt recorded.")),"No completed V2 workflows were recorded in the window."),
      section("Changes to verify",changes.map(x=>x.provider+" source excerpts changed on "+x.day),"No changed competitor excerpts were recorded."),
      section("Owner-recorded outcomes",drafts.map(x=>objectives[x.objective]+" · "+(x.rating===1?"positive":x.rating===-1?"negative":"inconclusive")+" owner assessment. "+x.evidence),
        "No owner-verified business outcomes were recorded."),
      section("Blocked",failures.map(x=>x.title+" · "+x.reason),"No newly blocked V2 workflow was recorded."),
      section("Owner approvals",approvals.map(x=>x.summary),"No pending owner reviews."),
      section("Next priorities",pending.map(x=>x.title),"Next due operational review and evidence checks."),
    ].join("\n\n").slice(0,16000),
    sources:[...new Set([...activity.map(x=>x.source),...changes.map(x=>x.url)].filter(Boolean))],
  };
}
