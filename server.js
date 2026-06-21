const http = require("http");
const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

const ADMIN_ID = process.env.ADMIN_ID || "master";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "master1234";
const STUDENT_SESSION_TTL_MS = 1000 * 60 * 60 * 8;
const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 4;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};

const studentSessions = new Map();
const adminSessions = new Map();
let storeQueue = Promise.resolve();

function createDefaultStore() {
  const today = new Date();
  const start = new Date(today);
  start.setDate(today.getDate() - today.getDay() + 1);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);

  return {
    settings: {
      academyName: "상담 예약 관리",
      weekStart: toDateKey(start),
      weekEnd: toDateKey(end),
      startTime: "11:00",
      endTime: "17:00",
      slotMinutes: 20,
      noticeMessage: "예약 완료 후 화면에서 일정을 확인해주세요. 문자/알림톡 연동은 관리자에게 문의하세요."
    },
    reservations: []
  };
}

function toDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

async function ensureStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(STORE_PATH);
  } catch {
    await fs.writeFile(STORE_PATH, JSON.stringify(createDefaultStore(), null, 2), "utf8");
  }
}

async function readStore() {
  await ensureStore();
  const raw = await fs.readFile(STORE_PATH, "utf8");
  return JSON.parse(raw);
}

function mutateStore(mutator) {
  const run = storeQueue.catch(() => {}).then(async () => {
    const store = await readStore();
    const result = await mutator(store);
    await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2), "utf8");
    return result;
  });
  storeQueue = run.then(() => {}, () => {});
  return run;
}

function send(res, status, data, headers = {}) {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": typeof data === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  });
  res.end(body);
}

