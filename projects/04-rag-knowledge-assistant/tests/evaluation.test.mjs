import test from "node:test";
import assert from "node:assert/strict";
import { scoreRetrieval, inspectCitations, matchesExpectedPhrase, percentile, summarizeEvaluation } from "../lib/evaluation.mjs";

const hits = [
  { documentId: "other", pageNumber: 1 },
  { documentId: "target", pageNumber: 2 },
  { documentId: "target", pageNumber: 1 },
];

test("gold PDF page must match both document and page; rank is one-based", () => {
  assert.deepEqual(scoreRetrieval(hits, { documentId: "target", pageNumber: 2 }), {
    hit: true, rank: 2, reciprocalRank: 0.5,
  });
  assert.deepEqual(scoreRetrieval(hits, { documentId: "target", pageNumber: 3 }), {
    hit: false, rank: null, reciprocalRank: 0,
  });
  assert.equal(scoreRetrieval(hits, { documentId: "target" }).rank, 2);
  assert.equal(scoreRetrieval([], { documentId: "target" }).hit, false);
});

test("citation format checks reference bounds, not factual groundedness", () => {
  assert.deepEqual(inspectCitations("See [1] and [2].", 2), {
    references: [1, 2], validReferences: 2, invalidReferences: 0, allReferencesValid: true,
  });
  assert.equal(inspectCitations("Wrong [9]", 2).allReferencesValid, false);
  assert.equal(inspectCitations("No citations", 3).allReferencesValid, false);
  assert.equal(inspectCitations("Bad [0] and [1]", 2).invalidReferences, 1);
});

test("expected phrase is a literal case-insensitive check, not an AI judge", () => {
  assert.equal(matchesExpectedPhrase("The code is ABC-731 [1].", "abc-731"), true);
  assert.equal(matchesExpectedPhrase("A different code", "abc-731"), false);
  assert.equal(matchesExpectedPhrase("anything", ""), null);
});

test("summary reports single-target Recall@K, MRR, citation format and p50/p95", () => {
  const records = [
    { retrieval: { hit: true, reciprocalRank: 1 }, timings: { totalMs: 20 }, answer: { citations: { allReferencesValid: true }, expectedPhraseMatch: true } },
    { retrieval: { hit: true, reciprocalRank: 0.5 }, timings: { totalMs: 30 }, answer: { citations: { allReferencesValid: false }, expectedPhraseMatch: false } },
    { retrieval: { hit: false, reciprocalRank: 0 }, timings: { totalMs: 60 }, answer: null },
  ];
  const result = summarizeEvaluation(records);
  assert.equal(result.count, 3);
  assert.ok(Math.abs(result.recallAtK - 2/3) < 1e-8);
  assert.equal(result.mrrAtK, 0.5);
  assert.equal(result.p50LatencyMs, 30);
  assert.equal(result.p95LatencyMs, 60);
  assert.equal(result.citationFormatRate, 0.5);
  assert.equal(result.expectedPhraseRate, 0.5);
  assert.equal(result.answersEvaluated, 2);
  assert.equal(summarizeEvaluation([]).recallAtK, null);
  assert.equal(percentile([], 0.95), null);
});
