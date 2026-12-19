"use client";

import { useEffect, useRef, useState } from "react";

function average(items, key) {
  if (!items.length) return null;
  return items.reduce((sum, row) => sum + key(row), 0) / items.length;
}
function percentile(values, p) {
  if (!values.length) return null;
  return [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)];
}
function formatPercent(number) {
  return number === null ? "—" : (number * 100).toFixed(0) + "%";
}
const freshCase = (documentId = "") => ({
  id: crypto.randomUUID(), question: "", expectedDocumentId: documentId,
  expectedPageNumber: "", expectedPhrase: "",
});

export default function EvaluationLab({ docs, ready, disabled }) {
  const [cases, setCases] = useState(() => [freshCase()]);
  const [topK, setTopK] = useState(3);
  const [strategy, setStrategy] = useState("compare");
  const [generate, setGenerate] = useState(false);
  const [results, setResults] = useState([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);

  function updateCase(id, patch) {
    setCases((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  }
  function stop() {
    controller.current?.abort();
    controller.current = null;
    setRunning(false);
  }

  async function runSuite() {
    if (running) return;
    setError("");
    setResults([]);
    setProgress(0);
    let prepared;
    try {
      prepared = cases.map((item) => {
      const selected = docs.find((doc) => doc.id === item.expectedDocumentId);
      if (item.question.trim().length < 3) throw new Error("Every question needs at least 3 characters.");
      if (!selected) throw new Error("Select an indexed gold document for every question.");
      const page = item.expectedPageNumber === "" ? null : Number(item.expectedPageNumber);
      if (page !== null && (!Number.isInteger(page) || selected.sourceType !== "pdf" || page < 1 || page > selected.pageCount)) {
        throw new Error("Choose a valid PDF page or leave the page blank.");
      }
      return { ...item, expectedPageNumber: page, question: item.question.trim() };
      });
    } catch (reason) {
      setError(reason.message);
      return;
    }
    const request = new AbortController();
    controller.current = request;
    setRunning(true);
    try {
      // Sequential execution avoids multiple Ollama model generations on low-memory laptops.
      for (const [index, item] of prepared.entries()) {
        const strategies = strategy === "compare" ? ["semantic", "hybrid"] : [strategy];
        for (const method of strategies) {
          if (request.signal.aborted) break;
          const response = await fetch("/api/evaluate", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ question: item.question, expectedDocumentId: item.expectedDocumentId,
              expectedPageNumber: item.expectedPageNumber, expectedPhrase: item.expectedPhrase, topK,
              // Comparison intentionally runs retrieval only, avoiding two expensive model generations.
              generate: generate && strategy !== "compare", strategy: method }),
            signal: request.signal,
          });
          const payload = await response.json();
          if (!response.ok) throw new Error("Case " + (index + 1) + " (" + method + "): " + (payload.error || "Evaluation failed."));
          if (request.signal.aborted) break;
          setResults((current) => [...current, { ...payload, id: item.id + "-" + method }]);
        }
        if (!request.signal.aborted) setProgress(index + 1);
      }
    } catch (reason) {
      if (!request.signal.aborted) setError(reason.message);
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setRunning(false);
      }
    }
  }

  const primaryResults = strategy === "compare" ? results.filter((x) => x.strategy === "semantic") : results;
  const hybridResults = strategy === "compare" ? results.filter((x) => x.strategy === "hybrid") : [];
  const hitRate = average(primaryResults, (x) => x.retrieval.hit ? 1 : 0);
  const mrr = average(primaryResults, (x) => x.retrieval.reciprocalRank);
  const p50 = percentile(primaryResults.map((x) => x.timings.totalMs), 0.5);
  const p95 = percentile(primaryResults.map((x) => x.timings.totalMs), 0.95);
  const hybridHitRate = average(hybridResults, (x) => x.retrieval.hit ? 1 : 0);
  const hybridMrr = average(hybridResults, (x) => x.retrieval.reciprocalRank);
  const hybridP50 = percentile(hybridResults.map((x) => x.timings.totalMs), 0.5);
  const hybridP95 = percentile(hybridResults.map((x) => x.timings.totalMs), 0.95);
  const graded = results.filter((x) => x.answer);
  const citedRate = average(graded, (x) => x.answer.citations.allReferencesValid ? 1 : 0);
  const phrased = graded.filter((x) => x.answer.expectedPhraseMatch !== null);
  const phraseRate = average(phrased, (x) => x.answer.expectedPhraseMatch ? 1 : 0);

  return <section className="eval-panel" aria-label="RAG evaluation lab">
    <small>EVALUATION / V6</small>
    <h2>Compare semantic and hybrid retrieval.</h2>
    <p>Build a small labeled test suite. Select the document—and optionally the PDF page—that should be returned for each question. Run retrieval first; enable generation only when needed.</p>
    <div className="eval-options">
      <label htmlFor="eval-strategy">RETRIEVAL METHOD
        <select id="eval-strategy" value={strategy} disabled={running} onChange={(e) => { setStrategy(e.target.value); setResults([]); }}>
          <option value="compare">Compare both (retrieval only)</option>
          <option value="semantic">Semantic baseline</option>
          <option value="hybrid">Hybrid + RRF</option>
        </select>
      </label>
      <label htmlFor="eval-topk">RETRIEVAL DEPTH
        <select id="eval-topk" value={topK} disabled={running} onChange={(e) => setTopK(Number(e.target.value))}>
          <option value={1}>Top 1</option><option value={3}>Top 3</option><option value={5}>Top 5</option>
        </select>
      </label>
      <label className="eval-checkbox">
        <input type="checkbox" checked={generate} disabled={running || strategy === "compare"} onChange={(e) => setGenerate(e.target.checked)}/>
        Generate answers (slower)
      </label>
    </div>
    {strategy === "compare" && <p className="eval-note">Compare mode runs both methods sequentially against the same labeled questions. Generation is disabled in compare mode. Timing includes a separate embedding request for each method; warm-model/cache effects can change latency.</p>}
    <p className="eval-note">Single-target Recall@K equals Hit@K: did the expected document/page appear in the first K passages? MRR measures the rank of its first occurrence. Citation validation checks reference numbers only, not whether claims are true.</p>
    <div className="eval-cases">
      {cases.map((item, i) => {
        const doc = docs.find((entry) => entry.id === item.expectedDocumentId);
        return <div className="eval-case" key={item.id}>
          <div className="eval-case-heading"><strong>TEST CASE {i + 1}</strong>
            <button type="button" disabled={running || cases.length === 1} onClick={() => setCases((list) => list.filter((entry) => entry.id !== item.id))}>Remove</button>
          </div>
          <label>QUESTION
            <input value={item.question} disabled={running} maxLength={500} placeholder="What code is listed on page 2?" onChange={(e) => updateCase(item.id, { question: e.target.value })}/>
          </label>
          <div className="eval-fields">
            <label>EXPECTED DOCUMENT
              <select value={item.expectedDocumentId} disabled={running} onChange={(e) => updateCase(item.id, { expectedDocumentId: e.target.value, expectedPageNumber: "" })}>
                <option value="">Choose indexed document</option>
                {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
              </select>
            </label>
            <label>EXPECTED PDF PAGE (OPTIONAL)
              <input type="number" min={1} max={doc?.pageCount || 30} disabled={running || doc?.sourceType !== "pdf"} value={item.expectedPageNumber} placeholder="Any" onChange={(e) => updateCase(item.id, { expectedPageNumber: e.target.value })}/>
            </label>
          </div>
          {generate && <label>EXPECTED ANSWER PHRASE (OPTIONAL)
            <input disabled={running} maxLength={200} value={item.expectedPhrase} placeholder="CITATION-PAGE-TWO-731" onChange={(e) => updateCase(item.id, { expectedPhrase: e.target.value })}/>
          </label>}
        </div>;
      })}
    </div>
    <div className="eval-actions">
      <button type="button" disabled={running || cases.length >= 10} onClick={() => setCases((list) => [...list, freshCase(docs[0]?.id)])}>+ Add case</button>
      {running ? <button type="button" className="eval-stop" onClick={stop}>Stop suite ({progress}/{cases.length})</button>
        : <button type="button" className="primary" disabled={!ready || disabled || !docs.length} onClick={() => {
          try {
            // Validation is done here to preserve actionable UI error messages.
            for (const item of cases) {
              if (item.question.trim().length < 3) throw new Error("Every question needs at least 3 characters.");
              if (!docs.some((d) => d.id === item.expectedDocumentId)) throw new Error("Select an expected document for every question.");
            }
            void runSuite();
          } catch (reason) { setError(reason.message); }
        }}>Run {cases.length} test {cases.length === 1 ? "case" : "cases"}</button>}
    </div>
    {running && <p role="status">Evaluating sequentially… {progress} of {cases.length} completed.</p>}
    {error && <p role="alert" className="eval-error">{error}</p>}
    {!!results.length && <>
      <h3>Results · {results.length} retrieval runs completed</h3>
      <p className="eval-note">{strategy === "compare" ? "Semantic baseline" : strategy === "hybrid" ? "Hybrid + RRF" : "Semantic baseline"}</p>
      <div className="eval-metrics">
        <div><strong>{formatPercent(hitRate)}</strong><span>Recall@{topK}</span></div>
        <div><strong>{mrr?.toFixed(2) ?? "—"}</strong><span>MRR@{topK}</span></div>
        <div><strong>{p50 ?? "—"} ms</strong><span>P50 total</span></div>
        <div><strong>{p95 ?? "—"} ms</strong><span>P95 total</span></div>
      </div>
      {strategy === "compare" && <><p className="eval-note">Hybrid + RRF · Same labeled questions</p>
        <div className="eval-metrics">
          <div><strong>{formatPercent(hybridHitRate)}</strong><span>Recall@{topK}</span></div>
          <div><strong>{hybridMrr?.toFixed(2) ?? "—"}</strong><span>MRR@{topK}</span></div>
          <div><strong>{hybridP50 ?? "—"} ms</strong><span>P50 total</span></div>
          <div><strong>{hybridP95 ?? "—"} ms</strong><span>P95 total</span></div>
        </div>
      </>}
      {graded.length > 0 && <p className="eval-note">Citation format valid: {formatPercent(citedRate)} ({graded.length} generated answers). Expected phrase matched: {formatPercent(phraseRate)} ({phrased.length} checked). Neither metric proves factual groundedness.</p>}
      {results.map((result, i) => <div className="eval-result" key={result.id}>
        <div className="eval-result-heading"><strong>{result.strategy === "hybrid" ? "HYBRID" : "SEMANTIC"} · {result.question}</strong><span>{result.retrieval.hit ? "✓ Retrieved at rank " + result.retrieval.rank : "✕ Gold target not found"} · {result.timings.totalMs} ms</span></div>
        <p>Embed: {result.timings.embeddingMs} ms · Search: {result.timings.searchMs} ms · Generation: {result.timings.generationMs} ms</p>
        {result.sources.map((hit) => <p key={hit.citation}>[{hit.citation}] {hit.title}{hit.pageNumber ? " · Page " + hit.pageNumber : ""} · Similarity {Math.round(hit.similarity * 100)}%{result.strategy === "hybrid" ? " · Semantic rank: " + (hit.semanticRank ?? "—") + " · Keyword rank: " + (hit.keywordRank ?? "—") : ""}</p>)}
        {result.answer && <details><summary>Generated answer and citation checks</summary><p>{result.answer.text}</p><p>Citation syntax valid: {result.answer.citations.allReferencesValid ? "Yes" : "No"}; expected phrase: {result.answer.expectedPhraseMatch === null ? "not configured" : result.answer.expectedPhraseMatch ? "found" : "missing"}</p></details>}
      </div>)}
    </>}
  </section>;
}
