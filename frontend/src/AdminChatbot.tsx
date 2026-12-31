import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Bell, Bot, Check, ChevronDown, ChevronUp, Clock3, Database, MessageSquare, RefreshCw, RotateCcw, Send, ShieldCheck, Timer, X } from "lucide-react";

type ChatMessage = {
  id: string;
  sender: "user" | "assistant";
  text: string;
  error?: boolean;
};

type TrainSchedule = {
  enabled: boolean;
  trainTime: string;
  tzOffsetMinutes: number;
  timeZone: string;
  lastAutoTrainedDate: string | null;
  lastAutoTrainedAt: string | null;
};

type RagStatus = {
  trained: boolean;
  trainedAt: string | null;
  chunkCount: number;
  employeeCount: number;
  attendanceCount: number;
  embeddingModel: string | null;
  schedule?: TrainSchedule;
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

const LAST_SEEN_AUTO_KEY = "daymark_last_auto_trained_at";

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

function formatTime12(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function to12HourParts(hhmm: string): { hour: number; minute: number; period: "AM" | "PM" } {
  const [rawH, rawM] = hhmm.split(":").map(Number);
  const h24 = Number.isFinite(rawH) ? Math.min(23, Math.max(0, rawH)) : 9;
  const minute = Number.isFinite(rawM) ? Math.min(59, Math.max(0, rawM)) : 0;
  const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const hour = h24 % 12 || 12;
  return { hour, minute, period };
}

function to24HourString(hour: number, minute: number, period: "AM" | "PM"): string {
  let h24 = hour % 12;
  if (period === "PM") h24 += 12;
  return `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

const HOURS_12 = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => i);

function welcomeMessage(selectedDate: string): ChatMessage {
  return {
    id: "welcome",
    sender: "assistant",
    text: `Hi! I'm the Daymark Admin Assistant powered by RAG. Click Train anytime or set a daily timing below to train automatically on your latest dataset (${selectedDate}).`,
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
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [timingOpen, setTimingOpen] = useState(false);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduleHour, setScheduleHour] = useState(9);
  const [scheduleMinute, setScheduleMinute] = useState(0);
  const [schedulePeriod, setSchedulePeriod] = useState<"AM" | "PM">("AM");
  const [savedSchedule, setSavedSchedule] = useState<TrainSchedule | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [ragStatus, setRagStatus] = useState<RagStatus | null>(null);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const [unreadNotice, setUnreadNotice] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [welcomeMessage(selectedDate)]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const openRef = useRef(open);
  const timingInitializedRef = useRef(false);

  useEffect(() => {
    openRef.current = open;
    if (open) setUnreadNotice(false);
  }, [open]);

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
    let cancelled = false;
    const syncStatus = () => {
      requestApi<RagStatus>("admin/chat/status")
        .then((status) => {
          if (cancelled) return;
          setRagStatus(status);
          if (status.schedule) {
            setSavedSchedule(status.schedule);
            if (!timingInitializedRef.current) {
              timingInitializedRef.current = true;
              setScheduleEnabled(status.schedule.enabled);
              const parts = to12HourParts(status.schedule.trainTime || "09:00");
              setScheduleHour(parts.hour);
              setScheduleMinute(parts.minute);
              setSchedulePeriod(parts.period);
            }

            const autoAt = status.schedule.lastAutoTrainedAt;
            if (autoAt) {
              const lastSeen = window.localStorage.getItem(LAST_SEEN_AUTO_KEY);
              if (lastSeen !== autoAt) {
                window.localStorage.setItem(LAST_SEEN_AUTO_KEY, autoAt);
                const when = formatTrainedTime(autoAt);
                const noticeText = `Daily scheduled training completed at ${when}: indexed ${status.chunkCount} RAG chunk(s) from ${status.employeeCount} employee(s) and ${status.attendanceCount} attendance record(s).`;
                setAutoNotice(noticeText);
                if (!openRef.current) setUnreadNotice(true);
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `auto-${autoAt}`,
                    sender: "assistant",
                    text: noticeText,
                  },
                ]);
              }
            }
          }
        })
        .catch(() => {
          /* ignore status check error */
        });
    };
    syncStatus();
    const poll = window.setInterval(syncStatus, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [requestApi]);

  async function saveTiming(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingSchedule) return;
    setSavingSchedule(true);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const trainTime = to24HourString(scheduleHour, scheduleMinute, schedulePeriod);
    try {
      const res = await requestApi<{ ok: boolean; schedule: TrainSchedule }>("admin/chat/schedule", {
        method: "PUT",
        body: JSON.stringify({
          enabled: scheduleEnabled,
          trainTime,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
          timeZone,
        }),
      });
      setSavedSchedule(res.schedule);
      setScheduleEnabled(res.schedule.enabled);
      const parts = to12HourParts(res.schedule.trainTime);
      setScheduleHour(parts.hour);
      setScheduleMinute(parts.minute);
      setSchedulePeriod(parts.period);
      setTimingOpen(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `s-${Date.now()}`,
          sender: "assistant",
          text: res.schedule.enabled
            ? `Daily auto-training enabled for ${formatTime12(res.schedule.trainTime)}${res.schedule.timeZone ? ` (${res.schedule.timeZone})` : ""}. The model will train automatically on your latest dataset at that time every day.`
            : "Daily auto-training has been turned off.",
        },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `se-${Date.now()}`,
          sender: "assistant",
          text: (error as Error).message || "Failed to save training timing.",
          error: true,
        },
      ]);
    } finally {
      setSavingSchedule(false);
    }
  }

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
      setRagStatus((prev) => ({ ...result, schedule: prev?.schedule }));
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
          schedule: prev?.schedule,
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

  const scheduleSummary = savedSchedule?.enabled
    ? `Daily at ${formatTime12(savedSchedule.trainTime)}`
    : "Off";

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

          <div className="admin-timing-section">
            <button
              type="button"
              className="admin-timing-toggle"
              onClick={() => setTimingOpen((prev) => !prev)}
              aria-expanded={timingOpen}
            >
              <span className="admin-timing-label">
                <Timer size={13} />
                <span>Auto-train timing</span>
              </span>
              <span className="admin-timing-status">
                <span className={`admin-timing-pill${savedSchedule?.enabled ? " active" : ""}`}>{scheduleSummary}</span>
                {timingOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </span>
            </button>

            {timingOpen && (
              <form className="admin-timing-form" onSubmit={saveTiming}>
                <label className="admin-timing-check">
                  <input
                    type="checkbox"
                    checked={scheduleEnabled}
                    onChange={(e) => setScheduleEnabled(e.target.checked)}
                  />
                  <span>Daily at</span>
                </label>
                <div className="admin-timing-picker" role="group" aria-label="Daily training time">
                  <select
                    className="admin-timing-select"
                    value={scheduleHour}
                    onChange={(e) => setScheduleHour(Number(e.target.value))}
                    aria-label="Hour"
                  >
                    {HOURS_12.map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, "0")}
                      </option>
                    ))}
                  </select>
                  <span className="admin-timing-colon">:</span>
                  <select
                    className="admin-timing-select"
                    value={scheduleMinute}
                    onChange={(e) => setScheduleMinute(Number(e.target.value))}
                    aria-label="Minute"
                  >
                    {MINUTES_60.map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, "0")}
                      </option>
                    ))}
                  </select>
                  <div className="admin-ampm-group" role="group" aria-label="AM or PM">
                    {(["AM", "PM"] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`admin-ampm-btn${schedulePeriod === p ? " active" : ""}`}
                        aria-pressed={schedulePeriod === p}
                        onClick={() => setSchedulePeriod(p)}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
                <button type="submit" className="button button-primary admin-timing-save" disabled={savingSchedule}>
                  <Check size={13} />
                  <span>{savingSchedule ? "Saving…" : "Save"}</span>
                </button>
              </form>
            )}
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

      {autoNotice && (
        <div className="admin-auto-toast" role="status">
          <span className="admin-auto-toast-icon">
            <Bell size={15} />
          </span>
          <div className="admin-auto-toast-copy">
            <strong>Model trained automatically</strong>
            <p>{autoNotice}</p>
            <div className="admin-auto-toast-actions">
              {!open && (
                <button
                  type="button"
                  className="admin-auto-toast-link"
                  onClick={() => {
                    setOpen(true);
                    setAutoNotice(null);
                  }}
                >
                  Open assistant
                </button>
              )}
              <button type="button" className="admin-auto-toast-dismiss" onClick={() => setAutoNotice(null)}>
                Dismiss
              </button>
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss notification"
            onClick={() => setAutoNotice(null)}
          >
            <X size={14} />
          </button>
        </div>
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
        {!open && unreadNotice && <span className="admin-chat-unread" aria-label="New training notification">1</span>}
      </button>
    </div>
  );
}
