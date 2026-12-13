import { renderMarkdown } from "./markdown.js";

const byId = id => document.getElementById(id);
const pages = ["overview","chat","work","knowledge","systems"];
const formatTime = new Intl.DateTimeFormat("en-AU",{dateStyle:"medium",timeStyle:"short",timeZone:"UTC"});
const formatNumber = new Intl.NumberFormat("en-AU",{maximumFractionDigits:1});
const formatDollars = new Intl.NumberFormat("en-AU",{style:"currency",currency:"AUD",currencyDisplay:"narrowSymbol"});
const providerLabel = { github:"GitHub", market:"Public research", stripe:"Stripe", analytics:"SaaS analytics",
  cloudflare:"Cloudflare", gmail:"Gmail", searchConsole:"Search Console" };
const errorLabel = {
  service_unavailable:"The private workspace could not be reached.",
  access_required:"Sign in to Cloudflare Access, then reload.",
  inference_disabled:"Model inference is disabled in this workspace. Verified fact lookups and saved work remain available.",
  automation_paused:"New work is paused. Resume in Systems when ready.",
  read_operations_disabled:"External reads are disabled for this workspace.",
  automation_not_enabled:"Scheduled and manual workflows are disabled in this workspace.",
  memory_contradiction_review_required:"This key has different content. Open the existing record to make a revision.",
  memory_revision_conflict:"The record has changed. Reload it before saving.",
  usage_uncertain_locked:"Provider usage could not be verified. Review outstanding requests in Systems.",
  limit_busy_replay_or_disabled:"Inference is busy or the daily allocation is exhausted.",
  resume_not_admitted:"An active workflow or unresolved inference still needs to settle.",
  reconciliation_not_admitted:"Reconciliation requires a stopped system and a request older than 30 minutes.",
};
const welcome = byId("messages").firstElementChild.cloneNode(true);
const state = { view:null, storedAt:0, loading:null, work:null, memoryEdit:null,
  history:[], page:"overview", chatBusy:false, options:false, knowledgeRequest:0 };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text!==null && text!==undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function empty(text) { return element("p",text,"empty"); }
function label(code) { return String(code ?? "").replaceAll("_"," "); }
function timestamp(time) { return Number.isFinite(time) && time>0 ? formatTime.format(new Date(time*1000))+" UTC" : "Awaiting evidence"; }
function pill(text,code = text) {
  const node = element("span",label(text),"pill");
  node.dataset.state = code;
  return node;
}
function action(text,handler,style = "button") {
  const button = element("button",text,style);
  button.type = "button";
  button.addEventListener("click",handler);
  return button;
}
function line(title,detail,badge) {
  const node = element("div",null,"line");
  const left = element("div");
  left.append(element("strong",title));
  if (detail) left.append(element("p",detail,"meta"));
  node.append(left);
  if (badge) node.append(badge);
  return node;
}
function linkTo(value,title = value) {
  try {
    const url = new URL(value);
    if (url.protocol!=="https:" || url.username || url.password) return null;
    const link = element("a",title);
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  } catch { return null; }
}
function sources(values) {
  const list = element("ul",null,"sources");
  for (const source of values ?? []) {
    const href = typeof source==="string" ? source : source.url;
    const title = typeof source==="string" ? source : source.id+" · "+label(source.kind)+(source.stale?" · stale":"");
    const link = linkTo(href,title);
    if (link) {
      const item = element("li");
      item.append(link);
      list.append(item);
    }
  }
  return list;
}
function detail(title,text,links = []) {
  const box = element("details");
  box.append(element("summary",title),element("p",text,"note"));
  const list = sources(links);
  if (list.childElementCount) box.append(list);
  return box;
}
function populate(id, items, fallback) {
  byId(id).replaceChildren(...(items.length ? items : [empty(fallback)]));
}
function notice(text,level = "ok") {
  const target = byId("notice");
  target.hidden = !text;
  target.textContent = text ?? "";
  target.dataset.level = level;
}
function failure(error) { return errorLabel[error.message] ?? label(error.message); }