function normalizePhone(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function normalizeName(name) {
  return String(name || "").trim().replace(/\s+/g, " ");
}

function publicReservation(reservation) {
  return {
    id: reservation.id,
    date: reservation.date,
    start: reservation.start,
    end: reservation.end,
    status: "reserved"
  };
}

function adminReservation(reservation) {
  return { ...reservation };
}

function getCookie(req, key) {
  const cookie = req.headers.cookie || "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${key}=`))
    ?.split("=")
    .slice(1)
    .join("=");
}

function createToken() {
  return crypto.randomBytes(24).toString("hex");
}

function setCookie(res, key, value, maxAgeSeconds) {
  const cookie = `${key}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
  const existing = res.getHeader("Set-Cookie");
  if (!existing) {
    res.setHeader("Set-Cookie", cookie);
  } else if (Array.isArray(existing)) {
    res.setHeader("Set-Cookie", [...existing, cookie]);
  } else {
    res.setHeader("Set-Cookie", [existing, cookie]);
  }
}

function getStudent(req) {
  const token = getCookie(req, "student_session");
  if (!token) return null;
  const session = studentSessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    studentSessions.delete(token);
    return null;
  }
  return session.student;
}

function isAdmin(req) {
  const token = getCookie(req, "admin_session");
  if (!token) return false;
  const session = adminSessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

async function readJson(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1024 * 1024) throw new Error("payload too large");
  }
  return body ? JSON.parse(body) : {};
}

function parseMinutes(time) {
  const [h, m] = String(time).split(":").map(Number);
  return h * 60 + m;
}

function formatTime(minutes) {
  const h = String(Math.floor(minutes / 60)).padStart(2, "0");
  const m = String(minutes % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function generateSlots(settings) {
  const slots = [];
  const startDate = new Date(`${settings.weekStart}T00:00:00`);
  const endDate = new Date(`${settings.weekEnd}T00:00:00`);
  const startMinutes = parseMinutes(settings.startTime);
  const endMinutes = parseMinutes(settings.endTime);

  for (let day = new Date(startDate); day <= endDate; day.setDate(day.getDate() + 1)) {
    const date = toDateKey(day);
    for (let start = startMinutes; start < endMinutes; start += settings.slotMinutes) {
      const end = Math.min(start + settings.slotMinutes, endMinutes);
      slots.push({
        date,
        start: formatTime(start),
        end: formatTime(end),
        key: `${date}_${formatTime(start)}`
      });
    }
  }
  return slots;
}

function isValidSlot(settings, date, start) {
  return generateSlots(settings).some((slot) => slot.date === date && slot.start === start);
}

async function routeApi(req, res, pathname) {
  if (req.method === "GET" && pathname === "/api/health") {
    return send(res, 200, { ok: true });
  }

  if (req.method === "GET" && pathname === "/api/bootstrap") {
    const store = await readStore();
    const student = getStudent(req);
    const admin = !student && isAdmin(req);
    return send(res, 200, {
      settings: store.settings,
      slots: generateSlots(store.settings),
      reservations: store.reservations.map(admin ? adminReservation : publicReservation),
      myReservation: student
        ? store.reservations.find((item) => item.phone === student.phone && item.name === student.name) || null
        : null,
      student,
      admin
    });
  }

  if (req.method === "POST" && pathname === "/api/login") {
    const body = await readJson(req);
    const phone = normalizePhone(body.phone);
    const name = normalizeName(body.name);
    if (phone.length < 10 || !name) {
      return send(res, 400, { message: "학생 이름과 올바른 휴대폰 번호를 입력해주세요." });
    }
    const token = createToken();
    const adminToken = getCookie(req, "admin_session");
    if (adminToken) adminSessions.delete(adminToken);
    setCookie(res, "admin_session", "", 0);
    studentSessions.set(token, {
      student: { phone, name },
      expiresAt: Date.now() + STUDENT_SESSION_TTL_MS
    });
    setCookie(res, "student_session", token, Math.floor(STUDENT_SESSION_TTL_MS / 1000));
    return send(res, 200, { student: { phone, name } });
  }

  if (req.method === "POST" && pathname === "/api/logout") {
    const token = getCookie(req, "student_session");
    if (token) studentSessions.delete(token);
    setCookie(res, "student_session", "", 0);
    return send(res, 200, { ok: true });
  }

  if (req.method === "POST" && pathname === "/api/reservations") {
    const student = getStudent(req);
    if (!student) return send(res, 401, { message: "먼저 로그인해주세요." });
    const body = await readJson(req);
    const date = String(body.date || "");
    const start = String(body.start || "");
    const reservation = await mutateStore((store) => {
      if (!isValidSlot(store.settings, date, start)) {
        const error = new Error("선택할 수 없는 상담 시간입니다.");
        error.status = 400;
        throw error;
      }
      const existingByStudent = store.reservations.find(
        (item) => item.phone === student.phone && item.name === student.name
      );
      if (existingByStudent) {
        const error = new Error("기존 예약을 취소하고 시간변경을 해주세요.");
        error.status = 409;
        throw error;
      }
      const existingBySlot = store.reservations.find((item) => item.date === date && item.start === start);
      if (existingBySlot) {
        const error = new Error("이미 예약된 시간입니다. 다른 시간을 선택해주세요.");
        error.status = 409;
        throw error;
      }

      const slot = generateSlots(store.settings).find((item) => item.date === date && item.start === start);
      const nextReservation = {
        id: crypto.randomUUID(),
        name: student.name,
        phone: student.phone,
        date,
        start,
        end: slot.end,
        createdAt: new Date().toISOString()
      };
      store.reservations.push(nextReservation);
      return nextReservation;
    });
    return send(res, 201, { reservation });
  }

  if (req.method === "DELETE" && pathname === "/api/my-reservation") {
    const student = getStudent(req);
    if (!student) return send(res, 401, { message: "먼저 로그인해주세요." });
    const removed = await mutateStore((store) => {
      const before = store.reservations.length;
      store.reservations = store.reservations.filter(
        (item) => !(item.phone === student.phone && item.name === student.name)
      );
      return before - store.reservations.length;
    });
    return send(res, 200, { removed });
  }

  if (req.method === "POST" && pathname === "/api/admin/login") {
    const body = await readJson(req);
    const username = String(body.username || "").trim();
    if (username !== ADMIN_ID || String(body.password || "") !== ADMIN_PASSWORD) {
      return send(res, 401, { message: "관리자 아이디 또는 비밀번호가 맞지 않습니다." });
    }
    const token = createToken();
    const studentToken = getCookie(req, "student_session");
    if (studentToken) studentSessions.delete(studentToken);
    setCookie(res, "student_session", "", 0);
    adminSessions.set(token, { expiresAt: Date.now() + ADMIN_SESSION_TTL_MS });
    setCookie(res, "admin_session", token, Math.floor(ADMIN_SESSION_TTL_MS / 1000));
    return send(res, 200, { ok: true });
  }

  if (req.method === "POST" && pathname === "/api/admin/logout") {
    const token = getCookie(req, "admin_session");
    if (token) adminSessions.delete(token);
    setCookie(res, "admin_session", "", 0);
    return send(res, 200, { ok: true });
  }

  if (pathname.startsWith("/api/admin")) {
    if (!isAdmin(req)) return send(res, 401, { message: "관리자 로그인이 필요합니다." });
  }

  if (req.method === "GET" && pathname === "/api/admin/reservations") {
    const store = await readStore();
    return send(res, 200, {
      settings: store.settings,
      slots: generateSlots(store.settings),
      reservations: store.reservations.map(adminReservation)
    });
  }

  if (req.method === "POST" && pathname === "/api/admin/reservations") {
    const body = await readJson(req);
    const name = normalizeName(body.name);
    const phone = normalizePhone(body.phone);
    const date = String(body.date || "");
    const start = String(body.start || "");
    if (!name || phone.length < 10) return send(res, 400, { message: "이름과 휴대폰 번호를 확인해주세요." });
    const reservation = await mutateStore((store) => {
      if (!isValidSlot(store.settings, date, start)) {
        const error = new Error("선택할 수 없는 시간입니다.");
        error.status = 400;
        throw error;
      }
      if (store.reservations.some((item) => item.date === date && item.start === start)) {
        const error = new Error("이미 예약된 시간입니다.");
        error.status = 409;
        throw error;
      }
      const slot = generateSlots(store.settings).find((item) => item.date === date && item.start === start);
      const nextReservation = {
        id: crypto.randomUUID(),
        name,
        phone,
        date,
        start,
        end: slot.end,
        createdAt: new Date().toISOString(),
        createdBy: "admin"
      };
      store.reservations.push(nextReservation);
      return nextReservation;
    });
    return send(res, 201, { reservation });
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/admin/reservations/")) {
    const id = decodeURIComponent(pathname.split("/").pop());
    const removed = await mutateStore((store) => {
      const before = store.reservations.length;
      store.reservations = store.reservations.filter((item) => item.id !== id);
      return before - store.reservations.length;
    });
    return send(res, 200, { removed });
  }

  if (req.method === "DELETE" && pathname === "/api/admin/reservations") {
    const removed = await mutateStore((store) => {
      const count = store.reservations.length;
      store.reservations = [];
      return count;
    });
    return send(res, 200, { removed });
  }

  if (req.method === "PUT" && pathname === "/api/admin/settings") {
    const body = await readJson(req);
    const settings = await mutateStore((store) => {
      const next = {
        ...store.settings,
        academyName: normalizeName(body.academyName) || store.settings.academyName,
        weekStart: String(body.weekStart || store.settings.weekStart),
        weekEnd: String(body.weekEnd || store.settings.weekEnd),
        startTime: String(body.startTime || store.settings.startTime),
        endTime: String(body.endTime || store.settings.endTime),
        slotMinutes: Number(body.slotMinutes || store.settings.slotMinutes),
        noticeMessage: String(body.noticeMessage || "").trim()
      };
      if (Number.isNaN(Date.parse(next.weekStart)) || Number.isNaN(Date.parse(next.weekEnd))) {
        const error = new Error("상담 기간 날짜를 확인해주세요.");
        error.status = 400;
        throw error;
      }
      if (parseMinutes(next.startTime) >= parseMinutes(next.endTime)) {
        const error = new Error("시작 시간이 종료 시간보다 빨라야 합니다.");
        error.status = 400;
        throw error;
      }
      store.settings = next;
      store.reservations = store.reservations.filter((item) => isValidSlot(next, item.date, item.start));
      return store.settings;
    });
    return send(res, 200, { settings });
  }

  return send(res, 404, { message: "API를 찾을 수 없습니다." });
}

async function serveStatic(req, res, pathname) {
  if (pathname === "/") {
    res.writeHead(302, { Location: "/Ryu_Math" });
    res.end();
    return;
  }
  const safePath = pathname === "/Ryu_Math" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, "Forbidden");
  try {
    const file = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    res.end(file);
  } catch {
    const fallback = await fs.readFile(path.join(PUBLIC_DIR, "index.html"));
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(fallback);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await routeApi(req, res, url.pathname);
    } else {
      await serveStatic(req, res, url.pathname);
    }
  } catch (error) {
    console.error(error);
    send(res, error.status || 500, { message: error.status ? error.message : "서버 오류가 발생했습니다." });
  }
});

ensureStore().then(() => {
  server.listen(PORT, () => {
    console.log(`Reservation manager running at http://localhost:${PORT}`);
    console.log(`Admin ID: ${ADMIN_ID}`);
    console.log(`Admin password: ${ADMIN_PASSWORD}`);
  });
});
