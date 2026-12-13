import { Fault, batch, byteLength, cleanText, digest, exactObject, execute, first, gitSha,
  isoDay, query, rows, sensitive, unix, uuid } from "./core.mjs";
import { competitors, repository } from "./integrations.mjs";

const githubWeb = "https://github.com/" + repository;
const documentation = /^(?:README\.md|docs\/(?:ARCHITECTURE|API|ACCEPTANCE-SCENARIOS|LIVE-PAYMENTS-ACTIVATION|RELEASE-MANIFEST-RC\d+|RC\d+-[A-Z-]+|CI-RC\d+|COST-BENCHMARK|RUNBOOKS|THREAT-MODEL|SUPPORT-PROCEDURES|PRE-DEPLOY-REVIEW|OPERATING-COSTS|SHARDING|PRIVACY-READINESS|marketing\/(?:CLAIMS-REGISTER|PRICING-AND-FAQ))\.md)$/;
const namedSource = /^src\/(?:worker|admin|auth|billing|bookings|business-analytics|capacity|growth|insights|loyalty|onboarding|payments|scheduler|tenant|tenancy|walkin|discovery|locations|notifications)[a-z0-9-]*\.(?:ts|js)$/;
const testSource = /^tests\/(?:test_[a-z0-9_]+\.py|d1-[a-z0-9-]+\.mjs|offline-acceptance\.mjs|load-latency\.mjs|e2e-iphone\.mjs)$/;

function category(path) {
  if (documentation.test(path)) return path.includes("MANIFEST") || path.startsWith("docs/CI-") ? "release" : "documentation";
  if (/^migrations\/\d{4}_[a-z0-9_]+\.sql$/.test(path)) return "migration";
  if (namedSource.test(path)) return "source";
  if (testSource.test(path)) return "test";
  if (/^(?:ci|\.github\/workflows)\/[a-z0-9-]+\.ya?ml$/.test(path)) return "workflow";
  return null;
}

export function planTree(value, sha, maxFiles = 120) {
  if (value?.sha !== sha || value.truncated !== false || !Array.isArray(value.tree) || value.tree.length > 2400) {
    throw new Fault("tree_incomplete_or_unverified");
  }
  const seen = new Set();
  const candidates = [];
  for (const entry of value.tree) {
    if (typeof entry?.path !== "string") throw new Fault("tree_entry_unverified");
    const kind = category(entry.path);
    if (!kind || entry.type !== "blob" || entry.mode !== "100644") continue;
    if (!gitSha.test(entry.sha) || !Number.isSafeInteger(entry.size) || entry.size < 0 || seen.has(entry.path)) {
      throw new Fault("tree_entry_unverified");
    }
    seen.add(entry.path);
    candidates.push({ path: entry.path, blob: entry.sha, kind, oversized: entry.size > 56 * 1024 });
  }
  if (!seen.has("README.md")) throw new Fault("repository_scope_unverified");
  const order = ["release","documentation","source","migration","test","workflow"];
  // Reserve independent space for every evidence class, including the latest migrations.
  const caps = { release: 14, documentation: 20, source: 24, migration: 40, test: 19, workflow: 8 };
  return order.flatMap(kind => candidates.filter(file => file.kind === kind)
    .sort((a,b) => kind === "migration" ? b.path.localeCompare(a.path) : a.path.localeCompare(b.path))
    .slice(0,caps[kind])).slice(0,maxFiles);
}