async function api(path,body) {
  const response = await fetch(path,{
    cache:"no-store", credentials:"same-origin",
    ...(body===undefined ? {} : {method:"POST",headers:{"Content-Type":"application/json","X-JARVIS-Command":"1"},body:JSON.stringify(body)}),
  });
  const result = await response.json().catch(()=>null);
  if (!result || !response.ok) throw new Error(result?.code ?? (response.status===401?"access_required":"service_unavailable"));
  return result;
}

function metrics(values) {
  const node = element("dl",null,"metrics");
  for (const [title,value] of values) {
    const card = element("div",null,"metric");
    const reading = element("dd",value===null||value===undefined?"Unavailable":value);
    if (value===null||value===undefined) reading.dataset.unavailable = "";
    card.append(element("dt",title),reading);
    node.append(card);
  }
  return node;
}
function budgetCard(entry) {
  const node = element("div");
  const row = element("div",null,"progress-label");
  row.append(element("strong",formatNumber.format(entry.charged)+" accounted"),element("span",formatNumber.format(entry.ceiling)+" ceiling","meta"));
  const bar = element("progress");
  bar.max = entry.ceiling;
  bar.value = Math.min(entry.ceiling,entry.charged);
  bar.setAttribute("aria-label","Daily neurons accounted");
  node.append(row,bar,element("p",entry.inferenceEnabled
    ? formatNumber.format(entry.allocation)+" allowed by workspace policy · resets at midnight UTC"
    : "Model inference disabled · ledger ceiling retained","meta"));
  if (entry.pending) node.append(element("p","An unresolved inference is holding the admission gate.","meta"));
  return node;
}
function activeSample(data,kind) {
  const sample = data.snapshots.find(item=>item.kind===kind);
  return sample && !sample.stale && (kind!=="stripe" || (sample.value.mode==="live" && sample.value.coverage==="complete"))
    && data.integrations.find(item=>item.provider===kind)?.status==="verified" ? sample : null;
}
function money(cents) { return cents===null || cents===undefined ? null : formatDollars.format(cents/100); }
function percent(value) { return value===null || value===undefined ? null : formatNumber.format(value*100)+"%"; }

function canRunKind(data,kind) {
  const budget=data?.budget;
  if (!budget?.enabled) return false;
  if (budget.automation) return true;
  if (!budget.manualReads) return false;
  const provider=kind==="repository"?"github":kind==="cloudflare"?"cloudflare":kind==="market"&&budget.manualMarket?"market":kind==="stripe"&&budget.manualFinance?"stripe":kind==="analytics"&&budget.manualAnalytics?"analytics":null;
  return Boolean(provider&&data.integrations?.some(item=>item.provider===provider&&item.configured&&item.enabled));
}

