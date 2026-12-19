import { localRoute } from "../../../lib/access.mjs";
import { EMBED_MODEL, embedTexts, answerWithContext, OllamaError } from "../../../lib/ollama.mjs";
import { countDocuments, retrieveChunks } from "../../../lib/repository.mjs";
import { StorageError } from "../../../lib/postgres.mjs";

export const runtime = "nodejs";

export const POST = localRoute("ask", "question", async (request, body) => {
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (question.length < 3 || question.length > 500) {
    return Response.json({ error: "Question must be between 3 and 500 characters." }, { status: 400 });
  }
  const strategy = body?.strategy ?? "semantic";
  if (strategy !== "semantic" && strategy !== "hybrid") {
    return Response.json({ error: "Retrieval strategy must be semantic or hybrid." }, { status: 400 });
  }
  try {
    const count = await countDocuments(EMBED_MODEL);
    if (!count.total) {
      return Response.json({ error: "Add a document to the knowledge base first." }, { status: 409 });
    }
    if (!count.matching) {
      return Response.json({ error: "The embedding model changed. Re-ingest your documents using the currently configured model." }, { status: 409 });
    }
    const [queryEmbedding] = await embedTexts([question], { signal: request.signal });
    const sources = await retrieveChunks(queryEmbedding, EMBED_MODEL, { topK: 3, minScore: 0.16, strategy, question });
    if (!sources.length) {
      return Response.json({
        answer: "I could not find sufficiently relevant information in your uploaded documents.",
        sources: [], grounded: false, strategy,
      });
    }
    const answer = await answerWithContext(question, sources, { signal: request.signal });
    return Response.json({
      answer, grounded: true, strategy,
      sources: sources.map((source, index) => ({
        citation: index + 1, title: source.title, documentId: source.documentId,
        chunkIndex: source.chunkIndex, pageNumber: source.pageNumber, sourceType: source.sourceType,
        excerpt: source.text, similarity: Number(source.score.toFixed(3)),
        ...(strategy === "hybrid" ? {
          semanticRank: source.semanticRank, keywordRank: source.keywordRank,
          fusionScore: Number(source.fusionScore.toFixed(5)),
        } : {}),
      })),
    });
  } catch (error) {
    return Response.json({
      error: error instanceof OllamaError || error instanceof StorageError ? error.message : "Unable to search the knowledge base.",
      ...(error instanceof OllamaError || error instanceof StorageError ? { code: error.code } : {}),
    }, { status: error instanceof OllamaError || error instanceof StorageError ? error.status : 500 });
  }
});
