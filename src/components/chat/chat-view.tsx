"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import {
  ArrowDown, ArrowDownRight, ArrowUp, Check, CircleAlert, Copy, FileText, Paperclip, RotateCcw, Square, Waypoints,
} from "lucide-react";
import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { ScopePicker, readyDocumentIds } from "@/components/workspace/scope-picker";
import { errorText, request, RequestError } from "@/components/workspace/client-api";
import { useRemote } from "@/components/workspace/use-remote";
import type { Citation, CognelleMessage, ConversationItem, DocumentItem } from "@/lib/contracts";

const noSources: Citation[] = [];
const noMessages: CognelleMessage[] = [];
const examples = [
  "Summarize the main points in my sources.",
  "What conclusions are supported by the documents?",
  "Which details should I verify in the originals?",
];

type SubmitInput = { text: string; documentIds?: string[] };
export type FirstQuestion = SubmitInput & { conversationId: string };

type ChatProps = {
  api: (path: string) => string;
  conversationId: string | null;
  documents: DocumentItem[];
  documentsLoading: boolean;
  documentsError?: string;
  onReloadDocuments: () => void;
  selectedChunkId?: string;
  firstQuestion?: FirstQuestion;
  onFirstQuestion: (input: SubmitInput) => Promise<void>;
  onConsumeFirstQuestion: () => void;
  onImport: () => void;
  onSource: (citation: Citation) => void;
  onConversationChanged: () => void;
};

export function ChatView(props: ChatProps) {
  const { conversationId, api } = props;
  const previous = useRemote<{ messages: CognelleMessage[]; conversation: ConversationItem }>(
    conversationId && api(`/api/conversations/${conversationId}`),
  );

  if (previous.loading) return <div className="chat-loading" aria-busy="true" aria-label="Loading conversation">
    <div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
  </div>;
  if (previous.error) return <div className="chat-loading">
    <p className="form-error" role="alert">{previous.error} <button className="button-text" onClick={() => void previous.reload()}>Try again</button></p>
  </div>;
  return <ChatSession {...props} initialMessages={previous.data?.messages ?? noMessages} />;
}

function getText(message?: CognelleMessage) {
  return message?.parts.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n") ?? "";
}

const acceptedDocs = (scope: string[] | undefined, documents: DocumentItem[]) => {
  const ready = readyDocumentIds(documents);
  return scope?.filter((id) => ready.includes(id));
};

async function chatFetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) {
  const response = await fetch(input, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new RequestError(
      typeof body?.error?.message === "string" ? body.error.message : `The answer could not be started (HTTP ${response.status}).`,
      response.status, body?.error?.code,
    );
  }
  return response;
}

