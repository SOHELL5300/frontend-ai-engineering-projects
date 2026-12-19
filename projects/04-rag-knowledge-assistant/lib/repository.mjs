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

const candidateK = 10;

export function rankFileDocuments(documents, vector, options = {}) {
  if (retrievalStrategy(options.strategy) === "semantic") return rankChunks(documents, vector, options);
  const semantic = rankChunks(documents, vector, { topK: candidateK, minScore: options.minScore ?? 0.16 });
  const keywords = keywordFileCandidates(documents, vector, options.question || "", candidateK);
  return fuseRanks(semantic, keywords, options.topK ?? 3);
}

export async function retrieveChunks(vector, model, options = {}) {
  const strategy = retrievalStrategy(options.strategy ?? "semantic");
  if (storageMode() === "file") {
    const index = await readIndex();
    return rankFileDocuments(index.documents.filter(doc => doc.embedModel === model), vector, options);
  }
  if (strategy === "semantic") return searchPostgresChunks(vector, model, options);
  const topK = options.topK ?? 3;
  if (!Number.isInteger(topK) || topK < 1 || topK > 10) throw new RangeError("topK must be 1–10.");
  const semantic = await searchPostgresChunks(vector, model, { topK: candidateK, minScore: options.minScore ?? 0.16 });
  const keywords = await searchPostgresKeywordChunks(vector, model, options.question || "", { topK: candidateK });
  return fuseRanks(semantic, keywords, topK);
}
