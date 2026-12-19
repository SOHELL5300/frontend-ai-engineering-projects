// Local, explainable hybrid retrieval: cosine semantic ranks + keyword ranks via
// reciprocal rank fusion (RRF). This is not a neural cross-encoder reranker.
import { cosineSimilarity } from "./search.mjs";

export const STRATEGIES = ["semantic", "hybrid"];
const STOP_WORDS = new Set([
  "a","an","the","and","are","as","at","be","by","can","do","does","for","from",
  "how","i","in","is","it","its","me","mentioned","of","on","or","our","should",
  "that","this","to","was","were","what","when","where","which","who","why","with",
  "you","your","about","give","please","tell","show","find"
]);

export function retrievalStrategy(value = "semantic") {
  if (!STRATEGIES.includes(value)) throw new RangeError("Retrieval strategy must be semantic or hybrid.");
  return value;
}

export function queryTerms(question) {
  if (typeof question !== "string") return [];
  return [...new Set((question.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term)))].slice(0, 12);
}

// Keyword score is for candidate ranking, not a calibrated probability.
export function keywordScore(content, terms) {
  if (!terms.length) return 0;
  const words = new Set((content.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || []));
  const hits = terms.filter((term) => words.has(term)).length;
  return hits / terms.length;
}

function itemKey(hit) {
  return hit.documentId + ":" + hit.chunkIndex;
}

export function fuseRanks(semantic, lexical, topK = 3) {
  if (!Number.isInteger(topK) || topK < 1 || topK > 10) throw new RangeError("topK must be 1–10.");
  const fused = new Map();
  function add(list, field) {
    for (const [position, hit] of list.entries()) {
      const key = itemKey(hit);
      const previous = fused.get(key);
      const item = previous || { ...hit, fusionScore: 0, semanticRank: null, keywordRank: null };
      item.fusionScore += 1 / (60 + position + 1);
      item[field] = position + 1;
      if (field === "keywordRank") item.keywordScore = hit.keywordScore ?? null;
      fused.set(key, item);
    }
  }
  add(semantic, "semanticRank");
  add(lexical, "keywordRank");
  return [...fused.values()]
    .sort((a,b) => b.fusionScore - a.fusionScore || b.score - a.score ||
      itemKey(a).localeCompare(itemKey(b)))
    .slice(0, topK);
}

export function keywordFileCandidates(documents, vector, question, maxCandidates = 10) {
  const terms = queryTerms(question);
  if (!terms.length) return [];
  return documents.flatMap((doc) => doc.chunks.map((chunk) => ({
    documentId: doc.id, title: doc.title, sourceType: doc.sourceType || "text",
    pageNumber: chunk.pageNumber ?? null, chunkIndex: chunk.index,
    text: chunk.text, score: cosineSimilarity(vector, chunk.embedding),
    keywordScore: keywordScore(chunk.text, terms),
  })))
    .filter((hit) => hit.keywordScore > 0)
    .sort((a,b) => b.keywordScore - a.keywordScore || b.score - a.score ||
      itemKey(a).localeCompare(itemKey(b)))
    .slice(0, maxCandidates);
}
