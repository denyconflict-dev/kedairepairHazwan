const crypto = require("crypto");

const COOKIE_NAME = "kr_session";
const ADMIN_COOKIE_NAME = "kr_super_admin";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 jam
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  (process.env.DATABASE_URL
    ? crypto.createHmac("sha256", "kirakedai-session-fallback-v1").update(process.env.DATABASE_URL).digest("hex")
    : crypto.randomBytes(32).toString("hex"));

if (!process.env.SESSION_SECRET) {
  console.warn("AMARAN: SESSION_SECRET tidak ditetapkan dalam env; menggunakan kunci sandaran berasaskan DATABASE_URL.");
}

function signToken(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  });
  return out;
}

function setSessionCookie(res, sessionPayload) {
  const token = signToken({ ...sessionPayload, exp: Date.now() + SESSION_TTL_MS });
  const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (isProd) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function getSessionFromRequest(req) {
  const cookies = parseCookies(req);
  const session = verifyToken(cookies[COOKIE_NAME]);
  if (!session || !session.userId || !session.shopId) return null;
  return session;
}

function requireAuth(req, res, next) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return res.status(401).json({ error: "Sesi tidak sah atau tamat tempoh. Sila log masuk." });
  }
  req.session = session;
  next();
}

function requireOwner(req, res, next) {
  if (!req.session || req.session.role !== "owner") {
    return res.status(403).json({ error: "Akses ditolak. Hanya Owner dibenarkan melakukan tindakan ini." });
  }
  next();
}

function isSuperAdminEmail(email) {
  const raw = process.env.SUPER_ADMIN_EMAIL || "";
  if (!raw.trim() || !email) return false;
  const list = raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(String(email).trim().toLowerCase());
}

function setSuperAdminCookie(res, username) {
  const token = signToken({ superAdmin: true, username, exp: Date.now() + ADMIN_SESSION_TTL_MS });
  const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT);
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}`
  ];
  if (isProd) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

function clearSuperAdminCookie(res) {
  res.setHeader("Set-Cookie", `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function requireSuperAdmin(req, res, next) {
  const cookies = parseCookies(req);
  const adminSession = verifyToken(cookies[ADMIN_COOKIE_NAME]);
  if (!adminSession || !adminSession.superAdmin) {
    return res.status(401).json({ error: "Sila log masuk sebagai Super Admin." });
  }
  req.superAdmin = adminSession;
  next();
}

module.exports = {
  setSessionCookie,
  clearSessionCookie,
  getSessionFromRequest,
  requireAuth,
  requireOwner,
  isSuperAdminEmail,
  setSuperAdminCookie,
  clearSuperAdminCookie,
  requireSuperAdmin
};
