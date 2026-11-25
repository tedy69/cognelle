"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronDown, FlaskConical, PanelRightOpen, PenLine, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MessageResponse } from "@/components/ai-elements/message";
import { ScopePicker, scopedReadyCount } from "@/components/workspace/scope-picker";
import { errorText, json, request } from "@/components/workspace/client-api";
import type { Citation, CollectionItem, DocumentItem, RetrievalChunk, RetrievalRequest, RetrievalResult, Strategy } from "@/lib/contracts";

const strategies = { semantic: "Semantic", keyword: "Keyword", hybrid: "Hybrid" } satisfies Record<Strategy, string>;

const explanations: Record<Strategy, string> = {
  semantic: "Ranks active chunks by cosine similarity to the query embedding.",
  keyword: "Ranks active chunks by PostgreSQL full-text relevance.",
  hybrid: "Combines semantic and keyword ranks with reciprocal rank fusion before selecting the context.",
};

type RunState =
  | { state: "idle" }
  | { state: "running" }
  | { state: "canceled" }
  | { state: "error"; message: string }
  | { state: "ready"; query: string; results: RetrievalResult[] };

export default function LabView({
  api, documents, collections, onInspect, onSource,
}: {
  api: (path: string) => string;
  documents: DocumentItem[];
  collections: CollectionItem[];
  onInspect: (chunk: RetrievalChunk) => void;
  onSource: (citation: Citation) => void;
}) {
  const [query, setQuery] = useState("");
  const [strategy, setStrategy] = useState<Strategy>("hybrid");
  const [scope, setScope] = useState<string[]>();
  const [collectionScope, setCollectionScope] = useState<string[]>([]);
  const [rewrite, setRewrite] = useState(false);
  const [runVersion, setRunVersion] = useState(0);
  const [topK, setTopK] = useState(5);
  const [candidateCount, setCandidateCount] = useState(20);
  const [rrfK, setRrfK] = useState(60);
  const [contextBudget, setContextBudget] = useState(2800);
  const [minSimilarity, setMinSimilarity] = useState("");
  const [run, setRun] = useState<RunState>({ state: "idle" });
  const [lastCompare, setLastCompare] = useState(false);
  const controller = useRef<AbortController>(null);
  const running = run.state === "running";
  const ready = scopedReadyCount(documents, collections, scope, collectionScope) > 0;
  const scopeIds = scope?.filter((id) => documents.some((document) => document.id === id && document.status === "ready"));

  useEffect(() => () => controller.current?.abort(), []);

  async function execute(compare: boolean) {
    if (!query.trim() || !ready) return;
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    setRun({ state: "running" });
    setLastCompare(compare);
    const submitted = query.trim();
    const config = { query: submitted, documentIds: scopeIds, collectionIds: collectionScope, rewrite, topK, candidateCount, rrfK, contextBudget };
    const modes: Strategy[] = compare ? ["semantic", "keyword", "hybrid"] : [strategy];
    try {
      const results = await Promise.all(modes.map((mode) => {
        const input: RetrievalRequest = { ...config, strategy: mode };
        if (mode !== "keyword" && minSimilarity !== "") input.minSimilarity = Number(minSimilarity);
        return request<RetrievalResult>(api("/api/retrieval"), { ...json("POST", input), signal: active.signal });
      }));
      if (!active.signal.aborted) {
        setRunVersion((previous) => previous + 1);
        setRun({ state: "ready", query: submitted, results });
      }
    } catch (error) {
      if (!active.signal.aborted) {
        active.abort();
        setRun({ state: "error", message: errorText(error) });
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    void execute(submitter?.getAttribute("value") === "compare");
  }

  return (
    <section className="view lab-view">
      <header className="view-heading"><div><h1>Cognelle Lab</h1><p>See how search selects the passages that go into an answer.</p></div></header>
      <div className="lab-layout">
        <form className="lab-config" onSubmit={submit} aria-label="Retrieval configuration">
          <label className="field">Query
            <textarea rows={4} value={query} onChange={({ target }) => setQuery(target.value)} maxLength={3000}
              placeholder="Enter a question or keyword…" required />
          </label>
          <fieldset className="field">
            <legend>Strategy</legend>
            <div className="segmented">
              {(Object.keys(strategies) as Strategy[]).map((id) => (
                <label key={id}><input type="radio" name="strategy" value={id} checked={strategy === id}
                  onChange={() => setStrategy(id)} /><span>{strategies[id]}</span></label>
              ))}
            </div>
          </fieldset>
          <div className="lab-scope"><strong>Scope</strong>
            <ScopePicker documents={documents} collections={collections} value={scope} collectionIds={collectionScope}
              onChange={(ids, collectionIds) => { setScope(ids); setCollectionScope(collectionIds); }} />
          </div>
          <fieldset className="field">
            <legend>Top K</legend>
            <div className="range-field">
              <input type="range" min={1} max={20} value={topK} aria-label="Top K slider"
                onChange={({ target }) => setTopK(Number(target.value))} />
              <input type="number" value={topK} aria-label="Top K value" min={1} max={20}
                onChange={({ target }) => setTopK(target.valueAsNumber || 1)} />
            </div>
            <small>Maximum passages in final context</small>
          </fieldset>
          <details className="advanced-settings">
            <summary><ChevronDown aria-hidden="true" /> Advanced settings</summary>
            <div className="advanced-fields">
              <label className="lab-rewrite">
                <input type="checkbox" checked={rewrite} onChange={({ target }) => setRewrite(target.checked)} />
                Rewrite the retrieval query
              </label>
              <label className="field">Candidates per strategy
                <input type="number" min={1} max={50} value={candidateCount} required
                  onChange={({ target }) => setCandidateCount(target.valueAsNumber || 1)} />
              </label>
              <label className="field">RRF k
                <input type="number" min={1} max={120} value={rrfK} required
                  onChange={({ target }) => setRrfK(target.valueAsNumber || 1)} />
              </label>
              <label className="field">Context budget (estimated tokens)
                <input type="number" min={128} max={8000} value={contextBudget} required
                  onChange={({ target }) => setContextBudget(target.valueAsNumber || 128)} />
              </label>
              <label className="field">Minimum cosine similarity
                <input type="number" min={-1} max={1} step="any" value={minSimilarity} placeholder="No threshold"
                  onChange={({ target }) => setMinSimilarity(target.value)} />
                <small>Semantic candidates only</small>
              </label>
            </div>
          </details>
          {!ready && <p className="metadata">Select at least one ready document to run retrieval.</p>}
          <div className="lab-actions">
            <Button type="submit" value="run" variant="default" disabled={!ready || !query.trim() || running}><Play /> Run retrieval</Button>
            <Button type="submit" value="compare" disabled={!ready || !query.trim() || running}>Compare all</Button>
            {running && <Button variant="ghost" onClick={() => {
              controller.current?.abort();
              setRun({ state: "canceled" });
            }}><Square /> Cancel</Button>}
          </div>
        </form>

        <section className="lab-results" aria-busy={running}>
          <h2>Retrieval results</h2>
          {run.state === "idle" && (
            <div className="empty-panel"><span className="section-icon"><FlaskConical aria-hidden="true" /></span>
              <h3>Run a retrieval query</h3><p>Inspect matched passages or compare all three strategies using the same query and source scope.</p>
            </div>
          )}
          {run.state === "running" && (
            <div role="status" aria-label="Running retrieval"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
          )}
          {run.state === "canceled" && <p className="metadata" role="status">Retrieval canceled.</p>}
          {run.state === "error" && (
            <p className="form-error" role="alert">{run.message} <button className="button-text" onClick={() => void execute(lastCompare)}>Try again</button></p>
          )}
          {run.state === "ready" && run.results.map((result) => (
            <Result key={`${runVersion}-${result.strategy}`} api={api} query={run.query} result={result}
              onInspect={onInspect} onSource={onSource} />
          ))}
        </section>
      </div>
    </section>
  );
}

type LabAnswer = {
  text: string;
  sources: Citation[];
  context: Citation[];
  tokenEstimate: number;
  durationMs?: number;
  usage?: { inputTokens?: number; outputTokens?: number };
};

function Result({ api, query, result, onInspect, onSource }: {
  api: (path: string) => string;
  query: string;
  result: RetrievalResult;
  onInspect: (chunk: RetrievalChunk) => void;
  onSource: (citation: Citation) => void;
}) {
  const { timings } = result;
  const [excluded, setExcluded] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<LabAnswer>();
  const [error, setError] = useState("");
  const controller = useRef<AbortController>(null);
  const selected = result.chunks.filter(({ chunkId }) => !excluded.includes(chunkId));
  const selectedTokens = selected.reduce((total, chunk) => total + chunk.tokenEstimate, 0);
  const contextPassages = answer ? answer.context.map(({ chunkId, name, page, excerpt }) => ({
    chunkId, name, page, text: excerpt,
  })) : selected;

  useEffect(() => () => controller.current?.abort(), []);

  async function generate() {
    if (!selected.length || pending) return;
    const active = new AbortController();
    controller.current = active;
    setPending(true);
    setError("");
    setAnswer(undefined);
    try {
      const generated = await request<LabAnswer>(api("/api/retrieval/answer"), {
        ...json("POST", { query, chunkIds: selected.map(({ chunkId }) => chunkId) }),
        signal: active.signal,
      });
      if (!active.signal.aborted) setAnswer(generated);
    } catch (failure) {
      if (!active.signal.aborted) setError(errorText(failure));
    } finally {
      if (!active.signal.aborted) setPending(false);
    }
  }

  return (
    <section className="lab-run">
      <header>
        <div><h3>{strategies[result.strategy]}</h3><p className="metadata">{explanations[result.strategy]}</p></div>
        <span className="tabular elapsed">{Math.round(result.durationMs)} ms</span>
      </header>
      {result.queryUsed && result.queryUsed !== query && <p className="lab-query-used metadata">Query used <strong>{result.queryUsed}</strong></p>}
      <div className="lab-stats metadata tabular">
        <span>{selected.length} selected</span>
        {result.strategy !== "keyword" && <span>{result.semantic.length} semantic candidates</span>}
        {result.strategy !== "semantic" && <span>{result.keyword.length} keyword candidates</span>}
        <span>{result.tokenEstimate} estimated tokens</span>
      </div>
      {!result.chunks.length ? <p className="empty-run">No matching passages within the selected scope and budget.</p> : (
        <ol className="lab-chunks">
          {result.chunks.map((chunk) => (
            <Chunk key={chunk.chunkId} chunk={chunk} onInspect={onInspect} selected={!excluded.includes(chunk.chunkId)}
              selectingDisabled={pending}
              onSelect={(checked) => {
                setAnswer(undefined);
                setError("");
                setExcluded((previous) => checked ? previous.filter((id) => id !== chunk.chunkId) : [...previous, chunk.chunkId]);
              }} />
          ))}
        </ol>
      )}
      {result.chunks.length > 0 && (
        <div className="lab-context">
          <details className="run-breakdown">
            <summary>Assembled context</summary>
            {contextPassages.length ? <>
              <p className="metadata">
                {answer ? `${answer.tokenEstimate} estimated context tokens` : `Selection preview · ${selectedTokens} estimated passage tokens`}
              </p>
              <ol className="lab-context-passages">
                {contextPassages.map((chunk) => (
                  <li key={chunk.chunkId}><strong>{chunk.name}{chunk.page ? ` · Page ${chunk.page}` : ""}</strong>
                    <blockquote>{chunk.text}</blockquote></li>
                ))}
              </ol>
            </> : <p className="metadata">
              {answer ? "No passages were available for generation." : "Select passages to assemble context."}
            </p>}
          </details>
          <div className="lab-answer-controls">
            <Button disabled={!selected.length || pending} onClick={() => void generate()}><PenLine /> {pending ? "Generating answer…" : "Generate answer"}</Button>
            {pending && <Button variant="ghost" onClick={() => {
              controller.current?.abort();
              setPending(false);
            }}>Cancel</Button>}
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          {answer && (
            <section className="lab-generated-answer" aria-label="Generated answer">
              <h4>Generated answer</h4>
              <MessageResponse text={answer.text} citations={answer.sources} allowCitations streaming={false} onSource={onSource} />
              {(answer.durationMs != null || answer.usage?.inputTokens != null || answer.usage?.outputTokens != null) && (
                <dl className="lab-stats metadata tabular" aria-label="Generation metrics">
                  {answer.durationMs != null && <div><dt>Generation</dt><dd>{Math.round(answer.durationMs)} ms</dd></div>}
                  {answer.usage?.inputTokens != null && <div><dt>Input tokens</dt><dd>{answer.usage.inputTokens}</dd></div>}
                  {answer.usage?.outputTokens != null && <div><dt>Output tokens</dt><dd>{answer.usage.outputTokens}</dd></div>}
                </dl>
              )}
            </section>
          )}
        </div>
      )}
      <details className="run-breakdown">
        <summary>Branch rankings and timing</summary>
        <dl className="lab-stats metadata tabular">
          {result.strategy !== "keyword" && <><div><dt>Embedding</dt><dd>{Math.round(timings.embeddingMs)} ms</dd></div><div><dt>Semantic</dt><dd>{Math.round(timings.semanticMs)} ms</dd></div></>}
          {result.strategy !== "semantic" && <div><dt>Keyword</dt><dd>{Math.round(timings.keywordMs)} ms</dd></div>}
          {result.strategy === "hybrid" && <div><dt>Fusion</dt><dd>{Math.round(timings.fusionMs)} ms</dd></div>}
        </dl>
        <div className="branch-results">
          {result.strategy !== "keyword" && <div><h4>Semantic candidates</h4><ol>
            {result.semantic.map((chunk) => <li key={chunk.chunkId}>{chunk.rank}. {chunk.name}{chunk.page ? ` (p. ${chunk.page})` : ""} <small>{chunk.semanticSimilarity?.toFixed(3)}</small></li>)}
          </ol></div>}
          {result.strategy !== "semantic" && <div><h4>Keyword candidates</h4><ol>
            {result.keyword.map((chunk) => <li key={chunk.chunkId}>{chunk.rank}. {chunk.name}{chunk.page ? ` (p. ${chunk.page})` : ""} <small>{chunk.keywordRank?.toFixed(4)}</small></li>)}
          </ol></div>}
        </div>
      </details>
    </section>
  );
}

function Chunk({ chunk, selected, selectingDisabled, onInspect, onSelect }: {
  chunk: RetrievalChunk;
  selected: boolean;
  selectingDisabled: boolean;
  onInspect: (chunk: RetrievalChunk) => void;
  onSelect: (checked: boolean) => void;
}) {
  return (
    <li className="lab-chunk">
      <div className="chunk-heading">
        <span className="chunk-rank" aria-label={`Rank ${chunk.rank}`}>{chunk.rank}</span>
        <button className="chunk-title" onClick={() => onInspect(chunk)}>{chunk.name}{chunk.page ? ` · Page ${chunk.page}` : ""} <PanelRightOpen aria-hidden="true" /></button>
        <label className="chunk-checkbox">
          <input type="checkbox" checked={selected} disabled={selectingDisabled}
            aria-label={`Include passage ${chunk.rank} from ${chunk.name}`}
            onChange={({ target }) => onSelect(target.checked)} />
        </label>
      </div>
      <p>{chunk.text}</p>
      <div className="lab-stats metadata tabular">
        {chunk.semanticSimilarity !== null && <span>Cosine similarity {chunk.semanticSimilarity.toFixed(3)}</span>}
        {chunk.keywordRank !== null && <span>Keyword rank {chunk.keywordRank.toFixed(4)}</span>}
        {chunk.rrfScore !== null && <span>RRF score {chunk.rrfScore.toFixed(4)}</span>}
        <span>{chunk.tokenEstimate} estimated tokens</span>
      </div>
    </li>
  );
}
