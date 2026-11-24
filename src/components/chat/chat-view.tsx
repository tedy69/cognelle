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
import { errorText, json, request, RequestError } from "@/components/workspace/client-api";
import { useRemote } from "@/components/workspace/use-remote";
import { IntelligenceModePicker } from "./intelligence-mode-picker";
import type { AnswerKind, Citation, CognelleMessage, ConversationItem, ConversationPreferences, DocumentItem } from "@/lib/contracts";

const noSources: Citation[] = [];
const noMessages: CognelleMessage[] = [];
const generalExamples = [
  "Explain a concept in plain language.",
  "Help me outline a short project update.",
  "What should I consider when comparing two options?",
];
const knowledgeExamples = [
  "Summarize the main points in my sources.",
  "What conclusions do the documents support?",
  "Which details should I verify in the originals?",
];
const answerLabels: Record<AnswerKind, string> = {
  general: "General answer",
  grounded: "Knowledge answer",
  abstained: "Insufficient evidence",
};

export type DraftQuestion = ConversationPreferences & { text: string };
export type FirstQuestion = { text: string; conversationId: string };

const defaults: ConversationPreferences = { mode: "auto", documentIds: null };

type ChatProps = {
  api: (path: string) => string;
  conversationId: string | null;
  documents: DocumentItem[];
  documentsLoading: boolean;
  documentsError?: string;
  onReloadDocuments: () => void;
  selectedChunkId?: string;
  firstQuestion?: FirstQuestion;
  onFirstQuestion: (input: DraftQuestion) => Promise<void>;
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
  return <ChatSession {...props} initialMessages={previous.data?.messages ?? noMessages}
    initialPreferences={previous.data?.conversation ?? defaults} />;
}

