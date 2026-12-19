# Security boundaries for Knowledge Studio

This is a single-user learning app. Use a trusted local machine, trusted small documents and a dedicated development database. Keep Next.js, Ollama and PostgreSQL off the public internet.

## Optional token

The default assumes all processes on your computer are trusted. To require a token for every API route, run the following from the project folder with an existing `.env.local`. It generates a new private token only if no setting exists. Do not share the file or paste its contents into chat.

~~~powershell
if (-not (Select-String -Path .env.local -Pattern '^\s*RAG_ACCESS_TOKEN\s*=' -Quiet)) { Add-Content -Path .env.local -Value ("`nRAG_ACCESS_TOKEN=" + (node -p "require('node:crypto').randomBytes(32).toString('hex')")) }
~~~

Restart Next.js. An unauthenticated request should return HTTP 401.

~~~powershell
curl.exe -i http://127.0.0.1:3000/api/documents
~~~

Open [Knowledge Studio](http://127.0.0.1:3000), enter the value from your local file and select **Unlock**. Reload the page to clear it from the tab. The app keeps the token in component memory and sends it only on API calls. No browser storage or query string is used. To rotate it, replace the value and restart the server. Use 32–128 letters, digits, underscores or hyphens. A configured but invalid value blocks API access. To return to trusted local mode, remove the setting and restart.

## Threat model

| Risk | Controls and remaining limits |
| --- | --- |
| Another site accessing the local service | npm start and dev bind to 127.0.0.1. The API checks the Host, browser Origin and Fetch Metadata when present. Local clients can supply their own headers. Use the token if other local clients are a concern |
| Expensive or repeated requests | Per-process, fixed one-minute windows cover 120 reads, 30 asks, 60 evaluations, 12 writes and 10 rejected token attempts. Excess requests receive 429 and Retry-After. Limits reset on restart and are shared across tabs |
| Oversized or malformed bodies | The reader checks actual bytes, including chunked uploads, with a 30-second deadline. Limits are 8 KiB for questions and evaluation, 320 KiB for document JSON, and 4 MiB plus 64 KiB multipart overhead for PDF forms |
| Malformed PDF or excessive extraction | The server validates a single file, name, type, signature and size. Parsing runs in a child with a 20-second deadline, 192 MiB V8 old-space limit and restricted environment. Limits include 30 pages, 50,000 extracted characters and 100 chunks. The heap limit excludes native allocations. The child shares filesystem permissions. There is no antivirus, OCR or OS sandbox |
| Untrusted instructions in documents | The server supplies reference labels and serializes question and passages as JSON. The model receives no tools or database credentials. React renders answer text without raw HTML. The model can still follow misleading instructions or invent citations. Check the actual passage |
| Disclosure and storage | Provider errors are sanitized. Application metrics omit prompts, document text and credentials. Local files and database rows include extracted text and vectors. Protect the OS account, storage permissions, logs and backups. Keep the Ollama endpoint trusted |
| Interrupted work | Browser cancellation reaches active Ollama requests, including embedding batches. SQL has timeouts. In-flight SQL or an already-started write may finish after cancellation. Check the document list before retrying |

The shared token grants full access to a single index. There are no accounts, per-document permissions, tenant isolation, distributed quotas or public hosting guarantees. Do not expose the dev server through a tunnel or reverse proxy.

For additional background see the OWASP guides on [file uploads](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) and [prompt injection](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html).
