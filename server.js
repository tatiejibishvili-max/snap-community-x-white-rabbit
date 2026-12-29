const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const { createClient } = require("@supabase/supabase-js");
const Eligibility = require("./eligibility");
const COUNTRIES = require("./countries");
const { loadEnv, supabaseConfig } = require("./load-env");

loadEnv();

const PORT = Number(process.env.PORT) || 5188;
const CAPACITY = 64;
const CAPACITY_MESSAGE = "რეგისტრაციის ადგილები სრულად შევსებულია";
const GENERIC_SAVE_MESSAGE = "Registration could not be completed.";
const supabase = supabaseConfig();
const supabaseAdmin = supabase.enabled
  ? createClient(supabase.url, supabase.secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "tournament.sqlite");
const ADMIN_HASH_FILE = path.join(DATA_DIR, "admin-auth.json");
const ADMIN_PASSWORD_FILE = path.join(DATA_DIR, "admin-password.txt");
const SESSION_COOKIE = "snap_wr_admin";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
const REGISTER_WINDOW_MS = 10 * 60 * 1000;
const REGISTER_MAX_ATTEMPTS = 12;
const MAX_BODY_BYTES = 16_384;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
};

const PUBLIC_FILES = new Set([
  "index.html",
  "admin.html",
  "styles.css",
  "admin.css",
  "app.js",
  "admin.js",
  "i18n.js",
  "countries.js",
  "eligibility.js",
]);

const sessions = new Map();
const loginAttempts = new Map();
const registerAttempts = new Map();
const idempotency = new Map();

fs.mkdirSync(DATA_DIR, { recursive: true });
protectSecretFile(path.join(ROOT, ".env"));
protectSecretFile(ADMIN_HASH_FILE);
protectSecretFile(ADMIN_PASSWORD_FILE);

const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS tournament_registrations (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    date_of_birth TEXT NOT NULL,
    citizenship TEXT NOT NULL,
    gender TEXT NOT NULL,
    registered_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'registered'
  );
  CREATE INDEX IF NOT EXISTS idx_registrations_name ON tournament_registrations (full_name);
  CREATE INDEX IF NOT EXISTS idx_registrations_phone ON tournament_registrations (phone);
  CREATE INDEX IF NOT EXISTS idx_registrations_citizenship ON tournament_registrations (citizenship);
  CREATE INDEX IF NOT EXISTS idx_registrations_registered_at ON tournament_registrations (registered_at);
`);

function protectSecretFile(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o600);
  } catch {
    // Permission changes can fail on some hosts; the file still stays unpublished.
  }
}

function isHttps(req) {
  const forwarded = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  return Boolean(req.socket.encrypted) || forwarded === "https";
}

function allowedOrigins(req) {
  const configured = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured.length) return configured;
  const host = String(req.headers.host || `localhost:${PORT}`);
  return [`http://${host}`, `https://${host}`];
}

function originAllowed(req) {
  const allowed = allowedOrigins(req);
  const origin = String(req.headers.origin || "").trim();
  if (origin) return allowed.includes(origin);

  const referer = String(req.headers.referer || "").trim();
  if (!referer) return true;
  try {
    return allowed.includes(new URL(referer).origin);
  } catch {
    return false;
  }
}

function securityHeaders(req, extra = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
    ...extra,
  };
  if (isHttps(req)) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  return headers;
}

function send(req, res, status, body, headers = {}) {
  res.writeHead(status, securityHeaders(req, headers));
  res.end(body);
}