function extractProse(raw) {
  const selected = [];
  for (const line of raw.replace(/```[\s\S]*?```/g, " ").split(/\r?\n/)) {
    const trimmed = line.trim().replace(/^(?:#+|[-*])\s*/, "");
    if (!trimmed || trimmed.startsWith("|") || trimmed.startsWith("<")
      || /[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b(?:[a-z]+_[a-z_]*(?:key|token|secret)|bearer\s+[a-z0-9_-]{8,})\b/i.test(trimmed)) continue;
    const plain = trimmed.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/[^\s)]+/g, "");
    selected.push(plain.slice(0,260));
    if (selected.join("\n").length >= 2900) break;
  }
  return selected.join("\n").slice(0,3000);
}

function symbols(raw, pattern) {
  return [...new Set([...raw.matchAll(pattern)].map(match => match[1] ?? match[2]))].slice(0,50).join(", ");
}

export function summarizeSource(kind, raw) {
  if (sensitive.test(raw) || raw.includes("\0") || /^version https:\/\/git-lfs.github.com\//.test(raw)) return null;
  switch (kind) {
    case "documentation":
    case "release": return extractProse(raw);
    case "migration": return "Schema objects: " + symbols(raw,
      /\b(?:CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(?:IF NOT EXISTS\s+)?|ALTER\s+TABLE\s+)([a-z_][a-z0-9_]*)/gi);
    case "source": {
      const exported = symbols(raw, /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|class|type|interface|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g);
      const routes = symbols(raw, /(?:pathname|path)\s*===\s*["'](\/[a-z0-9_:/.-]{1,100})["']/gi);
      return [exported && "Exports: " + exported, routes && "Route literals: " + routes].filter(Boolean).join("\n")
        || "Indexed source file. No supported public symbols or route literals detected.";
    }
    case "test": {
      const names = symbols(raw, /\b(?:def\s+(test_[a-z0-9_]+)|(?:test|it)\(["']([\p{L}0-9 ,._()/-]{4,100})["'])/giu);
      return names || "Test file present. No run or coverage result inferred.";
    }
    default: return "Workflow definition present. Results are tracked separately by exact commit.";
  }
}

async function decodeBlob(response, blob) {
  if (response?.sha !== blob || response.encoding !== "base64" || typeof response.content !== "string"
    || !Number.isSafeInteger(response.size) || response.size < 0 || response.size > 56 * 1024) {
    throw new Fault("blob_unverified");
  }
  let data;
  try {
    data = Uint8Array.from(atob(response.content), char => char.charCodeAt(0));
  } catch { throw new Fault("blob_encoding_invalid"); }
  if (data.length !== response.size) throw new Fault("blob_size_mismatch");
  const header = new TextEncoder().encode("blob " + data.length + "\0");
  const object = new Uint8Array(header.length + data.length);
  object.set(header);
  object.set(data, header.length);
  if (await digest(object,"SHA-1") !== blob) throw new Fault("blob_hash_mismatch");
  try { return new TextDecoder("utf-8",{fatal:true}).decode(data); } catch { return null; }
}

function parseCi(response, sha) {
  const run = response?.workflow_runs?.[0];
  if (!Number.isSafeInteger(response?.total_count) || response.total_count < 0
    || !Array.isArray(response.workflow_runs) || response.workflow_runs.length > 1
    || Boolean(response.total_count) !== Boolean(run)) throw new Fault("workflow_metadata_unverified");
  if (!run) return { status:"none", conclusion:null, runId:null, head:sha };
  if (run.head_sha !== sha || !Number.isSafeInteger(run.id) || run.id < 1
    || !["queued","in_progress","completed","requested","waiting","pending"].includes(run.status)
    || ![null,"success","failure","cancelled","skipped","neutral","timed_out","action_required",
      "stale","startup_failure"].includes(run.conclusion)) throw new Fault("workflow_metadata_unverified");
  return { status:run.status, conclusion:run.conclusion, runId:run.id, head:sha };
}

export async function syncRepository(env, readers, ttl = unix()) {
  const db = env.LEDGER;
  const state = await first(db,"SELECT * FROM v2_repo_state WHERE id=1");
  const branch = env.JARVIS_GITHUB_BRANCH || "chatgpt/rc8-development";
  if (!state) throw new Fault("repository_state_missing");
  if (!state.pending_head) {
    const ref = await readers.githubRef(branch);
    const head = ref?.object?.sha;
    if (!gitSha.test(head ?? "") || ref.ref !== "refs/heads/" + branch || ref.object.type !== "commit") {
      throw new Fault("branch_unverified");
    }
    // Record the authenticated head even when separate Actions permissions are missing.
    await execute(query(db,"UPDATE v2_repo_state SET observed_head=?,observed=? WHERE id=1",head,ttl));
    const ciRead = readers.githubRuns(head).then(response => parseCi(response,head)).catch(error =>
      ({ status:"unverified", conclusion:null, runId:null, head, code:error instanceof Fault ? error.code : "ci_read_unverified" }));
    const branchInventory = state.branches ? JSON.parse(state.branches) : null;
    const branchesRead = !branchInventory || ttl - branchInventory.observed >= 86400 || state.head !== head
      ? readers.githubBranches().then(response => {
        if (!Array.isArray(response) || response.length > 50
          || response.some(entry => typeof entry?.name !== "string" || entry.name.length > 255 || !gitSha.test(entry.commit?.sha ?? ""))) {
          throw new Fault("branch_inventory_unverified");
        }
        return { complete: response.length < 50, observed: ttl,
          items:response.map(entry=>({name:entry.name, head:entry.commit.sha})) };
      }).catch(() => null) : Promise.resolve(null);
    // These promises only perform read-only, separately verified metadata requests.
    const [ci, branches] = await Promise.all([ciRead, branchesRead]);
    await execute(query(db,"UPDATE v2_repo_state SET ci=?, branches=COALESCE(?,branches) WHERE id=1",
      JSON.stringify(ci), branches ? JSON.stringify(branches) : null));
    const commit = await readers.githubCommit(head);
    if (commit?.sha !== head || !gitSha.test(commit.tree?.sha ?? "")) throw new Fault("commit_unverified");
    const candidates = planTree(await readers.githubTree(commit.tree.sha), commit.tree.sha);
    // A manually curated index can have the same head but incomplete coverage.
    // Compare the exact admitted manifest before reusing an unchanged commit.
    if (state.head === head && state.branch === branch) {
      const current=await rows(query(db,"SELECT path,blob FROM v2_repo_current ORDER BY path"));
      const existing=new Map(current.map(item=>[item.path,item.blob]));
      if (current.length===candidates.length && candidates.every(item=>existing.get(item.path)===item.blob)) {
        return {source:githubWeb+"/commit/"+head,summary:"Branch head and bounded source manifest unchanged. Existing content reused. Workflow metadata checked separately."};
      }
    }
    const input = JSON.stringify(candidates);
    await batch(db,[
      query(db,"DELETE FROM v2_repo_pending"),
      query(db,`INSERT INTO v2_repo_pending(path,blob,kind)
        SELECT value->>'$.path',value->>'$.blob',value->>'$.kind' FROM json_each(?)`,input),
      query(db,`INSERT OR IGNORE INTO v2_repo_document(path,blob,kind,summary,skipped)
        SELECT value->>'$.path',value->>'$.blob',value->>'$.kind','Document exceeds the ingestion bound.',1
        FROM json_each(?) WHERE value->>'$.oversized'=1`,input),
      query(db,"UPDATE v2_repo_state SET pending_head=?,pending_branch=? WHERE id=1",head,branch),
    ]);
    return { more:true, source:githubWeb+"/commit/"+head,
      summary:"Verified Git tree and staged a bounded source index. Existing blobs will be reused." };
  }

  if (state.pending_branch !== branch) {
    await batch(db,[query(db,"DELETE FROM v2_repo_pending"),
      query(db,"UPDATE v2_repo_state SET pending_head=NULL,pending_branch=NULL WHERE id=1")]);
    return { more:true, summary:"Discarded an unpublished index for a previously configured branch." };
  }

  const missing = await rows(query(db,`SELECT p.path,p.blob,p.kind FROM v2_repo_pending p
    LEFT JOIN v2_repo_document d ON d.path=p.path AND d.blob=p.blob
    WHERE d.blob IS NULL ORDER BY CASE p.kind WHEN 'release' THEN 0 WHEN 'documentation' THEN 1 ELSE 2 END,p.path LIMIT 9`));
  // Preserve completed reads when a later object fails. Two requests run at once.
  for (let i=0; i<Math.min(missing.length,8); i+=2) {
    const results = await Promise.allSettled(missing.slice(i,Math.min(i+2,8)).map(async file => {
      const raw = await decodeBlob(await readers.githubBlob(file.blob),file.blob);
      const summary = raw === null ? null : summarizeSource(file.kind,raw);
      await execute(query(db,`INSERT OR IGNORE INTO v2_repo_document(path,blob,kind,summary,skipped)
        VALUES(?,?,?,?,?)`,file.path,file.blob,file.kind,summary ?? "Excluded by source content checks.",Number(summary === null)));
    }));
    const failed = results.find(result=>result.status==="rejected");
    if (failed) throw failed.reason;
  }
  const source = githubWeb+"/commit/"+state.pending_head;
  if (missing.length > 8) return { more:true, source, summary:"Verified a batch of changed Git blobs. Index is still staging." };
  const events = state.head && state.head!==state.pending_head
    ? [query(db,`INSERT INTO v2_event(id,kind,priority,summary,source,recorded,available)
      VALUES (?,'repository_changed',65,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
      "repo:"+state.pending_head,"Authenticated source index moved from "+state.head.slice(0,12)+" to "+state.pending_head.slice(0,12)
        +". Review changed source and independently check release evidence.",source,ttl,ttl+900)] : [];
  await batch(db,[
    ...events,
    query(db,"DELETE FROM v2_repo_current"),
    query(db,"INSERT INTO v2_repo_current(path,blob) SELECT path,blob FROM v2_repo_pending"),
    query(db,"DELETE FROM v2_repo_pending"),
    query(db,`UPDATE v2_repo_state SET branch=pending_branch,head=pending_head,published=?,
      pending_head=NULL,pending_branch=NULL WHERE id=1`,ttl),
    query(db,`DELETE FROM v2_repo_document AS d WHERE NOT EXISTS
      (SELECT 1 FROM v2_repo_current c WHERE c.path=d.path AND c.blob=d.blob)`),
  ]);
  return { source, summary:"Published a pinned source index. Source, tests, workflow runs and release notes are separate evidence." };
}

const searchable = text => [...new Set((text.toLowerCase().match(/[a-z0-9]{3,32}/g) ?? [])
  .filter(word=>!["what","with","from","and","the","does","this","how","can","about","barbersrewards","saas"].includes(word)))].slice(0,8);
function relevance(column, tokens) {
  return tokens.map(() => "MIN(1,instr(lower("+column+"),?))").join("+") || "0+0";
}

export async function searchKnowledge(db, text, current = unix(), max = 6) {
  const tokens = searchable(text);
  if (!tokens.length) return { terms:tokens, repository:[], memory:[] };
  const [repo, memory] = await batch(db,[
    query(db,`SELECT d.path,d.kind,d.summary,s.head,s.observed_head,s.observed,s.published,
        (${relevance("d.path || ' ' || d.summary",tokens)}) AS score
      FROM v2_repo_current c JOIN v2_repo_document d ON d.path=c.path AND d.blob=c.blob
      JOIN v2_repo_state s ON s.id=1 WHERE d.skipped=0 AND s.head IS NOT NULL AND score>0
      ORDER BY score DESC,CASE d.kind WHEN 'documentation' THEN 0 WHEN 'release' THEN 1 ELSE 2 END,d.path LIMIT ?`, ...tokens,max),
    query(db,`SELECT id,kind,key,content,updated,revision,(${relevance("key || ' ' || content",tokens)}) AS score
      FROM v2_memory WHERE (expires IS NULL OR expires>?) AND score>0
      ORDER BY score DESC,updated DESC,id LIMIT ?`, ...tokens,current,max),
  ]);
  return { terms:tokens, repository:repo.map(entry=>({
    ...entry, evidence: entry.kind === "test" ? "test_definition" : entry.kind === "release" ? "release_document" : "repository_source",
    stale: entry.head !== entry.observed_head || current - entry.observed > 86400,
    source:githubWeb+"/blob/"+entry.head+"/"+entry.path.split("/").map(encodeURIComponent).join("/"),
  })), memory:memory.map(entry=>({...entry,evidence:"owner_record",confidence:"owner-supplied"})) };
}

const memoryKinds = new Set(["fact","preference","objective","decision","conversation","work","strategy",
  "relationship","research","feedback","product","incident","performance"]);
export async function saveMemory(db, input, now = unix()) {
  if (!exactObject(input,["kind","key","content"],["id","revision","retainDays"]) || !memoryKinds.has(input.kind)
    || typeof input.key!=="string" || !/^[a-z0-9][a-z0-9 ._/-]{0,79}$/.test(input.key) || !cleanText(input.content,2000)
    || sensitive.test(input.content)
    || (input.id !== undefined && (typeof input.id!=="string" || !uuid.test(input.id) || !Number.isSafeInteger(input.revision) || input.revision < 1))
    || (input.id === undefined && input.revision !== undefined)) throw new Fault("memory_input_invalid",400);
  const days = input.retainDays ?? (["conversation","relationship","feedback"].includes(input.kind) ? 90 : 365);
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) throw new Fault("memory_retention_invalid",400);
  const content = input.content.trim();
  if (input.id) {
    const item = await first(db,`UPDATE v2_memory SET content=?,revision=revision+1,updated=?,expires=?
      WHERE id=? AND kind=? AND key=? AND revision=? AND expires>? RETURNING id,kind,key,content,revision,updated,expires`,
    content,now,now+days*86400,input.id,input.kind,input.key,input.revision,now);
    if (!item) throw new Fault("memory_revision_conflict",409);
    return item;
  }
  const id = crypto.randomUUID();
  const item = await first(db,`INSERT INTO v2_memory(id,kind,key,content,updated,expires)
    SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM v2_memory WHERE expires>?)<400
    ON CONFLICT(kind,key) DO UPDATE SET id=excluded.id,content=excluded.content,revision=1,
      updated=excluded.updated,expires=excluded.expires WHERE v2_memory.expires<=excluded.updated
    RETURNING id,kind,key,content,revision,updated,expires`,id,input.kind,input.key,content,now,now+days*86400,now);
  if (item) return item;
  const existing = await first(db,`SELECT id,kind,key,content,revision,updated,expires FROM v2_memory
    WHERE kind=? AND key=? AND expires>?`,input.kind,input.key,now);
  if (existing?.content === content) return existing;
  throw new Fault(existing ? "memory_contradiction_review_required" : "memory_capacity_reached",409);
}

export async function removeMemory(db,id,revision) {
  if (typeof id!=="string" || !uuid.test(id) || !Number.isSafeInteger(revision) || revision < 1) throw new Fault("memory_input_invalid",400);
  const result = await batch(db,[
    query(db,`INSERT INTO v2_audit(action,reference) SELECT 'memory_removed',id FROM v2_memory WHERE id=? AND revision=?`,id,revision),
    query(db,"DELETE FROM v2_memory WHERE id=? AND revision=? RETURNING id",id,revision),
  ]);
  if (!result[1].length) throw new Fault("memory_revision_conflict",409);
}

const feature = /\b(pric(?:e|ing)|fees?|bookings?|appointments?|loyalty|marketplace|walk[- ]?ins?|payments?|reminders?|no[- ]?shows?|cancellations?|clients?|commission|subscription|online booking)\b/i;
const price = /(?:A\$|AU\$|AUD\s*|\$|£|€)\s*\d+(?:[.,]\d{1,2})?|\b\d+(?:\.\d+)?\s*%/i;
const entities = { amp:"&", quot:'"', apos:"'", nbsp:" ", pound:"£", euro:"€", dollar:"$", ndash:"–", mdash:"—" };

function decodeEntities(text) {
  return text.replace(/&(#(?:x[0-9a-f]{1,6}|[0-9]{1,6})|[a-z]+);/gi,(_,entity)=>{
    if (Object.hasOwn(entities,entity)) return entities[entity];
    const value = entity[1]?.toLowerCase()==="x" ? Number.parseInt(entity.slice(2),16) : Number(entity.slice(1));
    return entity[0]==="#" && value>=32 && value<0x110000 ? String.fromCodePoint(value) : " ";
  });
}

function timelyContent(html) {
  const text = [];
  for (const match of html.matchAll(/\bdata-umbraco=(?:"([^"]{200,25000})"|'([^']{200,25000})')/g)) {
    let value;
    try { value = JSON.parse(decodeEntities(match[1] ?? match[2])); } catch { continue; }
    if (!Array.isArray(value?.Faqs)) continue;
    for (const faq of value.Faqs.slice(0,16)) {
      if (typeof faq?.Question==="string" && typeof faq.Answer==="string") {
        text.push(faq.Question+" "+faq.Answer.replace(/<[^>]+>/g," "));
      }
    }
  }
  return text.join("\n");
}

export function extractMarket(html, provider) {
  const text = decodeEntities(html
    .replace(/\sdata-umbraco=(?:"[^"]*"|'[^']*')/g,"")
    .replace(/<!--[\s\S]*?-->|<(script|style|noscript|svg|template|header|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ")
    .replace(/<\/(?:h[1-6]|div|p|li|section|article|td)>|<br\s*\/?>/gi,"\n")
    .replace(/<[^>]+>/g," ")) + (provider==="timely" ? "\n"+timelyContent(html) : "");
  if (/captcha|verify (?:that )?you are human|just a moment\.\.\./i.test(text.slice(0,450))) {
    throw new Fault("public_source_challenge");
  }
  const candidates = text.split("\n").map(line=>line.replace(/[\s\u200b]+/g," ").trim())
    .filter(line => line.length >= 12 && line.length <= 350 && feature.test(line) && !sensitive.test(line)
      && !/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(line));
  const unique = [...new Set(candidates)];
  const pricing = unique.filter(line=>price.test(line)).slice(0,7);
  const capabilities = unique.filter(line=>!price.test(line)).slice(0,8);
  if (pricing.length + capabilities.length < 2) throw new Fault("public_content_unverified");
  return { pricing, capabilities };
}

export async function captureMarket(db, readers, code, now = unix()) {
  const source = competitors[code];
  if (!source) throw new Fault("source_not_allowed",403);
  const day = isoDay(now);
  const previous = await first(db,"SELECT day,digest,changed FROM v2_market WHERE provider=? ORDER BY checked DESC LIMIT 1",code);
  if (previous?.day === day) return { reused: true, changed: Boolean(previous.changed),digest:previous.digest };
  const notes = { ...(extractMarket(await readers.market(code),code)),
    market:code==="square"?"Australia":code==="booksy"?"Provider site · currency/market unconfirmed":"Provider site · verify locality" };
  const key = await digest(JSON.stringify(notes));
  const changed = !!previous && previous.digest !== key;
  await batch(db,[
    query(db,`INSERT INTO v2_market(provider,day,url,digest,notes,changed,checked) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(provider,day) DO NOTHING`,code,day,source.url,key,JSON.stringify(notes),Number(changed),now),
    ...(changed ? [query(db,`INSERT INTO v2_event(id,kind,priority,summary,source,recorded,available)
      SELECT ?,'competitor_changed',45,?,?,?,? WHERE changes()=1 ON CONFLICT(id) DO NOTHING`,
      "market:"+code+":"+key,source.name+" published different pricing or capability excerpts. Check locality and meaning before using the change.",
      source.url,now,now+900)] : []),
  ]);
  return { reused:false, changed, digest:key };
}
