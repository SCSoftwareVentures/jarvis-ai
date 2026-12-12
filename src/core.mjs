export class Fault extends Error {
  constructor(code, status = 503, retry = false) {
    super(code);
    this.code = code;
    this.status = status;
    this.retry = retry;
  }
}

const encoder = new TextEncoder();
export const byteLength = text => encoder.encode(text).length;
export const unix = () => Math.floor(Date.now() / 1000);
export const isoDay = epoch => new Date(epoch * 1000).toISOString().slice(0, 10);
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const gitSha = /^[0-9a-f]{40}$/;

export async function digest(value, algorithm = "SHA-256") {
  const input = typeof value === "string" ? encoder.encode(value) : value;
  return [...new Uint8Array(await crypto.subtle.digest(algorithm, input))]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function cleanText(value, max) {
  return typeof value === "string" && value.trim() && byteLength(value.trim()) <= max
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
    ? value.trim() : null;
}

export function exactObject(value, required = [], optional = []) {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

export async function readText(stream, max) {
  if (!stream) throw new Fault("missing_body", 400);
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > max) {
        void reader.cancel().catch(() => {});
        throw new Fault("body_too_large", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export const query = (db, sql, ...args) => db.prepare(sql).bind(...args);
export const first = (db, sql, ...args) => query(db, sql, ...args).first();

export async function execute(statement) {
  const result = await statement.run();
  if (!result?.success) throw new Fault("storage_write_unconfirmed");
  return result;
}

export async function batch(db, statements) {
  const result = await db.batch(statements);
  if (result.length !== statements.length || !result.every(entry => entry.success)) {
    throw new Fault("storage_batch_unconfirmed");
  }
  return result.map(entry => entry.results ?? []);
}

export async function rows(statement) {
  const result = await statement.all();
  if (!result?.success) throw new Fault("storage_read_unconfirmed");
  return result.results;
}

export async function isEnabled(db) {
  return (await first(db, "SELECT enabled FROM control WHERE id=1"))?.enabled === 1;
}

// Detection is a backstop alongside an exact repository path allowlist and data minimisation.
export const sensitive = /(?:ghp_|ghs_|github_pat_|sk_live_|rk_live_|sk-proj-|AIza|xox[baprs]-)[a-z0-9_-]{16,}|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{12,}|\bAKIA[A-Z0-9]{16}\b|\b(?:password|apikey|token|secret)\s*[:=]\s*["'][^\s"']{20,}["']/i;
