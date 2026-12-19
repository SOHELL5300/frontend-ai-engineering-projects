import test from "node:test";
import assert from "node:assert/strict";
import { benchmark, cases } from "../lib/benchmark.mjs";

test("eight labeled cases share vectors, two unsupported probes stay outside scores", async () => {
  let calls = 0;
  const { rows, summary, probes } = await benchmark(async texts => {
    calls++;
    // Tied vectors exercise keyword fusion without claiming real model quality.
    return texts.map(() => [1, 0]);
  });
  assert.equal(calls, 1 + cases.length + 2);
  assert.equal(rows.length, 16);
  assert.equal(probes.length, 4);
  assert.ok(probes.every(item => item.response === "Generation disabled"));
  assert.deepEqual(summary.map(item => item.count), [8, 8]);
  assert.equal(rows[1].strategy, "hybrid");
  // Both release pages have the same semantic score. The two ranking
  // orders cancel out under RRF, leaving page 1 ahead of the target.
  assert.equal(rows[1].retrieval.rank, 2);
  const reset = rows.filter(row => row.question.includes("account reset"));
  assert.deepEqual(reset.map(row => row.retrieval.rank), [null, 1]);
  assert.ok(rows.every(row => row.timings.searchMs >= 0));
});
