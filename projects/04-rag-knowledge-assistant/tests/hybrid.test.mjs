import test from "node:test";
import assert from "node:assert/strict";
import { queryTerms, retrievalStrategy, keywordScore, keywordFileCandidates, fuseRanks } from "../lib/hybrid.mjs";

const hit = (id, chunk = 0, score = 0.25) => ({
  documentId: id, chunkIndex: chunk, score, title: id, text: id,
});
test("hybrid query terms drop filler, are unique and preserve identifiers", () => {
  assert.deepEqual(queryTerms("What is the acceptance code on page 2?"), ["acceptance","code","page"]);
  assert.deepEqual(queryTerms("Why ABC-731 and ABC-731?"), ["abc","731"]);
  assert.deepEqual(queryTerms("the and is what"), []);
  assert.equal(retrievalStrategy(), "semantic");
  assert.equal(retrievalStrategy("hybrid"), "hybrid");
  assert.throws(() => retrievalStrategy("other"), /strategy/);
});
test("keyword scoring counts only whole terms, not substring matches", () => {
  assert.equal(keywordScore("foo and acceptance code", ["acceptance","code"]), 1);
  assert.equal(keywordScore("acceptance", ["acceptance","code"]), .5);
  assert.equal(keywordScore("codec", ["code"]), 0);
});
test("file keyword candidate can rescue a code that semantic threshold excludes", () => {
  const docs = [
    { id:"unrelated", title:"Other", chunks:[{ index:0, text:"Summary of today", embedding:[1,0] }] },
    { id:"target", title:"PDF", sourceType:"pdf", chunks:[{index:1,pageNumber:2,text:"Code ABC-731 on page two",embedding:[0,1]}] }
  ];
  const lexical = keywordFileCandidates(docs, [1,0], "ABC-731", 10);
  assert.equal(lexical[0].documentId, "target");
  assert.equal(lexical[0].pageNumber, 2);
  assert.equal(lexical[0].score, 0);
});
test("RRF promotes chunks found by both methods, preserves metadata and never duplicates", () => {
  const semantic = [hit("semantic"), hit("shared",1)];
  const lexical = [hit("shared",1), hit("lexical")];
  const fused = fuseRanks(semantic,lexical,3);
  assert.deepEqual(fused.map(x => x.documentId), ["shared", "semantic", "lexical"]);
  assert.equal(fused[0].semanticRank, 2);
  assert.equal(fused[0].keywordRank, 1);
  assert.equal(fused[1].keywordRank,null);
  assert.equal(fused[2].semanticRank,null);
  assert.deepEqual(fuseRanks([hit("only")], [], 1).map(x=>x.documentId), ["only"]);
});
