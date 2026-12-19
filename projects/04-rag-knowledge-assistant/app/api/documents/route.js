import { localRoute, validId } from "../../../lib/access.mjs";
import { createHash, randomUUID } from "node:crypto";
import { normalizeText, chunkText } from "../../../lib/chunk.mjs";
import { EMBED_MODEL, embedTexts, OllamaError } from "../../../lib/ollama.mjs";
import { listDocuments, saveDocument, deleteDocument } from "../../../lib/repository.mjs";
import { StorageError } from "../../../lib/postgres.mjs";

export const runtime = "nodejs";

export const GET = localRoute("read", null, async (request) => {
  try {
    return Response.json({ documents: await listDocuments() });
  } catch (error) {
    return Response.json({ error: error instanceof StorageError ? error.message : "Unable to read documents." }, { status: error instanceof StorageError ? error.status : 500 });
  }
});

export const POST = localRoute("write", "document", async (request, input) => {
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  const content = normalizeText(input?.text);
  if (title.length < 2 || title.length > 120 || /[\r\n\t]/.test(title)) {
    return Response.json({ error: "Title must contain 2 to 120 characters." }, { status: 400 });
  }
  if (input.text?.length > 50000 || content.length < 40 || content.length > 50000) {
    return Response.json({ error: "Document must contain 40 to 50,000 characters." }, { status: 400 });
  }
  const chunks = chunkText(content);
  if (chunks.length > 100) return Response.json({ error: "Too many chunks." }, { status: 400 });

  try {
    const vectors = await embedTexts(chunks.map((chunk) => chunk.text), { signal: request.signal });
    const dimensions = vectors[0]?.length;
    if (!dimensions || vectors.some((vector) => vector.length !== dimensions)) {
      return Response.json({ error: "Inconsistent embedding dimensions." }, { status: 502 });
    }
    const document = {
      id: randomUUID(), title, sourceType: "text", pageCount: null, createdAt: new Date().toISOString(), characters: content.length,
      contentHash: createHash("sha256").update(content).digest("hex"),
      embedModel: EMBED_MODEL,
      chunks: chunks.map((chunk, i) => ({ ...chunk, embedding: vectors[i] })),
    };
    request.signal.throwIfAborted();
    const result = await saveDocument(document);
    return Response.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return Response.json({
      error: error instanceof OllamaError || error instanceof StorageError ? error.message : "Unable to save the document.",
    }, { status: error instanceof OllamaError ? error.status : error instanceof StorageError ? error.status : 500 });
  }
});

export const DELETE = localRoute("write", null, async (request) => {
  const id = new URL(request.url).searchParams.get("id");
  if (!validId(id)) return Response.json({ error: "Invalid document ID." }, { status: 400 });
  try {
    const removed = await deleteDocument(id);
    return Response.json({ removed }, { status: removed ? 200 : 404 });
  } catch (error) {
    return Response.json({ error: error instanceof StorageError ? error.message : "Unable to remove the document." }, { status: error instanceof StorageError ? error.status : 500 });
  }
});
