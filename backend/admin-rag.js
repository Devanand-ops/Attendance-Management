const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIMS = 768;

let memoryRagStore = {
  trained: false,
  trainedAt: null,
  chunkCount: 0,
  employeeCount: 0,
  attendanceCount: 0,
  embeddingModel: null,
  chunks: [],
};

let memorySchedule = {
  enabled: false,
  trainTime: "09:00",
  tzOffsetMinutes: 0,
  timeZone: "",
  lastAutoTrainedDate: null,
  lastAutoTrainedAt: null,
};

let tablesReady = false;
let dbPersistenceAvailable = true;
let isAutoTraining = false;

function formatClock(isoString, tzOffsetMinutes, includeSeconds = false) {
  if (!isoString) return "—";
  const localMs = Date.parse(isoString) - tzOffsetMinutes * 60000;
  const d = new Date(localMs);
  const hours24 = d.getUTCHours();
  const mins = String(d.getUTCMinutes()).padStart(2, "0");
  const secs = String(d.getUTCSeconds()).padStart(2, "0");
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return includeSeconds ? `${hours12}:${mins}:${secs} ${period}` : `${hours12}:${mins} ${period}`;
}

export function buildLiveClockSummary({ nowMs, tzOffsetMinutes, timeZone, schedule, employees, records }) {
  const localNow = new Date(nowMs - tzOffsetMinutes * 60000);
  const todayDate = localNow.toISOString().slice(0, 10);
  const nowClock = formatClock(new Date(nowMs).toISOString(), tzOffsetMinutes, true);
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const dayName = dayNames[localNow.getUTCDay()];

  const shiftStartMs = scheduledInstantMs(todayDate, schedule.checkInTime, tzOffsetMinutes);
  const shiftEndMs = scheduledInstantMs(todayDate, schedule.checkOutTime, tzOffsetMinutes);
  const diffFromStartMin = Math.round((nowMs - shiftStartMs) / 60000);
  const diffToEndMin = Math.round((shiftEndMs - nowMs) / 60000);

  let scheduleStatus;
  if (diffFromStartMin < 0) {
    scheduleStatus = `Shift starts in ${minutesLabel(Math.abs(diffFromStartMin))} (at ${formatScheduleTime(schedule.checkInTime)}).`;
  } else if (diffToEndMin > 0) {
    scheduleStatus = `Shift in progress: ${minutesLabel(diffFromStartMin)} past check-in (${formatScheduleTime(schedule.checkInTime)}); ${minutesLabel(diffToEndMin)} remaining until scheduled check-out (${formatScheduleTime(schedule.checkOutTime)}).`;
  } else {
    scheduleStatus = `Past scheduled check-out (${formatScheduleTime(schedule.checkOutTime)}) by ${minutesLabel(Math.abs(diffToEndMin))}.`;
  }

  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const openToday = records.filter((r) => r.date === todayDate && !r.exitAt);
  const openLines = openToday.map((r) => {
    const emp = employeeById.get(r.employeeId);
    const elapsedMin = Math.max(0, Math.round((nowMs - Date.parse(r.entryAt)) / 60000));
    const lateMin = minutesAfterScheduled(r.entryAt, r.date, schedule.checkInTime, tzOffsetMinutes);
    const extraSoFarMin = Math.max(0, Math.floor((nowMs - shiftEndMs) / 60000));
    return `- ${emp?.name ?? "Employee"} (${emp?.department ?? "—"}): checked in at ${formatClock(r.entryAt, tzOffsetMinutes)}, elapsed time so far: ${minutesLabel(elapsedMin)}, late at entry: ${lateMin}m, extra past checkout so far: ${minutesLabel(extraSoFarMin)}`;
  });

  return [
    `Current local date & time: ${dayName}, ${todayDate} at ${nowClock}${timeZone ? ` (${timeZone})` : ""} (UTC${tzOffsetMinutes <= 0 ? "+" : "-"}${String(Math.floor(Math.abs(tzOffsetMinutes) / 60)).padStart(2, "0")}:${String(Math.abs(tzOffsetMinutes) % 60).padStart(2, "0")}).`,
    `Work schedule: ${formatScheduleTime(schedule.checkInTime)} to ${formatScheduleTime(schedule.checkOutTime)}.`,
    scheduleStatus,
    openLines.length
      ? `Currently clocked-in employees right now (${openLines.length}):\n${openLines.join("\n")}`
      : `Currently clocked-in employees on ${todayDate}: none.`,
  ].join("\n");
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

function mysqlNowUtc() {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

function todayForOffset(fallbackDate, tzOffsetMinutes) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(fallbackDate || "")) return fallbackDate;
  return new Date(Date.now() - tzOffsetMinutes * 60000).toISOString().slice(0, 10);
}

