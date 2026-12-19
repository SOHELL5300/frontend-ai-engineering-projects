import test from "node:test";
import assert from "node:assert/strict";
import { checkAccess, localRoute, throttle } from "../lib/access.mjs";
import { GET as health } from "../app/api/health/route.js";
import { GET as list, POST as add, DELETE as remove } from "../app/api/documents/route.js";
import { POST as upload } from "../app/api/documents/pdf/route.js";
import { POST as ask } from "../app/api/ask/route.js";
import { POST as stream } from "../app/api/ask/stream/route.js";
import { POST as evaluate } from "../app/api/evaluate/route.js";

const url = "http://127.0.0.1:3000";
const headers = { host: "127.0.0.1:3000", origin: url };
const request = (extra = {}) => new Request(url, { headers: { ...headers, ...extra } });
function post(body, extra) {
  return new Request(url, { method: "POST", body, duplex: "half",
    headers: { ...headers, "content-type": "application/json", ...extra } });
}
delete process.env.RAG_ACCESS_TOKEN;

test("restricts host, origin and browser fetch site before reading a request", () => {
  assert.equal(checkAccess(request()), undefined);
  for (const extra of [{ host: "example.org" }, { origin: "null" }, { origin: "http://127.0.0.1:3001" },
    { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }]) {
    assert.equal(checkAccess(request(extra)).status, 403);
  }
});

test("every endpoint enforces the optional token and invalid configurations fail closed", async () => {
  try {
    process.env.RAG_ACCESS_TOKEN = "";
    assert.equal(checkAccess(request()).status, 503);
    const secret = "a".repeat(40);
    process.env.RAG_ACCESS_TOKEN = secret;
    for (const handler of [health, list, add, remove, upload, ask, stream, evaluate]) {
      const result = await handler(request());
      assert.equal(result.status, 401);
      assert.match(result.headers.get("cache-control"), /no-store/);
      assert.ok(!(await result.text()).includes(secret));
    }
    assert.equal(checkAccess(request({ authorization: "Bearer " + "b".repeat(40) })).status, 401);
    assert.equal(checkAccess(request({ authorization: "Bearer " + secret })), undefined);
  } finally {
    delete process.env.RAG_ACCESS_TOKEN;
  }
});

test("rate limits are independent, include Retry-After and reset", () => {
  const state = new Map();
  for (let i = 0; i < 12; i++) assert.equal(throttle("write", 0, state), undefined);
  const response = throttle("write", 1500, state);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "59");
  assert.equal(throttle("read", 2000, state), undefined);
  assert.equal(throttle("write", 60000, state), undefined);
});

test("JSON rejects malformed, oversized, wrong type and binary input before model calls", async () => {
  for (const body of ["{", "[]", "null", JSON.stringify({ question: "Null\0byte" })]) {
    assert.equal((await ask(post(body))).status, 400);
  }
  assert.equal((await stream(post("{}", { "content-type": "text/plain" }))).status, 415);
  assert.equal((await ask(post("{}", { "content-length": "9000" }))).status, 413);
  assert.equal((await add(post(JSON.stringify({ title: "OK", text: "x".repeat(50001) })))).status, 400);
  assert.equal((await remove(new Request(url + "?id=" + "-".repeat(36), { headers }))).status, 400);
  assert.equal((await evaluate(post('{"generate":"false"}'))).status, 400);
});

test("actual streamed bytes are bounded even with absent or understated length", async () => {
  for (const [handler, mime, size] of [
    [stream, "application/json", 8192],
    [upload, "multipart/form-data", 4 * 1024 * 1024 + 65536],
  ]) {
    let cancelled = false;
    const source = new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(size)); c.enqueue(new Uint8Array(1)); },
      cancel() { cancelled = true; },
    });
    const result = await handler(post(source, { "content-type": mime, ...(handler === upload ? { "content-length": "5" } : {}) }));
    assert.equal(result.status, 413);
    assert.equal(cancelled, true);
  }
});

test("PDF endpoint requires one file, a valid signature and bounded name", async () => {
  for (const [count, name, status] of [[2, "two.pdf", 400], [1, "bad.pdf", 415], [1, "a".repeat(255) + ".pdf", 400]]) {
    const form = new FormData();
    for (let i = 0; i < count; i++) form.append("file", new Blob(["This is plain text."], { type: "application/pdf" }), name);
    assert.equal((await upload(new Request(url, { method: "POST", headers, body: form }))).status, status);
  }
});

test("unexpected errors do not include private details", async () => {
  const route = localRoute("read", null, () => { throw new Error("private"); });
  const response = await route(request());
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /private/);
});