function renderOverview(data) {
  const { budget,repository:repo } = data;
  const connected = byId("connection");
  connected.dataset.state = budget.enabled ? "ready" : "paused";
  connected.textContent = data.workspace==="local_verification" ? "Local verification" : budget.enabled ? "Owner Access" : "Paused";
  byId("overview-subtitle").textContent = data.workspace==="local_verification"
    ? "Local verification workspace. Provider connections and live metrics are disabled."
    : budget.enabled && budget.automation
      ? "Business evidence, work in progress and decisions that need your attention."
      : budget.enabled && budget.manualReads
        ? "Owner-controlled read-only checks are available. Autonomous work remains disabled."
        : "Autonomous work is paused or disabled. The ledger remains available.";
  const billing = activeSample(data,"stripe")?.value;
  const analytics = activeSample(data,"analytics")?.value;
  byId("metrics").replaceChildren(...metrics([
    ["Monthly recurring revenue",money(billing?.mrrCents)],
    ["Paying accounts",billing?.paying],
    ["Trial conversion",percent(analytics?.trialConversion)],
    ["Pending approvals",data.approvals],
  ]).children);
  const priorities = data.tasks.filter(task=>["running","queued","blocked"].includes(task.state)).slice(0,5);
  populate("priorities",priorities.map(task=>line(task.title,task.detail ?? label(task.reason),pill(task.state))),
    "No V2 work is queued. The ledger records priorities when an authorised cycle runs.");
  populate("activity",data.activity.slice(0,5).map(item=>
    line(item.title,timestamp(item.recorded)+" · "+label(item.reason),pill(item.state))),
    "No workflow receipts have been recorded.");
  byId("objectives").replaceChildren(...data.objectives.map(item=>element("li",item.label
    +(item.completed?" · "+item.completed+" recent completed"+(item.positive?" / "+item.positive+" positive owner outcome":""):""))));
  byId("report").replaceChildren(data.latestReport
    ? detail(data.latestReport.title,data.latestReport.body,data.latestReport.sources)
    : empty("No daily report has been recorded."));
  byId("resources").replaceChildren(budgetCard(budget));
  byId("system-resources").replaceChildren(budgetCard(budget));
  const statuses = data.integrations.map(entry=>line(providerLabel[entry.provider] ?? entry.provider,
    entry.checked?timestamp(entry.checked):label(entry.code ?? "awaiting_connection_check"),pill(entry.status)));
  populate("integration-list",statuses,"Connection evidence unavailable.");
  populate("connections",statuses.slice(0,4).map(node=>node.cloneNode(true)),"Connection evidence unavailable.");
  const commercial = metrics([
    ["Annualised recurring revenue",money(billing?.arrCents)], ["Trial customers",billing?.trials],
    ["New paying accounts (window)",analytics?.newPaid], ["Revenue (window)",money(analytics?.revenueCents)],
    ["Acquisition expenditure (window)",money(analytics?.acquisitionCostCents)], ["Eligible trials (window)",analytics?.trialsEligible],
    ["Cohort churn",percent(analytics?.churn)], ["Revenue growth",percent(analytics?.growth)],
    ["Operating expenditure",money(analytics?.operatingCostCents)], ["Acquisition cost",money(analytics?.cacCents)],
    ["Estimated lifetime value",money(analytics?.estimatedLtvCents)], ["Contribution margin",percent(analytics?.contributionMargin)],
  ]);
  byId("commercial").replaceChildren(commercial,element("p",analytics
    ? "Aggregate window "+analytics.windowStart+" to "+analytics.windowEnd+". Lifetime value is an estimate."
    : "Revenue measures require a live Stripe sample. Cohort and cost measures require a verified SaaS aggregate.","meta"));
  byId("stop").disabled = !budget.enabled;
  byId("resume").disabled = budget.enabled || budget.pending;
  byId("chat-policy").textContent = budget.inferenceEnabled
    ? "Council uses separate specialist calls and an independent review when the allocation permits."
    : "Verified fact lookups are available. Model inference is disabled.";
  for (const button of document.querySelectorAll("[data-run]")) {
    button.disabled = !canRunKind(data,button.dataset.run);
  }
  renderTasks(data);
  renderRepo(repo);
}

function renderTasks(data) {
  const entries = data.tasks.map(task=>{
    const box = element("div");
    box.append(line(task.title,(task.detail ?? label(task.reason))+" · "+timestamp(task.updated),pill(task.state)));
    return box;
  });
  populate("tasks",entries,"No tasks in the ledger. Run a health review to record an internal operation.");
}

