import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const headers = { host: "localhost:3000", "content-type": "application/json" };
const url = "http://localhost:3000";
const post = body => new Request(url, { method: "POST", headers, body: JSON.stringify(body) });

test("isolated file workflow, deduplication, shared evaluation, citations and deletion", async t => {
  // The file store resolves its root at import. Never use the developer's real index.
  const temp = await mkdtemp(join(tmpdir(), "rag-test-"));
  const cwd = process.cwd();
  process.chdir(temp);
  t.after(async () => {
    process.chdir(cwd);
    await rm(temp, { recursive: true, force: true });
  });
  delete process.env.RAG_ACCESS_TOKEN;
  process.env.RAG_STORAGE = "file";
  const docs = await import("../app/api/documents/route.js");
  const { POST: ask } = await import("../app/api/ask/route.js");
  const { POST: evaluate } = await import("../app/api/evaluate/route.js");
  const { POST: stream } = await import("../app/api/ask/stream/route.js");
  let embeds = 0, chats = 0;
  t.mock.method(globalThis, "fetch", async (path, options) => {
    const payload = JSON.parse(options.body);
    if (path.endsWith("/api/embed")) {
      embeds++;
      return Response.json({ embeddings: payload.input.map(text => text === "Unrelated?" ? [0,1] : [1,0]) });
    }
    chats++;
    const message = { content: "The code is 731 [1]." };
    return payload.stream ? new Response(JSON.stringify({ message, done: true }) + "\n") : Response.json({ message });
  });
  const doc = { title: "Trial", text: "Use the acceptance code 731 for the final release." };
  const question = "What is the acceptance code?";
  const response = await docs.POST(post(doc));
  assert.equal(response.status, 201);
  const { document } = await response.json();
  assert.equal((await (await docs.POST(post(doc))).json()).created, false);
  const before = embeds;
  const input = { question, strategy: "compare", expectedDocumentId: document.id };
  const { results } = await (await evaluate(post(input))).json();
  assert.deepEqual(results.map(row => [row.strategy, row.retrieval.rank]), [["semantic", 1], ["hybrid", 1]]);
  assert.equal(embeds - before, 1);
  assert.equal((await evaluate(post({ ...input, generate: true }))).status, 400);
  assert.equal((await (await ask(post({ question: "Unrelated?" }))).json()).grounded, false);
  assert.equal(chats, 0);
  const result = await (await ask(post({ question }))).json();
  assert.equal(result.strategy, "semantic");
  assert.equal(result.sources[0].citation, 1);
  const ndjson = await (await stream(post({ question, strategy: "hybrid" }))).text();
  const events = ndjson.trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.type), ["sources", "token", "done"]);
  assert.equal(events[1].text, result.answer);
  const deleted = await docs.DELETE(new Request(url + "?id=" + document.id, { headers, method: "DELETE" }));
  assert.equal(deleted.status, 200);
  assert.equal((await ask(post({ question }))).status, 409);
});