function getText(message?: CognelleMessage) {
  return message?.parts.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n") ?? "";
}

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
  api, conversationId, documents, documentsLoading, documentsError, onReloadDocuments, selectedChunkId, firstQuestion, initialMessages, initialPreferences,
  onFirstQuestion, onConsumeFirstQuestion, onImport, onSource, onConversationChanged,
}: ChatProps & { initialMessages: CognelleMessage[]; initialPreferences: ConversationPreferences }) {
  const [draft, setDraft] = useState("");
  const [preferences, setPreferences] = useState(initialPreferences);
  const [savingPreferences, setSavingPreferences] = useState(false);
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
  const preferenceWrite = useRef(false);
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
        const latest = await request<{ messages: CognelleMessage[]; conversation: ConversationItem }>(api(`/api/conversations/${conversationId}`), { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (latest.messages.at(-1)?.metadata?.status !== "streaming") {
          setMessages(latest.messages);
          setPreferences(latest.conversation);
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

  const send = useCallback(async (text: string, retry = false, lastAssistantId?: string) => {
    if (!conversationId || submission.current || preferenceWrite.current) return;
    submission.current = true;
    attempted.current = { text, retry };
    currentError.current.transportFailure = false;
    setError("");
    setLocalStopped(false);
    clearError();
    const body = { text, conversationId, requestId: crypto.randomUUID(), ...(retry ? { retry: true } : {}) };

    try {
      if (retry) await regenerate({ messageId: lastAssistantId, body });
      else await sendMessage({ text }, { body });
      setSyncing(true);
      const persisted = await refreshChat(true);
      const lastQuestion = persisted?.findLast((message) => message.role === "user");
      if (currentError.current.transportFailure && !retry && getText(lastQuestion) !== text) {
        setDraft((previous) => previous || text);
      }
      onConversationChanged();
    } catch (failure) {
      setError(errorText(failure));
      if (!retry) setDraft((previous) => previous || text);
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
      void send(firstQuestion.text);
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
  const { mode, documentIds } = preferences;
  const readyIds = readyDocumentIds(documents);
  const hasSources = documentIds === null ? readyIds.length > 0 : documentIds.some((id) => readyIds.includes(id));
  const controlsDisabled = busy || syncing || preparing || awaitingOlder || !!firstQuestion;
  const inputDisabled = controlsDisabled || savingPreferences;
  const maySend = draft.trim().length > 0 && !inputDisabled;
  const examples = mode === "knowledge" ? knowledgeExamples : generalExamples;

  async function updatePreferences(change: Partial<ConversationPreferences>) {
    if (inputDisabled || submission.current || preferenceWrite.current) return;
    setError("");
    if (!conversationId) {
      setPreferences((previous) => ({ ...previous, ...change }));
      return;
    }
    const previous = preferences;
    preferenceWrite.current = true;
    setSavingPreferences(true);
    setPreferences({ ...previous, ...change });
    try {
      const { conversation } = await request<{ conversation: ConversationItem }>(
        api(`/api/conversations/${conversationId}`), json("PATCH", change),
      );
      setPreferences(conversation);
    } catch (failure) {
      setPreferences(previous);
      setError(errorText(failure));
    } finally {
      preferenceWrite.current = false;
      setSavingPreferences(false);
    }
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!maySend || submission.current || preferenceWrite.current) return;
    const text = draft.trim();
    atBottom.current = true;
    setNearBottom(true);
    if (conversationId) {
      setDraft("");
      await send(text);
      return;
    }
    setPreparing(true);
    setError("");
    try {
      await onFirstQuestion({ text, mode, documentIds });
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
            <h1>Ask Cognelle</h1>
            <p>Ask a general question or find answers in your documents.</p>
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
              const kind = message.metadata?.answerKind;
              const allowCitations = kind === "grounded" || (kind === undefined && message.metadata?.mode === undefined);
              const citations = allowCitations ? sourcesPart?.data.sources ?? noSources : noSources;
              const messageStatus = last && localStopped ? "stopped" : message.metadata?.status;
              const writing = last && busy && !localStopped;
              const previousQuestion = getText(messages[index - 1]);
              const progress = kind === "grounded" ? "Preparing an answer with sources…" : "Preparing an answer…";

              return (
                <article key={message.id} className="message-assistant" aria-label="Cognelle answer">
                  <div className="answer-label"><Waypoints aria-hidden="true" /> {kind ? answerLabels[kind] : "Cognelle"}</div>
                  {writing && !text && <p className="message-progress" role="status">{progress}</p>}
                  {text && <MessageResponse text={text} citations={citations} allowCitations={allowCitations}
                    streaming={writing} selectedChunkId={selectedChunkId} onSource={onSource} />}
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
                          disabled={inputDisabled} onClick={() => void send(previousQuestion, true, message.id)}><RotateCcw /></Button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
            {busy && messages.at(-1)?.role === "user" && <p className="message-progress" role="status">Preparing an answer…</p>}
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
        {mode !== "general" && documentsError && !error && (
          <p className="form-error composer-error" role="alert">
            <CircleAlert /> {documentsError} <button className="button-text" onClick={onReloadDocuments}>Try again</button>
          </p>
        )}
        <form className="composer" onSubmit={(event) => void submit(event)} aria-label="Ask a question">
          <textarea ref={composer} aria-label="Ask Cognelle" placeholder="Ask Cognelle…"
            rows={1} value={draft} maxLength={3000} onChange={({ target }) => setDraft(target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                void submit();
              }
            }} />
          <div className="composer-controls">
            {mode !== "general" && (
              <Button variant="ghost" size="icon" onClick={onImport} aria-label="Attach documents" title="Import documents"><Paperclip /></Button>
            )}
            <IntelligenceModePicker mode={mode} disabled={controlsDisabled} saving={savingPreferences} onChange={(nextMode) => {
              if (nextMode !== mode) void updatePreferences({ mode: nextMode });
            }} />
            {mode !== "general" && (
              <ScopePicker documents={documents} value={documentIds ?? undefined} disabled={controlsDisabled} saving={savingPreferences}
                onChange={(value) => void updatePreferences({ documentIds: value ?? null })} />
            )}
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
          {preparing ? "Opening conversation…" : syncing ? "Saving the conversation…" : savingPreferences ? "Saving mode and sources…" :
            mode === "knowledge" && !documentsLoading && !hasSources ? "Knowledge needs ready sources to support an answer." : <>
              <span className="composer-note-desktop">Enter to send · Shift+Enter for a new line</span>
              <span className="composer-note-mobile">Return to send</span>
            </>}
        </p>
      </div>
    </section>
  );
}