function renderRepo(repo) {
  const box = byId("repo");
  box.replaceChildren();
  if (!repo?.head) box.append(empty(repo?.pending_head?"Authenticated index is staging.":"No authenticated source index has been published."));
  else box.append(line("Indexed "+repo.files+" file"+(repo.files===1?"":"s"),repo.branch+" · "+repo.head.slice(0,12)
    +" · "+timestamp(repo.published),pill(repo.stale?"stale":"verified")),
    element("p",repo.excluded?repo.excluded+" files were excluded by content or size checks.":"Source assertions and test definitions are distinct evidence.","meta"));
  if (repo?.pending_head) {
    box.append(line("Synchronisation in progress",`${repo.acquiredFiles??0} / ${repo.pendingFiles??0} files reconciled`,pill("queued")),
      element("p","Continue synchronisation to process the next bounded batch. The previous published index remains available.","meta"));
  }
  const sync=document.querySelector('[data-run="repository"]');
  if (sync) sync.textContent=repo?.pending_head?"Continue synchronisation":"Sync repository";
  if (repo?.ci) {
    const ci = repo.ci;
    box.append(line("Commit CI",ci.head.slice(0,12)+" · "+label(ci.status)+(ci.conclusion?" / "+ci.conclusion:""),null));
  }
  if (repo?.branches?.items?.length) box.append(detail("Observed branches",
    repo.branches.items.map(branch=>branch.name+" · "+branch.head.slice(0,10)).join("\n")));
}
async function refresh(force = false) {
  if (state.loading) return state.loading;
  if (!force && state.view && Date.now()-state.storedAt<20000) return state.view;
  state.loading = (async()=>{
    try {
      const data = await api("/api/overview");
      state.view = data;
      state.storedAt = Date.now();
      renderOverview(data);
      return data;
    } catch (error) {
      byId("connection").textContent = "Unavailable";
      if (!state.view) byId("overview-subtitle").textContent = "Private workspace could not be opened.";
      notice(failure(error),"error");
      return null;
    } finally { state.loading = null; }
  })();
  return state.loading;
}

function renderWork(data) {
  state.work = data;
  populate("artifacts",data.artifacts.map(item=>{
    const box = detail(item.title,item.body,item.sources);
    if (item.kind==="advisory") {
      const outcome = data.outcomes.find(record=>record.task_id===item.task_id);
      const form = element("form",null,"form");
      const rating = element("select");
      rating.setAttribute("aria-label","Business outcome rating");
      for (const [value,text] of [[1,"Positive outcome"],[0,"Inconclusive"],[-1,"Negative outcome"]]) {
        const option = element("option",text);
        option.value = value;
        rating.append(option);
      }
      rating.value = outcome?.rating ?? 0;
      const evidence = element("textarea");
      evidence.placeholder = "Record the measured outcome and evidence";
      evidence.setAttribute("aria-label","Outcome evidence");
      evidence.maxLength = 800;
      evidence.required = true;
      evidence.value = outcome?.evidence ?? "";
      const submit = element("button","Record outcome","button");
      form.append(rating,evidence,submit);
      form.addEventListener("submit",async event=>{
        event.preventDefault();
        await mutate(submit,"/api/outcome",{taskId:item.task_id,rating:Number(rating.value),evidence:evidence.value},"Outcome recorded.");
      });
      box.append(form);
    }
    return box;
  }),"No V2 reports or drafts are recorded.");
  populate("market",data.market.map(item=>detail(providerLabel[item.provider] ?? item.provider,
    item.day+(item.changed?" · Changed excerpts":" · Source observation")+" · "+(item.notes.market??"Locale unverified")+"\n\n"
      +[...item.notes.pricing,...item.notes.capabilities].join("\n"),[item.url])),
  "No competitor source excerpts have been verified.");
  populate("approvals",data.approvals.map(item=>{
    const box = element("div");
    box.append(line(label(item.kind),item.summary,pill(item.state)));
    if (item.state==="pending") {
      const buttons = element("div",null,"actions");
      for (const [value,title] of [["approved","Approve for review"],["denied","Decline"]]) {
        const button = action(title,()=>mutate(button,"/api/approvals/decision",{id:item.id,state:value},
          "Decision recorded. Any external action requires a separate authorised operation."));
        buttons.append(button);
      }
      box.append(buttons);
    }
    return box;
  }),"No owner reviews are pending.");
}

