import { benchmark } from "../lib/benchmark.mjs";
import { embedTexts, answerWithContext, EMBED_MODEL, OllamaError } from "../lib/ollama.mjs";

try {
  console.log("Synthetic in-memory corpus, Top 3, shared question embeddings using", EMBED_MODEL);
  const { rows, summary, probes } = await benchmark(embedTexts,
    process.argv.includes("--answers") ? answerWithContext : undefined);
  console.table(rows.map(({ question, strategy, retrieval, timings }) => ({
    question, strategy, rank: retrieval.rank ?? "miss",
    embedMs: Math.round(timings.embeddingMs), searchMs: timings.searchMs.toFixed(2),
  })));
  console.table(summary.map(item => ({
    strategy: item.strategy, cases: item.count, hitAt3: item.recallAtK.toFixed(3), mrrAt3: item.mrrAtK.toFixed(3),
    p50Ms: Math.round(item.p50LatencyMs), p95Ms: Math.round(item.p95LatencyMs),
  })));
  console.log("Unsupported questions are separate. Check for invented prices or phone numbers.");
  console.table(probes);
} catch (error) {
  console.error(error instanceof OllamaError ? error.message : "Benchmark failed. Check your Ollama configuration.");
  process.exitCode = 1;
}
