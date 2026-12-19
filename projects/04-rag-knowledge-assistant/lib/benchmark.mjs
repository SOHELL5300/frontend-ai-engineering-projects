import { rankFileDocuments } from "./repository.mjs";
import { scoreRetrieval, summarizeEvaluation } from "./evaluation.mjs";
import { STRATEGIES } from "./hybrid.mjs";

// Synthetic passages only. These never enter either of the user's indexes.
const corpus = [
  ["release", 1, "The rehearsal uses the temporary code TRIAL-731. Discard that code before final acceptance."],
  ["release", 2, "The final acceptance code is CITATION-PAGE-TWO-731. The release owner checks it before launch."],
  ["shipping", null, "Standard delivery takes five business days. Express delivery takes two business days."],
  ["refund", null, "A buyer may return an unused item within 21 days of purchase for a refund."],
  ["account", null, "To regain access to a locked account, request a reset link by email. The link expires after 15 minutes."],
  ["returns", null, "The return shipping label expires after seven days. Request a replacement from support."],
  ["office", null, "The service desk is open Monday through Friday. The desk is closed on weekends."],
];
export const cases = [
  ["Which release step uses CITATION-PAGE-TWO-731?", "release", 2],
  ["What is the final acceptance code?", "release", 2],
  ["What temporary code is used during rehearsal?", "release", 1],
  ["How quickly does the faster delivery option arrive?", "shipping"],
  ["Can I get my money back for something I never used?", "refund"],
  ["How long is my account reset link valid?", "account"],
  ["When does a return shipping label expire?", "returns"],
  ["Can I visit the service desk on Sunday?", "office"],
];
const unsupported = ["How much does express delivery cost?", "What is the service desk phone number?"];

export async function benchmark(embed, answer) {
  const vectors = await embed(corpus.map(([, , text]) => text));
  const byId = new Map();
  for (const [i, [id, pageNumber, text]] of corpus.entries()) {
    if (!byId.has(id)) byId.set(id, { id, title: id, sourceType: pageNumber ? "pdf" : "text", chunks: [] });
    const chunks = byId.get(id).chunks;
    chunks.push({ index: chunks.length, pageNumber, text, embedding: vectors[i] });
  }
  const documents = [...byId.values()];
  const rows = [];
  const probes = [];
  for (const [question, documentId, pageNumber] of [...cases, ...unsupported.map(q => [q])]) {
    const started = performance.now();
    const [vector] = await embed([question]);
    const embeddingMs = performance.now() - started;
    for (const strategy of STRATEGIES) {
      const start = performance.now();
      const hits = rankFileDocuments(documents, vector, { strategy, topK: 3, minScore: 0.16, question });
      const searchMs = performance.now() - start;
      if (!documentId) {
        probes.push({ strategy, question, passages: hits.length,
          response: !hits.length ? "No passages" : answer ? await answer(question, hits) : "Generation disabled" });
        continue;
      }
      rows.push({ strategy, question, retrieval: scoreRetrieval(hits, { documentId, pageNumber }),
        timings: { embeddingMs, searchMs, totalMs: embeddingMs + searchMs }, answer: null });
    }
  }
  const summary = STRATEGIES.map(strategy => ({
    strategy, ...summarizeEvaluation(rows.filter(row => row.strategy === strategy)),
  }));
  return { rows, summary, probes };
}