async function loadWork() {
  renderWork(await api("/api/work"));
}
async function loadLegacy() {
  const button=byId("legacy-load");
  if (button.disabled) return;
  button.disabled=true;
  try {
  const [history,legacy] = await Promise.allSettled([api("/api/autopilot"),api("/api/business")]);
  const entries = [];
  if (legacy.status==="fulfilled") {
    for (const item of legacy.value.memory.slice(0,8)) entries.push(detail(label(item.kind)+" evidence",item.fact,[item.source]));
    for (const item of legacy.value.tasks.slice(0,8)) entries.push(line(item.title,item.day,pill(label(item.state).toLowerCase())));
    for (const item of legacy.value.receipts.slice(0,6)) entries.push(detail(item.title,item.stamp+"\n"+item.detail,[item.source]));
  }
  if (history.status==="fulfilled") {
    for (const item of history.value.runs) entries.push(detail(item.topic+" · "+item.day,label(item.state)+"\n"+(item.brief ?? item.reason ?? "")));
  }
  populate("legacy",entries,history.status==="fulfilled" && legacy.status==="fulfilled"
    ? "No earlier workspace records were found." : "Previous workspace history could not be read.");
    if (history.status!=="fulfilled" || legacy.status!=="fulfilled") notice("Some historical records could not be read.","error");
    button.textContent="Refresh history";
  } finally {button.disabled=false;}
}
function editMemory(item) {
  const form = byId("memory-form");
  state.memoryEdit = item;
  form.reset();
  form.elements.kind.disabled = !!item;
  form.elements.key.readOnly = !!item;
  if (item) {
    form.elements.kind.value = item.kind;
    form.elements.key.value = item.key;
    form.elements.content.value = item.content;
    form.elements.content.focus();
  }
  byId("memory-title").textContent = item?"Edit memory":"Save a memory";
  byId("new-memory").hidden = !item;
}
async function loadKnowledge() {
  const request = ++state.knowledgeRequest;
  const text = byId("search-query").value.trim();
  const result = await api("/api/knowledge"+(text?"?q="+encodeURIComponent(text):""));
  if (request!==state.knowledgeRequest) return;
  populate("repo-results",result.repository.map(row=>detail(row.path,
    label(row.evidence)+(row.stale?" · stale":"")+"\n\n"+row.summary,[row.source])),
    text?"No indexed source matched this search.":"Search by feature, migration, test or release.");
  populate("memory-list",result.memory.map(item=>{
    const box = detail(item.key,label(item.kind)+" · Revision "+item.revision+"\n\n"+item.content);
    const buttons = element("div",null,"actions");
    buttons.append(action("Edit",()=>editMemory(item)));
    const del = action("Remove",()=>{
      if (window.confirm("Remove this memory?")) void mutate(del,"/api/memory/remove",{id:item.id,revision:item.revision},"Memory removed.");
    },"button danger");
    buttons.append(del);
    box.append(buttons);
    return box;
  }),"No owner memory matched.");
}

