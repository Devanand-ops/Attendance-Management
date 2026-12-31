function formatClock(isoString, tzOffsetMinutes) {
  if (!isoString) return "—";
  const localMs = Date.parse(isoString) - tzOffsetMinutes * 60000;
  const d = new Date(localMs);
  const hours24 = d.getUTCHours();
  const mins = String(d.getUTCMinutes()).padStart(2, "0");
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${mins} ${period}`;
}

function formatScheduleTime(timeStr) {
  const [h, m] = timeStr.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function minutesLabel(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return `${h}h ${m}m`;
}

function scheduledInstantMs(dateStr, hhmm, tzOffsetMinutes) {
  const [y, mo, d] = dateStr.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return Date.UTC(y, mo - 1, d, hh, mm, 0) + tzOffsetMinutes * 60000;
}

function minutesAfterScheduled(isoString, dateStr, hhmm, tzOffsetMinutes) {
  return Math.max(0, Math.floor((Date.parse(isoString) - scheduledInstantMs(dateStr, hhmm, tzOffsetMinutes)) / 60000));
}

function toIsoUtc(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value).replace(" ", "T");
  return text.endsWith("Z") ? text : `${text}Z`;
}

function toDateStr(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function resolveTargetDate(message, fallbackDate, tzOffsetMinutes) {
  const isoMatch = message.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const nowLocal = new Date(Date.now() - tzOffsetMinutes * 60000);
  if (/\byesterday\b/i.test(message)) {
    nowLocal.setUTCDate(nowLocal.getUTCDate() - 1);
    return nowLocal.toISOString().slice(0, 10);
  }
  if (/\btoday\b/i.test(message)) {
    return nowLocal.toISOString().slice(0, 10);
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate || "")
    ? fallbackDate
    : nowLocal.toISOString().slice(0, 10);
}

const DEFAULT_SUGGESTIONS = [
  "Today's summary",
  "Who is late?",
  "Who is absent?",
  "Open shifts",
  "Department breakdown",
  "Work schedule",
];

let cachedFlashModel = "";

async function resolveGeminiModel(apiKey) {
  if (process.env.GEMINI_MODEL?.trim()) return process.env.GEMINI_MODEL.trim();
  if (cachedFlashModel) return cachedFlashModel;

  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey },
    });
    if (res.ok) {
      const data = await res.json();
      const candidates = (data.models || [])
        .filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes("generateContent") &&
            /gemini.*flash/i.test(m.name) &&
            !/thinking|image|audio|tts|robotics|computer-use/i.test(m.name),
        )
        .map((m) => m.name.replace(/^models\//, ""));

      const preferred =
        candidates.find((name) => name === "gemini-flash-latest") ||
        candidates.find((name) => name === "gemini-3.5-flash-lite") ||
        candidates.find((name) => name === "gemini-flash-lite-latest") ||
        candidates.find((name) => /^gemini-3\./i.test(name)) ||
        candidates[0];
      if (preferred) {
        cachedFlashModel = preferred;
        return preferred;
      }
    }
  } catch {
    // Fall back to default model name if listing models fails.
  }

  return "gemini-flash-latest";
}

function buildWorkspaceContext({ employees, records, employeeById, schedule, targetDate, offset }) {
  const dayRecords = records.filter((r) => r.date === targetDate);
  const dayByEmployee = new Map(dayRecords.map((r) => [r.employeeId, r]));

  const employeeLines = employees.length
    ? employees
        .map((e) => {
          const rec = dayByEmployee.get(e.id);
          const status = !rec ? "Not started" : rec.exitAt ? "Completed" : "On site";
          return `- ${e.name} | dept: ${e.department} | email: ${e.email} | cardId: ${e.cardId} | status on ${targetDate}: ${status}`;
        })
        .join("\n")
    : "(none)";

  const recentLines = records.length
    ? records
        .slice(0, 150)
        .map((r) => {
          const emp = employeeById.get(r.employeeId);
          const late = minutesAfterScheduled(r.entryAt, r.date, schedule.checkInTime, offset);
          const worked = r.exitAt
            ? Math.max(0, Math.round((Date.parse(r.exitAt) - Date.parse(r.entryAt)) / 60000))
            : null;
          const extra = r.exitAt
            ? minutesAfterScheduled(r.exitAt, r.date, schedule.checkOutTime, offset)
            : 0;
          const netExtra = r.exitAt ? Math.max(0, extra - late) : 0;
          return `- ${r.date} | ${emp?.name ?? "Unknown"} (${emp?.department ?? "—"}) | in: ${formatClock(r.entryAt, offset)} | out: ${r.exitAt ? formatClock(r.exitAt, offset) : "still on site"} | late: ${late}m | worked: ${worked !== null ? minutesLabel(worked) : "in progress"} | netExtra: ${minutesLabel(netExtra)}`;
        })
        .join("\n")
    : "(none)";

  return [
    `Selected date in admin view: ${targetDate}`,
    `Work schedule: check-in ${formatScheduleTime(schedule.checkInTime)}, check-out ${formatScheduleTime(schedule.checkOutTime)}`,
    `Total employees: ${employees.length}`,
    "",
    "Employees:",
    employeeLines,
    "",
    "Attendance records (newest first, max 150):",
    recentLines,
  ].join("\n");
}

async function askGemini({ apiKey, message, history, workspaceContext }) {
  const model = await resolveGeminiModel(apiKey);
  const contents = [];

  if (Array.isArray(history)) {
    for (const item of history.slice(-10)) {
      if (!item || typeof item.text !== "string" || !item.text.trim()) continue;
      contents.push({
        role: item.sender === "assistant" ? "model" : "user",
        parts: [{ text: item.text.trim().slice(0, 1000) }],
      });
    }
  }
  contents.push({ role: "user", parts: [{ text: message }] });

  const payload = {
    systemInstruction: {
      parts: [
        {
          text: [
            "You are the Daymark Admin Assistant inside an employee attendance management web app.",
            "Only workspace admins can access this chat.",
            "Answer clearly, concisely, and accurately using the live MySQL workspace data below.",
            "Never invent employees, attendance records, dates, or times. If data is missing, say so plainly.",
            "Keep formatting clean for a compact chat panel (short bullet points, plain text, no wide markdown tables).",
            "",
            "LIVE MYSQL WORKSPACE DATA:",
            workspaceContext,
          ].join("\n"),
        },
      ],
    },
    contents,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 600,
    },
  };

  let response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
    },
  );

  if (response.status === 404 && !process.env.GEMINI_MODEL) {
    cachedFlashModel = "";
    const discovered = await resolveGeminiModel(apiKey);
    if (discovered !== model) {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(discovered)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(payload),
        },
      );
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Gemini API HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  const replyText = data?.candidates?.[0]?.content?.parts
    ?.filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();

  if (!replyText) throw new Error("Gemini API returned an empty response.");
  return replyText;
}

function answerFromSqlRules({ cleanMessage, lower, employees, records, employeeById, schedule, targetDate, targetMonth, offset }) {
  const dayRecords = records.filter((r) => r.date === targetDate);
  const dayByEmployee = new Map(dayRecords.map((r) => [r.employeeId, r]));
  const clockedInNow = dayRecords.filter((r) => !r.exitAt);
  const completed = dayRecords.filter((r) => Boolean(r.exitAt));
  const absentEmployees = employees.filter((e) => !dayByEmployee.has(e.id));
  const lateRecords = dayRecords
    .map((r) => ({
      record: r,
      employee: employeeById.get(r.employeeId),
      lateMinutes: minutesAfterScheduled(r.entryAt, r.date, schedule.checkInTime, offset),
    }))
    .filter((item) => item.lateMinutes > 0 && item.employee)
    .sort((a, b) => b.lateMinutes - a.lateMinutes);

  if (/^(hi|hello|hey|help)\b|\bwhat can you do\b|\bcommands?\b/i.test(lower)) {
    return {
      reply: [
        "Hi! I'm your Daymark Admin Assistant. I can answer questions using your live MySQL attendance and employee data:",
        "• Daily attendance summaries (e.g. \"Today's summary\" or \"2026-12-30 summary\")",
        "• Late arrivals, absent staff, and open/unclosed shifts",
        "• Hours worked, overtime / net extra time (daily or monthly)",
        "• Employee lookups by name, email, card ID, or department",
        "• Current work schedule settings",
      ].join("\n"),
      suggestions: DEFAULT_SUGGESTIONS,
    };
  }

  if (/\b(schedule|shift hours|check[- ]?in time|check[- ]?out time|working hours)\b/i.test(lower)) {
    return {
      reply: `Current workspace schedule:\n• Check-in: ${formatScheduleTime(schedule.checkInTime)}\n• Check-out: ${formatScheduleTime(schedule.checkOutTime)}\n\nYou can adjust this anytime from "Work schedule" in the top bar.`,
      suggestions: ["Today's summary", "Who is late?", "Open shifts"],
    };
  }

  if (/\b(not checked out|open shifts?|still (working|in|on site)|forgot to (punch|check) out|clocked in|on site|working now|present)\b/i.test(lower)) {
    if (!employees.length) {
      return { reply: "There are no employee accounts in the database yet.", suggestions: ["Work schedule"] };
    }
    if (!clockedInNow.length) {
      const openOlder = records.filter((r) => !r.exitAt && r.date !== targetDate);
      const olderNote = openOlder.length
        ? `\n\nNote: ${openOlder.length} older shift(s) from previous dates are still missing a check-out.`
        : "";
      return {
        reply: `No employees are currently clocked in without a check-out on ${targetDate}.${olderNote}`,
        suggestions: ["Today's summary", "Who is absent?", "Who is late?"],
      };
    }
    const lines = clockedInNow.map((r) => {
      const emp = employeeById.get(r.employeeId);
      return `• ${emp?.name ?? "Employee"} (${emp?.department ?? "—"}) — checked in at ${formatClock(r.entryAt, offset)}`;
    });
    return {
      reply: `Currently clocked in on ${targetDate} (${clockedInNow.length}):\n${lines.join("\n")}`,
      suggestions: ["Today's summary", "Who is late?", "Who is absent?"],
    };
  }

  if (/\b(late|tardy|delayed|arrived after)\b/i.test(lower)) {
    if (!lateRecords.length) {
      return {
        reply: dayRecords.length
          ? `Everyone who checked in on ${targetDate} arrived on time (by ${formatScheduleTime(schedule.checkInTime)}).`
          : `No check-ins recorded on ${targetDate} yet.`,
        suggestions: ["Today's summary", "Who is absent?", "Open shifts"],
      };
    }
    const lines = lateRecords.map(
      ({ employee, record, lateMinutes }) =>
        `• ${employee.name} (${employee.department}) — ${minutesLabel(lateMinutes)} late (in at ${formatClock(record.entryAt, offset)})`,
    );
    return {
      reply: `Late arrivals on ${targetDate} (${lateRecords.length}):\n${lines.join("\n")}`,
      suggestions: ["Today's summary", "Who is absent?", "Extra time summary"],
    };
  }

  if (/\b(absent|missing|not yet in|not started|didn'?t check in|no punch)\b/i.test(lower)) {
    if (!employees.length) {
      return { reply: "There are no employee accounts in the database yet.", suggestions: ["Work schedule"] };
    }
    if (!absentEmployees.length) {
      return {
        reply: `All ${employees.length} employee(s) have recorded a check-in on ${targetDate}.`,
        suggestions: ["Today's summary", "Who is late?", "Open shifts"],
      };
    }
    const lines = absentEmployees.map((e) => `• ${e.name} — ${e.department} (${e.email})`);
    return {
      reply: `Not yet checked in on ${targetDate} (${absentEmployees.length} of ${employees.length}):\n${lines.join("\n")}`,
      suggestions: ["Today's summary", "Who is late?", "Open shifts"],
    };
  }

  if (/\b(overtime|extra time|net extra|hours worked|worked longest|hours)\b/i.test(lower)) {
    const isMonthly = /\b(month|monthly|this month)\b/i.test(lower);
    const scopeRecords = isMonthly
      ? records.filter((r) => r.date.slice(0, 7) === targetMonth && r.exitAt)
      : completed;

    if (!scopeRecords.length) {
      return {
        reply: `No completed shifts found for ${isMonthly ? targetMonth : targetDate}.`,
        suggestions: ["Today's summary", "Open shifts", "Who is absent?"],
      };
    }

    const totals = new Map();
    for (const r of scopeRecords) {
      const worked = Math.max(0, Math.round((Date.parse(r.exitAt) - Date.parse(r.entryAt)) / 60000));
      const late = minutesAfterScheduled(r.entryAt, r.date, schedule.checkInTime, offset);
      const extra = minutesAfterScheduled(r.exitAt, r.date, schedule.checkOutTime, offset);
      const netExtra = Math.max(0, extra - late);
      const prev = totals.get(r.employeeId) || { worked: 0, netExtra: 0, shifts: 0 };
      totals.set(r.employeeId, {
        worked: prev.worked + worked,
        netExtra: prev.netExtra + netExtra,
        shifts: prev.shifts + 1,
      });
    }

    const ranked = [...totals.entries()]
      .map(([empId, stats]) => ({ employee: employeeById.get(empId), ...stats }))
      .filter((item) => item.employee)
      .sort((a, b) => b.netExtra - a.netExtra || b.worked - a.worked)
      .slice(0, 8);

    const lines = ranked.map(
      (item) =>
        `• ${item.employee.name} — ${minutesLabel(item.worked)} worked (${item.shifts} shift${item.shifts === 1 ? "" : "s"}), ${minutesLabel(item.netExtra)} net extra`,
    );
    return {
      reply: `Hours & net extra time for ${isMonthly ? targetMonth : targetDate}:\n${lines.join("\n")}`,
      suggestions: [isMonthly ? "Today's summary" : "Monthly extra time", "Who is late?"],
    };
  }

  if (/\b(department|departments|team breakdown|teams)\b/i.test(lower)) {
    if (!employees.length) {
      return { reply: "No employees are registered yet.", suggestions: ["Work schedule"] };
    }
    const groups = new Map();
    for (const emp of employees) {
      const rec = dayByEmployee.get(emp.id);
      const entry = groups.get(emp.department) || { total: 0, checkedIn: 0, onSite: 0 };
      entry.total += 1;
      if (rec) entry.checkedIn += 1;
      if (rec && !rec.exitAt) entry.onSite += 1;
      groups.set(emp.department, entry);
    }
    const lines = [...groups.entries()].map(
      ([dept, g]) => `• ${dept}: ${g.total} employee${g.total === 1 ? "" : "s"} (${g.checkedIn} checked in, ${g.onSite} currently on site on ${targetDate})`,
    );
    return {
      reply: `Department breakdown (${groups.size}):\n${lines.join("\n")}`,
      suggestions: ["Today's summary", "Who is absent?", "List all employees"],
    };
  }

  if (/\b(summary|overview|status|report|how many|stats|attendance)\b/i.test(lower) && !/\b(find|lookup|who is|about)\b/i.test(lower)) {
    return {
      reply: [
        `Attendance summary for ${targetDate}:`,
        `• Total employees: ${employees.length}`,
        `• Clocked in (on site): ${clockedInNow.length}`,
        `• Completed shifts: ${completed.length}`,
        `• Not yet in: ${absentEmployees.length}`,
        `• Late arrivals: ${lateRecords.length} (scheduled in: ${formatScheduleTime(schedule.checkInTime)})`,
      ].join("\n"),
      suggestions: ["Who is late?", "Who is absent?", "Open shifts", "Department breakdown"],
    };
  }

  if (/\b(list|all|show)\s+(all\s+)?employees\b|\bdirectory\b/i.test(lower)) {
    if (!employees.length) {
      return { reply: "No employee accounts have been added yet.", suggestions: ["Work schedule"] };
    }
    const lines = employees.slice(0, 15).map((e) => {
      const rec = dayByEmployee.get(e.id);
      const status = !rec ? "Not started" : rec.exitAt ? "Completed" : "On site";
      return `• ${e.name} (${e.department}) · ${e.cardId} — ${status}`;
    });
    const extra = employees.length > 15 ? `\n…and ${employees.length - 15} more.` : "";
    return {
      reply: `Employees (${employees.length}) as of ${targetDate}:\n${lines.join("\n")}${extra}`,
      suggestions: ["Department breakdown", "Today's summary", "Who is absent?"],
    };
  }

  const stripped = lower
    .replace(/\b(who is|find|lookup|search|show|about|details|for|employee|staff|card|department|status|attendance|today|yesterday)\b/g, " ")
    .replace(/[^\w@.\s-]/g, " ")
    .trim();

  if (stripped.length >= 2) {
    const matches = employees.filter((e) =>
      `${e.name} ${e.email} ${e.cardId} ${e.department}`.toLowerCase().includes(stripped),
    );
    if (matches.length) {
      const lines = matches.slice(0, 5).map((e) => {
        const rec = dayByEmployee.get(e.id);
        const totalShifts = records.filter((r) => r.employeeId === e.id).length;
        const todayText = !rec
          ? `No punch on ${targetDate}`
          : `In ${formatClock(rec.entryAt, offset)}${rec.exitAt ? `, Out ${formatClock(rec.exitAt, offset)}` : " (still on site)"}`;
        return `• ${e.name} — ${e.department} · ${e.email} · Card ${e.cardId}\n  ${targetDate}: ${todayText} · Total records: ${totalShifts}`;
      });
      return {
        reply: `Matching employee record(s):\n${lines.join("\n")}`,
        suggestions: ["Today's summary", "List all employees", "Department breakdown"],
      };
    }
  }

  return {
    reply: `I can look up live attendance and employee data for you, but I didn't quite catch "${cleanMessage}". Try asking about today's summary, late arrivals, absent staff, open shifts, overtime, departments, work schedule, or an employee's name/card ID.`,
    suggestions: DEFAULT_SUGGESTIONS,
  };
}

