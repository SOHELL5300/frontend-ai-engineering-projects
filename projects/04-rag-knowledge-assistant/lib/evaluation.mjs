// Deterministic retrieval and citation-format evaluation. No AI judge or hidden benchmarks.
// Each labeled question has ONE gold retrieval target: document or (document, PDF page).
export function scoreRetrieval(hits, { documentId, pageNumber = null }) {
  const index = hits.findIndex((hit) =>
    hit.documentId === documentId && (pageNumber == null || hit.pageNumber === pageNumber)
  );
  return {
    hit: index !== -1,
    rank: index === -1 ? null : index + 1,
    reciprocalRank: index === -1 ? 0 : 1 / (index + 1),
  };
}

export function inspectCitations(answer, sourceCount) {
  const indices = [...answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
  const valid = indices.filter((value) => Number.isSafeInteger(value) && value >= 1 && value <= sourceCount);
  return {
    references: indices,
    validReferences: valid.length,
    invalidReferences: indices.length - valid.length,
    allReferencesValid: indices.length > 0 && valid.length === indices.length,
  };
}

export function matchesExpectedPhrase(answer, phrase) {
  if (!phrase || !phrase.trim()) return null;
  return answer.toLocaleLowerCase().includes(phrase.trim().toLocaleLowerCase());
}

export function percentile(values, proportion) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(proportion * sorted.length) - 1)];
}

export function summarizeEvaluation(results) {
  const count = results.length;
  const answers = results.filter((x) => x.answer !== null);
  const phraseChecks = answers.filter((x) => x.answer.expectedPhraseMatch !== null);
  const times = results.map((x) => x.timings.totalMs);
  const rate = (numerator, denominator) => denominator ? numerator / denominator : null;
  return {
    count,
    recallAtK: rate(results.filter((x) => x.retrieval.hit).length, count),
    mrrAtK: rate(results.reduce((sum, x) => sum + x.retrieval.reciprocalRank, 0), count),
    p50LatencyMs: percentile(times, 0.5),
    p95LatencyMs: percentile(times, 0.95),
    citationFormatRate: rate(answers.filter((x) => x.answer.citations.allReferencesValid).length, answers.length),
    expectedPhraseRate: rate(phraseChecks.filter((x) => x.answer.expectedPhraseMatch).length, phraseChecks.length),
    answersEvaluated: answers.length,
    phraseChecks: phraseChecks.length,
  };
}