function renderMetering(meter) {
  const {limits} = meter;
  const groups = meter.groups;
  const decisions = new Map(meter.cache.map(row=>[row.disposition,row]));
  const tokens = key=>groups.reduce((total,row)=>total+row[key],0);
  const observed = groups.filter(row=>row.measured!==null).reduce((sum,row)=>sum+row.measured,0);
  const estimated = groups.filter(row=>row.estimated!==null).reduce((sum,row)=>sum+row.estimated,0);
  byId("metering").replaceChildren(
    line("JARVIS daily allowance",meter.localRemaining+" remaining of "+limits.daily+" neurons"),
    line("JARVIS monthly allowance",meter.monthlyRemaining+" remaining of "+limits.monthly+" neurons"),
    line("Provider free allowance",formatNumber.format(limits.providerDailyAllowance)+" daily across the account. Remaining account balance is unavailable."),
    line("Capacity reserved",""+limits.critical+" neurons for critical admissions. "+(limits.otherWorkloadReserve??"Unknown")+" reserved for other workloads."),
    line("Estimated monthly AI expenditure","US$"+meter.estimatedMonthlySpendUsd.toFixed(2)+" · configured spend limit US$"+limits.spendLimitUsd),
    line("Input and output",formatNumber.format(tokens("input"))+" input · "+formatNumber.format(tokens("output"))+" output tokens"),
    line("Provider-reported consumption",groups.some(row=>row.measured!==null)?formatNumber.format(observed)+" neurons where supplied":"No authoritative neuron measurements received"),
    line("Token-based estimate",groups.some(row=>row.estimated!==null)?formatNumber.format(estimated)+" neurons for observed V2 token usage":"No estimated V2 usage recorded"),
    line("Accounting",meter.uncertain+" held for uncertain requests · "+meter.inflight+" reserved in flight"),
    element("p",(meter.warning?label(meter.warning)+" · ":"")+timestamp(meter.now),"meta"));
  populate("model-usage",groups.map(row=>line(row.model.split("/").at(-1)+" · "+row.specialist,
    row.input+" in / "+row.output+" out · "+row.accounted+" accounted · "+row.completed+" of "+row.calls+" calls completed"
      +(row.averageMs===null?"":" · "+row.averageMs+" ms mean"))),"No model usage has been recorded today.");
  populate("task-usage",meter.tasks.map(row=>line(label(row.kind),row.count
    +(row.category==="workflow"?" completed workflows":" inference calls")
    +(row.accounted===null||row.accounted===undefined?"":" · "+row.accounted+" accounted neurons"))),"No completions or task consumption recorded today.");
  const cache = decisions.get("cache");
  const deterministic = decisions.get("deterministic");
  const reasoning = decisions.get("reasoning");
  const responses = (cache?.count??0)+(reasoning?.count??0);
  byId("savings").replaceChildren(
    line("Deterministic answers",String(deterministic?.avoided??0)+" answered without inference"),
    line("Reusable advisory cache",(cache?.count??0)+" hits"+(responses?" · "+percent((cache?.count??0)/responses)+" of recorded advisory responses":"")),
    line("Estimated cache savings",cache?.estimatedTokens===null||!cache ? "Awaiting a reuse sample"
      : formatNumber.format(cache.estimatedTokens)+" tokens · "+formatNumber.format(cache.estimatedNeurons)+" accounted neurons"),
    element("p","Savings estimate uses the original cached response as the comparison. Deterministic answers have no token baseline here.","meta"));
}
async function loadSystems() {
  const [result,meter] = await Promise.all([api("/api/recovery"),api("/api/resources")]);
  renderMetering(meter);
  populate("recovery",result.unresolved.map(item=>{
    const box = line("Outstanding inference",label(item.state)+" · "+timestamp(item.created),pill(item.state.toLowerCase()));
    if (!state.view?.budget.enabled && ["RUNNING","UNCERTAIN"].includes(item.state) && item.created<state.view?.now-1800) {
      const button = action("Reconcile full reservation",()=>{
        if (window.confirm("Keep the full reservation charged and clear this uncertain request?")) {
          void mutate(button,"/api/reconcile",{id:item.id,confirmFullReservation:true},"Request reconciled at full reservation.");
        }
      });
      box.firstChild.append(button);
    }
    return box;
  }),"No unresolved requests.");
  populate("audit",result.audit.map(item=>line(label(item.action),timestamp(item.recorded),null)),"No V2 control events.");
}

