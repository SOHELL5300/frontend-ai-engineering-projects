import { localRoute } from "../../../lib/access.mjs";
import { checkOllama } from "../../../lib/ollama.mjs";
import { storageMode } from "../../../lib/repository.mjs";

export const runtime = "nodejs";
export const GET = localRoute("read", null, async (request) => {
  return Response.json({ ...(await checkOllama({ signal: request.signal })), storageMode: storageMode() }, { headers: { "cache-control": "no-store" } });
});
