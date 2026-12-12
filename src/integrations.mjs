import { Fault, execute, first, gitSha, isEnabled, query, readText, unix } from "./core.mjs";

export const repository = "SCSoftwareVentures/BarbersRewards-SaaS";
const githubBase = "https://api.github.com/repos/" + repository;
export const competitors = Object.freeze({
  square: { name: "Square Appointments", url: "https://squareup.com/au/en/appointments/pricing" },
  fresha: { name: "Fresha", url: "https://www.fresha.com/pricing" },
  booksy: { name: "Booksy", url: "https://biz.booksy.com/pricing" },
  timely: { name: "Timely", url: "https://www.gettimely.com/pricing/" },
});

const credential = value => typeof value === "string" && /^[!-~]{8,2048}$/.test(value);
const accountKey = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const simpleId = value => typeof value === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(value);
const credentialName = {
  github: "GITHUB_READ_TOKEN",
  cloudflare: "CLOUDFLARE_READ_TOKEN",
  stripe: "STRIPE_READ_TOKEN",
  gmail: "GMAIL_READ_ACCESS_TOKEN",
  searchConsole: "SEARCH_CONSOLE_READ_ACCESS_TOKEN",
  analytics: "BARBERSREWARDS_ANALYTICS_READ_TOKEN",
};

function ownerOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.origin === value && !url.port
      && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)) return url;
  } catch {}
  return null;
}

export const providerNames = ["github", "market", "stripe", "analytics", "cloudflare", "gmail", "searchConsole"];

export function providerConfigured(env, provider) {
  if (provider === "market") return true;
  if (!Object.hasOwn(credentialName, provider) || !credential(env[credentialName[provider]])) return false;
  switch (provider) {
    case "stripe": return /^rk_(?:live|test)_[A-Za-z0-9]+$/.test(env.STRIPE_READ_TOKEN);
    case "cloudflare": return accountKey(env.CLOUDFLARE_ACCOUNT_ID) && simpleId(env.CLOUDFLARE_WORKER_NAME);
    case "gmail": return simpleId(env.GMAIL_READ_LABEL_ID);
    case "searchConsole": return searchProperty(env.SEARCH_CONSOLE_PROPERTY);
    case "analytics": return !!ownerOrigin(env.BARBERSREWARDS_ANALYTICS_ORIGIN);
    default: return true;
  }
}

function searchProperty(property) {
  return typeof property === "string" && property.length <= 256
    && (/^sc-domain:[a-z0-9.-]+\.[a-z]{2,}$/.test(property)
        || (property.endsWith("/") && !!ownerOrigin(property.slice(0,-1))));
}

function httpError(response) {
  const status = response.status;
  if (status === 401) return new Fault("credential_expired_or_invalid", 503);
  if (status === 403 && response.headers.get("x-ratelimit-remaining") !== "0") {
    return new Fault("permission_denied", 503);
  }
  if (status === 404) return new Fault("resource_missing_or_hidden", 503);
  if (status === 429 || status === 403) {
    const fault = new Fault("provider_rate_limited", 503, true);
    const retry = response.headers.get("retry-after");
    const seconds = /^\d+$/.test(retry ?? "") ? Number(retry) : (Date.parse(retry) - Date.now()) / 1000;
    fault.retryAfter = Math.min(86400, Math.max(300, Number.isFinite(seconds) ? Math.ceil(seconds) : 900));
    return fault;
  }
  return new Fault(status >= 500 ? "provider_unavailable" : "unexpected_http_status", 503, status >= 500);
}

