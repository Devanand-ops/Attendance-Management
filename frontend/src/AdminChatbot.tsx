import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Bot, Clock3, Database, MessageSquare, RefreshCw, RotateCcw, Send, ShieldCheck, X } from "lucide-react";

type ChatMessage = {
  id: string;
  sender: "user" | "assistant";
  text: string;
  error?: boolean;
};

type RagStatus = {
  trained: boolean;
  trainedAt: string | null;
  chunkCount: number;
  employeeCount: number;
  attendanceCount: number;
  embeddingModel: string | null;
};

type AdminChatResponse = {
  reply: string;
  trainedAt?: string | null;
  chunkCount?: number;
};

const INITIAL_SUGGESTIONS = [
  "Today's summary",
  "Who is late?",
  "Who is absent?",
  "Open shifts",
  "Department breakdown",
  "Work schedule",
];

function formatTrainedTime(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function formatLiveClock(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function welcomeMessage(selectedDate: string): ChatMessage {
  return {
    id: "welcome",
    sender: "assistant",
    text: `Hi! I'm the Daymark Admin Assistant powered by RAG. Click Train to index your latest employees, attendance, and schedule data (${selectedDate}), then ask me anything.`,
  };
}

export default function AdminChatbot({
  selectedDate,
  requestApi,
}: {
  selectedDate: string;
  requestApi: <T>(route: string, options?: RequestInit) => Promise<T>;
}) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [training, setTraining] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [ragStatus, setRagStatus] = useState<RagStatus | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage(selectedDate)]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
    inputRef.current?.focus();
  }, [open, messages.length]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    requestApi<RagStatus>("admin/chat/status")
      .then((status) => {
        if (!cancelled) setRagStatus(status);
      })
      .catch(() => {
        /* ignore initial status check error */
      });
    return () => {
      cancelled = true;
    };
  }, [open, requestApi]);

  async function trainModel() {
    if (training || sending) return;
    setTraining(true);
    try {
      const result = await requestApi<RagStatus>("admin/chat/train", {
        method: "POST",
        body: JSON.stringify({
          date: selectedDate,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
        }),
      });
      setRagStatus(result);
      const embedInfo = result.embeddingModel ? ` using ${result.embeddingModel} embeddings` : "";
      setMessages((prev) => [
        ...prev,
        {
          id: `t-${Date.now()}`,
          sender: "assistant",
          text: `Training complete! Indexed ${result.chunkCount} RAG chunk(s) from ${result.employeeCount} employee(s) and ${result.attendanceCount} attendance record(s)${embedInfo}.`,
        },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `te-${Date.now()}`,
          sender: "assistant",
          text: (error as Error).message || "Failed to train RAG index.",
          error: true,
        },
      ]);
    } finally {
      setTraining(false);
    }
  }

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending || training) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setSending(true);

    try {
      const history = messages
        .filter((m) => m.id !== "welcome" && !m.error)
        .slice(-10)
        .map((m) => ({ sender: m.sender, text: m.text }));
      const data = await requestApi<AdminChatResponse>("admin/chat", {
        method: "POST",
        body: JSON.stringify({
          message: trimmed,
          date: selectedDate,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
          currentTimeIso: new Date().toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          history,
        }),
      });
      if (data.trainedAt) {
        setRagStatus((prev) => ({
          trained: true,
          trainedAt: data.trainedAt ?? prev?.trainedAt ?? null,
          chunkCount: data.chunkCount ?? prev?.chunkCount ?? 0,
          employeeCount: prev?.employeeCount ?? 0,
          attendanceCount: prev?.attendanceCount ?? 0,
          embeddingModel: prev?.embeddingModel ?? null,
        }));
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: "assistant",
          text: data.reply,
        },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          sender: "assistant",
          text: (error as Error).message || "Could not reach the admin assistant.",
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(input);
  }

  function resetChat() {
    setMessages([welcomeMessage(selectedDate)]);
    setInput("");
    inputRef.current?.focus();
  }

  const statusText = training
    ? "Training RAG index…"
    : ragStatus?.trained
      ? `RAG trained · ${ragStatus.chunkCount} chunks · ${formatTrainedTime(ragStatus.trainedAt)}`
      : `Viewing ${selectedDate} · Click Train`;

  return (
    <div className="admin-chat-root" aria-live="polite">
      {open && (
        <section className="admin-chat-panel" aria-label="Admin assistant chat">
          <header className="admin-chat-header">
            <div className="admin-chat-title">
              <span className="admin-chat-badge-icon">
                <Bot size={17} />
              </span>
              <div>
                <div className="admin-chat-name-row">
                  <strong>Admin Assistant</strong>
                  <span className="admin-only-pill">
                    <ShieldCheck size={11} />
                    Admin only
                  </span>
                </div>
                <span>{statusText}</span>
              </div>
            </div>
            <div className="admin-chat-header-actions">
              <button
                type="button"
                className="admin-train-btn"
                onClick={() => void trainModel()}
                disabled={training || sending}
                title="Train RAG model with current MySQL data"
              >
                {training ? <RefreshCw size={13} className="spin" /> : <Database size={13} />}
                <span>{training ? "Training…" : "Train"}</span>
              </button>
              <button
                type="button"
                className="icon-button"
                title="Reset conversation"
                aria-label="Reset conversation"
                onClick={resetChat}
              >
                <RotateCcw size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                title="Close assistant"
                aria-label="Close assistant"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
          </header>

          <div className="admin-chat-clockbar" aria-label="Chatbot live clock">
            <span className="admin-chat-clock">
              <Clock3 size={12} />
              <time dateTime={now.toISOString()}>{formatLiveClock(now)}</time>
            </span>
            <span className="admin-chat-tz">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          </div>

          <div className="admin-chat-messages" ref={listRef}>
            {messages.map((msg) => (
              <div key={msg.id} className={`chat-bubble-row ${msg.sender}`}>
                <div className={`chat-bubble ${msg.sender}${msg.error ? " error" : ""}`}>{msg.text}</div>
              </div>
            ))}
            {(sending || training) && (
              <div className="chat-bubble-row assistant">
                <div className="chat-bubble assistant typing">
                  {training ? "Indexing employees & attendance into RAG…" : "Retrieving RAG context…"}
                </div>
              </div>
            )}
          </div>

          <div className="admin-chat-suggestions" aria-label="Predefined questions">
            {INITIAL_SUGGESTIONS.map((item) => (
              <button
                key={item}
                type="button"
                className="chat-chip"
                disabled={sending || training}
                onClick={() => void ask(item)}
              >
                {item}
              </button>
            ))}
          </div>

          <form className="admin-chat-form" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              type="text"
              maxLength={500}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about attendance, late staff, hours…"
              aria-label="Ask the admin assistant"
              disabled={sending || training}
            />
            <button
              type="submit"
              className="button button-primary admin-chat-send"
              disabled={sending || training || !input.trim()}
              aria-label="Send message"
            >
              <Send size={15} />
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        className={`admin-chat-launcher${open ? " open" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={open ? "Close admin assistant" : "Open admin assistant"}
      >
        {open ? <X size={18} /> : <MessageSquare size={18} />}
        <span>{open ? "Close" : "Admin Assistant"}</span>
      </button>
    </div>
  );
}