/**
 * Generates an admin-only response using Gemini AI (when GEMINI_API_KEY is set) grounded in live MySQL data,
 * falling back cleanly to deterministic MySQL query handling if no key is configured or the upstream call fails.
 */
export async function answerAdminQuestion(db, { message, date, tzOffsetMinutes = 0, history = [] }) {
  const cleanMessage = String(message || "").trim();
  const lower = cleanMessage.toLowerCase();
  const offset = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : 0;
  const targetDate = resolveTargetDate(cleanMessage, date, offset);
  const targetMonth = targetDate.slice(0, 7);

  const [[employees], [attendanceRows], [scheduleRows]] = await Promise.all([
    db.execute("SELECT id, name, email, department, card_id AS cardId FROM employees ORDER BY name"),
    db.execute("SELECT id, employee_id AS employeeId, work_date AS workDate, entry_at AS entryAt, exit_at AS exitAt FROM attendance ORDER BY work_date DESC, entry_at DESC"),
    db.execute("SELECT TIME_FORMAT(check_in_time, '%H:%i') AS checkInTime, TIME_FORMAT(check_out_time, '%H:%i') AS checkOutTime FROM work_schedule WHERE id = 1"),
  ]);

  const schedule = scheduleRows[0] || { checkInTime: "09:00", checkOutTime: "17:00" };
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const records = attendanceRows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    date: toDateStr(r.workDate),
    entryAt: toIsoUtc(r.entryAt),
    exitAt: toIsoUtc(r.exitAt),
  }));

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    try {
      const workspaceContext = buildWorkspaceContext({
        employees,
        records,
        employeeById,
        schedule,
        targetDate,
        offset,
      });
      const reply = await askGemini({ apiKey, message: cleanMessage, history, workspaceContext });
      return { reply, suggestions: DEFAULT_SUGGESTIONS, mode: "gemini" };
    } catch (error) {
      console.error("Gemini assistant fallback:", error.message);
    }
  }

  return {
    ...answerFromSqlRules({
      cleanMessage,
      lower,
      employees,
      records,
      employeeById,
      schedule,
      targetDate,
      targetMonth,
      offset,
    }),
    mode: "sql",
  };
}