export function createReaders(env, transport = fetch) {
  async function get(provider, url, { max = 128 * 1024, accept = "application/json", headers = {} } = {}) {
    if (env.JARVIS_READS !== "enabled") throw new Fault("read_operations_disabled", 409);
    if (!providerConfigured(env, provider)) throw new Fault("configuration_missing", 503);
    if (!await isEnabled(env.LEDGER)) throw new Fault("automation_paused", 409, true);
    const key = credentialName[provider];
    const signal = AbortSignal.timeout(6500);
    try {
      const response = await transport(url, {
        method: "GET", redirect: "manual", cache: "no-store", signal,
        headers: {
          Accept: accept, "User-Agent": "JARVIS-Omega/2.0 (read-only)",
          ...(key ? { Authorization: "Bearer " + env[key] } : {}), ...headers,
        },
      });
      if (!response.ok) {
        if (response.body) void response.body.cancel().catch(() => {});
        throw httpError(response);
      }
      const type = response.headers.get("content-type") ?? "";
      const html = accept.startsWith("text/html");
      if (!(html ? type.toLowerCase().includes("text/html") : /(?:\/|\+)json(?:;|$)/i.test(type))) {
        if (response.body) void response.body.cancel().catch(() => {});
        throw new Fault("unexpected_content_type");
      }
      const value = await readText(response.body, max);
      return html ? value : JSON.parse(value);
    } catch (error) {
      if (signal.aborted) throw new Fault("provider_timeout", 503, true);
      if (error instanceof Fault) {
        if (error.status === 413) throw new Fault("provider_response_limit");
        throw error;
      }
      if (error instanceof SyntaxError) throw new Fault("provider_invalid_json");
      // Never persist provider bodies or arbitrary exceptions, which may include secrets.
      throw new Fault("provider_transport_error", 503, true);
    }
  }

  const github = (path, max) => get("github", githubBase + path, {
    max, accept: "application/vnd.github+json", headers: { "X-GitHub-Api-Version": "2022-11-28" },
  });

  return Object.freeze({
    async githubRef(branch) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_./-]{0,99}$/.test(branch) || branch.split("/").some(
        part => part === "" || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock"),
      ) || branch.includes("..")) throw new Fault("branch_configuration_invalid");
      const path = branch.split("/").map(encodeURIComponent).join("/");
      return github("/git/ref/heads/" + path);
    },
    githubBranches: () => github("/branches?per_page=50"),
    githubRuns: head => {
      if (!gitSha.test(head)) throw new Fault("commit_unverified");
      return github("/actions/runs?head_sha=" + head + "&per_page=1", 96 * 1024);
    },
    githubCommit: sha => {
      if (!gitSha.test(sha)) throw new Fault("commit_unverified");
      return github("/git/commits/" + sha);
    },
    githubTree: sha => {
      if (!gitSha.test(sha)) throw new Fault("tree_unverified");
      return github("/git/trees/" + sha + "?recursive=1", 384 * 1024);
    },
    githubBlob: sha => {
      if (!gitSha.test(sha)) throw new Fault("blob_unverified");
      return github("/git/blobs/" + sha, 100 * 1024);
    },
    market(source) {
      if (!Object.hasOwn(competitors, source)) throw new Fault("source_not_allowed", 403);
      return get("market", competitors[source].url, { max: 1152 * 1024, accept: "text/html" });
    },
    async provider(provider) {
      switch (provider) {
        case "stripe": {
          // One bounded page. A partial account is reported as unavailable for totals.
          const source = "https://api.stripe.com/v1/subscriptions";
          const result = await get(provider,
            source + "?limit=50&status=all&expand%5B%5D=data.latest_invoice", { max: 384 * 1024 });
          return {
            value: { mode: env.STRIPE_READ_TOKEN.startsWith("rk_live_") ? "live" : "test", ...stripeMetrics(result, env.STRIPE_READ_TOKEN.startsWith("rk_live_")) },
            source: "https://docs.stripe.com/api/subscriptions/list",
          };
        }
        case "cloudflare": {
          if (!providerConfigured(env, provider)) throw new Fault("configuration_missing");
          const source = "https://api.cloudflare.com/client/v4/accounts/" + env.CLOUDFLARE_ACCOUNT_ID
            + "/workers/scripts/" + encodeURIComponent(env.CLOUDFLARE_WORKER_NAME) + "/deployments";
          const response = await get(provider, source);
          const deployed = response?.result?.deployments?.[0];
          if (response.success !== true || !Array.isArray(deployed?.versions) || !deployed.versions.length
            || deployed.versions.length > 10 || deployed.versions.some(version =>
              !/^[a-f0-9-]{36}$/.test(version.version_id) || !Number.isFinite(version.percentage)
              || version.percentage <= 0 || version.percentage > 100)
            || Math.abs(deployed.versions.reduce((total, version) => total + version.percentage, 0) - 100) > 0.01) {
            throw new Fault("deployment_metadata_unverified");
          }
          return { value: { versions: deployed.versions.map(({version_id,percentage}) => ({version_id,percentage})) },
            source: "https://developers.cloudflare.com/workers/configuration/versions-and-deployments/" };
        }
        case "gmail": {
          if (!providerConfigured(env, provider)) throw new Fault("configuration_missing");
          const label = env.GMAIL_READ_LABEL_ID;
          const response = await get(provider, "https://gmail.googleapis.com/gmail/v1/users/me/labels/" + encodeURIComponent(label));
          if (response.id !== label || !count(response.messagesTotal) || !count(response.messagesUnread)
            || response.messagesUnread > response.messagesTotal) throw new Fault("mail_metadata_unverified");
          return { value: { total: response.messagesTotal, unread: response.messagesUnread },
            source: "https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/get" };
        }
        case "searchConsole": {
          if (!providerConfigured(env, provider)) throw new Fault("configuration_missing");
          const property = env.SEARCH_CONSOLE_PROPERTY;
          const response = await get(provider, "https://searchconsole.googleapis.com/webmasters/v3/sites/" + encodeURIComponent(property));
          if (response.siteUrl !== property || !["siteOwner","siteFullUser","siteRestrictedUser"].includes(response.permissionLevel)) {
            throw new Fault("search_property_unverified");
          }
          return { value: { access: response.permissionLevel },
            source: "https://developers.google.com/webmaster-tools/v1/sites/get" };
        }
        case "analytics": {
          if (!providerConfigured(env, provider)) throw new Fault("configuration_missing");
          const source = env.BARBERSREWARDS_ANALYTICS_ORIGIN + "/api/jarvis/v1/aggregates";
          return { value: analyticsMetrics(await get(provider, source)), source };
        }
        default: throw new Fault("operation_not_allowed", 403);
      }
    },
  });
}

