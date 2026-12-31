import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Bot, MessageSquare, RotateCcw, Send, ShieldCheck, X } from "lucide-react";

type ChatMessage = {
  id: string;
  sender: "user" | "assistant";
  text: string;
  suggestions?: string[];
  error?: boolean;
};

type AdminChatResponse = {
  reply: string;
  suggestions?: string[];
};

const INITIAL_SUGGESTIONS = [
  "Today's summary",
  "Who is late?",
  "Who is absent?",
  "Open shifts",
  "Department breakdown",
  "Work schedule",
];

function welcomeMessage(selectedDate: string): ChatMessage {
  return {
    id: "welcome",
    sender: "assistant",
    text: `Hi! I'm the Daymark Admin Assistant. Ask me about attendance for ${selectedDate}, late arrivals, absent employees, open shifts, overtime, or employee details.`,
    suggestions: INITIAL_SUGGESTIONS,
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
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage(selectedDate)]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
    inputRef.current?.focus();
  }, [open, messages.length]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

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
          history,
        }),
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: "assistant",
          text: data.reply,
          suggestions: data.suggestions,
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

  const latestSuggestions =
    [...messages].reverse().find((m) => m.sender === "assistant" && m.suggestions?.length)?.suggestions ?? [];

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
                <span>Viewing {selectedDate}</span>
              </div>
            </div>
            <div className="admin-chat-header-actions">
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

          <div className="admin-chat-messages" ref={listRef}>
            {messages.map((msg) => (
              <div key={msg.id} className={`chat-bubble-row ${msg.sender}`}>
                <div className={`chat-bubble ${msg.sender}${msg.error ? " error" : ""}`}>{msg.text}</div>
              </div>
            ))}
            {sending && (
              <div className="chat-bubble-row assistant">
                <div className="chat-bubble assistant typing">Checking MySQL records…</div>
              </div>
            )}
          </div>

          {latestSuggestions.length > 0 && !sending && (
            <div className="admin-chat-suggestions" aria-label="Suggested questions">
              {latestSuggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="chat-chip"
                  onClick={() => void ask(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          )}

          <form className="admin-chat-form" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              type="text"
              maxLength={500}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about attendance, late staff, hours…"
              aria-label="Ask the admin assistant"
              disabled={sending}
            />
            <button
              type="submit"
              className="button button-primary admin-chat-send"
              disabled={sending || !input.trim()}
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
