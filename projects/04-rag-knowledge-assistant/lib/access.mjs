import { timingSafeEqual } from "node:crypto";
import { MAX_PDF_BYTES } from "./pdf.mjs";

// One user, one process. Never trust proxy headers as client identities.
// Share fixed, bounded buckets across route bundles and hot reloads.
const windows = globalThis[Symbol.for("rag.limits")] ??= new Map();
const limits = { read: 120, ask: 30, evaluate: 60, write: 12, auth: 10 };
const sizes = { question: 8192, document: 320 * 1024, pdf: MAX_PDF_BYTES + 65536 };

function failure(status, error, headers) {
  return Response.json({ error }, { status, headers });
}

export function throttle(bucket, now = Date.now(), state = windows) {
  let entry = state.get(bucket);
  if (!entry || now >= entry.until) {
    entry = { until: now + 60000, count: 0 };
    state.set(bucket, entry);
  }
  if (++entry.count > limits[bucket]) {
    return failure(429, "Too many requests. Wait a minute and retry.", {
      "retry-after": String(Math.ceil((entry.until - now) / 1000)),
    });
  }
}

export function checkAccess(request) {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i.test(host) ||
      (origin !== null && origin !== new URL(request.url).protocol + "//" + host) ||
      (site && !["same-origin", "none"].includes(site))) {
    return failure(403, "Use the local app from the same origin.");
  }
  const key = process.env.RAG_ACCESS_TOKEN;
  if (key !== undefined) {
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(key)) {
      return failure(503, "Set a valid RAG_ACCESS_TOKEN or remove the setting for local access.");
    }
    const actual = Buffer.from(request.headers.get("authorization") || "");
    const expected = Buffer.from("Bearer " + key);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return throttle("auth") || failure(401, "Enter the local access token.", { "www-authenticate": "Bearer" });
    }
  }
}

async function readInput(request, kind) {
  const contentType = request.headers.get("content-type") || "";
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (mime !== (kind === "pdf" ? "multipart/form-data" : "application/json")) {
    return failure(415, kind === "pdf" ? "Expected a multipart PDF upload." : "Expected JSON.");
  }
  const limit = sizes[kind];
  const tooLarge = () => failure(413, "Request exceeds the size limit.");
  if (Number(request.headers.get("content-length")) > limit) return tooLarge();
  if (!request.body) return failure(400, "Missing request body.");
  const reader = request.body.getReader();
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)]);
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const chunks = [];
    let length = 0;
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        cancel();
        return tooLarge();
      }
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks, length);
    if (kind === "pdf") {
      const form = await new Response(bytes, { headers: { "content-type": contentType } }).formData();
      if ([...form.keys()].length !== 1 || !form.has("file")) return failure(400, "Upload one PDF file.");
      return form.get("file");
    }
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.values(body).some(value => typeof value === "string" && /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))) {
      return failure(400, "Expected a JSON object without binary control characters.");
    }
    return body;
  } catch {
    return signal.aborted ? failure(408, "Upload interrupted.") : failure(400, "Malformed request body.");
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function localRoute(bucket, kind, handler) {
  return async function handle(request) {
    try {
      let response = checkAccess(request) || throttle(bucket);
      if (!response) {
        const input = kind ? await readInput(request, kind) : undefined;
        response = input instanceof Response ? input : await handler(request, input);
      }
      response.headers.set("cache-control", "no-store, no-transform");
      response.headers.set("x-content-type-options", "nosniff");
      return response;
    } catch {
      return failure(500, "Local request failed.", { "cache-control": "no-store" });
    }
  };
}

export function validId(id) {
  return typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
}