const count = number => Number.isSafeInteger(number) && number >= 0;
const knownStatuses = new Set(["active","trialing","past_due","unpaid","canceled","incomplete","incomplete_expired","paused"]);

// Monetary values stay in AUD cents. Unsupported, incomplete or ambiguous recurring prices
// suppress totals, while raw Stripe customer and subscription objects are never persisted.
export function stripeMetrics(response, liveMode = null) {
  if (response?.object !== "list" || !Array.isArray(response.data) || response.data.length > 50
    || typeof response.has_more !== "boolean") throw new Fault("subscription_payload_unverified");
  if (response.has_more) return { coverage: "partial", mrrCents: null, arrCents: null, paying: null, trials: null };

  const paying = new Set();
  const trials = new Set();
  const seen = new Set();
  let mrr = 0;
  let unsupported = 0;
  for (const subscription of response.data) {
    if (!/^sub_[A-Za-z0-9]+$/.test(subscription?.id) || seen.has(subscription.id)
      || !/^cus_[A-Za-z0-9]+$/.test(subscription.customer) || !knownStatuses.has(subscription.status)
      || typeof subscription.livemode !== "boolean" || (liveMode!==null && liveMode!==subscription.livemode)) throw new Fault("subscription_payload_unverified");
    seen.add(subscription.id);
    if (subscription.status === "trialing") {
      trials.add(subscription.customer);
      continue;
    }
    if (subscription.status !== "active") continue;
    const invoice = subscription.latest_invoice;
    if (!invoice || typeof invoice !== "object" || !count(invoice.amount_paid)) {
      unsupported++;
      continue;
    }
    if (invoice.status !== "paid" || invoice.amount_paid === 0) continue;
    paying.add(subscription.customer);
    const items = subscription.items?.data;
    if (invoice.currency !== "aud" || !Array.isArray(items) || !items.length || subscription.items.has_more !== false
      || !Array.isArray(subscription.discounts) || subscription.discounts.length !== 0) {
      unsupported++;
      continue;
    }
    const amounts = items.map(item => {
      const price = item?.price;
      const interval = price?.recurring?.interval;
      const intervalCount = price?.recurring?.interval_count;
      if (price?.currency !== "aud" || price.billing_scheme !== "per_unit"
        || price.recurring?.usage_type !== "licensed" || !["month","year"].includes(interval)
        || !count(intervalCount) || !intervalCount || !count(price.unit_amount)
        || price.transform_quantity != null || !Array.isArray(item.discounts) || item.discounts.length
        || !count(item.quantity) || !item.quantity || !Number.isSafeInteger(price.unit_amount * item.quantity)) return null;
      return price.unit_amount * item.quantity / (intervalCount * (interval === "year" ? 12 : 1));
    });
    if (amounts.includes(null)) unsupported++;
    else mrr += amounts.reduce((sum, amount) => sum + amount, 0);
  }
  if (!Number.isSafeInteger(Math.round(mrr * 12))) throw new Fault("monetary_range_unverified");
  return { coverage: unsupported ? "unsupported_pricing" : "complete", currency: "AUD",
    mrrCents: unsupported ? null : Math.round(mrr), arrCents: unsupported ? null : Math.round(mrr * 12),
    paying: unsupported ? null : paying.size, trials: [...trials].filter(customer => !paying.has(customer)).length };
}