function setPage(page) {
  const changed = state.page!==page;
  state.page=page;
  for (const name of pages) byId(name).hidden = name!==page;
  for (const button of document.querySelectorAll(".nav [data-page]")) {
    if (button.dataset.page===page) button.setAttribute("aria-current","page"); else button.removeAttribute("aria-current");
  }
  if (changed) {
    window.scrollTo(0,0);
    byId(page+"-title").setAttribute("tabindex","-1");
    byId(page+"-title").focus({preventScroll:true});
    notice("");
  }
  void loadPage(page);
}
async function loadPage(page,force = false) {
  await refresh(force);
  if (state.page!==page) return;
  try {
    if (page==="work") await loadWork();
    if (page==="knowledge") await loadKnowledge();
    if (page==="systems") await loadSystems();
    if (page==="chat" && !state.options) {
      const options = await api("/api/options");
      if (!state.options) {
        const group = element("optgroup");
        group.label="Specialists";
        for (const name of options.specialists) group.append(element("option",name));
        byId("mode").append(group);
        state.options=true;
      }
    }
  } catch(error) { notice(failure(error),"error"); }
}
async function mutate(button,path,body,success) {
  if (button.disabled) return null;
  button.disabled=true;
  try {
    const data = await api(path,body);
    notice(typeof success==="function"?success(data):success);
    await loadPage(state.page,true);
    return data;
  } catch(error) { notice(failure(error),"error"); return null; }
  finally {
    button.disabled = button.dataset.run ? !canRunKind(state.view,button.dataset.run)
      : button.id==="stop" ? !state.view?.budget.enabled : button.id==="resume"
        ? Boolean(state.view?.budget.enabled||state.view?.budget.pending) : false;
  }
}

function renderMessage(role,text) {
  const display = byId("messages");
  display.querySelector(".message-empty")?.remove();
  const message = element("article",null,role==="You"?"message user":"message");
  const body = role==="You"?element("p",text):element("div",text,"advisory-body");
  message.append(element("h3",role),body);
  display.append(message);
  while (display.childElementCount>60) display.firstElementChild.remove();
  display.scrollTop=display.scrollHeight;
  return {message,body};
}
async function send(question) {
  if (!question.trim() || state.chatBusy) return;
  const field = byId("question");
  state.chatBusy=true;
  byId("send").disabled=true;
  byId("new-chat").disabled=true;
  field.value="";
  renderMessage("You",question);
  const pending = renderMessage("JARVIS","Reviewing request…");
  try {
    const context = state.history.slice(-3);
    while (new TextEncoder().encode(JSON.stringify(context)).length>1800) context.shift();
    const result = await api("/api/chat",{id:crypto.randomUUID(),question,mode:byId("mode").value,context});
    pending.body.replaceChildren(renderMarkdown(result.answer));
    const grounding = result.grounding;
    const groundingNote = grounding?.status==="proposal_only"
      ? "Proposed advice — no fresh source evidence. Verify product claims, offers and metrics before use."
      : grounding?.status==="source_assisted" ? "Source-assisted advice — check the supplied sources before treating claims as verified." : "";
    if (groundingNote) pending.message.insertBefore(element("p",groundingNote,"meta grounding-note"),pending.body);
    if (grounding?.unsupportedCitations?.length) pending.message.append(element("p","Unverified source references: "+grounding.unsupportedCitations.join(", ")+". Do not rely on these references.","meta grounding-note"));
    if (result.partial) pending.message.append(element("p","Partial advisory — output was incomplete. Ask for one section or a shorter answer; do not treat this as finished work.","meta"));
    if (result.stages?.length) pending.message.append(element("p",result.stages.map(stage=>stage.role+" · "+(stage.reason==="truncated"?"truncated":label(stage.state).toLowerCase())).join(" / "),"meta"));
    if (result.cached) pending.message.append(element("p",result.priorStages?"Reused verified-source advisory.":"Reopened the previous response.","meta"));
    const note = action("Save summary",()=>{
      location.hash="knowledge";
      const snippet = result.answer.split(/\n\s*\n/)[0].slice(0,900);
      editMemory(null);
      const fields = byId("memory-form").elements;
      fields.kind.value="conversation";
      fields.key.value=("conversation "+new Date().toISOString().slice(0,19)).toLowerCase().replace(/[^a-z0-9 ._/-]/g,"-");
      fields.content.value="Question: "+question.slice(0,240)+"\nFinding: "+(groundingNote?groundingNote+"\n":"")+snippet
        +(result.evidence?.length?"\nSources: "+result.evidence.map(entry=>entry.url).filter(Boolean).slice(0,3).join(", ").slice(0,450):"");
    },"link");
    pending.message.append(note);
    const evidence = sources(result.evidence);
    if (evidence.childElementCount) pending.message.append(evidence);
    state.history.push({question,answer:result.answer});
    state.history = state.history.slice(-3);
    void refresh(true);
  } catch(error) {
    pending.body.textContent = failure(error);
    if (!field.value) field.value = question;
  } finally {
    state.chatBusy=false;
    byId("send").disabled=false;
    byId("new-chat").disabled=false;
    byId("messages").scrollTop=byId("messages").scrollHeight;
  }
}

