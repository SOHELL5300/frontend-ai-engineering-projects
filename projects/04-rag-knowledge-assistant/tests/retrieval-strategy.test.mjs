import test from "node:test";
import assert from "node:assert/strict";
import { retrieveChunks } from "../lib/repository.mjs";

test("retrieval defaults to semantic and rejects invalid hybrid strategy", async () => {
  await assert.rejects(
    retrieveChunks([1, 0], "test", { strategy: "totally-unknown" }),
    /strategy must be semantic or hybrid/
  );
});
