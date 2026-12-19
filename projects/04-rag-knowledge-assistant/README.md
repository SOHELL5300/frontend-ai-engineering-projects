# 04 — RAG Knowledge Assistant

Ask questions about your documents, watch the answer stream, and open the passage behind each citation. Compare semantic and hybrid retrieval using questions you can independently verify.

Part of [Frontend AI Engineering Projects](https://github.com/SOHELL5300/frontend-ai-engineering-projects) and [Frontend AI Engineer Kit](https://frontendaiengineer.com).

**V7 · package 1.6.0** runs on one trusted computer with Next.js, React, Node.js and Ollama. You can use a local JSON index or PostgreSQL with pgvector. No cloud key is required. Keep the service on loopback and read the [security boundaries](SECURITY.md) before adding documents.

## First run in PowerShell

Use Node.js 22 LTS (latest patch) or 24 and install Ollama locally. From the repository root, run each command separately.

~~~powershell
Set-Location .\projects\04-rag-knowledge-assistant
npm ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
ollama list
~~~

For an 8 GB laptop, set the following values in the project's private `.env.local`. Preserve any working storage and database settings.

~~~dotenv
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_CHAT_MODEL=qwen2.5:1.5b
OLLAMA_EMBED_MODEL=embeddinggemma
OLLAMA_EMBED_KEEP_ALIVE=0
~~~

Pull only missing models. If you use the example's default chat model, substitute `llama3.2` for Qwen.

~~~powershell
ollama pull qwen2.5:1.5b
ollama pull embeddinggemma
npm run dev
~~~

Open [Knowledge Studio](http://127.0.0.1:3000). Check the port in the terminal. Choose **Add document**, index the sample text, and ask “What happens during indexing?” Expand **Retrieved evidence** to check the answer.

### Existing checkout or PostgreSQL setup

- For a V6 checkout, keep your current `.env.local`, installed models and data. The project now tracks its own lockfile. If Git reports an untracked project lockfile blocking the pull, move only that untracked file to a backup outside the repo. Leave any root lockfile alone. Run `npm ci` in the project folder.
- With `RAG_STORAGE=file` (default) the app writes to `.data/rag-index.json`. With `RAG_STORAGE=postgres` it uses the database specified by `DATABASE_URL`. The two indexes are independent. Switching storage does not copy or delete data.
- For a new database, use a dedicated development database with pgvector available. Set these values locally with your own credentials. The migration creates the vector extension and tables, so the database user needs appropriate permissions. Never point tests at production.

~~~dotenv
RAG_STORAGE=postgres
DATABASE_URL=postgresql://YOUR_USER:YOUR_PASSWORD@127.0.0.1:5432/rag_lab
~~~

If you already use the Docker container named `rag-pgvector`, start Docker Desktop first. Wait until `docker info` shows a Server section. Then run the following commands one at a time.

~~~powershell
docker start rag-pgvector
docker exec rag-pgvector pg_isready
npm run db:migrate
npm run dev
~~~

Wait for “accepting connections” before migration. The schema setup is repeatable. **No new migration or re-index is needed for V7** on an existing V6 database. Changing the embedding model requires re-indexing for that model. Changing only the chat model is fine.

## How an answer is built

1. The server normalizes text, splits it into chunks of up to 950 characters with a target overlap of 150, and embeds batches of up to 12 chunks. PDF extraction preserves page boundaries and skips blank pages. The original PDF is discarded. Text and embeddings remain in the chosen store.
2. The server embeds the question using the same model. Semantic search ranks chunks by cosine similarity with a minimum of 0.16. PostgreSQL uses exact pgvector search after filtering on model and dimensions.
3. Optional hybrid search also scores keywords. File mode uses token overlap and PostgreSQL uses English full-text search. Reciprocal rank fusion adds `1 / (60 + rank)` for each list in which the passage occurs. Each list contributes up to ten candidates. A keyword match may surface a passage below the semantic threshold.
4. The chat request contains up to three ranked passages, or up to five for evaluation. The server labels each reference. If retrieval returns no passages, the app skips generation and displays a fallback.
5. React displays source excerpts and streamed text. **Stop generation** keeps partial text. **Retry question** runs the last submitted question again with the selected strategy. A source number refers to retrieval order. The page number comes from the uploaded PDF.

A high similarity score does not guarantee a correct answer. A valid citation can still point to irrelevant evidence. Verify factual claims by reading the excerpt. The API's `grounded` flag records whether sources were passed to generation.

## Evaluate retrieval

In **Evaluate RAG**, enter up to ten questions and choose the expected document for each. For PDF questions, specify a page when that page matters. Choose Top 1, 3 or 5. **Compare both** embeds each question once and runs both searches sequentially. To check generated answers, select one method and enable **Generate answers**. Cases live in the current tab's React state and reset on leaving the tab.

| Measurement | Interpretation |
| --- | --- |
| Recall@K or Hit@K | Fraction of questions with the one expected document or page in the first K passages |
| MRR@K | Mean of 1 divided by the first correct rank, counting misses as zero |
| P50 and P95 | Nearest-rank percentiles of server time for embedding, search and optional generation. Both comparison totals include the same embedding time |
| Citation format | At least one numeric citation and all numbers within the source list |
| Expected phrase | Case-insensitive literal substring match |

### Reproducible eight-question benchmark

With Ollama running and `.env.local` configured, run one of these commands from the project folder. The second also requests responses for the two unsupported questions.

~~~powershell
npm run benchmark
npm run benchmark -- --answers
~~~

The [fixture](lib/benchmark.mjs) contains seven synthetic passages, including a rehearsal code that competes with a final code, paraphrases, and similar expiry policies. It uses the file ranking functions **in memory** without reading or writing either index. Each of eight labeled questions gets two ranked results. Compare Hit@3, MRR@3, embedding time and search time. The two unsupported questions are excluded from the score. Look for invented prices or telephone numbers in the optional answers. Results depend on the model and hardware. Use the UI to measure your actual PostgreSQL corpus.

## Verify a release

Stop the running dev server before building. The automated tests use synthetic data and stubbed provider responses. GitHub Actions separately runs a live pgvector integration test and builds the app.

~~~powershell
npm ci
npm test
npm run build
npm run dev
~~~

For an independent integration run, use a dedicated local lab database with the schema installed. The test uses a unique model and document and removes its own test row. The ordinary test run skips this test by default.

~~~powershell
$env:RAG_PG_INTEGRATION = "true"
node --env-file=.env.local --test tests/postgres.integration.test.mjs
Remove-Item Env:RAG_PG_INTEGRATION
~~~

### Manual acceptance checks

1. Confirm the storage badge and model status. Import a small TXT or Markdown document. Re-index it and confirm the document count stays the same.
2. Upload a selectable-text PDF containing a known fact on page 2. For the existing sample, ask “What is the acceptance code on page 2?” Check for `CITATION-PAGE-TWO-731` and open the citation to verify **Page 2**. Repeat in hybrid mode.
3. Stop a long answer while it streams. Retry and check the new text replaces the partial answer.
4. Run **Evaluate RAG → Compare both** for that question, expected document and page 2. Inspect two results, their ranks and the shared embedding time.
5. Ask about an absent fact. Review any unsupported claim as a model failure. Try a plain text file renamed to PDF and verify rejection without a new document.
6. Restart the app and confirm the test document persists. Delete only a disposable test document. Confirm the count drops and the document stays gone after refresh.
7. To exercise access control, follow [the optional token check](SECURITY.md#optional-token). Restore your preferred local settings afterwards.

## API reference

All routes run on the Node server. Use JSON for POST requests except the multipart PDF upload. If access control is configured, include an `Authorization` header with `Bearer YOUR_TOKEN`.

| Method and path | Purpose |
| --- | --- |
| GET /api/health | Ollama model and storage configuration status. Use the document list to verify storage connectivity |
| GET /api/documents | Indexed document metadata |
| POST /api/documents | Index a title of 2–120 characters and text of 40–50,000 characters |
| POST /api/documents/pdf | Index one multipart field named file, up to 4 MiB and 30 pages |
| DELETE /api/documents?id=UUID | Remove a document and its chunks |
| POST /api/ask | Return one JSON answer and sources |
| POST /api/ask/stream | Emit newline-delimited JSON events for sources, tokens and completion or error |
| POST /api/evaluate | Score one labeled question. Compare mode returns a results array with both strategies |

Both ask routes accept a question of 3–500 characters and an optional strategy of `semantic` (default) or `hybrid`. Evaluation also accepts `compare`, requires `expectedDocumentId` and supports `expectedPageNumber`, `topK`, `generate` and `expectedPhrase`.

## Troubleshooting local inference

- **Docker pipe missing** — run `docker desktop start`, wait for the engine, then run `docker info` and start the existing database container.
- **Ollama offline** — start the Ollama desktop app or run `ollama serve` in another terminal. Check `ollama list`, `ollama ps` and `ollama run qwen2.5:1.5b "Explain RAG in one sentence."`.
- **Slow requests** — inspect embedding time separately from search and generation. Keeping `OLLAMA_EMBED_KEEP_ALIVE=0` frees memory between calls but may cause repeated loading. If memory permits, compare with `30s` after restarting. Observe your own timings and memory pressure before choosing.
- **Timeouts** — the default is 120 seconds per embedding batch and 240 seconds for chat. Adjust `OLLAMA_EMBED_TIMEOUT_MS` or `OLLAMA_CHAT_TIMEOUT_MS` only after checking the model. To shorten small answers, try `OLLAMA_CHAT_NUM_PREDICT=128` with the default 3072-token context. Smaller context windows can discard relevant evidence.
- **Changes to configuration** — restart Next.js after changing `.env.local`. Keep private files, tokens and connection strings out of Git and screenshots.