function fromLocation() {
  const hash = location.hash.slice(1);
  return pages.includes(hash) ? hash : location.pathname==="/autopilot" ? "work" : "overview";
}
document.addEventListener("click",event=>{
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.dataset.page) {
    if (location.hash.slice(1)!==button.dataset.page) location.hash=button.dataset.page;
  }
  if (button.dataset.run) {
    const kind = button.dataset.run;
    const text = result=>result.state==="complete" ? result.detail || "Work verified and recorded."
      : result.reason==="checkpoint_recorded" && kind==="repository" ? "Checkpoint saved. Select Continue synchronisation for the next batch."
      : "Work queued or awaiting retry eligibility. Review its receipt in Work.";
    void mutate(button,kind==="repository"?"/api/sync":"/api/run",kind==="repository"?{}:{kind},text);
  }
  if (button.dataset.question) void send(button.dataset.question);
});
window.addEventListener("hashchange",()=>setPage(fromLocation()));
byId("legacy-load").addEventListener("click",()=>void loadLegacy().catch(error=>notice(failure(error),"error")));
byId("meter-refresh").addEventListener("click",()=>void loadPage("systems",true));
window.setInterval(()=>{
  if (state.page==="systems" && !document.hidden) void api("/api/resources").then(renderMetering).catch(()=>{});
},30000);
byId("new-chat").addEventListener("click",()=>{
  state.history=[];
  byId("messages").replaceChildren(welcome.cloneNode(true));
  byId("question").value="";
  byId("question").focus();
});
byId("chat-form").addEventListener("submit",event=>{event.preventDefault();void send(byId("question").value);});
byId("search-form").addEventListener("submit",event=>{event.preventDefault();void loadKnowledge().catch(error=>notice(failure(error),"error"));});
byId("approval-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const fields = new FormData(event.target);
  const result = await mutate(event.submitter??event.target.querySelector("button"),"/api/approvals",
    {id:crypto.randomUUID(),kind:fields.get("kind"),summary:fields.get("summary")},"Owner review recorded.");
  if (result) event.target.reset();
});
byId("memory-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const fields = event.target.elements;
  const edit = state.memoryEdit;
  const saved = await mutate(event.submitter??event.target.querySelector("button"),"/api/memory",
    {kind:fields.kind.value,key:fields.key.value.trim().toLowerCase(),content:fields.content.value,
      ...(edit?{id:edit.id,revision:edit.revision}:{})},"Memory saved.");
  if (saved) editMemory(null);
});
byId("new-memory").addEventListener("click",()=>editMemory(null));
byId("stop").addEventListener("click",()=>{
  if (window.confirm("Stop all new autonomous work and model inference?")) void mutate(byId("stop"),"/api/stop",{},"Emergency stop is active.");
});
byId("resume").addEventListener("click",()=>void mutate(byId("resume"),"/api/resume",{},"Automation may resume under the configured limits."));
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognition) {
  const button = byId("dictate");
  button.hidden = false;
  button.addEventListener("click",()=>{
    const recognition = new SpeechRecognition();
    recognition.lang="en-AU";
    recognition.onresult = event=>{byId("question").value=event.results[0][0].transcript;};
    recognition.onerror = ()=>notice("Dictation unavailable. Check microphone permissions or enter your message.","error");
    recognition.start();
  });
}
if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(()=>{});
setPage(fromLocation());