function ChatSession({
  api, conversationId, documents, documentsLoading, documentsError, onReloadDocuments, selectedChunkId, firstQuestion, initialMessages,
  onFirstQuestion, onConsumeFirstQuestion, onImport, onSource, onConversationChanged,
}: ChatProps & { initialMessages: CognelleMessage[] }) {
  const [draft, setDraft] = useState("");
  const [scope, setScope] = useState<string[]>(() => firstQuestion?.documentIds ?? []);
  const [all, setAll] = useState(() => firstQuestion?.documentIds === undefined);
  const [preparing, setPreparing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [nearBottom, setNearBottom] = useState(true);
  const [localStopped, setLocalStopped] = useState(false);
  const [copyId, setCopyId] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const submission = useRef(false);
  const startedFirst = useRef(false);
  const syncController = useRef<AbortController | null>(null);
  const attempted = useRef<{ text: string; retry: boolean } | null>(null);
  const currentError = useRef<{ transportFailure: boolean }>({ transportFailure: false });
  const transport = useMemo(() => new DefaultChatTransport<CognelleMessage>({
    api: api("/api/chat"),
    fetch: chatFetch,
    prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }),
  }), [api]);

  const { messages, status, sendMessage, regenerate, stop, setMessages, clearError } = useChat<CognelleMessage>({
    id: conversationId ?? "draft",
    messages: initialMessages,
    transport,
    throttle: 40,
    onError: (failure) => {
      currentError.current.transportFailure = failure instanceof TypeError;
      setError(errorText(failure));
      if (failure instanceof RequestError && attempted.current?.retry === false) {
        const text = attempted.current.text;
        setDraft((previous) => previous || text);
      }
    },
  });

  const refreshChat = useCallback(async (waitForStop = false) => {
    if (!conversationId) return;
    syncController.current?.abort();
    const controller = new AbortController();
    syncController.current = controller;
    try {
      for (let attempt = 0; attempt < (waitForStop ? 20 : 1); attempt++) {
        const latest = await request<{ messages: CognelleMessage[] }>(api(`/api/conversations/${conversationId}`), { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (latest.messages.at(-1)?.metadata?.status !== "streaming") {
          setMessages(latest.messages);
          setLocalStopped(false);
          return latest.messages;
        }
        if (!waitForStop) return;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } catch {
      // Preserve the streamed transcript if reconnecting fails.
    }
  }, [api, conversationId, setMessages]);

  const send = useCallback(async (input: SubmitInput, retry = false, lastAssistantId?: string) => {
    if (!conversationId || submission.current) return;
    submission.current = true;
    attempted.current = { text: input.text, retry };
    currentError.current.transportFailure = false;
    setError("");
    setLocalStopped(false);
    clearError();
    const body = { ...input, conversationId, requestId: crypto.randomUUID(), ...(retry ? { retry: true } : {}) };

    try {
      if (retry) await regenerate({ messageId: lastAssistantId, body });
      else await sendMessage({ text: input.text }, { body });
      setSyncing(true);
      const persisted = await refreshChat(true);
      const lastQuestion = persisted?.findLast((message) => message.role === "user");
      if (currentError.current.transportFailure && !retry && getText(lastQuestion) !== input.text) {
        setDraft((previous) => previous || input.text);
      }
      onConversationChanged();
    } catch (failure) {
      setError(errorText(failure));
      if (!retry) setDraft((previous) => previous || input.text);
    } finally {
      submission.current = false;
      attempted.current = null;
      setSyncing(false);
    }
  }, [clearError, conversationId, onConversationChanged, refreshChat, regenerate, sendMessage]);

  useEffect(() => {
    if (firstQuestion?.conversationId !== conversationId || !firstQuestion || startedFirst.current) return;
    const timer = setTimeout(() => {
      startedFirst.current = true;
      onConsumeFirstQuestion();
      void send(firstQuestion);
    }, 0);
    return () => clearTimeout(timer);
  }, [conversationId, firstQuestion, onConsumeFirstQuestion, send]);

  const initialStreaming = initialMessages.at(-1)?.metadata?.status === "streaming";
  useEffect(() => {
    if (!initialStreaming) return;
    const timer = setTimeout(() => void refreshChat(true), 0);
    return () => clearTimeout(timer);
  }, [initialStreaming, refreshChat]);

  useEffect(() => () => {
    syncController.current?.abort();
    void stop();
  }, [stop]);

  useLayoutEffect(() => {
    const element = composer.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(160, Math.max(44, element.scrollHeight))}px`;
  }, [draft]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element && atBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const busy = status === "submitted" || status === "streaming";
  const awaitingOlder = !busy && messages.at(-1)?.metadata?.status === "streaming" && !localStopped;
  const readyIds = readyDocumentIds(documents);
  const documentIds = acceptedDocs(all ? undefined : scope, documents);
  const hasSources = documentIds ? documentIds.length > 0 : readyIds.length > 0;
  const inputDisabled = documentsLoading || !hasSources || busy || syncing || preparing || awaitingOlder;
  const maySend = draft.trim().length > 0 && !inputDisabled;

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!maySend || submission.current) return;
    const text = draft.trim();
    const input = { text, documentIds };
    atBottom.current = true;
    setNearBottom(true);
    if (conversationId) {
      setDraft("");
      await send(input);
      return;
    }
    setPreparing(true);
    setError("");
    try {
      await onFirstQuestion(input);
    } catch (failure) {
      setError(errorText(failure));
      setPreparing(false);
    }
  }

  async function copyResponse(message: CognelleMessage) {
    try {
      await navigator.clipboard.writeText(getText(message));
      setCopyId(message.id);
    } catch {
      setError("Copying is unavailable in this browser. Select the answer to copy it.");
    }
  }

  return (
    <section className="chat-view" aria-label="Cognelle Ask">
      <div className="chat-scroll" ref={viewport} onScroll={({ currentTarget }) => {
        const near = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 90;
        atBottom.current = near;
        setNearBottom(near);
      }}>
        {messages.length === 0 ? (
          <div className="ask-empty">
            <span className="ask-mark" aria-hidden="true"><Waypoints strokeWidth={1.5} /></span>
            <h1>Ask your sources</h1>
            <p>Get answers grounded in your documents, with citations you can open and verify.</p>
            {readyIds.length === 0 && !documentsLoading && !documentsError && (
              <Button onClick={onImport} variant="outline" className="ask-import"><Paperclip /> Import a document</Button>
            )}
            <div className="prompt-examples" aria-label="Example questions">
              <p>Example questions</p>
              {examples.map((example) => (
                <button key={example} onClick={() => { setDraft(example); composer.current?.focus(); }}>
                  <span>{example}</span><ArrowDownRight aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="transcript">
            <h1 className="sr-only">Conversation</h1>
            {messages.map((message, index) => {
              const text = getText(message);
              const last = index === messages.length - 1;
              if (message.role === "user") return <article className="message-user" key={message.id} aria-label="Your question"><p>{text}</p></article>;
              if (message.role !== "assistant") return null;
              const sourcesPart = message.parts.find((part) => part.type === "data-sources");
              const citations = sourcesPart?.data.sources ?? noSources;
              const messageStatus = last && localStopped ? "stopped" : message.metadata?.status;
              const writing = last && busy && !localStopped;
              const previousQuestion = getText(messages[index - 1]);

              return (
                <article key={message.id} className="message-assistant" aria-label="Cognelle answer">
                  <div className="answer-label"><Waypoints aria-hidden="true" /> Cognelle</div>
                  {writing && !text && <p className="message-progress" role="status">Finding relevant passages…</p>}
                  {text && <MessageResponse text={text} citations={citations} streaming={writing} selectedChunkId={selectedChunkId} onSource={onSource} />}
                  {!writing && messageStatus === "stopped" && <p className="message-progress" role="status">Answer stopped.</p>}
                  {!writing && messageStatus === "failed" && <p className="message-progress" role="status">This answer did not finish.</p>}
                  {!writing && messageStatus === "streaming" && <p className="message-progress" role="status">Checking answer status…</p>}
                  {citations.length > 0 && (
                    <div className="answer-sources">
                      <span className="metadata">{citations.length} {citations.length === 1 ? "source" : "sources"}</span>
                      {citations.map((source) => (
                        <button className="source-chip" type="button" key={source.number} onClick={() => onSource(source)}
                          data-unavailable={!source.available}
                          aria-pressed={selectedChunkId === source.chunkId} title={source.name}>
                          <FileText aria-hidden="true" /> <span>{source.name}{source.page ? ` · p. ${source.page}` : ""}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {!writing && (text || (last && previousQuestion)) && (
                    <div className="answer-actions">
                      {text && <Button variant="ghost" size="icon" aria-label={copyId === message.id ? "Copied" : "Copy answer"}
                        title={copyId === message.id ? "Copied" : "Copy answer"} onClick={() => void copyResponse(message)}>
                        {copyId === message.id ? <Check /> : <Copy />}
                      </Button>}
                      {last && previousQuestion && (
                        <Button variant="ghost" size="icon" aria-label="Retry answer" title="Retry answer"
                          disabled={inputDisabled} onClick={() => void send({ text: previousQuestion, documentIds }, true, message.id)}><RotateCcw /></Button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
            {busy && messages.at(-1)?.role === "user" && <p className="message-progress" role="status">Finding relevant passages…</p>}
          </div>
        )}
      </div>

      <div className="composer-area">
        {!nearBottom && (
          <Button className="jump-button" size="icon" aria-label="Jump to latest answer" title="Jump to latest answer"
            onClick={() => { const target = viewport.current; if (target) target.scrollTop = target.scrollHeight; }}>
            <ArrowDown />
          </Button>
        )}
        {error && <p className="form-error composer-error" role="alert"><CircleAlert /> {error}</p>}
        {documentsError && !error && (
          <p className="form-error composer-error" role="alert">
            <CircleAlert /> {documentsError} <button className="button-text" onClick={onReloadDocuments}>Try again</button>
          </p>
        )}
        <form className="composer" onSubmit={(event) => void submit(event)} aria-label="Ask a question">
          <textarea ref={composer} aria-label="Ask about your sources" placeholder="Ask about your sources…"
            rows={1} value={draft} maxLength={3000} onChange={({ target }) => setDraft(target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                void submit();
              }
            }} />
          <div className="composer-controls">
            <Button variant="ghost" size="icon" onClick={onImport} aria-label="Attach documents" title="Import documents"><Paperclip /></Button>
            <ScopePicker documents={documents} value={all ? undefined : scope} disabled={busy || preparing} onChange={(value) => {
              setAll(value === undefined);
              if (value) setScope(value);
            }} />
            <div className="composer-spacer" />
            {busy ? (
              <Button variant="default" size="icon" onClick={() => {
                setLocalStopped(true);
                void stop();
              }} title="Stop generating" aria-label="Stop generating"><Square /></Button>
            ) : (
              <Button variant="default" size="icon" type="submit" disabled={!maySend} title="Send question" aria-label="Send question"><ArrowUp /></Button>
            )}
          </div>
        </form>
        <p className="composer-note metadata" aria-live="polite">
          {documentsLoading ? "Loading your sources…" : preparing ? "Opening conversation…" : syncing ? "Saving the conversation…" :
            !hasSources ? "Select a ready document to send a question." : <>
              <span className="composer-note-desktop">Enter to send · Shift+Enter for a new line</span>
              <span className="composer-note-mobile">Return to send</span>
            </>}
        </p>
      </div>
    </section>
  );
}
