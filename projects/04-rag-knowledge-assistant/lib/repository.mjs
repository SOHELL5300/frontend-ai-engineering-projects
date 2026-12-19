import { readIndex, addDocument as saveFile, removeDocument as deleteFile, publicDocument } from "./store.mjs";
import { rankChunks } from "./search.mjs";
import { retrievalStrategy, keywordFileCandidates, fuseRanks } from "./hybrid.mjs";
import {
  listPostgresDocuments, countPostgresDocuments, savePostgresDocument,
  deletePostgresDocument, searchPostgresChunks, searchPostgresKeywordChunks, StorageError,
} from "./postgres.mjs";

export function storageMode() {
  const value = process.env.RAG_STORAGE || "file";
  if (value !== "file" && value !== "postgres") {
    throw new StorageError("RAG_STORAGE must be file or postgres.", 500, "DB_CONFIGURATION");
  }
  return value;
}

export async function listDocuments() {
  if (storageMode() === "postgres") return listPostgresDocuments();
  const index = await readIndex();
  return index.documents.map(publicDocument);
}

export async function countDocuments(model) {
  if (storageMode() === "postgres") return countPostgresDocuments(model);
  const index = await readIndex();
  return { total: index.documents.length, matching: index.documents.filter(doc => doc.embedModel === model).length };
}

export async function saveDocument(doc) {
  return storageMode() === "postgres" ? savePostgresDocument(doc) : saveFile(doc);
}

export async function deleteDocument(id) {
  return storageMode() === "postgres" ? deletePostgresDocument(id) : deleteFile(id);
}

export async function retrieveChunks(vector, model, options = {}) {
  const strategy = retrievalStrategy(options.strategy ?? "semantic");
  // No behavior changes for callers that omit the strategy.
  if (strategy === "semantic") {
    if (storageMode() === "postgres") return searchPostgresChunks(vector, model, options);
    const index = await readIndex();
    return rankChunks(index.documents.filter(doc => doc.embedModel === model), vector, options);
  }
  const topK = options.topK ?? 3;
  if (!Number.isInteger(topK) || topK < 1 || topK > 10) throw new RangeError("topK must be 1–10.");
  const question = options.question || "";
  // Use a bounded candidate pool for both ranking systems. RRF then reranks it.
  const candidateK = 10;
  if (storageMode() === "postgres") {
    const semantic = await searchPostgresChunks(vector, model, { topK: candidateK, minScore: options.minScore ?? 0.16 });
    const keywords = await searchPostgresKeywordChunks(vector, model, question, { topK: candidateK });
    return fuseRanks(semantic, keywords, topK);
  }
  const index = await readIndex();
  const documents = index.documents.filter(doc => doc.embedModel === model);
  const semantic = rankChunks(documents, vector, { topK: candidateK, minScore: options.minScore ?? 0.16 });
  const keywords = keywordFileCandidates(documents, vector, question, candidateK);
  return fuseRanks(semantic, keywords, topK);
}