function sendJson(req, res, status, payload, headers = {}) {
  send(req, res, status, JSON.stringify(payload), {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
}

function sanitizeText(value, maxLength) {
  return String(value || "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sanitizeSearch(value) {
  return sanitizeText(value, 120).replace(/[,.()"'\\%*]/g, " ");
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function isValidPhone(value) {
  const digits = String(value).replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15;
}

function isValidDate(value) {
  const parsed = Eligibility.parseIsoDate(value);
  if (!parsed) return false;
  const date = new Date(parsed.year, parsed.month - 1, parsed.day);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date <= today && parsed.year >= 1920;
}

function allowedCitizenship(value) {
  if (Eligibility.isRussianCitizenship(value)) return true;
  return COUNTRIES.includes(value);
}

function validatePayload(payload) {
  const errors = {};
  const source = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  const fullName = sanitizeText(source.fullName, 120);
  const phone = sanitizeText(source.phone, 32);
  const email = sanitizeText(source.email, 254).toLowerCase();
  const dateOfBirth = sanitizeText(source.dateOfBirth, 10);
  const citizenship = sanitizeText(source.citizenship, 80);
  const gender = sanitizeText(source.gender, 16);

  if (fullName.length < 2) errors.fullName = "Please enter your full name.";
  if (!isValidPhone(phone)) errors.phone = "Please enter a valid phone number.";
  if (!isValidEmail(email)) errors.email = "Please enter a valid email address.";
  if (!isValidDate(dateOfBirth)) errors.dateOfBirth = "Please enter a valid date of birth.";
  if (!citizenship) errors.citizenship = "Please select your citizenship.";
  else if (!allowedCitizenship(citizenship)) errors.citizenship = "Please select your citizenship.";
  if (gender !== "Female" && gender !== "Male") errors.gender = "Please select your gender.";

  const eligibility = Eligibility.evaluateEligibility({ dateOfBirth, citizenship });

  return {
    errors,
    eligibility,
    record: {
      id: `reg_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      fullName,
      phone,
      email,
      dateOfBirth,
      citizenship: Eligibility.isRussianCitizenship(citizenship) ? "Russia" : citizenship,
      gender,
      registeredAt: new Date().toISOString(),
      status: "registered",
    },
  };
}

function collectBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Payload too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseJsonObject(raw) {
  const parsed = JSON.parse(raw || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("invalid_json");
  }
  return parsed;
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  return header.split(";").reduce((cookies, part) => {
    const index = part.indexOf("=");
    if (index === -1) return cookies;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    cookies[key] = decodeURIComponent(value);
    return cookies;
  }, {});
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, salt, hash) {
  const computed = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(hash, "hex");
  return stored.length === computed.length && crypto.timingSafeEqual(stored, computed);
}

function ensureAdminAuth() {
  const envPassword = process.env.ADMIN_PASSWORD;
  if (envPassword) {
    return hashPassword(envPassword);
  }

  if (fs.existsSync(ADMIN_HASH_FILE)) {
    return JSON.parse(fs.readFileSync(ADMIN_HASH_FILE, "utf8"));
  }

  const password = crypto.randomBytes(9).toString("base64url");
  const hashed = hashPassword(password);
  fs.writeFileSync(ADMIN_HASH_FILE, JSON.stringify(hashed, null, 2), { mode: 0o600 });
  fs.writeFileSync(
    ADMIN_PASSWORD_FILE,
    `SNAP × WHITE RABBIT admin password\n${password}\nOpen http://localhost:${PORT}/admin\n`,
    { mode: 0o600 }
  );
  console.log("Admin password saved to data/admin-password.txt");
  return hashed;
}

const adminAuth = ensureAdminAuth();

function mapRow(row) {
  return {
    id: row.id,
    fullName: row.full_name || row.fullName,
    phone: row.phone || row.phone_number,
    email: row.email,
    dateOfBirth: row.date_of_birth || row.dateOfBirth,
    citizenship: row.citizenship,
    gender: row.gender,
    registeredAt: row.registered_at || row.created_at,
    status: row.status || row.registration_status,
  };
}

function sqliteConfirmedCount() {
  return db.prepare("SELECT COUNT(*) AS total FROM tournament_registrations WHERE status = 'registered'").get().total;
}

function supabaseErrorText(error) {
  return `${error && error.message ? error.message : ""} ${error && error.details ? error.details : ""} ${error && error.hint ? error.hint : ""} ${error && error.code ? error.code : ""}`;
}

function classifySupabaseError(error) {
  const message = supabaseErrorText(error);
  const classified = new Error("save_failed");
  if (message.includes("capacity_full")) classified.code = "capacity_full";
  else if (message.includes("ineligible")) classified.code = "ineligible";
  else if (
    message.includes("duplicate") ||
    message.includes("tournament_registrations_email_key") ||
    message.includes("23505")
  ) {
    classified.code = "duplicate";
  }
  return classified;
}

async function confirmedCount() {
  if (supabase.enabled) {
    const { data, error } = await supabaseAdmin.rpc("confirmed_registration_count");
    if (error) throw new Error("count_failed");
    return Number(data) || 0;
  }
  return sqliteConfirmedCount();
}

function capacitySnapshot(taken) {
  const remaining = Math.max(CAPACITY - taken, 0);
  return {
    ok: true,
    taken,
    remaining,
    capacity: CAPACITY,
    full: taken >= CAPACITY,
    status: taken >= CAPACITY ? "FULL" : "OPEN",
  };
}

function publicCapacity(taken) {
  return {
    ok: true,
    full: taken >= CAPACITY,
  };
}

function listSqliteRegistrations(filters = {}) {
  const clauses = ["status = 'registered'"];
  const params = [];

  if (filters.q) {
    clauses.push("(full_name LIKE ? OR phone LIKE ? OR email LIKE ?)");
    const like = `%${filters.q}%`;
    params.push(like, like, like);
  }
  if (filters.citizenship) {
    clauses.push("citizenship = ?");
    params.push(filters.citizenship);
  }
  if (filters.from) {
    clauses.push("registered_at >= ?");
    params.push(`${filters.from}T00:00:00.000Z`);
  }
  if (filters.to) {
    clauses.push("registered_at <= ?");
    params.push(`${filters.to}T23:59:59.999Z`);
  }

  const sort = filters.sort === "name" ? "full_name ASC" : "registered_at DESC";
  const rows = db
    .prepare(`SELECT * FROM tournament_registrations WHERE ${clauses.join(" AND ")} ORDER BY ${sort}`)
    .all(...params);
  return rows.map(mapRow);
}

async function listRegistrations(filters = {}) {
  if (!supabase.enabled) return listSqliteRegistrations(filters);

  let query = supabaseAdmin
    .from("tournament_registrations")
    .select("*")
    .eq("registration_status", "confirmed")
    .order(filters.sort === "name" ? "full_name" : "created_at", {
      ascending: filters.sort === "name",
    });

  if (filters.citizenship) query = query.eq("citizenship", filters.citizenship);
  if (filters.from) query = query.gte("created_at", `${filters.from}T00:00:00.000Z`);
  if (filters.to) query = query.lte("created_at", `${filters.to}T23:59:59.999Z`);
  if (filters.q) {
    query = query.or(`full_name.ilike.%${filters.q}%,phone_number.ilike.%${filters.q}%,email.ilike.%${filters.q}%`);
  }

  const { data, error } = await query;
  if (error) throw new Error("list_failed");
  return (Array.isArray(data) ? data : []).map(mapRow);
}

function insertSqliteRegistration(record) {
  db.exec("BEGIN IMMEDIATE");
  try {
    if (sqliteConfirmedCount() >= CAPACITY) {
      const error = new Error("capacity_full");
      error.code = "capacity_full";
      throw error;
    }
    if (findSqliteByEmail(record.email)) {
      const error = new Error("duplicate");
      error.code = "duplicate";
      throw error;
    }
    db.prepare(
      `INSERT INTO tournament_registrations (
        id, full_name, phone, email, date_of_birth, citizenship, gender, registered_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      record.id,
      record.fullName,
      record.phone,
      record.email,
      record.dateOfBirth,
      record.citizenship,
      record.gender,
      record.registeredAt,
      record.status
    );
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Transaction may already be closed.
    }
    throw error;
  }
}

async function insertRegistration(record) {
  if (!supabase.enabled) {
    insertSqliteRegistration(record);
    return record.id;
  }

  const { data, error } = await supabaseAdmin.rpc("register_participant", {
    p_full_name: record.fullName,
    p_phone_number: record.phone,
    p_email: record.email,
    p_date_of_birth: record.dateOfBirth,
    p_citizenship: record.citizenship,
    p_gender: record.gender,
  });

  if (error) throw classifySupabaseError(error);
  const saved = Array.isArray(data) ? data[0] : data;
  return saved && saved.id ? saved.id : record.id;
}

function findSqliteByEmail(email) {
  return db.prepare("SELECT id FROM tournament_registrations WHERE email = ?").get(email);
}

async function findByEmail(email) {
  if (!supabase.enabled) return findSqliteByEmail(email);
  const { data, error } = await supabaseAdmin
    .from("tournament_registrations")
    .select("id")
    .eq("email", email)
    .limit(1);
  if (error) throw new Error("lookup_failed");
  return Array.isArray(data) && data[0] ? data[0] : null;
}

function createSession() {
  const token = crypto.randomBytes(32).toString("hex");
  sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function sessionCookie(req, token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps(req)) parts.push("Secure");
  return parts.join("; ");
}

function clientIp(req) {
  return req.socket.remoteAddress || "unknown";
}

function hitLimit(store, key, windowMs, max) {
  const now = Date.now();
  const entry = store.get(key);
  if (!entry || now - entry.startedAt > windowMs) {
    store.set(key, { startedAt: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}

function tooManyLogins(ip) {
  const entry = loginAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.startedAt > LOGIN_WINDOW_MS) {
    loginAttempts.delete(ip);
    return false;
  }
  return entry.count >= LOGIN_MAX_ATTEMPTS;
}

function recordLoginFailure(ip) {
  const entry = loginAttempts.get(ip);
  if (!entry || Date.now() - entry.startedAt > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { startedAt: Date.now(), count: 1 });
    return;
  }
  entry.count += 1;
}

function requireAdmin(req, res) {
  if (getSession(req)) return true;
  sendJson(req, res, 401, { ok: false, message: "Authentication required." });
  return false;
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(records) {
  const header = [
    "#",
    "Full Name",
    "Phone Number",
    "Email",
    "Date of Birth",
    "Citizenship",
    "Gender",
    "Registration Date",
    "Registration Status",
  ];
  const lines = [header.join(",")];
  records.forEach((record, index) => {
    lines.push(
      [
        index + 1,
        record.fullName,
        record.phone,
        record.email,
        record.dateOfBirth,
        record.citizenship,
        record.gender,
        record.registeredAt,
        record.status,
      ]
        .map(csvEscape)
        .join(",")
    );
  });
  return `\uFEFF${lines.join("\n")}`;
}

function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toExcel(records) {
  const rows = records
    .map(
      (record, index) => `
      <Row>
        <Cell><Data ss:Type="Number">${index + 1}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.fullName)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.phone)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.email)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.dateOfBirth)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.citizenship)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.gender)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.registeredAt)}</Data></Cell>
        <Cell><Data ss:Type="String">${xmlEscape(record.status)}</Data></Cell>
      </Row>`
    )
    .join("");

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="Registrations">
    <Table>
      <Row>
        <Cell><Data ss:Type="String">#</Data></Cell>
        <Cell><Data ss:Type="String">Full Name</Data></Cell>
        <Cell><Data ss:Type="String">Phone Number</Data></Cell>
        <Cell><Data ss:Type="String">Email</Data></Cell>
        <Cell><Data ss:Type="String">Date of Birth</Data></Cell>
        <Cell><Data ss:Type="String">Citizenship</Data></Cell>
        <Cell><Data ss:Type="String">Gender</Data></Cell>
        <Cell><Data ss:Type="String">Registration Date</Data></Cell>
        <Cell><Data ss:Type="String">Registration Status</Data></Cell>
      </Row>
      ${rows}
    </Table>
  </Worksheet>
</Workbook>`;
}

function resolveStaticPath(urlPath) {
  const relative = urlPath === "/" ? "/index.html" : urlPath === "/admin" ? "/admin.html" : urlPath;
  const publicRoot = path.join(ROOT, "public");
  const publicPath = path.normalize(path.join(publicRoot, relative));

  if (publicPath.startsWith(publicRoot) && fs.existsSync(publicPath) && fs.statSync(publicPath).isFile()) {
    return publicPath;
  }

  const fileName = path.basename(relative);
  if (relative === `/${fileName}` && PUBLIC_FILES.has(fileName)) {
    const rootPath = path.join(ROOT, fileName);
    if (fs.existsSync(rootPath) && fs.statSync(rootPath).isFile()) return rootPath;
  }

  return null;
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  const filePath = resolveStaticPath(urlPath);

  if (!filePath) {
    send(req, res, 404, "Not found");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      send(req, res, 404, "Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = { "Content-Type": MIME[ext] || "application/octet-stream" };
    if (ext === ".html") headers["Cache-Control"] = "no-store";
    send(req, res, 200, data, headers);
  });
}

function parseFilters(url) {
  return {
    q: sanitizeSearch(url.searchParams.get("q") || ""),
    citizenship: sanitizeText(url.searchParams.get("citizenship") || "", 80),
    from: sanitizeText(url.searchParams.get("from") || "", 10),
    to: sanitizeText(url.searchParams.get("to") || "", 10),
    sort: sanitizeText(url.searchParams.get("sort") || "", 20),
  };
}

function rejectDisallowedOrigin(req, res) {
  if (originAllowed(req)) return false;
  sendJson(req, res, 403, { ok: false, message: "Request blocked." });
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    if (pathname.startsWith("/api/") && rejectDisallowedOrigin(req, res)) return;

    if (req.method === "POST" && pathname === "/api/registrations") {
      try {
        const ip = clientIp(req);
        if (hitLimit(registerAttempts, ip, REGISTER_WINDOW_MS, REGISTER_MAX_ATTEMPTS)) {
          sendJson(req, res, 429, { ok: false, message: "Too many registration attempts. Try again later." });
          return;
        }

        const payload = parseJsonObject(await collectBody(req));
        const { errors, eligibility, record } = validatePayload(payload);

        if (Object.keys(errors).length) {
          sendJson(req, res, 400, { ok: false, errors });
          return;
        }

        if (!eligibility.eligible) {
          sendJson(req, res, 403, {
            ok: false,
            code: "ineligible",
            message: Eligibility.REJECTION_MESSAGE,
          });
          return;
        }

        const idempotencyKey = sanitizeText(req.headers["idempotency-key"] || "", 80);
        if (idempotencyKey && idempotency.has(idempotencyKey)) {
          sendJson(req, res, 200, { ok: true, full: (await confirmedCount()) >= CAPACITY });
          return;
        }

        if (await findByEmail(record.email)) {
          sendJson(req, res, 409, { ok: false, code: "duplicate", message: GENERIC_SAVE_MESSAGE });
          return;
        }

        await insertRegistration(record);
        if (idempotencyKey) {
          idempotency.set(idempotencyKey, true);
          if (idempotency.size > 200) {
            const first = idempotency.keys().next().value;
            idempotency.delete(first);
          }
        }

        sendJson(req, res, 201, { ok: true, full: (await confirmedCount()) >= CAPACITY });
      } catch (error) {
        if (error.code === "capacity_full") {
          sendJson(req, res, 409, { ok: false, code: "capacity_full", message: CAPACITY_MESSAGE });
          return;
        }
        if (error.code === "ineligible") {
          sendJson(req, res, 403, { ok: false, code: "ineligible", message: Eligibility.REJECTION_MESSAGE });
          return;
        }
        if (error.code === "duplicate") {
          sendJson(req, res, 409, { ok: false, code: "duplicate", message: GENERIC_SAVE_MESSAGE });
          return;
        }
        if (error.message === "Payload too large" || error.message === "invalid_json" || error instanceof SyntaxError) {
          sendJson(req, res, 400, { ok: false, message: "Invalid registration request." });
          return;
        }
        console.error("Registration save failed");
        sendJson(req, res, 500, { ok: false, message: "Registration could not be saved." });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/health") {
      try {
        await confirmedCount();
        sendJson(req, res, 200, { ok: true });
      } catch {
        sendJson(req, res, 500, { ok: false });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/capacity") {
      try {
        sendJson(req, res, 200, publicCapacity(await confirmedCount()));
      } catch {
        sendJson(req, res, 500, { ok: false, message: "Capacity could not be loaded." });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/registrations") {
      sendJson(req, res, 401, { ok: false, message: "Authentication required." });
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/login") {
      try {
        const ip = clientIp(req);
        if (tooManyLogins(ip)) {
          sendJson(req, res, 429, { ok: false, message: "Too many login attempts. Try again later." });
          return;
        }

        const payload = parseJsonObject(await collectBody(req));
        const password = String(payload.password || "");
        if (!password || !verifyPassword(password, adminAuth.salt, adminAuth.hash)) {
          recordLoginFailure(ip);
          sendJson(req, res, 401, { ok: false, message: "Invalid password." });
          return;
        }

        loginAttempts.delete(ip);
        const token = createSession();
        sendJson(req, res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, token, SESSION_TTL_MS / 1000) });
      } catch {
        sendJson(req, res, 400, { ok: false, message: "Invalid login request." });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/admin/logout") {
      const token = parseCookies(req)[SESSION_COOKIE];
      if (token) sessions.delete(token);
      sendJson(req, res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
      return;
    }

    if (req.method === "GET" && pathname === "/api/admin/session") {
      sendJson(req, res, 200, { ok: true, authenticated: Boolean(getSession(req)) });
      return;
    }

    if (req.method === "GET" && pathname === "/api/admin/registrations") {
      if (!requireAdmin(req, res)) return;
      const records = await listRegistrations(parseFilters(url));
      const taken = await confirmedCount();
      sendJson(req, res, 200, { ok: true, total: records.length, records, capacity: capacitySnapshot(taken) });
      return;
    }

    if (req.method === "GET" && pathname === "/api/admin/export.csv") {
      if (!requireAdmin(req, res)) return;
      const records = await listRegistrations(parseFilters(url));
      send(req, res, 200, toCsv(records), {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="tournament-registrations.csv"',
        "Cache-Control": "no-store",
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/admin/export.xls") {
      if (!requireAdmin(req, res)) return;
      const records = await listRegistrations(parseFilters(url));
      send(req, res, 200, toExcel(records), {
        "Content-Type": "application/vnd.ms-excel; charset=utf-8",
        "Content-Disposition": 'attachment; filename="tournament-registrations.xls"',
        "Cache-Control": "no-store",
      });
      return;
    }

    if (pathname.startsWith("/api/")) {
      sendJson(req, res, 404, { ok: false, message: "Not found." });
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(req, res);
      return;
    }

    send(req, res, 405, "Method not allowed");
  } catch {
    if (!res.headersSent) {
      sendJson(req, res, 500, { ok: false, message: "Request failed." });
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Winter Edition registration running at http://localhost:${PORT}`);
  console.log(`Organizer admin: http://localhost:${PORT}/admin`);
  console.log(`Storage: ${supabase.enabled ? "supabase" : "sqlite"}`);
});