async function ensureRagTables(db) {
  if (tablesReady || !dbPersistenceAvailable) return dbPersistenceAvailable;
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS rag_chunks (
        id VARCHAR(128) PRIMARY KEY,
        kind VARCHAR(32) NOT NULL,
        title VARCHAR(255) NOT NULL,
        content TEXT NOT NULL,
        embedding LONGTEXT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS rag_metadata (
        id TINYINT UNSIGNED PRIMARY KEY,
        trained_at DATETIME NOT NULL,
        chunk_count INT UNSIGNED NOT NULL DEFAULT 0,
        employee_count INT UNSIGNED NOT NULL DEFAULT 0,
        attendance_count INT UNSIGNED NOT NULL DEFAULT 0,
        embedding_model VARCHAR(128) NULL
      ) ENGINE=InnoDB
    `);
    await db.query(`
      CREATE TABLE IF NOT EXISTS rag_schedule (
        id TINYINT UNSIGNED PRIMARY KEY,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        train_time TIME NOT NULL DEFAULT '09:00:00',
        tz_offset_minutes SMALLINT NOT NULL DEFAULT 0,
        time_zone VARCHAR(64) NULL,
        last_auto_trained_date DATE NULL,
        last_auto_trained_at DATETIME NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `);
    const [autoCol] = await db.execute("SHOW COLUMNS FROM rag_schedule LIKE 'last_auto_trained_at'");
    if (!autoCol.length) {
      await db.query("ALTER TABLE rag_schedule ADD COLUMN last_auto_trained_at DATETIME NULL");
    }
    tablesReady = true;
    return true;
  } catch (error) {
    if (error.code === "ER_TABLEACCESS_DENIED_ERROR" || error.code === "ER_DBACCESS_DENIED_ERROR") {
      dbPersistenceAvailable = false;
      return false;
    }
    throw error;
  }
}

export async function embedDocuments(texts, apiKey) {
  if (!apiKey || !texts.length) return { vectors: texts.map(() => null), model: null };
  const vectors = [];
  const batchSize = 50;

  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:batchEmbedContents`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${EMBEDDING_MODEL}`,
            content: { parts: [{ text: text.slice(0, 8000) }] },
            taskType: "RETRIEVAL_DOCUMENT",
            outputDimensionality: EMBEDDING_DIMS,
          })),
        }),
      },
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Gemini embedding HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    const embeddings = data?.embeddings || [];
    for (let j = 0; j < batch.length; j += 1) {
      vectors.push(Array.isArray(embeddings[j]?.values) ? embeddings[j].values : null);
    }
  }

  return { vectors, model: EMBEDDING_MODEL };
}

export async function embedQuery(text, apiKey) {
  if (!apiKey || !text) return null;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:embedContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        content: { parts: [{ text: text.slice(0, 4000) }] },
        taskType: "RETRIEVAL_QUERY",
        outputDimensionality: EMBEDDING_DIMS,
      }),
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  return Array.isArray(data?.embedding?.values) ? data.embedding.values : null;
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom ? dot / denom : 0;
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9@._-]+/)
    .filter((token) => token.length >= 2);
}

function lexicalScore(query, chunk) {
  const queryTokens = [...new Set(tokenize(query))];
  if (!queryTokens.length) return 0;
  const haystack = `${chunk.title} ${chunk.content}`.toLowerCase();
  let hits = 0;
  for (const token of queryTokens) {
    if (haystack.includes(token)) hits += 1;
  }
  return hits / queryTokens.length;
}

export async function buildWorkspaceChunks(db, { date, tzOffsetMinutes = 0 }) {
  const offset = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : 0;
  const targetDate = todayForOffset(date, offset);

  const [[employees], [attendanceRows], [scheduleRows]] = await Promise.all([
    db.execute(
      "SELECT id, name, email, department, card_id AS cardId, must_change_password AS mustChangePassword FROM employees ORDER BY name",
    ),
    db.execute(
      "SELECT id, employee_id AS employeeId, work_date AS workDate, entry_at AS entryAt, exit_at AS exitAt FROM attendance ORDER BY work_date DESC, entry_at DESC",
    ),
    db.execute(
      "SELECT TIME_FORMAT(check_in_time, '%H:%i') AS checkInTime, TIME_FORMAT(check_out_time, '%H:%i') AS checkOutTime FROM work_schedule WHERE id = 1",
    ),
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

  const chunks = [];
  const departments = [...new Set(employees.map((e) => e.department))].sort();
  const targetDayRecords = records.filter((r) => r.date === targetDate);
  const targetDayByEmp = new Map(targetDayRecords.map((r) => [r.employeeId, r]));

  chunks.push({
    id: "overview",
    kind: "overview",
    title: "Workspace Overview & Work Schedule",
    content: [
      `Workspace summary (reference date ${targetDate}):`,
      `Work schedule: check-in at ${formatScheduleTime(schedule.checkInTime)}, check-out at ${formatScheduleTime(schedule.checkOutTime)}.`,
      `Total employees: ${employees.length}. Departments (${departments.length}): ${departments.join(", ") || "none"}.`,
      `Total attendance records stored: ${records.length}.`,
      `On ${targetDate}: ${targetDayRecords.filter((r) => !r.exitAt).length} clocked in (on site), ${targetDayRecords.filter((r) => Boolean(r.exitAt)).length} completed shifts, ${employees.filter((e) => !targetDayByEmp.has(e.id)).length} not yet checked in.`,
    ].join("\n"),
  });

  // Per-department chunks
  for (const dept of departments) {
    const members = employees.filter((e) => e.department === dept);
    const checkedIn = members.filter((e) => targetDayByEmp.has(e.id)).length;
    const onSite = members.filter((e) => {
      const rec = targetDayByEmp.get(e.id);
      return rec && !rec.exitAt;
    }).length;
    chunks.push({
      id: `dept:${dept.toLowerCase().slice(0, 100)}`,
      kind: "department",
      title: `Department: ${dept}`,
      content: [
        `Department ${dept} has ${members.length} employee(s). On ${targetDate}: ${checkedIn} checked in, ${onSite} currently on site.`,
        "Members:",
        ...members.map((e) => `- ${e.name} | email: ${e.email} | cardId: ${e.cardId}`),
      ].join("\n"),
    });
  }

  // Per-employee chunks with personal attendance history
  for (const emp of employees) {
    const empRecords = records.filter((r) => r.employeeId === emp.id);
    let totalWorked = 0;
    let totalLate = 0;
    let totalNetExtra = 0;
    const historyLines = empRecords.slice(0, 30).map((r) => {
      const late = minutesAfterScheduled(r.entryAt, r.date, schedule.checkInTime, offset);
      const worked = r.exitAt
        ? Math.max(0, Math.round((Date.parse(r.exitAt) - Date.parse(r.entryAt)) / 60000))
        : null;
      const extra = r.exitAt
        ? minutesAfterScheduled(r.exitAt, r.date, schedule.checkOutTime, offset)
        : 0;
      const netExtra = r.exitAt ? Math.max(0, extra - late) : 0;
      totalLate += late;
      if (worked !== null) totalWorked += worked;
      totalNetExtra += netExtra;
      return `- ${r.date}: check-in ${formatClock(r.entryAt, offset)} (${late ? `${late}m late` : "on time"}), check-out ${r.exitAt ? formatClock(r.exitAt, offset) : "still on site"}, worked ${worked !== null ? minutesLabel(worked) : "in progress"}, net extra ${minutesLabel(netExtra)}`;
    });

    chunks.push({
      id: `emp:${emp.id}`,
      kind: "employee",
      title: `Employee: ${emp.name} (${emp.department})`,
      content: [
        `Employee ${emp.name} | department: ${emp.department} | email: ${emp.email} | cardId: ${emp.cardId} | mustChangePassword: ${Boolean(emp.mustChangePassword)}.`,
        `Total attendance records: ${empRecords.length}. Summary across recent shifts: ${minutesLabel(totalWorked)} worked, ${minutesLabel(totalLate)} late, ${minutesLabel(totalNetExtra)} net extra.`,
        empRecords.length ? "Recent attendance shifts:" : "No attendance shifts recorded yet.",
        ...historyLines,
      ].join("\n"),
    });
  }

  // Per-date chunks (all dates in DB + targetDate)
  const uniqueDates = [...new Set([targetDate, ...records.map((r) => r.date)])].sort().reverse().slice(0, 60);
  for (const d of uniqueDates) {
    const dayRecords = records.filter((r) => r.date === d);
    const dayMap = new Map(dayRecords.map((r) => [r.employeeId, r]));
    const absent = employees.filter((e) => !dayMap.has(e.id));
    const onSite = dayRecords.filter((r) => !r.exitAt);
    const completed = dayRecords.filter((r) => Boolean(r.exitAt));
    const lateList = [];
    const entryLines = dayRecords.map((r) => {
      const emp = employeeById.get(r.employeeId);
      const late = minutesAfterScheduled(r.entryAt, r.date, schedule.checkInTime, offset);
      if (late > 0 && emp) lateList.push(`${emp.name} (${late}m late)`);
      const worked = r.exitAt
        ? minutesLabel(Math.max(0, Math.round((Date.parse(r.exitAt) - Date.parse(r.entryAt)) / 60000)))
        : "in progress";
      return `- ${emp?.name ?? "Employee"} (${emp?.department ?? "—"}): in ${formatClock(r.entryAt, offset)}, out ${r.exitAt ? formatClock(r.exitAt, offset) : "still on site"}, late ${late}m, worked ${worked}`;
    });

    chunks.push({
      id: `date:${d}`,
      kind: "date",
      title: `Daily Attendance Report: ${d}`,
      content: [
        `Attendance report for ${d}:`,
        `Clocked in (on site): ${onSite.length}. Completed shifts: ${completed.length}. Absent / not started: ${absent.length} of ${employees.length}.`,
        `Late arrivals (${lateList.length}): ${lateList.join(", ") || "none"}.`,
        `Absent employees (${absent.length}): ${absent.map((e) => `${e.name} (${e.department})`).join(", ") || "none"}.`,
        dayRecords.length ? "Punch records:" : "No attendance punches recorded on this date.",
        ...entryLines,
      ].join("\n"),
    });
  }

  return {
    chunks,
    employeeCount: employees.length,
    attendanceCount: records.length,
    targetDate,
  };
}

export async function trainAdminRag(db, { date, tzOffsetMinutes = 0 } = {}) {
  const { chunks, employeeCount, attendanceCount } = await buildWorkspaceChunks(db, { date, tzOffsetMinutes });
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  let vectors = chunks.map(() => null);
  let embeddingModel = null;

  if (apiKey && chunks.length) {
    try {
      const embedded = await embedDocuments(
        chunks.map((c) => `${c.title}\n${c.content}`),
        apiKey,
      );
      vectors = embedded.vectors;
      embeddingModel = embedded.model;
    } catch (error) {
      console.error("RAG embedding fallback to lexical index:", error.message);
    }
  }

  const trainedAtIso = new Date().toISOString();
  const trainedChunks = chunks.map((chunk, idx) => ({
    ...chunk,
    embedding: vectors[idx],
  }));

  memoryRagStore = {
    trained: true,
    trainedAt: trainedAtIso,
    chunkCount: trainedChunks.length,
    employeeCount,
    attendanceCount,
    embeddingModel,
    chunks: trainedChunks,
  };

  if (await ensureRagTables(db)) {
    await db.execute("DELETE FROM rag_chunks");
    for (const chunk of trainedChunks) {
      await db.execute(
        "INSERT INTO rag_chunks (id, kind, title, content, embedding) VALUES (?, ?, ?, ?, ?)",
        [
          chunk.id,
          chunk.kind,
          chunk.title,
          chunk.content,
          chunk.embedding ? JSON.stringify(chunk.embedding) : null,
        ],
      );
    }
    await db.execute(
      "REPLACE INTO rag_metadata (id, trained_at, chunk_count, employee_count, attendance_count, embedding_model) VALUES (1, ?, ?, ?, ?, ?)",
      [mysqlNowUtc(), trainedChunks.length, employeeCount, attendanceCount, embeddingModel],
    );
  }

  return {
    ok: true,
    trained: true,
    trainedAt: trainedAtIso,
    chunkCount: trainedChunks.length,
    employeeCount,
    attendanceCount,
    embeddingModel,
  };
}

export async function getRagStatus(db) {
  if (await ensureRagTables(db)) {
    const [rows] = await db.execute(
      "SELECT trained_at AS trainedAt, chunk_count AS chunkCount, employee_count AS employeeCount, attendance_count AS attendanceCount, embedding_model AS embeddingModel FROM rag_metadata WHERE id = 1 LIMIT 1",
    );
    if (rows[0]) {
      return {
        trained: true,
        trainedAt: toIsoUtc(rows[0].trainedAt),
        chunkCount: Number(rows[0].chunkCount),
        employeeCount: Number(rows[0].employeeCount),
        attendanceCount: Number(rows[0].attendanceCount),
        embeddingModel: rows[0].embeddingModel || null,
      };
    }
  }

  return {
    trained: memoryRagStore.trained,
    trainedAt: memoryRagStore.trainedAt,
    chunkCount: memoryRagStore.chunkCount,
    employeeCount: memoryRagStore.employeeCount,
    attendanceCount: memoryRagStore.attendanceCount,
    embeddingModel: memoryRagStore.embeddingModel,
  };
}

export async function loadRagIndex(db) {
  if (await ensureRagTables(db)) {
    const [[metaRows], [chunkRows]] = await Promise.all([
      db.execute(
        "SELECT trained_at AS trainedAt, chunk_count AS chunkCount, employee_count AS employeeCount, attendance_count AS attendanceCount, embedding_model AS embeddingModel FROM rag_metadata WHERE id = 1 LIMIT 1",
      ),
      db.execute("SELECT id, kind, title, content, embedding FROM rag_chunks"),
    ]);

    if (metaRows[0] && chunkRows.length) {
      const chunks = chunkRows.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        content: row.content,
        embedding: row.embedding ? JSON.parse(row.embedding) : null,
      }));
      memoryRagStore = {
        trained: true,
        trainedAt: toIsoUtc(metaRows[0].trainedAt),
        chunkCount: Number(metaRows[0].chunkCount),
        employeeCount: Number(metaRows[0].employeeCount),
        attendanceCount: Number(metaRows[0].attendanceCount),
        embeddingModel: metaRows[0].embeddingModel || null,
        chunks,
      };
      return memoryRagStore;
    }
  }

  return memoryRagStore;
}

export async function retrieveRelevantChunks(index, { query, targetDate, apiKey, topK = 8 }) {
  const chunks = index.chunks || [];
  if (!chunks.length) return [];

  const queryEmbedding = apiKey ? await embedQuery(query, apiKey).catch(() => null) : null;

  const scored = chunks.map((chunk) => {
    const vec = queryEmbedding && chunk.embedding ? cosineSimilarity(queryEmbedding, chunk.embedding) : 0;
    const lex = lexicalScore(query, chunk);
    const score = queryEmbedding && chunk.embedding ? vec * 0.75 + lex * 0.25 : lex;
    return { chunk, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const selected = [];
  const seen = new Set();
  const pushById = (id) => {
    const match = chunks.find((c) => c.id === id);
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      selected.push(match);
    }
  };

  pushById("overview");
  if (targetDate) pushById(`date:${targetDate}`);

  for (const item of scored) {
    if (selected.length >= topK) break;
    if (!seen.has(item.chunk.id)) {
      seen.add(item.chunk.id);
      selected.push(item.chunk);
    }
  }

  return selected;
}

export async function getTrainSchedule(db) {
  if (await ensureRagTables(db)) {
    const [rows] = await db.execute(
      "SELECT enabled, TIME_FORMAT(train_time, '%H:%i') AS trainTime, tz_offset_minutes AS tzOffsetMinutes, time_zone AS timeZone, last_auto_trained_date AS lastAutoTrainedDate, last_auto_trained_at AS lastAutoTrainedAt FROM rag_schedule WHERE id = 1 LIMIT 1",
    );
    if (rows[0]) {
      memorySchedule = {
        enabled: Boolean(rows[0].enabled),
        trainTime: rows[0].trainTime || "09:00",
        tzOffsetMinutes: Number(rows[0].tzOffsetMinutes || 0),
        timeZone: rows[0].timeZone || "",
        lastAutoTrainedDate: rows[0].lastAutoTrainedDate ? toDateStr(rows[0].lastAutoTrainedDate) : null,
        lastAutoTrainedAt: rows[0].lastAutoTrainedAt ? toIsoUtc(rows[0].lastAutoTrainedAt) : null,
      };
      return memorySchedule;
    }
  }
  return { ...memorySchedule };
}

export async function saveTrainSchedule(db, { enabled, trainTime, tzOffsetMinutes = 0, timeZone = "" }) {
  const cleanEnabled = Boolean(enabled);
  const cleanTime = typeof trainTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trainTime) ? trainTime : null;
  if (!cleanTime) throw new Error("Enter a valid daily training time (HH:MM).");

  const offset = Number.isFinite(Number(tzOffsetMinutes)) ? Math.trunc(Number(tzOffsetMinutes)) : 0;
  const tz = typeof timeZone === "string" ? timeZone.trim().slice(0, 64) : "";

  const current = await getTrainSchedule(db);
  const resetLastRun = current.trainTime !== cleanTime || (!current.enabled && cleanEnabled);
  const nextLastDate = resetLastRun ? null : current.lastAutoTrainedDate;

  memorySchedule = {
    enabled: cleanEnabled,
    trainTime: cleanTime,
    tzOffsetMinutes: offset,
    timeZone: tz,
    lastAutoTrainedDate: nextLastDate,
    lastAutoTrainedAt: current.lastAutoTrainedAt,
  };

  if (await ensureRagTables(db)) {
    await db.execute(
      "REPLACE INTO rag_schedule (id, enabled, train_time, tz_offset_minutes, time_zone, last_auto_trained_date, last_auto_trained_at) VALUES (1, ?, ?, ?, ?, ?, ?)",
      [
        cleanEnabled,
        `${cleanTime}:00`,
        offset,
        tz || null,
        nextLastDate,
        current.lastAutoTrainedAt ? current.lastAutoTrainedAt.slice(0, 19).replace("T", " ") : null,
      ],
    );
  }

  return { ...memorySchedule };
}

export async function runScheduledTrainIfDue(db, nowMs = Date.now()) {
  if (isAutoTraining) return { ran: false, reason: "already-running" };
  const schedule = await getTrainSchedule(db);
  if (!schedule.enabled) return { ran: false, reason: "disabled" };

  const localNow = new Date(nowMs - schedule.tzOffsetMinutes * 60000);
  const localDate = localNow.toISOString().slice(0, 10);
  if (schedule.lastAutoTrainedDate === localDate) {
    return { ran: false, reason: "already-trained-today" };
  }

  const nowMinutes = localNow.getUTCHours() * 60 + localNow.getUTCMinutes();
  const [hh, mm] = schedule.trainTime.split(":").map(Number);
  const targetMinutes = hh * 60 + mm;

  if (nowMinutes < targetMinutes || nowMinutes > targetMinutes + 5) {
    return { ran: false, reason: "not-due" };
  }

  isAutoTraining = true;
  try {
    const result = await trainAdminRag(db, {
      date: localDate,
      tzOffsetMinutes: schedule.tzOffsetMinutes,
    });
    const autoAtIso = result.trainedAt || new Date().toISOString();
    const autoAtMysql = autoAtIso.slice(0, 19).replace("T", " ");
    memorySchedule = {
      ...memorySchedule,
      lastAutoTrainedDate: localDate,
      lastAutoTrainedAt: autoAtIso,
    };
    if (await ensureRagTables(db)) {
      await db.execute("UPDATE rag_schedule SET last_auto_trained_date = ?, last_auto_trained_at = ? WHERE id = 1", [
        localDate,
        autoAtMysql,
      ]);
    }
    console.log(`Auto-trained RAG model at scheduled time ${schedule.trainTime} (${localDate}): ${result.chunkCount} chunks.`);
    return { ran: true, result, localDate, lastAutoTrainedAt: autoAtIso };
  } finally {
    isAutoTraining = false;
  }
}

export function startAutoTrainScheduler(db, intervalMs = 30000) {
  const tick = () => {
    runScheduledTrainIfDue(db).catch((error) => {
      console.error("Scheduled RAG training error:", error.message);
    });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
