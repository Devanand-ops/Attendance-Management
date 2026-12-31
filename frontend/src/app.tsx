import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ArrowDownToLine, ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, CreditCard, LayoutDashboard, LogIn, LogOut, Pencil, Plus, Search, Settings2, ShieldCheck, Trash2, Users, X } from "lucide-react";
import AdminChatbot from "./AdminChatbot";

type Role = "admin" | "employee";
type Employee = { id: string; name: string; email: string; department: string; cardId: string; temporaryPassword?: string };
type Attendance = { id: string; employeeId: string; date: string; entryAt: string; exitAt: string | null };
type Schedule = { checkInTime: string; checkOutTime: string };
type Page = "attendance" | "employees";
const passwordPattern = "(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9\\s]).{8,}";

async function api<T>(route: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/${route}`, { ...options, credentials: "same-origin", headers: { "Content-Type": "application/json", ...options?.headers } });
  const raw = await response.text();
  let data: { error?: string } & Partial<T>;
  try { data = raw ? JSON.parse(raw) : {}; } catch { throw new Error(`API returned invalid data (HTTP ${response.status}). Start the project with npm run dev.`); }
  if (response.status === 401 && !route.startsWith("auth/")) window.dispatchEvent(new Event("daymark-auth-expired"));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data as T;
}
function localDate(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function formatTime(value: string | null) { return value ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "—"; }
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${value}T12:00:00`)); }
function initials(value: string) { return value.split(" ").filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase(); }
function duration(record: Attendance) { if (!record.exitAt) return "In progress"; const minutes = Math.max(0, Math.round((Date.parse(record.exitAt) - Date.parse(record.entryAt)) / 60000)); return `${Math.floor(minutes / 60)}h ${minutes % 60}m`; }
function minutesAfter(value: string, date: string, scheduled: string) { return Math.max(0, Math.floor((Date.parse(value) - new Date(`${date}T${scheduled}:00`).getTime()) / 60000)); }
function minutesLabel(value: number) { const h = Math.floor(value / 60), m = value % 60; return h ? `${h} hr${h === 1 ? "" : "s"}${m ? ` ${m} min` : ""}` : `${m} min`; }
function scheduleLabel(value: string) { const [h, m] = value.split(":").map(Number); return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, h, m)); }

function LoginPage({ adminExists, employeeAvailable, error, onSubmit }: { adminExists: boolean; employeeAvailable: boolean; error: string; onSubmit: (role: Role, email: string, password: string) => Promise<void> }) {
  const [role, setRole] = useState<Role>("admin"), [email, setEmail] = useState(""), [password, setPassword] = useState(""), [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); setSubmitting(true); await onSubmit(role, email.trim(), password); setSubmitting(false); }
  return <main className="login-screen"><section className="login-card">
    <div className="login-brand"><div className="brand-mark"><Clock3 size={21} /></div><span>daymark<span className="brand-period">.</span></span></div>
    <div className="eyebrow">DAYMARK WORKSPACE</div><h1>{role === "admin" && !adminExists ? "Set up admin access" : "Welcome back"}</h1><p className="login-copy">Choose your account type, then sign in with your email and password.</p>
    <div className="login-role-options" role="group" aria-label="Choose account type">
      <button type="button" className={`login-role ${role === "admin" ? "selected" : ""}`} onClick={() => { setRole("admin"); setPassword(""); }}><ShieldCheck size={18} /><strong>Admin</strong><span>Manage the workspace</span></button>
      <button type="button" className={`login-role ${role === "employee" ? "selected" : ""}`} onClick={() => { setRole("employee"); setPassword(""); }}><Users size={18} /><strong>Employee</strong><span>View and punch attendance</span></button>
    </div>
    {role === "admin" && !adminExists && <div className="login-setup-note">Create the first admin account with your email. Credentials are stored securely in MySQL.</div>}
    {role === "employee" && !employeeAvailable && <div className="login-error" role="status">No employee account is available yet. Ask your admin to create one.</div>}
    {error && <div className="login-error" role="alert">{error}</div>}
    <form onSubmit={submit}>
      <label className="field"><span>{role === "admin" ? "Admin email address" : "Employee email address"}</span><input autoFocus type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@company.com" /></label>
      <label className="field"><span>Password</span><input type="password" autoComplete={role === "admin" && !adminExists ? "new-password" : "current-password"} required minLength={role === "admin" && !adminExists ? 8 : undefined} pattern={role === "admin" && !adminExists ? passwordPattern : undefined} title="Use at least 8 characters, uppercase, lowercase, a number, and a special character." value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {role === "admin" && !adminExists && <small className="login-password-note">At least 8 characters, with uppercase, lowercase, number, and special character.</small>}
      <button className="button button-primary login-submit" type="submit" disabled={submitting || (role === "employee" && !employeeAvailable)}>{submitting ? "Signing in…" : role === "admin" && !adminExists ? "Create admin account" : `Sign in as ${role}`}</button>
    </form>
  </section></main>;
}

