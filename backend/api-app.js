import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { answerAdminQuestion } from "./admin-chat.js";
import { getRagStatus, getTrainSchedule, saveTrainSchedule, trainAdminRag } from "./admin-rag.js";
import { getPool } from "./db.js";

if (!process.env.VERCEL) {
  try {
    const envText = readFileSync(new URL("../.env", import.meta.url), "utf8");
    for (const line of envText.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(\"|')(.+)\1$/, "$2");
    }
  } catch (error) { if (error.code !== "ENOENT") throw error; }
}

const db = getPool();
for (let attempt = 1; ; attempt += 1) {
  try {
    await db.query("SELECT 1");
    break;
  } catch (error) {
    if (attempt >= 5) throw error;
    console.warn(`Waiting for MySQL (attempt ${attempt}/5): ${error.message}`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
for (const table of ["admin_users", "employees", "attendance", "work_schedule"]) await db.query(`SELECT id FROM ${table} LIMIT 0`);
await db.query("SELECT token_hash FROM auth_sessions LIMIT 0");
const [flagColumn] = await db.execute("SHOW COLUMNS FROM employees LIKE 'must_change_password'");
if (!flagColumn.length) throw new Error("Run ALTER TABLE employees ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE; in MySQL Workbench, then restart the app.");
console.log(`Connected to MySQL database \"${process.env.DB_NAME}\".`);

function send(res, status, value) { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(value)); }
async function body(req) { let raw = ""; for await (const chunk of req) raw += chunk; return raw ? JSON.parse(raw) : {}; }
function tokenFrom(req) {
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith("daymark_session="));
  return cookie ? decodeURIComponent(cookie.slice("daymark_session=".length)) : "";
}
function sessionTokenHash(req) {
  const token = tokenFrom(req);
  return token ? createHash("sha256").update(token).digest("hex") : "";
}
async function sessionFromRequest(req) {
  const tokenHash = sessionTokenHash(req);
  if (!tokenHash) return null;
  const [rows] = await db.execute("SELECT role, username, display_name AS displayName, employee_id AS employeeId, must_change_password AS mustChangePassword FROM auth_sessions WHERE token_hash = ? AND expires_at > UTC_TIMESTAMP() LIMIT 1", [tokenHash]);
  if (!rows[0]) return null;
  return { ...rows[0], mustChangePassword: Boolean(rows[0].mustChangePassword) };
}
function hashPassword(password) { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`; }
function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length > 0 && timingSafeEqual(actual, expected);
}
function validPassword(password) { return typeof password === "string" && password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9\s]/.test(password); }
const passwordMessage = "Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.";
function validEmail(value) { return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()); }
function tempPassword() {
  const groups = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!@#$%^&*_-+"];
  const chars = groups.map((group) => group[randomBytes(1).readUInt8(0) % group.length]);
  const all = groups.join("");
  while (chars.length < 14) chars.push(all[randomBytes(1).readUInt8(0) % all.length]);
  for (let i = chars.length - 1; i > 0; i--) { const j = randomBytes(4).readUInt32BE(0) % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}
function employeeFromRow(row) { return { id: row.id, name: row.name, email: row.email, department: row.department, cardId: row.card_id, passwordHash: row.password_hash, mustChangePassword: Boolean(row.must_change_password) }; }
function publicEmployee(employee) { const { passwordHash, mustChangePassword, ...publicFields } = employee; return publicFields; }
function mysqlDateTime(value) { return value ? `${value instanceof Date ? value.toISOString().slice(0, 23).replace("T", " ") : String(value).replace("T", " ").replace(/Z$/, "")}` : null; }
function attendanceFromRow(row) {
  const date = row.work_date instanceof Date ? row.work_date.toISOString().slice(0, 10) : String(row.work_date).slice(0, 10);
  const iso = (value) => value ? `${mysqlDateTime(value).replace(" ", "T")}Z` : null;
  return { id: row.id, employeeId: row.employee_id, date, entryAt: iso(row.entry_at), exitAt: iso(row.exit_at) };
}
async function employeeByEmail(email) { const [rows] = await db.execute("SELECT * FROM employees WHERE LOWER(email) = LOWER(?) LIMIT 1", [email]); return rows[0] ? employeeFromRow(rows[0]) : null; }
async function setCookie(req, res, user) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
  await db.execute("INSERT INTO auth_sessions (token_hash, role, username, display_name, employee_id, must_change_password, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [tokenHash, user.role, user.username, user.displayName, user.employeeId ?? null, Boolean(user.mustChangePassword), expiresAt]);
  await db.execute("DELETE FROM auth_sessions WHERE expires_at <= UTC_TIMESTAMP()");
  const secure = req.socket.encrypted || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `daymark_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`);
}

export async function handleApiRequest(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const path = url.pathname.split("/").filter(Boolean);
    if (req.method === "GET" && url.pathname === "/api/health") return send(res, 200, { ok: true, version: 16 });
    if (req.method === "GET" && url.pathname === "/api/auth/session") {
      const session = await sessionFromRequest(req);
      const [[admins], [employees]] = await Promise.all([db.execute("SELECT id FROM admin_users LIMIT 1"), db.execute("SELECT id FROM employees LIMIT 1")]);
      if (session) return send(res, 200, { authenticated: true, role: session.role, username: session.username, displayName: session.displayName, employeeId: session.employeeId ?? null, mustChangePassword: session.mustChangePassword, adminAccountExists: admins.length > 0, employeeLoginAvailable: employees.length > 0 });
      return send(res, 200, { authenticated: false, adminAccountExists: admins.length > 0, employeeLoginAvailable: employees.length > 0 });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/setup") {
      const input = await body(req); const email = String(input.username || "").trim();
      if (!validEmail(email)) return send(res, 400, { error: "Enter a valid admin email address." });
      if (!validPassword(input.password)) return send(res, 400, { error: passwordMessage });
      const [[admins], [employees]] = await Promise.all([db.execute("SELECT id FROM admin_users LIMIT 1"), db.execute("SELECT id FROM employees WHERE LOWER(email) = LOWER(?) LIMIT 1", [email])]);
      if (admins.length) return send(res, 409, { error: "Admin setup is already complete. Sign in instead." });
      if (employees.length) return send(res, 409, { error: "That email is already used by an employee." });
      await db.execute("INSERT INTO admin_users (id, username, password_hash) VALUES (1, ?, ?)", [email, hashPassword(input.password)]);
      const user = { username: email, role: "admin", displayName: email };
      await setCookie(req, res, user);
      return send(res, 201, { authenticated: true, ...user });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const input = await body(req); const email = String(input.username || "").trim(); let user;
      if (!validEmail(email)) return send(res, 400, { error: "Enter a valid email address." });
      if (input.role === "admin") {
        const [rows] = await db.execute("SELECT username, password_hash FROM admin_users WHERE LOWER(username) = LOWER(?) LIMIT 1", [email]);
        if (!rows[0] || !verifyPassword(input.password, rows[0].password_hash)) return send(res, 401, { error: "Incorrect admin email or password." });
        user = { username: rows[0].username, role: "admin", displayName: rows[0].username };
      } else if (input.role === "employee") {
        const employee = await employeeByEmail(email);
        if (!employee || !verifyPassword(input.password, employee.passwordHash)) return send(res, 401, { error: "Incorrect employee email or password." });
        user = { username: employee.email, role: "employee", employeeId: employee.id, displayName: employee.name, mustChangePassword: employee.mustChangePassword };
      } else return send(res, 400, { error: "Choose Admin or Employee before signing in." });
      await setCookie(req, res, user);
      return send(res, 200, { authenticated: true, ...user });
    }
    if (req.method === "POST" && url.pathname === "/api/auth/logout") {
      const tokenHash = sessionTokenHash(req);
      if (tokenHash) await db.execute("DELETE FROM auth_sessions WHERE token_hash = ?", [tokenHash]);
      res.setHeader("Set-Cookie", "daymark_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"); return send(res, 200, { ok: true });
    }

    const session = await sessionFromRequest(req);
    if (!session) return send(res, 401, { error: "Please sign in to continue." });
    const admin = session.role === "admin";
    if (req.method === "POST" && url.pathname === "/api/auth/password") {
      if (session.role !== "employee") return send(res, 403, { error: "Only employees can change their password here." });
      const input = await body(req); if (!validPassword(input.password)) return send(res, 400, { error: passwordMessage });
      await db.execute("UPDATE employees SET password_hash = ?, must_change_password = FALSE WHERE id = ?", [hashPassword(input.password), session.employeeId]);
      await db.execute("UPDATE auth_sessions SET must_change_password = FALSE WHERE token_hash = ?", [sessionTokenHash(req)]);
      return send(res, 200, { ok: true });
    }
    if (session.role === "employee" && session.mustChangePassword) return send(res, 403, { error: "Change your temporary password before continuing.", mustChangePassword: true });

    if (req.method === "GET" && url.pathname === "/api/admin/chat/status") {
      if (!admin) return send(res, 403, { error: "Only admin can view assistant status." });
      const [status, schedule] = await Promise.all([getRagStatus(db), getTrainSchedule(db)]);
      return send(res, 200, { ...status, schedule });
    }
    if (req.method === "PUT" && url.pathname === "/api/admin/chat/schedule") {
      if (!admin) return send(res, 403, { error: "Only admin can configure training timing." });
      const input = await body(req);
      if (typeof input.trainTime !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.trainTime)) {
        return send(res, 400, { error: "Enter a valid daily training time (HH:MM)." });
      }
      const schedule = await saveTrainSchedule(db, {
        enabled: Boolean(input.enabled),
        trainTime: input.trainTime,
        tzOffsetMinutes: input.tzOffsetMinutes,
        timeZone: typeof input.timeZone === "string" ? input.timeZone : "",
      });
      return send(res, 200, { ok: true, schedule });
    }
    if (req.method === "POST" && url.pathname === "/api/admin/chat/train") {
      if (!admin) return send(res, 403, { error: "Only admin can train the assistant." });
      const input = await body(req);
      const result = await trainAdminRag(db, {
        date: typeof input.date === "string" ? input.date : undefined,
        tzOffsetMinutes: input.tzOffsetMinutes,
      });
      return send(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/admin/chat") {
      if (!admin) return send(res, 403, { error: "Only admin can use the assistant." });
      const input = await body(req);
      const message = typeof input.message === "string" ? input.message.trim() : "";
      if (!message) return send(res, 400, { error: "Enter a message for the assistant." });
      if (message.length > 500) return send(res, 400, { error: "Message must be 500 characters or fewer." });
      const result = await answerAdminQuestion(db, {
        message,
        date: typeof input.date === "string" ? input.date : undefined,
        tzOffsetMinutes: input.tzOffsetMinutes,
        currentTimeIso: typeof input.currentTimeIso === "string" ? input.currentTimeIso : undefined,
        timeZone: typeof input.timeZone === "string" ? input.timeZone : undefined,
        history: Array.isArray(input.history) ? input.history : [],
      });
      return send(res, 200, result);
    }

    if (req.method === "GET" && url.pathname === "/api/settings") {
      const [rows] = await db.execute("SELECT TIME_FORMAT(check_in_time, '%H:%i') AS checkInTime, TIME_FORMAT(check_out_time, '%H:%i') AS checkOutTime FROM work_schedule WHERE id = 1");
      return rows[0] ? send(res, 200, rows[0]) : send(res, 500, { error: "Work schedule is missing. Run schema.sql." });
    }
    if (req.method === "PUT" && url.pathname === "/api/settings") {
      if (!admin) return send(res, 403, { error: "Only admin can change the work schedule." });
      const input = await body(req); const valid = (time) => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
      if (!valid(input.checkInTime) || !valid(input.checkOutTime)) return send(res, 400, { error: "Enter valid schedule times." });
      await db.execute("UPDATE work_schedule SET check_in_time = ?, check_out_time = ? WHERE id = 1", [`${input.checkInTime}:00`, `${input.checkOutTime}:00`]);
      return send(res, 200, { checkInTime: input.checkInTime, checkOutTime: input.checkOutTime });
    }
    if (req.method === "GET" && url.pathname === "/api/employees") {
      const [rows] = admin ? await db.execute("SELECT * FROM employees ORDER BY name") : await db.execute("SELECT * FROM employees WHERE id = ?", [session.employeeId]);
      return send(res, 200, rows.map((row) => publicEmployee(employeeFromRow(row))));
    }
    if (req.method === "POST" && url.pathname === "/api/employees") {
      if (!admin) return send(res, 403, { error: "Only admin can create employees." });
      const input = await body(req);
      if (!["name", "email", "department", "cardId"].every((field) => typeof input[field] === "string" && input[field].trim())) return send(res, 400, { error: "Complete all employee fields." });
      if (!validEmail(input.email)) return send(res, 400, { error: "Employees sign in with a valid email address." });
      const [[adminRows], [employeeRows]] = await Promise.all([db.execute("SELECT id FROM admin_users WHERE LOWER(username) = LOWER(?) LIMIT 1", [input.email.trim()]), db.execute("SELECT id FROM employees WHERE LOWER(email) = LOWER(?) LIMIT 1", [input.email.trim()])]);
      if (adminRows.length || employeeRows.length) return send(res, 409, { error: "That email address is already in use." });
      const employee = { id: randomUUID(), name: input.name.trim(), email: input.email.trim(), department: input.department.trim(), cardId: input.cardId.trim() };
      const temporaryPassword = tempPassword();
      await db.execute("INSERT INTO employees (id,name,email,department,card_id,password_hash,must_change_password) VALUES (?,?,?,?,?,?,TRUE)", [employee.id, employee.name, employee.email, employee.department, employee.cardId, hashPassword(temporaryPassword)]);
      return send(res, 201, { ...employee, temporaryPassword });
    }
    if (path[0] === "api" && path[1] === "employees" && path[2]) {
      if (!admin) return send(res, 403, { error: "Only admin can manage employees." });
      if (req.method === "PUT") {
        const input = await body(req);
        if (!["name", "email", "department", "cardId"].every((field) => typeof input[field] === "string" && input[field].trim()) || !validEmail(input.email)) return send(res, 400, { error: "Enter valid employee details and email." });
        const [[otherAdmin], [dupEmail]] = await Promise.all([db.execute("SELECT id FROM admin_users WHERE LOWER(username)=LOWER(?) LIMIT 1", [input.email.trim()]), db.execute("SELECT id FROM employees WHERE LOWER(email)=LOWER(?) AND id<>? LIMIT 1", [input.email.trim(), path[2]])]);
        if (otherAdmin.length || dupEmail.length) return send(res, 409, { error: "That email address is already in use." });
        await db.execute("UPDATE employees SET name=?,email=?,department=?,card_id=? WHERE id=?", [input.name.trim(), input.email.trim(), input.department.trim(), input.cardId.trim(), path[2]]);
        return send(res, 200, { id: path[2], name: input.name.trim(), email: input.email.trim(), department: input.department.trim(), cardId: input.cardId.trim() });
      }
      if (req.method === "DELETE") { await db.execute("DELETE FROM employees WHERE id=?", [path[2]]); return send(res, 200, { ok: true }); }
    }
    if (req.method === "GET" && url.pathname === "/api/attendance") {
      const [rows] = admin ? await db.execute("SELECT * FROM attendance ORDER BY work_date DESC, entry_at DESC") : await db.execute("SELECT * FROM attendance WHERE employee_id=? ORDER BY work_date DESC, entry_at DESC", [session.employeeId]);
      return send(res, 200, rows.map(attendanceFromRow));
    }
    if (req.method === "POST" && url.pathname === "/api/attendance") {
      if (admin) return send(res, 403, { error: "Admins cannot punch in or out. Employees must record their own attendance." });
      const input = await body(req); if (input.employeeId !== session.employeeId) return send(res, 403, { error: "Employees can only punch their own attendance." });
      const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date || "") ? input.date : new Date().toISOString().slice(0, 10);
      const id = randomUUID(); const now = new Date();
      await db.execute("INSERT INTO attendance (id,employee_id,work_date,entry_at,exit_at) VALUES (?,?,?, ?,NULL)", [id, session.employeeId, date, mysqlDateTime(now)]);
      return send(res, 201, { id, employeeId: session.employeeId, date, entryAt: now.toISOString(), exitAt: null });
    }
    if (path[0] === "api" && path[1] === "attendance" && path[2]) {
      const [rows] = await db.execute("SELECT * FROM attendance WHERE id=? LIMIT 1", [path[2]]);
      if (!rows[0]) return send(res, 404, { error: "Attendance record not found." });
      const record = attendanceFromRow(rows[0]);
      if (req.method === "POST" && path[3] === "checkout") {
        if (admin) return send(res, 403, { error: "Admins cannot punch in or out." });
        if (record.employeeId !== session.employeeId) return send(res, 403, { error: "Employees can only punch their own attendance." });
        if (record.exitAt) return send(res, 409, { error: "This shift is already checked out." });
        const now = new Date(); await db.execute("UPDATE attendance SET exit_at=? WHERE id=? AND exit_at IS NULL", [mysqlDateTime(now), path[2]]);
        return send(res, 200, { ...record, exitAt: now.toISOString() });
      }
      if (req.method === "PUT") {
        if (!admin) return send(res, 403, { error: "Only admin can edit attendance records." });
        const input = await body(req); const entry = new Date(input.entryAt); const exit = input.exitAt ? new Date(input.exitAt) : null;
        if (Number.isNaN(entry.getTime()) || (exit && (Number.isNaN(exit.getTime()) || exit < entry))) return send(res, 400, { error: "Enter valid punch times." });
        const date = entry.toISOString().slice(0, 10); await db.execute("UPDATE attendance SET entry_at=?,exit_at=?,work_date=? WHERE id=?", [mysqlDateTime(entry), exit ? mysqlDateTime(exit) : null, date, path[2]]);
        return send(res, 200, { ...record, date, entryAt: entry.toISOString(), exitAt: exit?.toISOString() ?? null });
      }
      if (req.method === "DELETE") { if (!admin) return send(res, 403, { error: "Only admin can delete attendance records." }); await db.execute("DELETE FROM attendance WHERE id=?", [path[2]]); return send(res, 200, { ok: true }); }
    }
    return send(res, 404, { error: "API route not found." });
  } catch (error) {
    console.error("API request failed:", error);
    if (error.code === "ER_DUP_ENTRY") return send(res, 409, { error: "This email, card ID, or attendance record already exists." });
    return send(res, error instanceof SyntaxError ? 400 : 500, { error: error instanceof SyntaxError ? "Invalid JSON body." : error.message?.startsWith("Missing MySQL settings") ? error.message : "Internal server error." });
  }
}