export function analyticsMetrics(payload) {
  const start = payload?.windowStart;
  const end = payload?.windowEnd;
  const validDay = value => typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  if (payload?.schemaVersion !== 1 || payload.currency !== "AUD" || !validDay(start) || !validDay(end) || start > end
    || end > new Date().toISOString().slice(0,10)) throw new Fault("aggregate_payload_unverified");
  const fields = ["startingPaid","churned","trialsEligible","trialsConverted","newPaid","revenueCents",
    "priorRevenueCents","operatingCostCents","acquisitionCostCents","variableCostCents"];
  const totals = Object.fromEntries(fields.map(key => [key, payload[key] ?? null]));
  if (Object.values(totals).some(value => value !== null && !count(value))
    || (totals.churned !== null && totals.churned > (totals.startingPaid ?? -1))
    || (totals.trialsConverted !== null && totals.trialsConverted > (totals.trialsEligible ?? -1))) {
    throw new Fault("aggregate_payload_unverified");
  }
  const divide = (a,b) => a !== null && b > 0 ? a / b : null;
  const churn = divide(totals.churned, totals.startingPaid);
  const margin = totals.revenueCents !== null && totals.variableCostCents !== null
    ? divide(totals.revenueCents - totals.variableCostCents, totals.revenueCents) : null;
  return {
    windowStart: start, windowEnd: end, currency: "AUD", ...totals, churn,
    trialConversion: divide(totals.trialsConverted, totals.trialsEligible),
    growth: totals.revenueCents === null ? null : divide(totals.revenueCents - totals.priorRevenueCents, totals.priorRevenueCents),
    cacCents: divide(totals.acquisitionCostCents, totals.newPaid),
    contributionMargin: margin,
    // A simple steady-state estimate, using the same complete measurement window.
    estimatedLtvCents: churn > 0 && margin >= 0 && margin !== null && totals.startingPaid > 0
      ? totals.revenueCents / totals.startingPaid * margin / churn : null,
  };
}

export async function checkCircuit(db, provider, now = unix()) {
  const record = await first(db,"SELECT retry_after FROM v2_integration WHERE provider=?",provider);
  if (record?.retry_after > now) {
    const fault = new Fault("provider_cooldown", 503, true);
    fault.retryAfter = record.retry_after - now;
    throw fault;
  }
}

export async function markProvider(db, provider, fault = null, now = unix()) {
  const code = fault?.code ?? "verified";
  if (["automation_paused","provider_cooldown","read_operations_disabled"].includes(code)) return;
  const status = fault
    ? code === "configuration_missing" ? "disconnected" : code === "credential_expired_or_invalid"
      ? "reauthorisation_needed" : code === "permission_denied" ? "permission_required" : "degraded"
    : "verified";
  await execute(query(db, `
    INSERT INTO v2_integration(provider,status,code,failures,checked,last_verified,retry_after)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(provider) DO UPDATE SET status=excluded.status,code=excluded.code,
      failures=CASE WHEN excluded.failures=0 THEN 0 ELSE MIN(10,v2_integration.failures+1) END,
      checked=excluded.checked,last_verified=COALESCE(excluded.last_verified,v2_integration.last_verified),
      retry_after=CASE WHEN excluded.failures=0 THEN 0 ELSE MAX(excluded.retry_after,
        excluded.checked+MIN(7200,300 * (1 << MIN(5,v2_integration.failures)))) END
  `, provider,status,code,Number(!!fault),now,fault ? null : now,fault ? now+(fault.retryAfter ?? 300) : 0));
}
