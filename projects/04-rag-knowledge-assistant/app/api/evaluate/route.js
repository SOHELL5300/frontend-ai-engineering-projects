import { EMBED_MODEL, embedTexts, answerWithContext, OllamaError } from "../../../lib/ollama.mjs";
import { listDocuments, retrieveChunks, storageMode } from "../../../lib/repository.mjs";
import { StorageError } from "../../../lib/postgres.mjs";
import { scoreRetrieval, inspectCitations, matchesExpectedPhrase } from "../../../lib/evaluation.mjs";

export const runtime = "nodejs";

function validate(input) {
  const question = typeof input?.question === "string" ? input.question.trim() : "";
  const expectedDocumentId = typeof input?.expectedDocumentId === "string" ? input.expectedDocumentId : "";
  const expectedPageNumber = input?.expectedPageNumber == null || input.expectedPageNumber === ""
    ? null : input.expectedPageNumber;
  const expectedPhrase = typeof input?.expectedPhrase === "string" ? input.expectedPhrase.trim() : "";
  const topK = input?.topK ?? 3;
  const generate = input?.generate === true;
  const strategy = input?.strategy ?? "semantic";
  if (strategy !== "semantic" && strategy !== "hybrid") throw new Error("Strategy must be semantic or hybrid.");
  if (question.length < 3 || question.length > 500) throw new Error("Question must be 3–500 characters.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(expectedDocumentId)) {
    throw new Error("Choose a valid indexed document.");
  }
  if (expectedPageNumber !== null && (!Number.isInteger(expectedPageNumber) || expectedPageNumber < 1 || expectedPageNumber > 30)) {
    throw new Error("PDF page must be an integer between 1 and 30.");
  }
  if (![1, 3, 5].includes(topK)) throw new Error("topK must be 1, 3 or 5.");
  if (expectedPhrase.length > 200) throw new Error("Expected phrase must be at most 200 characters.");
  return { question, expectedDocumentId, expectedPageNumber, expectedPhrase, topK, generate, strategy };
}

export async function POST(request) {
  let input;
  try {
    input = validate(await request.json());
  } catch (error) {
    return Response.json({ error: error instanceof SyntaxError ? "Invalid JSON body." : error.message }, { status: 400 });
  }
  try {
    const docs = await listDocuments();
    const gold = docs.find((doc) => doc.id === input.expectedDocumentId);
    if (!gold) return Response.json({ error: "Gold document is not present in the active storage backend." }, { status: 404 });
    if (gold.embedModel !== EMBED_MODEL) return Response.json({ error: "Gold document uses a different embedding model. Re-index it before evaluating." }, { status: 409 });
    if (input.expectedPageNumber !== null &&
        (gold.sourceType !== "pdf" || input.expectedPageNumber > gold.pageCount)) {
      return Response.json({ error: "Gold page does not exist in the selected PDF." }, { status: 400 });
    }

    const start = performance.now();
    const [queryVector] = await embedTexts([input.question]);
    const embeddedAt = performance.now();
    const hits = await retrieveChunks(queryVector, EMBED_MODEL, { topK: input.topK, minScore: 0.16, strategy: input.strategy, question: input.question });
    const retrievedAt = performance.now();
    const retrieval = scoreRetrieval(hits, {
      documentId: input.expectedDocumentId, pageNumber: input.expectedPageNumber,
    });
    let answer = null;
    if (input.generate && hits.length) {
      const text = await answerWithContext(input.question, hits);
      answer = {
        text,
        citations: inspectCitations(text, hits.length),
        expectedPhraseMatch: matchesExpectedPhrase(text, input.expectedPhrase),
      };
    }
    const finishedAt = performance.now();
    const result = {
      question: input.question,
      gold: { documentId: gold.id, title: gold.title, pageNumber: input.expectedPageNumber },
      topK: input.topK,
      strategy: input.strategy,
      storageMode: storageMode(),
      embedModel: EMBED_MODEL,
      retrieval,
      sources: hits.map((hit, index) => ({
        citation: index + 1, documentId: hit.documentId, title: hit.title,
        pageNumber: hit.pageNumber, chunkIndex: hit.chunkIndex, similarity: Number(hit.score.toFixed(3)),
        ...(input.strategy === "hybrid" ? {
          semanticRank: hit.semanticRank, keywordRank: hit.keywordRank,
          fusionScore: Number(hit.fusionScore.toFixed(5)),
        } : {}),
      })),
      timings: {
        embeddingMs: Math.round(embeddedAt - start),
        searchMs: Math.round(retrievedAt - embeddedAt),
        generationMs: Math.round(finishedAt - retrievedAt),
        totalMs: Math.round(finishedAt - start),
      },
      answer,
    };
    // Log durations/metrics only; never log document content, prompts, expected answers or database credentials.
    console.info("[RAG] Evaluation", {
      storageMode: result.storageMode, strategy: input.strategy, topK: input.topK, hit: retrieval.hit,
      latencyMs: result.timings, generationRequested: input.generate,
    });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({
      error: error instanceof OllamaError || error instanceof StorageError ? error.message : "Evaluation request failed.",
      ...(error instanceof OllamaError || error instanceof StorageError ? { code: error.code } : {}),
    }, { status: error instanceof OllamaError || error instanceof StorageError ? error.status : 500 });
  }
}
