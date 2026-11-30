"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import {
  ArrowDown, ArrowDownRight, ArrowUp, ArchiveRestore, Cable, Check, CircleAlert, Copy, FileText, Folder, Paperclip, RotateCcw, Square, X,
} from "lucide-react";
import { unavailableModelReason } from "@/components/providers/provider-labels";
import { ProviderSetup } from "@/components/providers/provider-setup";
import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { CognelleMark } from "@/components/workspace/brand";
import { ScopePicker, scopedReadyCount } from "@/components/workspace/scope-picker";
import { errorText, json, request, RequestError } from "@/components/workspace/client-api";
import { useRemote } from "@/components/workspace/use-remote";
import { IntelligenceModePicker } from "./intelligence-mode-picker";
import { ModelPicker, selectedChatModel } from "./model-picker";
import { attachmentLimit, AttachmentPicker, TemporaryAttachmentDialog } from "./attachment-picker";
import type { IntelligenceSettings } from "@/lib/ai-providers";
import type { AnswerKind, Citation, CognelleMessage, CollectionItem, ConversationItem, ConversationPreferences, DocumentItem, TemporaryAttachment } from "@/lib/contracts";

const noSources: Citation[] = [];
const noMessages: CognelleMessage[] = [];
const generalExamples = [
  "Explain the difference between a goal and a milestone.",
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

const retrievalLabels = {
  searching: "Searching knowledge…",
  reviewing: "Reviewing relevant sources…",
  generating: "Generating answer…",
};

export type DraftQuestion = ConversationPreferences & { text: string; attachments: TemporaryAttachment[] };
export type FirstQuestion = { text: string; conversationId: string; attachments: TemporaryAttachment[] };
export type ScopedDraft = { text: string; documentId: string };

const defaults: ConversationPreferences = { mode: "auto", documentIds: null };

type ChatProps = {
  api: (path: string) => string;
  catalog?: IntelligenceSettings;
  onProviderSettings: () => void;
  onModelSettings: () => void;
  onCatalogChanged: () => Promise<void>;
  conversationId: string | null;
  documents: DocumentItem[];
  collections: CollectionItem[];
  maxUploadBytes?: number;
  documentsLoading: boolean;
  documentsError?: string;
  onReloadDocuments: () => void;
  selectedChunkId?: string;
  firstQuestion?: FirstQuestion;
  scopedDraft?: ScopedDraft;
  onFirstQuestion: (input: DraftQuestion) => Promise<void>;
  onConsumeFirstQuestion: () => void;
  onImport: () => void;
  onSource: (citation: Citation) => void;
  onConversationChanged: () => void;
  onRestore: (conversation: ConversationItem) => void;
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
    initialConversation={previous.data?.conversation} />;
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
  api, catalog, onProviderSettings, onModelSettings, onCatalogChanged, conversationId, documents, collections,
  maxUploadBytes, documentsLoading, documentsError, onReloadDocuments,
  selectedChunkId, firstQuestion, scopedDraft, initialMessages, initialConversation, onFirstQuestion, onConsumeFirstQuestion,
  onImport, onSource, onConversationChanged, onRestore,
}: ChatProps & { initialMessages: CognelleMessage[]; initialConversation?: ConversationItem }) {
  const [draft, setDraft] = useState(scopedDraft?.text ?? "");
  const [savedPreferences, setPreferences] = useState<ConversationPreferences | null>(initialConversation ??
    (scopedDraft ? { mode: "knowledge", documentIds: [scopedDraft.documentId] } : null));
  const preferences = savedPreferences ?? {
    ...defaults, mode: catalog?.preferences.defaultIntelligenceMode ?? defaults.mode,
  };
  const [attachments, setAttachments] = useState<TemporaryAttachment[]>(firstQuestion?.attachments ?? []);
  const [clock, setClock] = useState(() => Date.now());
  const [attachmentDialog, setAttachmentDialog] = useState(false);
  const [providerSetup, setProviderSetup] = useState(false);
  const [removingAttachment, setRemovingAttachment] = useState<string>();
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [nearBottom, setNearBottom] = useState(true);
  const [localStopped, setLocalStopped] = useState(false);
  const [copyId, setCopyId] = useState("");
  const viewport = useRef<HTMLDivElement>(null);
  const composerArea = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const setupReturnFocus = useRef<HTMLElement | null>(null);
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

  const send = useCallback(async (text: string, attachmentIds: string[], retry = false, lastAssistantId?: string) => {
    if (!conversationId || submission.current || preferenceWrite.current) return;
    submission.current = true;
    attempted.current = { text, retry };
    currentError.current.transportFailure = false;
    setError("");
    setLocalStopped(false);
    clearError();
    const body = {
      text, conversationId, requestId: crypto.randomUUID(),
      ...(attachmentIds.length ? { attachmentIds } : {}), ...(retry ? { retry: true } : {}),
    };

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
      const ids = initialConversation?.mode === "knowledge" ? [] : firstQuestion.attachments.map(({ id }) => id);
      void send(firstQuestion.text, ids);
    }, 0);
    return () => clearTimeout(timer);
  }, [conversationId, firstQuestion, initialConversation?.mode, onConsumeFirstQuestion, send]);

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
    const content = viewport.current;
    const overlay = composerArea.current;
    if (!content || !overlay) return;
    function measure() {
      if (!content || !overlay) return;
      content.style.setProperty("--composer-occlusion", `${overlay.offsetHeight}px`);
      if (atBottom.current) content.scrollTop = content.scrollHeight;
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(overlay);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element && atBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const busy = status === "submitted" || status === "streaming";
  const awaitingOlder = !busy && messages.at(-1)?.metadata?.status === "streaming" && !localStopped;
  const { mode, documentIds, collectionIds = [], modelId = null } = preferences;
  const selectedModel = selectedChatModel(catalog, modelId);
  const recentModels = messages.toReversed().flatMap((message) => message.metadata?.model ? [message.metadata.model] : []);
  const hasSources = scopedReadyCount(documents, collections, documentIds ?? undefined, collectionIds) > 0;
  const archived = Boolean(initialConversation?.archivedAt);
  const activeAttachments = attachments.filter(({ expiresAt }) => Date.parse(expiresAt) > clock);
  const nextExpiry = Math.min(...activeAttachments.map(({ expiresAt }) => Date.parse(expiresAt)));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  const attachmentIds = mode === "knowledge" ? [] : activeAttachments.map(({ id }) => id);
  const controlsDisabled = busy || syncing || preparing || awaitingOlder || !!firstQuestion || archived || !!removingAttachment;
  const inputDisabled = controlsDisabled || savingPreferences;
  const maySend = draft.trim().length > 0 && !inputDisabled && selectedModel?.available !== false;
  const examples = mode === "knowledge" ? knowledgeExamples : generalExamples;
  const needsSetup = !conversationId && !!catalog?.providers.length && selectedModel?.available === false;

  async function updatePreferences(change: Partial<ConversationPreferences>) {
    if (inputDisabled || submission.current || preferenceWrite.current) return;
    setError("");
    if (!conversationId) {
      setPreferences({ ...preferences, ...change });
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
      await send(text, attachmentIds);
      return;
    }
    setPreparing(true);
    setError("");
    try {
      await onFirstQuestion({ text, mode, documentIds, collectionIds, modelId, attachments: activeAttachments });
    } catch (failure) {
      setError(errorText(failure));
      setPreparing(false);
    }
  }

  async function removeAttachment(id: string) {
    if (inputDisabled || submission.current || preferenceWrite.current) return;
    setRemovingAttachment(id);
    setError("");
    try {
      await request(api(`/api/attachments/${id}`), { method: "DELETE" });
      setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
    } catch (failure) {
      if (failure instanceof RequestError && failure.status === 404) {
        setAttachments((previous) => previous.filter((attachment) => attachment.id !== id));
      } else {
        setError(errorText(failure));
      }
    } finally {
      setRemovingAttachment(undefined);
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
            <span className="ask-mark" aria-hidden="true"><CognelleMark /></span>
            {archived ? <h1>No messages</h1> : (
              <>
                <h1>What are you curious about?</h1>
                {needsSetup ? (
                  <>
                    <p>Connect a provider to send your first question.</p>
                    <Button className="ask-provider-setup" variant="default" onClick={() => {
                      setupReturnFocus.current = null;
                      setProviderSetup(true);
                    }}><Cable aria-hidden="true" /> Connect an AI provider</Button>
                  </>
                ) : (
                  <>
                    <p>Ask anything or explore your knowledge.</p>
                    <div className="prompt-examples" aria-label="Example questions">
                      <p>Example questions</p>
                      {examples.map((example) => (
                        <button key={example} onClick={() => { setDraft(example); composer.current?.focus(); }}>
                          <span>{example}</span><ArrowDownRight aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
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
              const retrieval = message.parts.find((part) => part.type === "data-retrieval");
              const progress = retrieval ? retrievalLabels[retrieval.data.stage] : "Preparing an answer…";
              const historicalAttachments = message.metadata?.selection?.attachmentNames ?? [];

              return (
                <article key={message.id} className="message-assistant" aria-label="Cognelle answer">
                  <div className="answer-label"><CognelleMark />
                    <span>{kind ? answerLabels[kind] : "Cognelle"}</span>
                    {message.metadata?.model && <span className="assistant-model metadata" title={message.metadata.model.id}>{message.metadata.model.name}</span>}
                  </div>
                  {writing && (retrieval || !text) && <p className="message-progress" role="status">{progress}</p>}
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
                  {historicalAttachments.length > 0 && (
                    <div className="answer-attachments metadata"><Paperclip aria-hidden="true" />
                      <span>{historicalAttachments.join(", ")}</span>
                    </div>
                  )}
                  {!writing && (text || (last && previousQuestion)) && (
                    <div className="answer-actions">
                      {text && <Button variant="ghost" size="icon" aria-label={copyId === message.id ? "Copied" : "Copy answer"}
                        title={copyId === message.id ? "Copied" : "Copy answer"} onClick={() => void copyResponse(message)}>
                        {copyId === message.id ? <Check /> : <Copy />}
                      </Button>}
                      {last && previousQuestion && !archived && (
                        <Button variant="ghost" size="icon" aria-label="Retry answer" title="Retry answer"
                          disabled={inputDisabled || selectedModel?.available === false} onClick={() => void send(previousQuestion, attachmentIds, true, message.id)}><RotateCcw /></Button>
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

      <div className="composer-area" ref={composerArea}>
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
        {archived && initialConversation ? (
          <div className="archived-composer">
            <p>This conversation is archived.</p>
            <Button onClick={() => onRestore(initialConversation)}><ArchiveRestore /> Restore conversation</Button>
          </div>
        ) : (
          <>
            <form className="composer glass glass-regular glass-filter" onSubmit={(event) => void submit(event)} aria-label="Ask a question">
              <textarea ref={composer} aria-label="Ask Cognelle" placeholder="Ask Cognelle…"
                rows={1} value={draft} maxLength={3000} onChange={({ target }) => setDraft(target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                    event.preventDefault();
                    void submit();
                  }
                }} />
              {((mode !== "general" && ((documentIds?.length ?? 0) > 0 || collectionIds.length > 0)) || attachments.length > 0) && (
                <ul className="composer-selections" aria-label="Selected sources and attachments">
                  {mode !== "general" && (
                    <>
                      {collectionIds.map((id) => {
                        const label = collections.find((collection) => collection.id === id)?.name ?? "Unavailable collection";
                        return <SelectionChip key={id} label={label} icon={Folder} disabled={inputDisabled} onRemove={() => {
                          void updatePreferences({ documentIds: documentIds ?? [], collectionIds: collectionIds.filter((entry) => entry !== id) });
                        }} />;
                      })}
                      {documentIds?.map((id) => {
                        const label = documents.find((document) => document.id === id)?.name ?? "Unavailable source";
                        return <SelectionChip key={id} label={label} icon={FileText} disabled={inputDisabled} onRemove={() => {
                          void updatePreferences({ documentIds: documentIds.filter((entry) => entry !== id) });
                        }} />;
                      })}
                    </>
                  )}
                  {attachments.map(({ id, name }) => (
                    <SelectionChip key={id} label={name} icon={Paperclip} detail={activeAttachments.some((item) => item.id === id) ? "Temporary" : "Expired"}
                      disabled={inputDisabled} onRemove={() => void removeAttachment(id)} />
                  ))}
                </ul>
              )}
              <div className="composer-controls">
                <AttachmentPicker disabled={controlsDisabled} mode={mode} onAttach={() => setAttachmentDialog(true)} onImport={onImport} />
                <IntelligenceModePicker mode={mode} disabled={controlsDisabled} saving={savingPreferences} onChange={(nextMode) => {
                  if (nextMode !== mode) void updatePreferences({ mode: nextMode });
                }} />
                <ModelPicker usageUrl={api("/api/intelligence/usage")} catalog={catalog} selectedId={modelId} recent={recentModels} disabled={controlsDisabled} saving={savingPreferences}
                  onSelect={(id) => void updatePreferences({ modelId: id })} onSettings={onProviderSettings} />
                {mode !== "general" && (
                  <ScopePicker documents={documents} collections={collections} collectionIds={collectionIds}
                    value={documentIds ?? undefined} disabled={controlsDisabled} saving={savingPreferences}
                    onChange={(value, selectedCollections) => void updatePreferences({
                      documentIds: value ?? null, collectionIds: selectedCollections,
                    })} />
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
            {selectedModel?.available === false && !busy && !needsSetup && (
              <div className="composer-provider-notice">
                <span>{catalog?.installation || catalog?.models.some((model) => model.modelType === "chat" && unavailableModelReason(model, catalog.connections) === null)
                  ? "Choose an available model to send." : "Connect an AI provider to send messages."}</span>
                <button className="button-text" onClick={onProviderSettings}>Provider settings</button>
              </div>
            )}
            <p className="composer-note metadata" aria-live="polite">
              {preparing ? "Opening conversation…" : syncing ? "Saving the conversation…" : savingPreferences ? "Saving mode and sources…" :
                mode === "knowledge" && activeAttachments.length ? "Temporary attachments are used in Auto and General." :
                mode === "knowledge" && !documentsLoading && !hasSources ? "Knowledge needs ready sources to support an answer." :
                  <span className="composer-note-desktop">Enter to send · Shift+Enter for a new line</span>}
            </p>
          </>
        )}
      </div>
      {attachmentDialog && (
        <TemporaryAttachmentDialog api={api} remaining={attachmentLimit - activeAttachments.length}
          maxBytes={maxUploadBytes} onClose={() => setAttachmentDialog(false)}
          onAttach={(added) => setAttachments((previous) => [...previous, ...added])} />
      )}
      {providerSetup && catalog && (
        <ProviderSetup catalog={catalog} api={api} onChanged={onCatalogChanged} onSettings={onProviderSettings} onModels={onModelSettings}
          restoreFocus={setupReturnFocus} onClose={() => setProviderSetup(false)} onDone={() => {
            setupReturnFocus.current = composer.current;
            setPreferences((previous) => previous ? { ...previous, modelId: null } : previous);
            if (mode !== "knowledge" || hasSources) setDraft((previous) => previous || examples[0]);
            setProviderSetup(false);
          }} />
      )}
    </section>
  );
}

function SelectionChip({ label, detail, icon: Icon, disabled, onRemove }: {
  label: string;
  detail?: string;
  icon: typeof FileText;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <li>
      <button className="selection-chip" type="button" aria-label={`Remove ${label}`} title={label}
        onClick={onRemove} disabled={disabled}>
        <Icon aria-hidden="true" />
        <span>{label}</span>
        {detail && <small>{detail}</small>}
        <X aria-hidden="true" />
      </button>
    </li>
  );
}