function ChangePasswordPage({ error, onSave }: { error: string; onSave: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState(""), [confirm, setConfirm] = useState(""), [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (password !== confirm) return; setBusy(true); await onSave(password); setBusy(false); }
  return <main className="login-screen"><section className="login-card"><div className="login-brand"><div className="brand-mark"><Clock3 size={21} /></div><span>daymark<span className="brand-period">.</span></span></div><div className="eyebrow">SECURE YOUR ACCOUNT</div><h1>Set a new password</h1><p className="login-copy">Change your temporary password before continuing.</p>
    {error && <div className="login-error" role="alert">{error}</div>}<form onSubmit={submit}>
      <label className="field"><span>New password</span><input autoFocus type="password" autoComplete="new-password" required minLength={8} pattern={passwordPattern} title="Use at least 8 characters, uppercase, lowercase, a number, and a special character." value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <label className="field"><span>Confirm password</span><input type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label><small className="login-password-note">At least 8 characters, with uppercase, lowercase, number, and special character.</small>
      <button className="button button-primary login-submit" disabled={busy || password !== confirm}>{busy ? "Saving…" : "Save password and continue"}</button>
    </form></section></main>;
}

function EmployeeDialog({ employee, onClose, onSave }: { employee?: Employee; onClose: () => void; onSave: (values: Omit<Employee, "id">) => Promise<void> }) {
  const [name, setName] = useState(employee?.name ?? ""), [email, setEmail] = useState(employee?.email ?? ""), [department, setDepartment] = useState(employee?.department ?? ""), [cardId, setCardId] = useState(employee?.cardId ?? "");
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal-card" onSubmit={async (event) => { event.preventDefault(); await onSave({ name: name.trim(), email: email.trim(), department: department.trim(), cardId: cardId.trim() }); }}>
    <div className="modal-heading"><div><div className="eyebrow">PEOPLE DIRECTORY</div><h2>{employee ? "Edit employee" : "Add employee"}</h2><p>Employee sign-in uses their unique email address.</p></div><button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button></div>
    <label className="field"><span>Full name</span><input autoFocus required value={name} onChange={(e) => setName(e.target.value)} /></label><label className="field"><span>Email address</span><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    {!employee && <div className="login-setup-note">A temporary sign-in password will be generated and shown once after creation. The employee must change it after signing in.</div>}
    <div className="field-row"><label className="field"><span>Department</span><input required value={department} onChange={(e) => setDepartment(e.target.value)} /></label><label className="field"><span>Card ID</span><input required value={cardId} onChange={(e) => setCardId(e.target.value)} /></label></div>
    <div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary"><Check size={16} />{employee ? "Save changes" : "Add employee"}</button></div>
  </form></div>;
}

function AttendanceDialog({ record, employeeName, onClose, onSave }: { record: Attendance; employeeName: string; onClose: () => void; onSave: (entryAt: string, exitAt: string | null) => Promise<void> }) {
  const asLocal = (value: string) => { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const [entry, setEntry] = useState(asLocal(record.entryAt)), [exit, setExit] = useState(record.exitAt ? asLocal(record.exitAt) : "");
  return <div className="modal-backdrop"><form className="modal-card" onSubmit={async (event) => { event.preventDefault(); const start = new Date(entry), end = exit ? new Date(exit) : null; if (end && end < start) return; await onSave(start.toISOString(), end?.toISOString() ?? null); }}>
    <div className="modal-heading"><div><div className="eyebrow">ATTENDANCE RECORD</div><h2>Edit punch times</h2><p>{employeeName} · {formatDate(record.date)}</p></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div>
    <label className="field"><span>Check-in</span><input type="datetime-local" required value={entry} onChange={(e) => setEntry(e.target.value)} /></label><label className="field"><span>Check-out</span><input type="datetime-local" value={exit} onChange={(e) => setExit(e.target.value)} /></label>
    <div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary"><Check size={16} />Save changes</button></div>
  </form></div>;
}

function ScheduleDialog({ value, onClose, onSave }: { value: Schedule; onClose: () => void; onSave: (value: Schedule) => Promise<void> }) {
  const [checkInTime, setIn] = useState(value.checkInTime), [checkOutTime, setOut] = useState(value.checkOutTime);
  return <div className="modal-backdrop"><form className="modal-card" onSubmit={async (e) => { e.preventDefault(); await onSave({ checkInTime, checkOutTime }); }}><div className="modal-heading"><div><div className="eyebrow">WORKSPACE SETTINGS</div><h2>Work schedule</h2><p>Set expected daily check-in and checkout times.</p></div><button type="button" className="icon-button" onClick={onClose}><X size={19} /></button></div>
    <label className="field"><span>Scheduled check-in</span><input type="time" required value={checkInTime} onChange={(e) => setIn(e.target.value)} /></label><label className="field"><span>Scheduled checkout</span><input type="time" required value={checkOutTime} onChange={(e) => setOut(e.target.value)} /></label><div className="modal-actions"><button type="button" className="button button-secondary" onClick={onClose}>Cancel</button><button className="button button-primary"><Check size={16} />Save schedule</button></div>
  </form></div>;
}

export default function App() {
  const [auth, setAuth] = useState<"checking" | "signed-out" | "signed-in">("checking"), [role, setRole] = useState<Role | null>(null), [displayName, setDisplayName] = useState(""), [mustChange, setMustChange] = useState(false);
  const [adminExists, setAdminExists] = useState(false), [employeeAvailable, setEmployeeAvailable] = useState(false), [authError, setAuthError] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]), [records, setRecords] = useState<Attendance[]>([]), [schedule, setSchedule] = useState<Schedule>({ checkInTime: "09:00", checkOutTime: "17:00" });
  const [page, setPage] = useState<Page>("attendance"), [selectedDate, setSelectedDate] = useState(localDate), [search, setSearch] = useState(""), [apiError, setApiError] = useState("");
  const [employeeDialog, setEmployeeDialog] = useState<Employee | "new" | null>(null), [editingRecord, setEditingRecord] = useState<{ record: Attendance; name: string } | null>(null), [scheduleOpen, setScheduleOpen] = useState(false);

  useEffect(() => { api<{ authenticated: boolean; adminAccountExists: boolean; employeeLoginAvailable: boolean; role?: Role; displayName?: string; mustChangePassword?: boolean }>("auth/session").then((s) => {
    setAdminExists(s.adminAccountExists); setEmployeeAvailable(s.employeeLoginAvailable); setRole(s.role ?? null); setDisplayName(s.displayName ?? ""); setMustChange(Boolean(s.mustChangePassword)); setAuth(s.authenticated ? "signed-in" : "signed-out");
  }).catch((e: Error) => { setAuthError(e.message); setAuth("signed-out"); }); }, []);
  useEffect(() => { const expired = () => { setEmployees([]); setRecords([]); setRole(null); setAuth("signed-out"); setAuthError("Your session expired. Please sign in again."); }; window.addEventListener("daymark-auth-expired", expired); return () => window.removeEventListener("daymark-auth-expired", expired); }, []);
  useEffect(() => { if (auth !== "signed-in" || mustChange) return; let cancelled = false;
    Promise.all([api<Employee[]>("employees"), api<Attendance[]>("attendance"), api<Schedule>("settings")]).then(([people, history, hours]) => { if (!cancelled) { setEmployees(people); setRecords(history); setSchedule(hours); setApiError(""); } }).catch((e: Error) => { if (!cancelled) setApiError(`Cannot connect to the Node.js API: ${e.message}`); });
    return () => { cancelled = true; };
  }, [auth, mustChange]);

  async function login(selectedRole: Role, email: string, password: string) {
    try { const route = selectedRole === "admin" && !adminExists ? "auth/setup" : "auth/login";
      const session = await api<{ authenticated: boolean; role: Role; displayName: string; mustChangePassword?: boolean }>(route, { method: "POST", body: JSON.stringify({ role: selectedRole, username: email, password }) });
      setRole(session.role); setDisplayName(session.displayName); setMustChange(Boolean(session.mustChangePassword)); setAdminExists(selectedRole === "admin" || adminExists); setAuthError(""); setPage("attendance"); setAuth("signed-in");
    } catch (e) { setAuthError((e as Error).message); }
  }
  async function logout() { try { await api("auth/logout", { method: "POST" }); } catch { /* clear the local view even if the API is unavailable */ } setEmployees([]); setRecords([]); setRole(null); setDisplayName(""); setMustChange(false); setAuth("signed-out"); }
  async function changePassword(password: string) { try { await api("auth/password", { method: "POST", body: JSON.stringify({ password }) }); setMustChange(false); setApiError(""); } catch (e) { setApiError((e as Error).message); } }

  const today = localDate();
  const dailyRecords = useMemo(() => records.filter((r) => r.date === selectedDate), [records, selectedDate]);
  const recordByEmployee = useMemo(() => new Map(dailyRecords.map((r) => [r.employeeId, r])), [dailyRecords]);
  const month = selectedDate.slice(0, 7);
  const filteredEmployees = employees.filter((e) => `${e.name} ${e.email} ${e.department} ${e.cardId}`.toLowerCase().includes(search.toLowerCase()));
  const done = dailyRecords.filter((r) => r.exitAt).length, absent = Math.max(0, employees.length - dailyRecords.length);
  function moveDate(offset: number) { const date = new Date(`${selectedDate}T12:00:00`); date.setDate(date.getDate() + offset); setSelectedDate(localDate(date)); }
  async function saveEmployee(values: Omit<Employee, "id">) {
    try { const editing = employeeDialog && employeeDialog !== "new" ? employeeDialog : null;
      const saved = await api<Employee>(editing ? `employees/${editing.id}` : "employees", { method: editing ? "PUT" : "POST", body: JSON.stringify(values) });
      setEmployees((curr) => editing ? curr.map((e) => e.id === saved.id ? saved : e) : [...curr, saved]); setEmployeeAvailable(true); setEmployeeDialog(null); setApiError("");
      if (saved.temporaryPassword) window.alert(`Temporary password for ${saved.email}: ${saved.temporaryPassword}\n\nShare it with the employee securely. It will not be shown again.`);
    } catch (e) { setApiError((e as Error).message); }
  }
  async function removeEmployee(employee: Employee) { if (!window.confirm(`Remove ${employee.name} and their attendance?`)) return; try { await api(`employees/${employee.id}`, { method: "DELETE" }); setEmployees((c) => c.filter((e) => e.id !== employee.id)); setRecords((c) => c.filter((r) => r.employeeId !== employee.id)); setApiError(""); } catch (e) { setApiError((e as Error).message); } }
  async function punch(employee: Employee) {
    if (role !== "employee" || employee.id !== employees[0]?.id || selectedDate !== today) return;
    const record = recordByEmployee.get(employee.id);
    try { const saved = record ? await api<Attendance>(`attendance/${record.id}/checkout`, { method: "POST" }) : await api<Attendance>("attendance", { method: "POST", body: JSON.stringify({ employeeId: employee.id, date: today }) });
      setRecords((c) => record ? c.map((r) => r.id === saved.id ? saved : r) : [...c, saved]); setApiError("");
    } catch (e) { setApiError((e as Error).message); }
  }
  async function saveRecord(entryAt: string, exitAt: string | null) { if (!editingRecord) return; try { const saved = await api<Attendance>(`attendance/${editingRecord.record.id}`, { method: "PUT", body: JSON.stringify({ entryAt, exitAt }) }); setRecords((c) => c.map((r) => r.id === saved.id ? saved : r)); setEditingRecord(null); } catch (e) { setApiError((e as Error).message); } }
  async function removeRecord(record: Attendance) { if (!window.confirm("Delete this attendance record?")) return; try { await api(`attendance/${record.id}`, { method: "DELETE" }); setRecords((c) => c.filter((r) => r.id !== record.id)); } catch (e) { setApiError((e as Error).message); } }
  async function saveSchedule(value: Schedule) { try { const saved = await api<Schedule>("settings", { method: "PUT", body: JSON.stringify(value) }); setSchedule(saved); setScheduleOpen(false); } catch (e) { setApiError((e as Error).message); } }
  function exportCsv() { const rows = [["Employee", "Email", "Department", "Card ID", "Date", "Check-in", "Late", "Check-out", "Extra time", "Net extra time"] as string[], ...dailyRecords.map((r) => { const e = employees.find((p) => p.id === r.employeeId); const late = minutesAfter(r.entryAt, r.date, schedule.checkInTime); const extra = r.exitAt ? minutesAfter(r.exitAt, r.date, schedule.checkOutTime) : 0; return [e?.name ?? "Employee", e?.email ?? "", e?.department ?? "", e?.cardId ?? "", r.date, formatTime(r.entryAt), `${late} min`, formatTime(r.exitAt), `${extra} min`, `${Math.max(0, extra - late)} min`]; })];
    const csv = rows.map((row) => row.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\r\n"); const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); link.download = `attendance-${selectedDate}.csv`; link.click(); URL.revokeObjectURL(link.href); }

  if (auth === "checking") return <main className="login-screen"><div className="login-loading"><div className="brand-mark"><Clock3 size={21} /></div><span>Checking session…</span></div></main>;
  if (auth === "signed-out") return <LoginPage adminExists={adminExists} employeeAvailable={employeeAvailable} error={authError} onSubmit={login} />;
  if (mustChange) return <ChangePasswordPage error={apiError} onSave={changePassword} />;

  return <div className="app-shell"><aside className="sidebar">
    <a className="brand" href="#" onClick={(e) => { e.preventDefault(); setPage("attendance"); }}><div className="brand-mark"><Clock3 size={21} /></div><span>daymark<span className="brand-period">.</span></span></a>
    <div className="workspace-switcher"><div className="workspace-avatar">A</div><div className="workspace-copy"><strong>Acme Studio</strong><span>Workspace</span></div></div>
    <div className="nav-label">WORKSPACE</div><nav className="sidebar-nav"><button className={`nav-item ${page === "attendance" ? "active" : ""}`} onClick={() => setPage("attendance")}><LayoutDashboard size={18} /><span>Attendance</span></button>
      {role === "admin" && <button className={`nav-item ${page === "employees" ? "active" : ""}`} onClick={() => setPage("employees")}><Users size={18} /><span>Employees</span><span className="nav-count">{employees.length}</span></button>}</nav>
    <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><ShieldCheck size={17} /></div><div><strong>Your data stays yours</strong><p>Saved in your MySQL database.</p></div></div>
      <button className="profile-button" onClick={logout} title="Sign out"><div className="profile-avatar">{initials(displayName || "User")}</div><div className="profile-copy"><strong>{displayName}</strong><span>{role === "admin" ? "Workspace admin" : "Employee"}</span></div><LogOut size={18} /></button></div>
  </aside>
  <main className="main-content">{apiError && <div role="alert" style={{ margin: "16px 24px 0", padding: "12px 16px", borderRadius: 8, background: "#301c27", color: "#ffb2b4" }}>{apiError}</div>}
    <header className="topbar"><div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-divider">/</span><strong>{page === "attendance" ? "Attendance" : "Employees"}</strong></div><div className="topbar-actions"><span className="live-indicator"><i /> Live workspace</span>{role === "admin" && <button className="settings-button" onClick={() => setScheduleOpen(true)}><Settings2 size={17} />Work schedule</button>}</div></header>
    <div className="page-content"><section className="page-heading"><div><div className="eyebrow">{page === "attendance" ? "YOUR TEAM AT A GLANCE" : "TEAM DIRECTORY"}</div><h1>{page === "attendance" ? "Attendance" : "Employees"}</h1><p>{page === "attendance" ? "A clear view of attendance and shift hours." : "Manage employee accounts and assigned punch cards."}</p></div>
      {role === "admin" && (page === "attendance" ? <div className="heading-actions"><button className="button button-secondary" onClick={exportCsv}><ArrowDownToLine size={16} />Export CSV</button><button className="button button-primary" onClick={() => setPage("employees")}><Plus size={17} />Add employee</button></div> : <button className="button button-primary" onClick={() => setEmployeeDialog("new")}><Plus size={17} />Add employee</button>)}</section>
      {page === "attendance" ? <><section className="stats-grid"><article className="stat-card"><div className="stat-top"><span>{role === "admin" ? "Total employees" : "My attendance"}</span><span className="stat-icon blue"><Users size={18} /></span></div><div className="stat-value">{role === "admin" ? employees.length : records.length}</div><div className="stat-foot">Saved in database</div></article><article className="stat-card"><div className="stat-top"><span>Clocked in today</span><span className="stat-icon green"><LogIn size={18} /></span></div><div className="stat-value">{dailyRecords.filter((r) => !r.exitAt).length}</div><div className="stat-foot">Currently on site</div></article><article className="stat-card"><div className="stat-top"><span>Clocked out</span><span className="stat-icon violet"><LogOut size={18} /></span></div><div className="stat-value">{done}</div><div className="stat-foot">Shift completed</div></article><article className="stat-card"><div className="stat-top"><span>Not yet in</span><span className="stat-icon amber"><Clock3 size={18} /></span></div><div className="stat-value">{role === "admin" ? absent : 0}</div><div className="stat-foot">No punch recorded</div></article></section>
        <section className="attendance-panel"><div className="panel-heading"><div><h2>Daily attendance</h2><p>Expected: {scheduleLabel(schedule.checkInTime)} check-in · {scheduleLabel(schedule.checkOutTime)} checkout.</p></div><div className="date-control"><button className="icon-button date-arrow" onClick={() => moveDate(-1)} aria-label="Previous day"><ArrowLeft size={16} /></button><label className="date-picker"><CalendarDays size={16} /><input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} /></label><button className="icon-button date-arrow" onClick={() => moveDate(1)} aria-label="Next day"><ArrowRight size={16} /></button>{selectedDate !== today && <button className="today-button" onClick={() => setSelectedDate(today)}>Today</button>}</div></div>
          <div className="table-toolbar"><label className="search-field"><Search size={17} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people..." /></label><span className="record-count"><span className="live-dot" />{dailyRecords.length} records · {formatDate(selectedDate)}</span></div>
          <div className="table-wrap"><table><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>CHECK-IN</th><th>LATE</th><th>CHECK-OUT</th><th>HOURS</th><th>EXTRA TIME</th><th>NET EXTRA ({month})</th><th>STATUS</th><th> </th></tr></thead><tbody>
            {filteredEmployees.map((employee, i) => { const record = recordByEmployee.get(employee.id); const state = !record ? "not-started" : record.exitAt ? "complete" : "working"; const late = record ? minutesAfter(record.entryAt, record.date, schedule.checkInTime) : 0; const extra = record?.exitAt ? minutesAfter(record.exitAt, record.date, schedule.checkOutTime) : 0; const net = records.filter((r) => r.employeeId === employee.id && r.date.slice(0, 7) === month && r.exitAt).reduce((sum, r) => sum + Math.max(0, minutesAfter(r.exitAt!, r.date, schedule.checkOutTime) - minutesAfter(r.entryAt, r.date, schedule.checkInTime)), 0);
              return <tr key={employee.id}><td><div className="employee-cell"><div className={`avatar avatar-${i % 6}`}>{initials(employee.name)}</div><div className="employee-details"><strong>{employee.name}</strong><span>{role === "admin" ? <><CreditCard size={12} />{employee.cardId}</> : employee.email}</span></div></div></td><td><span className="department-label">{employee.department}</span></td><td className={record ? "time-value" : "muted-value"}>{formatTime(record?.entryAt ?? null)}</td><td className={late ? "time-value" : "muted-value"}>{record ? late ? `${minutesLabel(late)} late` : "On time" : "—"}</td><td className="time-value">{formatTime(record?.exitAt ?? null)}</td><td>{record ? duration(record) : "—"}</td><td>{record?.exitAt ? minutesLabel(extra) : "—"}</td><td>{minutesLabel(net)}</td><td><span className={`status-badge ${state}`}><i />{state === "working" ? "On site" : state === "complete" ? "Completed" : "Not started"}</span></td><td><div className="row-actions">{role === "employee" && employee.id === employees[0]?.id && <button className={`punch-button ${record && !record.exitAt ? "punch-out" : ""}`} disabled={selectedDate !== today || state === "complete"} onClick={() => void punch(employee)}>{state === "not-started" ? <><LogIn size={14} />Punch in</> : state === "working" ? <><LogOut size={14} />Punch out</> : <><Check size={14} />Done</>}</button>}{role === "admin" && record && <><button className="icon-button row-icon" title="Edit attendance" onClick={() => setEditingRecord({ record, name: employee.name })}><Pencil size={15} /></button><button className="icon-button row-icon delete-icon" title="Delete attendance" onClick={() => void removeRecord(record)}><Trash2 size={15} /></button></>}</div></td></tr>;
            })}
            {!filteredEmployees.length && <tr><td colSpan={10} className="empty-row">{role === "admin" ? "No employee accounts yet. Add an employee to begin." : "No attendance records found."}</td></tr>}
          </tbody></table></div><div className="panel-footer"><span>Attendance data is stored in MySQL.</span><span><ShieldCheck size={14} />{role === "employee" ? "You can punch only your own account." : "Employees record their own punches."}</span></div></section>
      </> : <section className="attendance-panel employee-panel"><div className="panel-heading"><div><h2>All employees <span className="heading-count">{employees.length}</span></h2><p>Employee account directory and punch card assignments.</p></div><label className="search-field employee-search"><Search size={17} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people..." /></label></div><div className="table-wrap"><table><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>EMAIL</th><th>CARD ID</th><th>ATTENDANCE</th><th>ACTIONS</th></tr></thead><tbody>{filteredEmployees.map((employee, i) => <tr key={employee.id}><td><div className="employee-cell"><div className={`avatar avatar-${i % 6}`}>{initials(employee.name)}</div><div className="employee-details"><strong>{employee.name}</strong><span>Active</span></div></div></td><td>{employee.department}</td><td>{employee.email}</td><td><span className="card-id"><CreditCard size={13} />{employee.cardId}</span></td><td>{records.filter((r) => r.employeeId === employee.id).length} records</td><td><div className="row-actions"><button className="icon-button row-icon" onClick={() => setEmployeeDialog(employee)} title="Edit employee"><Pencil size={15} /></button><button className="icon-button row-icon delete-icon" onClick={() => void removeEmployee(employee)} title="Remove employee"><Trash2 size={15} /></button></div></td></tr>)}</tbody></table></div><div className="panel-footer">Only admins can create, edit, or remove employee accounts.</div></section>}
      <footer className="page-footer"><span>Daymark Attendance</span><span>MySQL connected through Node.js</span></footer>
    </div>
  </main>
  {employeeDialog && <EmployeeDialog employee={employeeDialog === "new" ? undefined : employeeDialog} onClose={() => setEmployeeDialog(null)} onSave={saveEmployee} />}
  {editingRecord && <AttendanceDialog record={editingRecord.record} employeeName={editingRecord.name} onClose={() => setEditingRecord(null)} onSave={saveRecord} />}
  {scheduleOpen && <ScheduleDialog value={schedule} onClose={() => setScheduleOpen(false)} onSave={saveSchedule} />}
  {role === "admin" && <AdminChatbot selectedDate={selectedDate} requestApi={api} />}
  </div>;
}
