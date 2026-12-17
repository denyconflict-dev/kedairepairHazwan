const path = require("path");
const express = require("express");
const compression = require("compression");
const bcrypt = require("bcryptjs");
const { pool, initDatabase, writeAuditLog } = require("./db-pg");
const crypto = require("crypto");
const r2 = require("./r2");
const {
  setSessionCookie,
  clearSessionCookie,
  getSessionFromRequest,
  requireAuth,
  requireOwner,
  isSuperAdminEmail,
  setSuperAdminCookie,
  clearSuperAdminCookie,
  requireSuperAdmin
} = require("./auth");

const app = express();
const PORT = process.env.PORT || 3000;
const DEFAULT_AI_SCAN_LIMIT = 300;
const SUPER_ADMIN_USER = (process.env.SUPER_ADMIN_USER || "admin").trim();
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || "KiraKedaiAdmin2026!";

const STATIC_CACHEABLE_EXT_RE = /\.(?:css|js|png|jpg|jpeg|webp|svg|ico|woff2?)$/i;

app.set("trust proxy", 1);
app.use(compression({ threshold: 1024 }));
app.use(express.json({ limit: "6mb" }));
app.use(
  express.static(path.join(__dirname), {
    etag: true,
    lastModified: true,
    setHeaders(res, filePath) {
      if (STATIC_CACHEABLE_EXT_RE.test(filePath)) {
        res.setHeader("Cache-Control", "public, max-age=604800");
      } else {
        res.setHeader("Cache-Control", "no-cache");
      }
    }
  })
);

app.get("/admin", (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "admin.html"));
});

app.get(["/welcome", "/landing"], (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "welcome.html"));
});

function safeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function ensureDb(req, res, next) {
  if (!process.env.DATABASE_URL) {
    return res.status(503).json({ error: "Pangkalan data PostgreSQL (DATABASE_URL) belum dikonfigurasi." });
  }
  next();
}

let r2SettingsLoaded = false;
async function loadR2SettingsFromDb(force = false) {
  if (r2SettingsLoaded && !force) return;
  if (!process.env.DATABASE_URL) return;
  try {
    const r = await pool.query(`SELECT value FROM system_settings WHERE key = 'r2_config' LIMIT 1`);
    const val = r.rows[0]?.value;
    if (val && typeof val === "object" && val.enabled !== false) {
      r2.setDbR2Config(val);
    } else {
      r2.setDbR2Config(null);
    }
    r2SettingsLoaded = true;
  } catch (err) {
    console.warn("[R2] Gagal memuatkan konfigurasi R2 dari DB:", err.message);
  }
}

async function storeMediaPayload(dataUrl, { shopId = 0, folder = "files", prefix = "file" } = {}) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  if (dataUrl.startsWith("r2:")) return dataUrl;
  await loadR2SettingsFromDb();
  if (!r2.isConfigured()) return dataUrl;
  try {
    const uploaded = await r2.uploadDataUrl(dataUrl, { shopId, folder, prefix });
    if (uploaded && uploaded.ref) {
      return uploaded.ref;
    }
  } catch (err) {
    console.error("[R2 Fallback] Muat naik R2 gagal, simpan ke PostgreSQL supaya data selamat:", err.message);
  }
  return dataUrl;
}

async function streamStoredMedia(res, storedVal, fallbackMime = "image/jpeg", filenameBase = "dokumen") {
  if (!storedVal || typeof storedVal !== "string") {
    return res.status(404).send("Fail tidak ditemui.");
  }
  await loadR2SettingsFromDb();
  if (storedVal.startsWith("r2:")) {
    const objectKey = storedVal.slice(3);
    const obj = await r2.getObject(objectKey);
    if (!obj) return res.status(404).send("Fail tidak ditemui dalam storan awan.");
    const mime = obj.contentType || fallbackMime;
    const ext = mime === "application/pdf" ? "pdf" : mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    const safeName = String(filenameBase || "dokumen").replace(/[^a-zA-Z0-9._-]/g, "_");
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Disposition", `inline; filename="${safeName}.${ext}"`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.send(obj.buffer);
  }
  const parsed = r2.parseDataUrl(storedVal);
  if (!parsed) {
    return res.status(404).send("Format fail tidak sah.");
  }
  const safeName = String(filenameBase || "dokumen").replace(/[^a-zA-Z0-9._-]/g, "_");
  res.setHeader("Content-Type", parsed.mimeType || fallbackMime);
  res.setHeader("Content-Disposition", `inline; filename="${safeName}.${parsed.ext}"`);
  res.setHeader("Cache-Control", "private, max-age=3600");
  return res.send(parsed.buffer);
}

function getCurrentYearMonth() {
  return new Date().toISOString().slice(0, 7);
}

function resolveIsSuperAdmin(userRow) {
  if (!userRow) return false;
  if (userRow.is_super_admin) return true;
  if (isSuperAdminEmail(userRow.email)) return true;
  if (!process.env.SUPER_ADMIN_EMAIL && Number(userRow.id) === 1) return true;
  return false;
}

function formatSubscription(shopRow, includeAiUsage = false) {
  const plan = shopRow.plan || "free";
  const trialEndsAt = shopRow.trial_ends_at ? new Date(shopRow.trial_ends_at).toISOString() : null;
  const nowMs = Date.now();
  const endsMs = trialEndsAt ? new Date(trialEndsAt).getTime() : nowMs;
  const unlimitedPlans = ["free", "pro", "plus"];
  const daysLeft = unlimitedPlans.includes(plan) ? null : Math.max(0, Math.ceil((endsMs - nowMs) / 86400000));
  const isExpired = plan === "suspended" || (plan === "trial" && trialEndsAt && endsMs < nowMs);
  const requestedPlan = shopRow.requested_plan || null;
  const upgradeRequestedAt = shopRow.upgrade_requested_at ? new Date(shopRow.upgrade_requested_at).toISOString() : null;
  if (!includeAiUsage) {
    return { plan, trialEndsAt, daysLeft, isExpired, requestedPlan, upgradeRequestedAt };
  }
  const ym = getCurrentYearMonth();
  const aiScanUsed = shopRow.ai_scan_month === ym ? Number(shopRow.ai_scan_count || 0) : 0;
  const aiScanLimit = Number(shopRow.ai_scan_limit ?? DEFAULT_AI_SCAN_LIMIT);
  return { plan, trialEndsAt, daysLeft, isExpired, requestedPlan, upgradeRequestedAt, aiScanUsed, aiScanLimit };
}

const SHOP_SUB_CACHE_TTL_MS = 8000;
const shopSubCache = new Map();

function invalidateShopSubCache(shopId) {
  if (shopId) shopSubCache.delete(Number(shopId));
}

async function requireActiveSubscription(req, res, next) {
  if (req.session?.isSuperAdmin) return next();
  try {
    const shopId = Number(req.session.shopId);
    const now = Date.now();
    let shop = null;
    const cached = shopSubCache.get(shopId);
    if (cached && cached.expiresAt > now) {
      shop = cached.row;
    } else {
      const r = await pool.query(
        `SELECT plan, trial_ends_at, requested_plan, upgrade_requested_at, ai_scan_count, ai_scan_limit, ai_scan_month
         FROM shops WHERE id = $1`,
        [shopId]
      );
      shop = r.rows[0] || null;
      if (shop) {
        shopSubCache.set(shopId, { row: shop, expiresAt: now + SHOP_SUB_CACHE_TTL_MS });
      }
    }
    if (!shop) return res.status(404).json({ error: "Kedai tidak ditemui." });
    const sub = formatSubscription(shop);
    if (sub.isExpired) {
      return res.status(402).json({
        error:
          sub.plan === "suspended"
            ? "Akaun kedai anda sedang digantung. Sila hubungi admin KiraKedai."
            : "Tempoh trial kedai anda telah tamat. Sila pilih pelan untuk teruskan.",
        subscriptionExpired: true,
        subscription: sub
      });
    }
    req.shopSubscription = sub;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menyemak status langganan kedai." });
  }
}

function requirePlan(allowedPlans) {
  return (req, res, next) => {
    if (req.session?.isSuperAdmin) return next();
    const currentPlan = req.shopSubscription?.plan || "free";
    if (!allowedPlans.includes(currentPlan)) {
      return res.status(403).json({
        error: allowedPlans.includes("plus") && !allowedPlans.includes("pro")
          ? "Fungsi ini hanya untuk pelan Level 3 (KiraKedai Plus+). Sila naik taraf pelan anda."
          : "Fungsi ini memerlukan pelan Level 2 (SME) atau Level 3 (KiraKedai Plus+).",
        upgradeRequired: true,
        requiredPlans: allowedPlans,
        currentPlan
      });
    }
    next();
  };
}

// --- MOD PENYELENGGARAAN (MAINTENANCE MODE) ---
const DEFAULT_MAINT_MSG = "Sistem KiraKedai sedang diselenggara buat sementara waktu. Kami akan kembali sebentar lagi.";
let maintCache = { enabled: false, message: DEFAULT_MAINT_MSG, updatedAt: null, loadedAt: 0 };

async function getMaintenanceState(force = false) {
  if (!process.env.DATABASE_URL) return maintCache;
  if (!force && Date.now() - maintCache.loadedAt < 30000) return maintCache;
  try {
    const r = await pool.query(`SELECT value, updated_at FROM system_settings WHERE key = 'maintenance'`);
    const row = r.rows[0];
    if (row && row.value) {
      maintCache = {
        enabled: Boolean(row.value.enabled),
        message: row.value.message || DEFAULT_MAINT_MSG,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
        loadedAt: Date.now()
      };
    } else {
      maintCache.loadedAt = Date.now();
    }
  } catch {
    // Abaikan jika jadual belum wujud semasa startup
  }
  return maintCache;
}

const DEFAULT_SALES_CONFIG = {
  whatsappNumber: (process.env.SALES_WHATSAPP || "60177275653").trim(),
  smeMonthly: 30,
  smeYearly: 300,
  plusMonthly: 69,
  plusYearly: 590,
  promoNote: "Langgan pelan Tahunan dan dapatkan bantuan setup profil/logo kedai serta migrasi rekod invois lama secara percuma."
};
let salesConfigCache = { ...DEFAULT_SALES_CONFIG, loadedAt: 0 };

async function getSalesConfig(force = false) {
  if (!process.env.DATABASE_URL) return salesConfigCache;
  if (!force && Date.now() - salesConfigCache.loadedAt < 30000) return salesConfigCache;
  try {
    const r = await pool.query(`SELECT value FROM system_settings WHERE key = 'sales_config' LIMIT 1`);
    const val = r.rows[0]?.value;
    if (val && typeof val === "object") {
      salesConfigCache = {
        whatsappNumber: String(val.whatsappNumber || DEFAULT_SALES_CONFIG.whatsappNumber).trim(),
        smeMonthly: Number(val.smeMonthly) > 0 ? Number(val.smeMonthly) : DEFAULT_SALES_CONFIG.smeMonthly,
        smeYearly: Number(val.smeYearly) > 0 ? Number(val.smeYearly) : DEFAULT_SALES_CONFIG.smeYearly,
        plusMonthly: Number(val.plusMonthly) > 0 ? Number(val.plusMonthly) : DEFAULT_SALES_CONFIG.plusMonthly,
        plusYearly: Number(val.plusYearly) > 0 ? Number(val.plusYearly) : DEFAULT_SALES_CONFIG.plusYearly,
        promoNote: typeof val.promoNote === "string" && val.promoNote.trim()
          ? val.promoNote.trim()
          : DEFAULT_SALES_CONFIG.promoNote,
        loadedAt: Date.now()
      };
    } else {
      salesConfigCache.loadedAt = Date.now();
    }
  } catch {
    // Abaikan jika jadual belum wujud semasa startup
  }
  return salesConfigCache;
}

app.get("/api/system/status", async (req, res) => {
  const [maint, sales] = await Promise.all([getMaintenanceState(), getSalesConfig()]);
  res.json({
    maintenance: {
      enabled: maint.enabled,
      message: maint.message,
      updatedAt: maint.updatedAt
    },
    salesConfig: {
      whatsappNumber: sales.whatsappNumber,
      smeMonthly: sales.smeMonthly,
      smeYearly: sales.smeYearly,
      plusMonthly: sales.plusMonthly,
      plusYearly: sales.plusYearly,
      promoNote: sales.promoNote
    }
  });
});

app.use("/api", async (req, res, next) => {
  if (req.path.startsWith("/admin") || req.path === "/system/status" || req.path === "/auth/logout") {
    return next();
  }
  const maint = await getMaintenanceState();
  if (maint.enabled) {
    return res.status(503).json({
      error: maint.message,
      maintenance: true,
      message: maint.message
    });
  }
  next();
});

// --- AUTH ROUTES ---
app.post("/api/auth/register-shop", ensureDb, async (req, res) => {
  const { shopName, name, email, password, businessType } = req.body || {};
  if (!name || !email || !password || password.length < 6) {
    return res.status(400).json({ error: "Nama, emel dan kata laluan (min 6 aksara) diperlukan." });
  }
  const finalShopName = typeof shopName === "string" && shopName.trim() ? shopName.trim().slice(0, 120) : "Akaun Peribadi";
  const cleanBizType = ["computer", "takoyaki", "custom"].includes(businessType) ? businessType : "custom";

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cleanEmail = email.trim().toLowerCase();
    const existing = await client.query("SELECT id FROM users WHERE email = $1", [cleanEmail]);
    if (existing.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Emel ini sudah berdaftar." });
    }

    const shopRes = await client.query(
      `INSERT INTO shops (name, business_type, menu_items, plan, trial_ends_at, ai_scan_limit)
       VALUES ($1, $2, '[]'::jsonb, 'free', NOW() + INTERVAL '14 days', $3)
       RETURNING id, name, business_type, menu_items, plan, requested_plan, upgrade_requested_at, trial_ends_at, ai_scan_count, ai_scan_limit, ai_scan_month`,
      [finalShopName, cleanBizType, DEFAULT_AI_SCAN_LIMIT]
    );
    const shop = shopRes.rows[0];
    const hash = await bcrypt.hash(password, 12);

    const userRes = await client.query(
      `INSERT INTO users (shop_id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'owner')
       RETURNING id, shop_id, name, email, role, is_super_admin`,
      [shop.id, name.trim(), cleanEmail, hash]
    );
    const user = userRes.rows[0];
    const isSuperAdmin = resolveIsSuperAdmin(user);

    await writeAuditLog(client, {
      shopId: shop.id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: "REGISTER_SHOP",
      entityType: "shops",
      entityId: shop.id,
      details: { shopName: shop.name }
    });

    await client.query("COMMIT");
    setSessionCookie(res, {
      userId: user.id,
      shopId: shop.id,
      role: user.role,
      email: user.email,
      name: user.name,
      isSuperAdmin
    });
    res.status(201).json({
      user: {
        id: user.id,
        shopId: shop.id,
        shopName: shop.name,
        businessType: shop.business_type,
        menuItems: Array.isArray(shop.menu_items) ? shop.menu_items : [],
        name: user.name,
        email: user.email,
        role: user.role,
        isSuperAdmin,
        subscription: formatSubscription(shop)
      }
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Ralat pelayan semasa mendaftar kedai." });
  } finally {
    client.release();
  }
});

app.post("/api/auth/login", ensureDb, async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: "Emel dan kata laluan diperlukan." });
  }
  try {
    const cleanEmail = email.trim().toLowerCase();
    const result = await pool.query(
      `SELECT u.id, u.shop_id, u.name, u.email, u.password_hash, u.role, u.is_super_admin,
              s.name AS shop_name, s.business_type, s.menu_items,
              s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms, s.bank_details, s.bank_details,
              s.plan, s.trial_ends_at, s.ai_scan_count, s.ai_scan_limit, s.ai_scan_month
       FROM users u
       JOIN shops s ON s.id = u.shop_id
       WHERE u.email = $1`,
      [cleanEmail]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Emel atau kata laluan salah." });
    }
    const isSuperAdmin = resolveIsSuperAdmin(user);

    await writeAuditLog(pool, {
      shopId: user.shop_id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: "LOGIN",
      entityType: "users",
      entityId: user.id,
      details: {}
    });

    setSessionCookie(res, {
      userId: user.id,
      shopId: user.shop_id,
      role: user.role,
      email: user.email,
      name: user.name,
      isSuperAdmin
    });
    res.json({
      user: {
        id: user.id,
        shopId: user.shop_id,
        shopName: user.shop_name,
        businessType: user.business_type || "custom",
        menuItems: Array.isArray(user.menu_items) ? user.menu_items : [],
        logoData: user.logo_data || "",
        shopAddress: user.shop_address || "",
        shopPhone: user.shop_phone || "",
        shopEmail: user.shop_email || "",
        jobsheetTerms: user.jobsheet_terms || "",
      bankDetails: user.bank_details || "",
        bankDetails: user.bank_details || "",
        name: user.name,
        email: user.email,
        role: user.role,
        isSuperAdmin,
        subscription: formatSubscription(user)
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Ralat pelayan semasa log masuk." });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    const sess = getSessionFromRequest(req);
    if (sess && process.env.DATABASE_URL) {
      await writeAuditLog(pool, {
        shopId: sess.shopId,
        userId: sess.userId,
        userEmail: sess.email || "",
        userRole: sess.role || "staff",
        action: "LOGOUT",
        entityType: "users",
        entityId: sess.userId,
        details: {}
      });
    }
  } catch (err) {
    console.warn("[Audit] Gagal rekod LOGOUT:", err.message);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get("/api/auth/config", (req, res) => {
  res.json({
    googleClientId: (process.env.GOOGLE_CLIENT_ID || "").trim()
  });
});

app.post("/api/auth/google", ensureDb, async (req, res) => {
  const { credential, shopName, businessType } = req.body || {};
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  if (!clientId) {
    return res.status(503).json({ error: "Log masuk Google belum dikonfigurasi (GOOGLE_CLIENT_ID)." });
  }
  if (!credential || typeof credential !== "string") {
    return res.status(400).json({ error: "Token Google tidak sah." });
  }
  try {
    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!verifyRes.ok) {
      return res.status(401).json({ error: "Pengesahan akaun Google gagal." });
    }
    const info = await verifyRes.json();
    if (info.aud !== clientId || String(info.email_verified) !== "true" || !info.email) {
      return res.status(401).json({ error: "Akaun Google tidak sepadan atau belum disahkan." });
    }

    const cleanEmail = String(info.email).trim().toLowerCase();
    const googleSub = String(info.sub || "").trim();
    const displayName = String(info.name || cleanEmail.split("@")[0] || "Pengguna").trim().slice(0, 120);

    let result = await pool.query(
      `SELECT u.id, u.shop_id, u.name, u.email, u.role, u.is_super_admin, u.google_id,
              s.name AS shop_name, s.business_type, s.menu_items,
              s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms, s.bank_details,
              s.plan, s.trial_ends_at, s.ai_scan_count, s.ai_scan_limit, s.ai_scan_month
       FROM users u
       JOIN shops s ON s.id = u.shop_id
       WHERE u.google_id = $1 OR u.email = $2
       LIMIT 1`,
      [googleSub, cleanEmail]
    );

    let user = result.rows[0];
    if (!user) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const cleanShop = String(shopName || "").trim().slice(0, 120) || `${displayName} (Peribadi)`;
        const validBiz = ["custom", "takoyaki", "computer"].includes(businessType) ? businessType : "custom";
        const shopIns = await client.query(
          `INSERT INTO shops (name, business_type, menu_items, plan)
           VALUES ($1, $2, '[]'::jsonb, 'free')
           RETURNING id`,
          [cleanShop, validBiz]
        );
        const newShopId = shopIns.rows[0].id;
        const dummyHash = await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10);
        const userIns = await client.query(
          `INSERT INTO users (shop_id, name, email, password_hash, role, google_id)
           VALUES ($1, $2, $3, $4, 'owner', $5)
           RETURNING id`,
          [newShopId, displayName, cleanEmail, dummyHash, googleSub || null]
        );
        await writeAuditLog(client, {
          shopId: newShopId,
          userId: userIns.rows[0].id,
          userEmail: cleanEmail,
          userRole: "owner",
          action: "GOOGLE_REGISTER",
          entityType: "users",
          entityId: userIns.rows[0].id,
          details: { email: cleanEmail }
        });
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
      result = await pool.query(
        `SELECT u.id, u.shop_id, u.name, u.email, u.role, u.is_super_admin, u.google_id,
                s.name AS shop_name, s.business_type, s.menu_items,
                s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms, s.bank_details,
                s.plan, s.trial_ends_at, s.ai_scan_count, s.ai_scan_limit, s.ai_scan_month
         FROM users u
         JOIN shops s ON s.id = u.shop_id
         WHERE u.email = $1
         LIMIT 1`,
        [cleanEmail]
      );
      user = result.rows[0];
    } else if (googleSub && !user.google_id) {
      await pool.query(`UPDATE users SET google_id = $1 WHERE id = $2`, [googleSub, user.id]);
    }

    const isSuperAdmin = resolveIsSuperAdmin(user);
    await writeAuditLog(pool, {
      shopId: user.shop_id,
      userId: user.id,
      userEmail: user.email,
      userRole: user.role,
      action: "GOOGLE_LOGIN",
      entityType: "users",
      entityId: user.id,
      details: {}
    });

    setSessionCookie(res, {
      userId: user.id,
      shopId: user.shop_id,
      role: user.role,
      email: user.email,
      name: user.name,
      isSuperAdmin
    });

    res.json({
      user: {
        id: user.id,
        shopId: user.shop_id,
        shopName: user.shop_name,
        businessType: user.business_type || "custom",
        menuItems: Array.isArray(user.menu_items) ? user.menu_items : [],
        logoData: user.logo_data || "",
        shopAddress: user.shop_address || "",
        shopPhone: user.shop_phone || "",
        shopEmail: user.shop_email || "",
        jobsheetTerms: user.jobsheet_terms || "",
        bankDetails: user.bank_details || "",
        name: user.name,
        email: user.email,
        role: user.role,
        isSuperAdmin,
        subscription: formatSubscription(user)
      }
    });
  } catch (err) {
    console.error("Google auth error:", err);
    res.status(500).json({ error: "Ralat pelayan semasa log masuk Google." });
  }
});

app.get("/api/auth/me", ensureDb, requireAuth, async (req, res) => {
  const result = await pool.query(
    `SELECT u.id, u.shop_id, u.name, u.email, u.role, u.is_super_admin,
            s.name AS shop_name, s.business_type, s.menu_items,
            s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms, s.bank_details,
            s.plan, s.trial_ends_at, s.ai_scan_count, s.ai_scan_limit, s.ai_scan_month
     FROM users u
     JOIN shops s ON s.id = u.shop_id
     WHERE u.id = $1 AND u.shop_id = $2`,
    [req.session.userId, req.session.shopId]
  );
  const user = result.rows[0];
  if (!user) return res.status(401).json({ error: "Pengguna tidak ditemui." });
  const isSuperAdmin = resolveIsSuperAdmin(user);
  if (Boolean(req.session.isSuperAdmin) !== isSuperAdmin) {
    setSessionCookie(res, {
      userId: user.id,
      shopId: user.shop_id,
      role: user.role,
      email: user.email,
      name: user.name,
      isSuperAdmin
    });
  }
  res.json({
    user: {
      id: user.id,
      shopId: user.shop_id,
      shopName: user.shop_name,
      businessType: user.business_type || "custom",
      menuItems: Array.isArray(user.menu_items) ? user.menu_items : [],
      logoData: user.logo_data || "",
      shopAddress: user.shop_address || "",
      shopPhone: user.shop_phone || "",
      shopEmail: user.shop_email || "",
      jobsheetTerms: user.jobsheet_terms || "",
      bankDetails: user.bank_details || "",
      name: user.name,
      email: user.email,
      role: user.role,
      isSuperAdmin,
      subscription: formatSubscription(user)
    }
  });
});

// --- SHOP SETTINGS & MENU ROUTES (DISIMPAN DALAM POSTGRESQL IKUT SHOP_ID) ---
app.get("/api/shop/settings", ensureDb, requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, business_type, menu_items, logo_data, shop_address, shop_phone, shop_email, jobsheet_terms, bank_details
       FROM shops WHERE id = $1`,
      [req.session.shopId]
    );
    const shop = result.rows[0];
    if (!shop) return res.status(404).json({ error: "Kedai tidak ditemui." });
    res.json({
      shop: {
        id: shop.id,
        shopName: shop.name,
        businessType: shop.business_type || "custom",
        menuItems: Array.isArray(shop.menu_items) ? shop.menu_items : [],
        logoData: shop.logo_data || "",
        shopAddress: shop.shop_address || "",
        shopPhone: shop.shop_phone || "",
        shopEmail: shop.shop_email || "",
        jobsheetTerms: shop.jobsheet_terms || "",
        bankDetails: shop.bank_details || "",
        bankDetails: shop.bank_details || ""
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan tetapan kedai." });
  }
});

app.put("/api/shop/settings", ensureDb, requireAuth, async (req, res) => {
  const { shopName, businessType, menuItems, logoData, shopAddress, shopPhone, shopEmail, jobsheetTerms, bankDetails } = req.body || {};
  const cleanBizType = ["computer", "takoyaki", "custom"].includes(businessType) ? businessType : null;
  const cleanName = typeof shopName === "string" && shopName.trim() ? shopName.trim().slice(0, 120) : null;
  const cleanLogo =
    typeof logoData === "string"
      ? logoData === "" || logoData.startsWith("data:image/")
        ? logoData.slice(0, 1500000)
        : null
      : null;
  const cleanAddress = typeof shopAddress === "string" ? shopAddress.trim().slice(0, 500) : null;
  const cleanPhone = typeof shopPhone === "string" ? shopPhone.trim().slice(0, 80) : null;
  const cleanEmail = typeof shopEmail === "string" ? shopEmail.trim().slice(0, 190) : null;
  const cleanTerms = typeof jobsheetTerms === "string" ? jobsheetTerms.trim().slice(0, 6000) : null;
  const cleanBank = typeof bankDetails === "string" ? bankDetails.trim().slice(0, 500) : null;

  let cleanMenu = null;
  if (Array.isArray(menuItems)) {
    cleanMenu = menuItems
      .map((item) => ({
        name: String(item?.name || "").trim().slice(0, 120),
        price: Number(item?.price)
      }))
      .filter((item) => item.name && !isNaN(item.price) && item.price > 0);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `UPDATE shops
       SET name = COALESCE($1, name),
           business_type = COALESCE($2, business_type),
           menu_items = COALESCE($3::jsonb, menu_items),
           logo_data = COALESCE($4, logo_data),
           shop_address = COALESCE($5, shop_address),
           shop_phone = COALESCE($6, shop_phone),
           shop_email = COALESCE($7, shop_email),
           jobsheet_terms = COALESCE($8, jobsheet_terms),
           bank_details = COALESCE($9, bank_details)
       WHERE id = $10
       RETURNING id, name, business_type, menu_items, logo_data, shop_address, shop_phone, shop_email, jobsheet_terms, bank_details`,
      [
        cleanName,
        cleanBizType,
        cleanMenu ? JSON.stringify(cleanMenu) : null,
        cleanLogo,
        cleanAddress,
        cleanPhone,
        cleanEmail,
        cleanTerms,
        cleanBank,
        req.session.shopId
      ]
    );
    const shop = result.rows[0];
    if (!shop) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Kedai tidak ditemui." });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_SHOP_SETTINGS",
      entityType: "shops",
      entityId: shop.id,
      details: {
        shopName: shop.name,
        businessType: shop.business_type,
        menuCount: Array.isArray(shop.menu_items) ? shop.menu_items.length : 0,
        hasLogo: Boolean(shop.logo_data)
      }
    });

    await client.query("COMMIT");
    res.json({
      shop: {
        id: shop.id,
        shopName: shop.name,
        businessType: shop.business_type || "custom",
        menuItems: Array.isArray(shop.menu_items) ? shop.menu_items : [],
        logoData: shop.logo_data || "",
        shopAddress: shop.shop_address || "",
        shopPhone: shop.shop_phone || "",
        shopEmail: shop.shop_email || "",
        jobsheetTerms: shop.jobsheet_terms || "",
        bankDetails: shop.bank_details || "",
        bankDetails: shop.bank_details || ""
      }
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan tetapan kedai." });
  } finally {
    client.release();
  }
});

// Owner (Level 2 / Level 3) boleh tambah akaun Staff untuk kedainya sendiri (shop_id dari sesi)
app.post("/api/auth/add-staff", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["pro", "plus"]), async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password || password.length < 6) {
    return res.status(400).json({ error: "Nama, emel dan kata laluan (min 6 aksara) diperlukan." });
  }
  try {
    const cleanEmail = email.trim().toLowerCase();
    const existing = await pool.query("SELECT id FROM users WHERE email = $1", [cleanEmail]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: "Emel ini sudah digunakan." });
    }
    const hash = await bcrypt.hash(password, 12);
    const created = await pool.query(
      `INSERT INTO users (shop_id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'staff')
       RETURNING id, shop_id, name, email, role`,
      [req.session.shopId, name.trim(), cleanEmail, hash]
    );
    const staff = created.rows[0];

    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_STAFF",
      entityType: "users",
      entityId: staff.id,
      details: { staffEmail: staff.email, staffName: staff.name }
    });

    res.status(201).json({ staff });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menambah akaun staff." });
  }
});

// Senarai akaun pengguna (Owner & Staff) kedai ini — untuk Owner Level 2 / Level 3 sahaja
app.get("/api/auth/staff", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["pro", "plus"]), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, email, role, created_at
       FROM users
       WHERE shop_id = $1
       ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, created_at ASC`,
      [req.session.shopId]
    );
    res.json({ users: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan senarai akaun staff." });
  }
});

// --- SALES ROUTES (FUNGSI 1: REKOD JUALAN) ---
// Semua query ditapis dengan req.session.shopId sahaja (tidak terima shop_id dari pelayar).
app.get("/api/sales", ensureDb, requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT s.id, s.shop_id, s.user_id, s.customer_name, s.payment_method, s.amount, s.notes,
              to_char(s.sale_date, 'YYYY-MM-DD') AS date, s.created_at, s.updated_at,
              u.name AS recorded_by_name, u.role AS recorded_by_role
       FROM sales s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.shop_id = $1 AND s.deleted_at IS NULL
       ORDER BY s.created_at DESC`,
      [req.session.shopId]
    );
    res.json({ sales: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan rekod jualan." });
  }
});

app.post("/api/sales", ensureDb, requireAuth, requireActiveSubscription, async (req, res) => {
  const { customerName, paymentMethod, amount, notes, saleDate, inventoryDeductions } = req.body || {};
  const numAmount = Number(amount);
  if (isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "Jumlah jualan mesti lebih daripada RM 0." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE))
       RETURNING id, shop_id, user_id, customer_name, payment_method, amount, notes,
                 to_char(sale_date, 'YYYY-MM-DD') AS date, created_at, updated_at`,
      [
        req.session.shopId,
        req.session.userId,
        (customerName || "Pelanggan Walk-in").trim(),
        (paymentMethod || "Tunai").trim(),
        numAmount.toFixed(2),
        (notes || "").trim(),
        saleDate || null
      ]
    );
    const sale = result.rows[0];

    const deductedItems = [];
    if (Array.isArray(inventoryDeductions) && inventoryDeductions.length > 0) {
      for (const d of inventoryDeductions) {
        const invId = Number(d?.inventoryId);
        const qty = parseInt(d?.qty, 10) || 0;
        if (invId > 0 && qty > 0) {
          const upd = await client.query(
            `UPDATE inventory_items
             SET stock_qty = GREATEST(0, stock_qty - $1), updated_at = NOW()
             WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL
             RETURNING id, sku, name, stock_qty`,
            [qty, invId, req.session.shopId]
          );
          if (upd.rows[0]) {
            deductedItems.push({ ...upd.rows[0], deducted: qty });
          }
        }
      }
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_SALE",
      entityType: "sales",
      entityId: sale.id,
      details: {
        amount: sale.amount,
        customer_name: sale.customer_name,
        payment_method: sale.payment_method,
        deducted_stock: deductedItems.length ? deductedItems : undefined
      }
    });

    await client.query("COMMIT");
    res.status(201).json({ sale, deductedItems });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal merekod jualan." });
  } finally {
    client.release();
  }
});

// Rekod pukal 5 pecahan jualan manual (Cash, DuitNow QR, GrabFood, Foodpanda, Transfer/Kad)
app.post("/api/sales/bulk", ensureDb, requireAuth, requireActiveSubscription, async (req, res) => {
  const { saleDate, notes, entries } = req.body || {};
  if (!Array.isArray(entries) || entries.length === 0) {
    return res.status(400).json({ error: "Sila masukkan sekurang-kurangnya satu jumlah pecahan jualan." });
  }

  const cleanEntries = entries
    .map((item) => ({
      paymentMethod: String(item?.paymentMethod || "").trim().slice(0, 60),
      amount: Number(item?.amount)
    }))
    .filter((item) => item.paymentMethod && !isNaN(item.amount) && item.amount > 0);

  if (cleanEntries.length === 0) {
    return res.status(400).json({ error: "Jumlah pecahan jualan mesti lebih daripada RM 0." });
  }

  const cleanNotes = (notes || "Pecahan Jualan Manual").trim();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const createdSales = [];
    for (const entry of cleanEntries) {
      const result = await client.query(
        `INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE))
         RETURNING id, shop_id, user_id, customer_name, payment_method, amount, notes,
                   to_char(sale_date, 'YYYY-MM-DD') AS date, created_at, updated_at`,
        [
          req.session.shopId,
          req.session.userId,
          `Jualan Manual (${entry.paymentMethod})`,
          entry.paymentMethod,
          entry.amount.toFixed(2),
          cleanNotes,
          saleDate || null
        ]
      );
      createdSales.push(result.rows[0]);
    }

    const totalBatch = cleanEntries.reduce((sum, e) => sum + e.amount, 0);
    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_BULK_SALES",
      entityType: "sales",
      entityId: createdSales[0]?.id || null,
      details: {
        saleDate: saleDate || null,
        count: createdSales.length,
        totalAmount: totalBatch.toFixed(2),
        channels: cleanEntries.map((e) => ({ paymentMethod: e.paymentMethod, amount: e.amount.toFixed(2) }))
      }
    });

    await client.query("COMMIT");
    res.status(201).json({ sales: createdSales, totalAmount: Number(totalBatch.toFixed(2)) });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan pecahan jualan manual." });
  } finally {
    client.release();
  }
});

app.put("/api/sales/:id", ensureDb, requireAuth, async (req, res) => {
  const saleId = Number(req.params.id);
  const { customerName, paymentMethod, amount, notes, saleDate } = req.body || {};
  const numAmount = Number(amount);
  if (!saleId || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "ID atau jumlah jualan tidak sah." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const prevRes = await client.query(
      `SELECT id, customer_name, payment_method, amount, notes, to_char(sale_date, 'YYYY-MM-DD') AS date
       FROM sales
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [saleId, req.session.shopId]
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod jualan tidak ditemui untuk kedai ini." });
    }

    const result = await client.query(
      `UPDATE sales
       SET customer_name = $1,
           payment_method = $2,
           amount = $3,
           notes = $4,
           sale_date = COALESCE($5::date, sale_date),
           updated_at = NOW()
       WHERE id = $6 AND shop_id = $7 AND deleted_at IS NULL
       RETURNING id, shop_id, user_id, customer_name, payment_method, amount, notes,
                 to_char(sale_date, 'YYYY-MM-DD') AS date, created_at, updated_at`,
      [
        (customerName || "Pelanggan Walk-in").trim(),
        (paymentMethod || "Tunai").trim(),
        numAmount.toFixed(2),
        (notes || "").trim(),
        saleDate || null,
        saleId,
        req.session.shopId
      ]
    );

    const sale = result.rows[0];
    const changes = [];
    if (Number(prev.amount).toFixed(2) !== Number(sale.amount).toFixed(2)) {
      changes.push({ field: "Jumlah", from: `RM ${Number(prev.amount).toFixed(2)}`, to: `RM ${Number(sale.amount).toFixed(2)}` });
    }
    if ((prev.payment_method || "") !== (sale.payment_method || "")) {
      changes.push({ field: "Kaedah Bayaran", from: prev.payment_method || "-", to: sale.payment_method || "-" });
    }
    if ((prev.customer_name || "") !== (sale.customer_name || "")) {
      changes.push({ field: "Pelanggan", from: prev.customer_name || "-", to: sale.customer_name || "-" });
    }
    if ((prev.notes || "") !== (sale.notes || "")) {
      changes.push({ field: "Nota", from: prev.notes || "-", to: sale.notes || "-" });
    }
    if ((prev.date || "") !== (sale.date || "")) {
      changes.push({ field: "Tarikh", from: prev.date || "-", to: sale.date || "-" });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_SALE",
      entityType: "sales",
      entityId: sale.id,
      details: {
        amount: sale.amount,
        customer_name: sale.customer_name,
        payment_method: sale.payment_method,
        notes: sale.notes,
        before: {
          amount: Number(prev.amount).toFixed(2),
          customer_name: prev.customer_name,
          payment_method: prev.payment_method,
          notes: prev.notes,
          date: prev.date
        },
        after: {
          amount: Number(sale.amount).toFixed(2),
          customer_name: sale.customer_name,
          payment_method: sale.payment_method,
          notes: sale.notes,
          date: sale.date
        },
        changes
      }
    });

    await client.query("COMMIT");
    res.json({ sale });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini rekod jualan." });
  } finally {
    client.release();
  }
});

// Hanya OWNER boleh padam (semak di server melalui requireOwner) & guna SOFT DELETE
app.delete("/api/sales/:id", ensureDb, requireAuth, requireOwner, async (req, res) => {
  const saleId = Number(req.params.id);
  if (!saleId) return res.status(400).json({ error: "ID jualan tidak sah." });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `UPDATE sales
       SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL
       RETURNING id, amount, customer_name`,
      [req.session.userId, saleId, req.session.shopId]
    );
    const deleted = result.rows[0];
    if (!deleted) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod jualan tidak ditemui atau sudah dipadam." });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_SALE",
      entityType: "sales",
      entityId: deleted.id,
      details: { amount: deleted.amount, customer_name: deleted.customer_name }
    });

    await client.query("COMMIT");
    res.json({ ok: true, id: deleted.id });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal memadam rekod jualan." });
  } finally {
    client.release();
  }
});

// --- EXPENSES & RECEIPTS ROUTES (DUIT KELUAR & GAMBAR RESIT) ---
// Semua query ditapis dengan req.session.shopId sahaja.
// Akaun Staff (bukan Owner) TIDAK dibenarkan melihat, memuat turun, mencipta atau mengedit 'ambilan_peribadi'.
app.get("/api/expenses", ensureDb, requireAuth, async (req, res) => {
  try {
    const isStaff = req.session.role !== "owner";
    const result = await pool.query(
      `SELECT e.id, e.shop_id, e.user_id, e.category, e.sub_category, e.merchant,
              e.invoice_no, e.amount, to_char(e.expense_date, 'YYYY-MM-DD') AS date,
              e.payment_method, e.payment_status, e.paid_at,
              to_char(e.paid_date, 'YYYY-MM-DD') AS paid_date,
              e.paid_via, e.paid_notes,
              (e.paid_proof IS NOT NULL AND e.paid_proof <> '') AS has_paid_proof,
              e.notes, e.created_at, e.updated_at,
              u.name AS recorded_by_name, u.role AS recorded_by_role,
              EXISTS (
                SELECT 1 FROM receipts r
                WHERE r.expense_id = e.id AND r.shop_id = e.shop_id AND r.deleted_at IS NULL
              ) AS has_receipt
       FROM expenses e
       LEFT JOIN users u ON u.id = e.user_id
       WHERE e.shop_id = $1 AND e.deleted_at IS NULL
         ${isStaff ? "AND e.category <> 'ambilan_peribadi'" : ""}
       ORDER BY e.created_at DESC`,
      [req.session.shopId]
    );
    res.json({ expenses: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan rekod perbelanjaan." });
  }
});

app.get("/api/files/receipt/:id", ensureDb, requireAuth, async (req, res) => {
  const expenseId = Number(req.params.id);
  if (!expenseId) return res.status(400).send("ID perbelanjaan tidak sah.");
  try {
    const isStaff = req.session.role !== "owner";
    const result = await pool.query(
      `SELECT r.id, r.image_data, r.mime_type
       FROM receipts r
       JOIN expenses e ON e.id = r.expense_id AND e.shop_id = r.shop_id AND e.deleted_at IS NULL
       WHERE r.expense_id = $1 AND r.shop_id = $2 AND r.deleted_at IS NULL
         ${isStaff ? "AND e.category <> 'ambilan_peribadi'" : ""}
       ORDER BY r.id DESC LIMIT 1`,
      [expenseId, req.session.shopId]
    );
    const receipt = result.rows[0];
    if (!receipt || !receipt.image_data) return res.status(404).send("Gambar resit tidak ditemui.");
    return await streamStoredMedia(res, receipt.image_data, receipt.mime_type || "image/jpeg", `resit-${expenseId}`);
  } catch (err) {
    console.error(err);
    return res.status(500).send("Gagal memuatkan fail resit.");
  }
});

app.get("/api/expenses/:id/receipt", ensureDb, requireAuth, async (req, res) => {
  const expenseId = Number(req.params.id);
  if (!expenseId) return res.status(400).json({ error: "ID perbelanjaan tidak sah." });
  try {
    const isStaff = req.session.role !== "owner";
    const result = await pool.query(
      `SELECT r.id, r.image_data, r.mime_type
       FROM receipts r
       JOIN expenses e ON e.id = r.expense_id AND e.shop_id = r.shop_id AND e.deleted_at IS NULL
       WHERE r.expense_id = $1 AND r.shop_id = $2 AND r.deleted_at IS NULL
         ${isStaff ? "AND e.category <> 'ambilan_peribadi'" : ""}
       ORDER BY r.id DESC LIMIT 1`,
      [expenseId, req.session.shopId]
    );
    const receipt = result.rows[0];
    if (!receipt) return res.status(404).json({ error: "Gambar resit tidak ditemui." });
    if (String(receipt.image_data || "").startsWith("r2:")) {
      const isPdf = receipt.mime_type === "application/pdf" || receipt.image_data.toLowerCase().endsWith(".pdf");
      return res.json({
        receipt: {
          id: receipt.id,
          mime_type: receipt.mime_type,
          image_data: `/api/files/receipt/${expenseId}?type=${isPdf ? "pdf" : "img"}&r=${receipt.id}`
        }
      });
    }
    res.json({ receipt });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memuatkan gambar resit." });
  }
});

app.get("/api/files/expense-paid-proof/:id", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const expenseId = Number(req.params.id);
  if (!expenseId) return res.status(400).send("ID perbelanjaan tidak sah.");
  try {
    const isStaff = req.session.role !== "owner";
    const result = await pool.query(
      `SELECT id, paid_proof
       FROM expenses
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL
         ${isStaff ? "AND category <> 'ambilan_peribadi'" : ""}
       LIMIT 1`,
      [expenseId, req.session.shopId]
    );
    const row = result.rows[0];
    if (!row || !row.paid_proof) return res.status(404).send("Slip bayaran supplier tidak ditemui.");
    return await streamStoredMedia(res, row.paid_proof, "image/jpeg", `slip-supplier-${expenseId}`);
  } catch (err) {
    console.error(err);
    return res.status(500).send("Gagal memuatkan slip bayaran supplier.");
  }
});

app.get("/api/expenses/:id/paid-proof", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const expenseId = Number(req.params.id);
  if (!expenseId) return res.status(400).json({ error: "ID perbelanjaan tidak sah." });
  try {
    const isStaff = req.session.role !== "owner";
    const result = await pool.query(
      `SELECT id, paid_proof
       FROM expenses
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL
         ${isStaff ? "AND category <> 'ambilan_peribadi'" : ""}
       LIMIT 1`,
      [expenseId, req.session.shopId]
    );
    const row = result.rows[0];
    if (!row || !row.paid_proof) return res.status(404).json({ error: "Slip bayaran supplier tidak ditemui." });
    if (String(row.paid_proof).startsWith("r2:")) {
      const isPdf = row.paid_proof.toLowerCase().endsWith(".pdf");
      return res.json({
        proofImage: `/api/files/expense-paid-proof/${expenseId}?type=${isPdf ? "pdf" : "img"}`
      });
    }
    res.json({ proofImage: row.paid_proof });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memuatkan slip bayaran supplier." });
  }
});

app.post("/api/expenses", ensureDb, requireAuth, requireActiveSubscription, async (req, res) => {
  const { category, subCategory, merchant, invoiceNo, amount, expenseDate, paymentMethod, notes, imageData } = req.body || {};
  const isStaff = req.session.role !== "owner";
  if (isStaff && category === "ambilan_peribadi") {
    return res.status(403).json({ error: "Akaun staff tidak dibenarkan merekod Ambilan Peribadi." });
  }
  const validCat = !isStaff && category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
  const numAmount = Number(amount);
  if (!merchant || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "Nama supplier/kedai dan jumlah RM yang sah diperlukan." });
  }

  let cleanPayMethod = String(paymentMethod || "Tunai Kedai").trim().slice(0, 60) || "Tunai Kedai";
  if (validCat === "ambilan_peribadi" && cleanPayMethod === "Hutang Supplier") {
    cleanPayMethod = "Tunai Kedai";
  }
  if (cleanPayMethod === "Hutang Supplier" && !req.session?.isSuperAdmin && req.shopSubscription?.plan !== "plus") {
    return res.status(403).json({
      error: "Fungsi Sumber Duit 'Hutang Supplier' hanya untuk pelan Level 3 (KiraKedai Plus+). Sila naik taraf pelan anda.",
      upgradeRequired: true,
      requiredPlans: ["plus"],
      currentPlan: req.shopSubscription?.plan || "free"
    });
  }
  const payStatus = validCat === "belian_kedai" && cleanPayMethod === "Hutang Supplier" ? "unpaid" : "paid";

  let preparedReceiptRef = null;
  let preparedReceiptMime = "image/jpeg";
  if (
    imageData &&
    typeof imageData === "string" &&
    (imageData.startsWith("data:image/") || imageData.startsWith("data:application/pdf"))
  ) {
    const mimeMatch = imageData.match(/^data:([a-zA-Z0-9.+/-]+);base64,/);
    preparedReceiptMime = mimeMatch ? mimeMatch[1] : "image/jpeg";
    preparedReceiptRef = await storeMediaPayload(imageData, {
      shopId: req.session.shopId,
      folder: "receipts",
      prefix: "exp"
    });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const expRes = await client.query(
      `INSERT INTO expenses (shop_id, user_id, category, sub_category, merchant, invoice_no, amount, expense_date, payment_method, payment_status, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::date, CURRENT_DATE), $9, $10, $11)
       RETURNING id, shop_id, user_id, category, sub_category, merchant, invoice_no, amount,
                 to_char(expense_date, 'YYYY-MM-DD') AS date, payment_method, payment_status,
                 paid_at, to_char(paid_date, 'YYYY-MM-DD') AS paid_date, paid_via, paid_notes,
                 notes, created_at, updated_at`,
      [
        req.session.shopId,
        req.session.userId,
        validCat,
        validCat === "belian_kedai" ? (subCategory || "stok_parts") : null,
        merchant.trim(),
        (invoiceNo || "").trim(),
        numAmount.toFixed(2),
        expenseDate || null,
        cleanPayMethod,
        payStatus,
        (notes || "").trim()
      ]
    );
    const expense = expRes.rows[0];

    let hasReceipt = false;
    if (preparedReceiptRef) {
      await client.query(
        `INSERT INTO receipts (shop_id, expense_id, user_id, image_data, mime_type)
         VALUES ($1, $2, $3, $4, $5)`,
        [req.session.shopId, expense.id, req.session.userId, preparedReceiptRef, preparedReceiptMime]
      );
      hasReceipt = true;
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_EXPENSE",
      entityType: "expenses",
      entityId: expense.id,
      details: {
        category: expense.category,
        sub_category: expense.sub_category,
        merchant: expense.merchant,
        invoice_no: expense.invoice_no,
        amount: expense.amount,
        payment_method: expense.payment_method,
        payment_status: expense.payment_status,
        has_receipt: hasReceipt
      }
    });

    await client.query("COMMIT");
    res.status(201).json({ expense: { ...expense, has_receipt: hasReceipt, has_paid_proof: false } });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan rekod perbelanjaan." });
  } finally {
    client.release();
  }
});

// Selesaikan bayaran untuk resit supplier yang direkod sebagai 'Hutang Supplier' (Plus+ sahaja)
app.post("/api/expenses/:id/pay", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const expenseId = Number(req.params.id);
  const { paidVia, paidDate, paidNotes, proofImage } = req.body || {};
  if (!expenseId) {
    return res.status(400).json({ error: "ID perbelanjaan tidak sah." });
  }
  const cleanVia = String(paidVia || "Akaun Bank Syarikat").trim().slice(0, 60) || "Akaun Bank Syarikat";
  if (cleanVia === "Hutang Supplier") {
    return res.status(400).json({ error: "Sila pilih sumber duit sebenar untuk menyelesaikan bayaran supplier." });
  }
  const cleanPaidDate = /^\d{4}-\d{2}-\d{2}$/.test(String(paidDate || "")) ? String(paidDate) : null;
  const cleanPaidNotes = String(paidNotes || "").trim().slice(0, 300);

  let storedProof = null;
  if (
    proofImage &&
    typeof proofImage === "string" &&
    (proofImage.startsWith("data:image/") || proofImage.startsWith("data:application/pdf"))
  ) {
    storedProof = await storeMediaPayload(proofImage, {
      shopId: req.session.shopId,
      folder: "supplier-payments",
      prefix: "suppay"
    });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const isStaff = req.session.role !== "owner";
    const prevRes = await client.query(
      `SELECT id, category, merchant, invoice_no, amount, payment_method, payment_status
       FROM expenses
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL
         ${isStaff ? "AND category <> 'ambilan_peribadi'" : ""}`,
      [expenseId, req.session.shopId]
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod resit supplier tidak ditemui." });
    }

    const updRes = await client.query(
      `UPDATE expenses
       SET payment_status = 'paid',
           payment_method = $1,
           paid_via = $1,
           paid_date = COALESCE($2::date, CURRENT_DATE),
           paid_at = NOW(),
           paid_notes = $3,
           paid_proof = COALESCE($4, paid_proof),
           updated_at = NOW()
       WHERE id = $5 AND shop_id = $6 AND deleted_at IS NULL
       RETURNING id, shop_id, user_id, category, sub_category, merchant, invoice_no, amount,
                 to_char(expense_date, 'YYYY-MM-DD') AS date, payment_method, payment_status,
                 paid_at, to_char(paid_date, 'YYYY-MM-DD') AS paid_date, paid_via, paid_notes,
                 (paid_proof IS NOT NULL AND paid_proof <> '') AS has_paid_proof,
                 notes, created_at, updated_at`,
      [cleanVia, cleanPaidDate, cleanPaidNotes, storedProof, expenseId, req.session.shopId]
    );
    const expense = updRes.rows[0];

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "PAY_SUPPLIER_EXPENSE",
      entityType: "expenses",
      entityId: expense.id,
      details: {
        merchant: expense.merchant,
        invoice_no: expense.invoice_no,
        amount: expense.amount,
        payment_method: cleanVia,
        paid_date: expense.paid_date,
        notes: cleanPaidNotes || undefined,
        has_paid_proof: expense.has_paid_proof
      }
    });

    await client.query("COMMIT");
    res.json({ expense });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal merekod bayaran supplier." });
  } finally {
    client.release();
  }
});

app.put("/api/expenses/:id", ensureDb, requireAuth, requireActiveSubscription, async (req, res) => {
  const expenseId = Number(req.params.id);
  const { category, subCategory, merchant, invoiceNo, amount, expenseDate, paymentMethod, notes } = req.body || {};
  const isStaff = req.session.role !== "owner";
  if (isStaff && category === "ambilan_peribadi") {
    return res.status(403).json({ error: "Akaun staff tidak dibenarkan mengedit atau menukar kategori ke Ambilan Peribadi." });
  }
  const validCat = !isStaff && category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
  const numAmount = Number(amount);
  if (!expenseId || !merchant || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "ID, nama supplier/kedai atau jumlah RM tidak sah." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const prevRes = await client.query(
      `SELECT id, category, sub_category, merchant, invoice_no, amount,
              to_char(expense_date, 'YYYY-MM-DD') AS date, payment_method, payment_status,
              paid_at, paid_date, paid_via, paid_notes, notes
       FROM expenses
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL
         ${isStaff ? "AND category <> 'ambilan_peribadi'" : ""}`,
      [expenseId, req.session.shopId]
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod perbelanjaan tidak ditemui untuk kedai ini." });
    }

    let nextPayMethod = paymentMethod
      ? String(paymentMethod).trim().slice(0, 60)
      : (prev.payment_method || "Tunai Kedai");
    if (validCat === "ambilan_peribadi" && nextPayMethod === "Hutang Supplier") {
      nextPayMethod = "Tunai Kedai";
    }
    if (nextPayMethod === "Hutang Supplier" && !req.session?.isSuperAdmin && req.shopSubscription?.plan !== "plus") {
      await client.query("ROLLBACK");
      return res.status(403).json({
        error: "Fungsi Sumber Duit 'Hutang Supplier' hanya untuk pelan Level 3 (KiraKedai Plus+). Sila naik taraf pelan anda.",
        upgradeRequired: true,
        requiredPlans: ["plus"],
        currentPlan: req.shopSubscription?.plan || "free"
      });
    }
    const nextPayStatus = validCat === "belian_kedai" && nextPayMethod === "Hutang Supplier" ? "unpaid" : "paid";
    const wasUnpaid = prev.payment_status === "unpaid" || prev.payment_method === "Hutang Supplier";
    const nextPaidAt = nextPayStatus === "unpaid" ? null : (wasUnpaid ? new Date() : prev.paid_at);
    const nextPaidDate = nextPayStatus === "unpaid"
      ? null
      : (wasUnpaid ? new Date().toISOString().slice(0, 10) : prev.paid_date);
    const nextPaidVia = nextPayStatus === "unpaid"
      ? null
      : (wasUnpaid ? nextPayMethod : prev.paid_via);

    const result = await client.query(
      `UPDATE expenses
       SET category = $1,
           sub_category = $2,
           merchant = $3,
           invoice_no = $4,
           amount = $5,
           expense_date = COALESCE($6::date, expense_date),
           payment_method = $7,
           payment_status = $8,
           paid_at = $9,
           paid_date = $10,
           paid_via = $11,
           notes = $12,
           updated_at = NOW()
       WHERE id = $13 AND shop_id = $14 AND deleted_at IS NULL
       RETURNING id, shop_id, user_id, category, sub_category, merchant, invoice_no, amount,
                 to_char(expense_date, 'YYYY-MM-DD') AS date, payment_method, payment_status,
                 paid_at, to_char(paid_date, 'YYYY-MM-DD') AS paid_date, paid_via, paid_notes,
                 (paid_proof IS NOT NULL AND paid_proof <> '') AS has_paid_proof,
                 notes, created_at, updated_at`,
      [
        validCat,
        validCat === "belian_kedai" ? (subCategory || "stok_parts") : null,
        merchant.trim(),
        (invoiceNo || "").trim(),
        numAmount.toFixed(2),
        expenseDate || null,
        nextPayMethod,
        nextPayStatus,
        nextPaidAt,
        nextPaidDate,
        nextPaidVia,
        (notes || "").trim(),
        expenseId,
        req.session.shopId
      ]
    );
    const expense = result.rows[0];

    const changes = [];
    if (Number(prev.amount).toFixed(2) !== Number(expense.amount).toFixed(2)) {
      changes.push({ field: "Jumlah", from: `RM ${Number(prev.amount).toFixed(2)}`, to: `RM ${Number(expense.amount).toFixed(2)}` });
    }
    if ((prev.merchant || "") !== (expense.merchant || "")) {
      changes.push({ field: "Supplier/Kedai", from: prev.merchant || "-", to: expense.merchant || "-" });
    }
    if ((prev.category || "") !== (expense.category || "")) {
      changes.push({ field: "Kategori", from: prev.category, to: expense.category });
    }
    if ((prev.payment_method || "") !== (expense.payment_method || "")) {
      changes.push({ field: "Sumber Duit", from: prev.payment_method || "-", to: expense.payment_method || "-" });
    }
    if ((prev.invoice_no || "") !== (expense.invoice_no || "")) {
      changes.push({ field: "No. Invois", from: prev.invoice_no || "-", to: expense.invoice_no || "-" });
    }
    if ((prev.notes || "") !== (expense.notes || "")) {
      changes.push({ field: "Nota", from: prev.notes || "-", to: expense.notes || "-" });
    }
    if ((prev.date || "") !== (expense.date || "")) {
      changes.push({ field: "Tarikh", from: prev.date || "-", to: expense.date || "-" });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_EXPENSE",
      entityType: "expenses",
      entityId: expense.id,
      details: {
        category: expense.category,
        merchant: expense.merchant,
        amount: expense.amount,
        payment_method: expense.payment_method,
        payment_status: expense.payment_status,
        before: {
          category: prev.category,
          merchant: prev.merchant,
          amount: Number(prev.amount).toFixed(2),
          payment_method: prev.payment_method,
          invoice_no: prev.invoice_no,
          notes: prev.notes,
          date: prev.date
        },
        after: {
          category: expense.category,
          merchant: expense.merchant,
          amount: Number(expense.amount).toFixed(2),
          payment_method: expense.payment_method,
          invoice_no: expense.invoice_no,
          notes: expense.notes,
          date: expense.date
        },
        changes
      }
    });

    await client.query("COMMIT");
    res.json({ expense });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini rekod perbelanjaan." });
  } finally {
    client.release();
  }
});

// --- PENGURUSAN ORDER SPARE PART (NAK DI-ORDER & DAH DI-ORDER — LEVEL 3 PLUS+ SAHAJA) ---
app.get("/api/spare-parts", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT sp.id, sp.shop_id, sp.user_id, sp.part_name, sp.qty, sp.supplier_name,
              sp.estimated_cost, sp.customer_ref, sp.jobsheet_no, sp.urgency, sp.status,
              sp.order_ref, sp.tracking_no,
              to_char(sp.ordered_date, 'YYYY-MM-DD') AS ordered_date,
              sp.ordered_at,
              to_char(sp.expected_date, 'YYYY-MM-DD') AS expected_date,
              sp.received_at, sp.notes, sp.created_at, sp.updated_at,
              u.name AS created_by_name, u.role AS created_by_role
       FROM spare_part_orders sp
       LEFT JOIN users u ON u.id = sp.user_id
       WHERE sp.shop_id = $1 AND sp.deleted_at IS NULL
       ORDER BY
         CASE sp.status WHEN 'to_order' THEN 0 WHEN 'ordered' THEN 1 WHEN 'received' THEN 2 ELSE 3 END,
         CASE sp.urgency WHEN 'urgent' THEN 0 ELSE 1 END,
         sp.created_at DESC`,
      [req.session.shopId]
    );
    res.json({ orders: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan senarai order spare part." });
  }
});

app.post("/api/spare-parts", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const {
    partName,
    qty,
    supplierName,
    estimatedCost,
    customerRef,
    jobsheetNo,
    urgency,
    status,
    orderRef,
    trackingNo,
    orderedDate,
    expectedDate,
    notes
  } = req.body || {};

  const cleanPart = String(partName || "").trim().slice(0, 200);
  if (!cleanPart) {
    return res.status(400).json({ error: "Nama barang / spare part diperlukan." });
  }
  const cleanQty = Math.max(1, parseInt(qty, 10) || 1);
  const cleanCost = Math.max(0, Number(estimatedCost || 0) || 0);
  const cleanUrgency = urgency === "urgent" ? "urgent" : "normal";
  const cleanStatus = ["to_order", "ordered", "received"].includes(status) ? status : "to_order";
  const cleanOrderedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(orderedDate || ""))
    ? String(orderedDate)
    : (cleanStatus !== "to_order" ? new Date().toISOString().slice(0, 10) : null);
  const cleanExpectedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(expectedDate || "")) ? String(expectedDate) : null;

  try {
    const ins = await pool.query(
      `INSERT INTO spare_part_orders (
         shop_id, user_id, part_name, qty, supplier_name, estimated_cost,
         customer_ref, jobsheet_no, urgency, status, order_ref, tracking_no,
         ordered_date, ordered_at, expected_date, received_at, notes
       )
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11, $12,
         $13::date, CASE WHEN $10 IN ('ordered', 'received') THEN NOW() ELSE NULL END,
         $14::date, CASE WHEN $10 = 'received' THEN NOW() ELSE NULL END, $15
       )
       RETURNING id, shop_id, user_id, part_name, qty, supplier_name, estimated_cost,
                 customer_ref, jobsheet_no, urgency, status, order_ref, tracking_no,
                 to_char(ordered_date, 'YYYY-MM-DD') AS ordered_date, ordered_at,
                 to_char(expected_date, 'YYYY-MM-DD') AS expected_date, received_at,
                 notes, created_at, updated_at`,
      [
        req.session.shopId,
        req.session.userId,
        cleanPart,
        cleanQty,
        String(supplierName || "").trim().slice(0, 150),
        cleanCost.toFixed(2),
        String(customerRef || "").trim().slice(0, 160),
        String(jobsheetNo || "").trim().slice(0, 40),
        cleanUrgency,
        cleanStatus,
        String(orderRef || "").trim().slice(0, 120),
        String(trackingNo || "").trim().slice(0, 120),
        cleanOrderedDate,
        cleanExpectedDate,
        String(notes || "").trim().slice(0, 500)
      ]
    );
    const order = ins.rows[0];

    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_SPARE_PART_ORDER",
      entityType: "spare_part_orders",
      entityId: order.id,
      details: {
        part_name: order.part_name,
        qty: order.qty,
        supplier_name: order.supplier_name || undefined,
        amount: cleanCost > 0 ? order.estimated_cost : undefined,
        status: order.status,
        customer_name: order.customer_ref || undefined,
        job_no: order.jobsheet_no || undefined
      }
    });

    res.status(201).json({ order });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan rekod spare part." });
  }
});

app.put("/api/spare-parts/:id", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) return res.status(400).json({ error: "ID rekod spare part tidak sah." });

  const {
    partName,
    qty,
    supplierName,
    estimatedCost,
    customerRef,
    jobsheetNo,
    urgency,
    status,
    orderRef,
    trackingNo,
    orderedDate,
    expectedDate,
    notes
  } = req.body || {};

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const prevRes = await client.query(
      `SELECT id, part_name, qty, supplier_name, estimated_cost, customer_ref, jobsheet_no,
              urgency, status, order_ref, tracking_no,
              to_char(ordered_date, 'YYYY-MM-DD') AS ordered_date, ordered_at,
              to_char(expected_date, 'YYYY-MM-DD') AS expected_date, received_at, notes
       FROM spare_part_orders
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [orderId, req.session.shopId]
    );
    const prev = prevRes.rows[0];
    if (!prev) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod spare part tidak ditemui." });
    }

    const nextPart = partName !== undefined ? String(partName || "").trim().slice(0, 200) : prev.part_name;
    if (!nextPart) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Nama barang / spare part diperlukan." });
    }
    const nextQty = qty !== undefined ? Math.max(1, parseInt(qty, 10) || 1) : prev.qty;
    const nextSupplier = supplierName !== undefined ? String(supplierName || "").trim().slice(0, 150) : prev.supplier_name;
    const nextCost = estimatedCost !== undefined ? Math.max(0, Number(estimatedCost || 0) || 0) : Number(prev.estimated_cost || 0);
    const nextCustomer = customerRef !== undefined ? String(customerRef || "").trim().slice(0, 160) : prev.customer_ref;
    const nextJobsheet = jobsheetNo !== undefined ? String(jobsheetNo || "").trim().slice(0, 40) : prev.jobsheet_no;
    const nextUrgency = urgency !== undefined ? (urgency === "urgent" ? "urgent" : "normal") : prev.urgency;
    const nextStatus = ["to_order", "ordered", "received", "cancelled"].includes(status) ? status : prev.status;
    const nextOrderRef = orderRef !== undefined ? String(orderRef || "").trim().slice(0, 120) : prev.order_ref;
    const nextTracking = trackingNo !== undefined ? String(trackingNo || "").trim().slice(0, 120) : prev.tracking_no;
    const nextNotes = notes !== undefined ? String(notes || "").trim().slice(0, 500) : prev.notes;

    let nextOrderedDate = orderedDate !== undefined
      ? (/^\d{4}-\d{2}-\d{2}$/.test(String(orderedDate || "")) ? String(orderedDate) : null)
      : prev.ordered_date;
    if ((nextStatus === "ordered" || nextStatus === "received") && !nextOrderedDate) {
      nextOrderedDate = new Date().toISOString().slice(0, 10);
    }
    if (nextStatus === "to_order" && orderedDate === undefined && prev.status !== "to_order") {
      nextOrderedDate = null;
    }

    const nextExpectedDate = expectedDate !== undefined
      ? (/^\d{4}-\d{2}-\d{2}$/.test(String(expectedDate || "")) ? String(expectedDate) : null)
      : prev.expected_date;

    const nextOrderedAt = nextStatus === "to_order"
      ? null
      : (prev.ordered_at || new Date());
    const nextReceivedAt = nextStatus === "received"
      ? (prev.received_at || new Date())
      : null;

    const upd = await client.query(
      `UPDATE spare_part_orders
       SET part_name = $1,
           qty = $2,
           supplier_name = $3,
           estimated_cost = $4,
           customer_ref = $5,
           jobsheet_no = $6,
           urgency = $7,
           status = $8,
           order_ref = $9,
           tracking_no = $10,
           ordered_date = $11::date,
           ordered_at = $12,
           expected_date = $13::date,
           received_at = $14,
           notes = $15,
           updated_at = NOW()
       WHERE id = $16 AND shop_id = $17 AND deleted_at IS NULL
       RETURNING id, shop_id, user_id, part_name, qty, supplier_name, estimated_cost,
                 customer_ref, jobsheet_no, urgency, status, order_ref, tracking_no,
                 to_char(ordered_date, 'YYYY-MM-DD') AS ordered_date, ordered_at,
                 to_char(expected_date, 'YYYY-MM-DD') AS expected_date, received_at,
                 notes, created_at, updated_at`,
      [
        nextPart,
        nextQty,
        nextSupplier,
        nextCost.toFixed(2),
        nextCustomer,
        nextJobsheet,
        nextUrgency,
        nextStatus,
        nextOrderRef,
        nextTracking,
        nextOrderedDate,
        nextOrderedAt,
        nextExpectedDate,
        nextReceivedAt,
        nextNotes,
        orderId,
        req.session.shopId
      ]
    );
    const order = upd.rows[0];

    let actionCode = "UPDATE_SPARE_PART_ORDER";
    if (prev.status !== "ordered" && order.status === "ordered") {
      actionCode = "MARK_SPARE_PART_ORDERED";
    } else if (prev.status !== "received" && order.status === "received") {
      actionCode = "MARK_SPARE_PART_RECEIVED";
    }

    const changes = [];
    if (prev.status !== order.status) {
      changes.push({ field: "Status Order", from: prev.status, to: order.status });
    }
    if (prev.part_name !== order.part_name) {
      changes.push({ field: "Spare Part", from: prev.part_name, to: order.part_name });
    }
    if (Number(prev.qty) !== Number(order.qty)) {
      changes.push({ field: "Kuantiti", from: String(prev.qty), to: String(order.qty) });
    }
    if ((prev.supplier_name || "") !== (order.supplier_name || "")) {
      changes.push({ field: "Supplier", from: prev.supplier_name || "-", to: order.supplier_name || "-" });
    }
    if (Number(prev.estimated_cost || 0).toFixed(2) !== Number(order.estimated_cost || 0).toFixed(2)) {
      changes.push({
        field: "Kos",
        from: `RM ${Number(prev.estimated_cost || 0).toFixed(2)}`,
        to: `RM ${Number(order.estimated_cost || 0).toFixed(2)}`
      });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: actionCode,
      entityType: "spare_part_orders",
      entityId: order.id,
      details: {
        part_name: order.part_name,
        qty: order.qty,
        supplier_name: order.supplier_name || undefined,
        amount: Number(order.estimated_cost) > 0 ? order.estimated_cost : undefined,
        status: order.status,
        tracking_no: order.tracking_no || undefined,
        changes: changes.length ? changes : undefined
      }
    });

    await client.query("COMMIT");
    res.json({ order });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini rekod spare part." });
  } finally {
    client.release();
  }
});

app.delete("/api/spare-parts/:id", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const orderId = Number(req.params.id);
  if (!orderId) return res.status(400).json({ error: "ID rekod spare part tidak sah." });
  try {
    const del = await pool.query(
      `UPDATE spare_part_orders
       SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL
       RETURNING id, part_name, qty, supplier_name, status`,
      [req.session.userId, orderId, req.session.shopId]
    );
    const deleted = del.rows[0];
    if (!deleted) {
      return res.status(404).json({ error: "Rekod spare part tidak ditemui atau sudah dipadam." });
    }
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_SPARE_PART_ORDER",
      entityType: "spare_part_orders",
      entityId: deleted.id,
      details: {
        part_name: deleted.part_name,
        qty: deleted.qty,
        supplier_name: deleted.supplier_name || undefined,
        status: deleted.status
      }
    });
    res.json({ ok: true, id: deleted.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memadam rekod spare part." });
  }
});

// Hanya OWNER boleh padam perbelanjaan & resit (semak di server melalui requireOwner) & guna SOFT DELETE
app.delete("/api/expenses/:id", ensureDb, requireAuth, requireOwner, async (req, res) => {
  const expenseId = Number(req.params.id);
  if (!expenseId) return res.status(400).json({ error: "ID perbelanjaan tidak sah." });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `UPDATE expenses
       SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL
       RETURNING id, category, merchant, amount`,
      [req.session.userId, expenseId, req.session.shopId]
    );
    const deleted = result.rows[0];
    if (!deleted) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod perbelanjaan tidak ditemui atau sudah dipadam." });
    }

    await client.query(
      `UPDATE receipts SET deleted_at = NOW()
       WHERE expense_id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [expenseId, req.session.shopId]
    );

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_EXPENSE",
      entityType: "expenses",
      entityId: deleted.id,
      details: { category: deleted.category, merchant: deleted.merchant, amount: deleted.amount }
    });

    await client.query("COMMIT");
    res.json({ ok: true, id: deleted.id });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal memadam rekod perbelanjaan." });
  } finally {
    client.release();
  }
});

let cachedWorkingGeminiModel = null;
let cachedGeminiModelsList = { ts: 0, models: [] };

async function discoverGeminiFlashModels(apiKey) {
  if (Date.now() - cachedGeminiModelsList.ts < 3600000 && cachedGeminiModelsList.models.length) {
    return cachedGeminiModelsList.models;
  }
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    if (!r.ok) return [];
    const data = await r.json();
    const list = (data.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter((n) => /^gemini-/i.test(n) && !/embedding|tts|imagen|veo|audio|live|robotics|computer-use/i.test(n));
    list.sort((a, b) => {
      const aFlash = /flash/i.test(a) ? 0 : 1;
      const bFlash = /flash/i.test(b) ? 0 : 1;
      if (aFlash !== bFlash) return aFlash - bFlash;
      return b.localeCompare(a);
    });
    cachedGeminiModelsList = { ts: Date.now(), models: list };
    return list;
  } catch {
    return [];
  }
}

async function callGeminiWithFallback(apiKey, payload) {
  const candidates = [];
  if (process.env.GEMINI_MODEL) candidates.push(process.env.GEMINI_MODEL.trim());
  if (cachedWorkingGeminiModel) candidates.push(cachedWorkingGeminiModel);
  candidates.push(
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
    "gemini-3-flash-preview",
    "gemini-flash-latest"
  );
  const tried = new Set();
  let lastStatus = 500;
  let lastErrText = "";

  const tryList = async (models) => {
    for (const model of models) {
      if (!model || tried.has(model)) continue;
      tried.add(model);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        cachedWorkingGeminiModel = model;
        return { ok: true, model, data: await res.json() };
      }
      lastStatus = res.status;
      try { lastErrText = (await res.text()).slice(0, 300); } catch {}
      console.warn(`[Gemini] Model ${model} gagal (${res.status}): ${lastErrText}`);
      if (res.status !== 404 && res.status !== 429 && res.status !== 503) {
        return { ok: false, status: res.status, errorText: lastErrText };
      }
    }
    return null;
  };

  let result = await tryList(candidates);
  if (result) return result;

  const discovered = await discoverGeminiFlashModels(apiKey);
  if (discovered.length) {
    result = await tryList(discovered);
    if (result) return result;
  }
  return { ok: false, status: lastStatus, errorText: lastErrText };
}

function parseGeminiJsonText(rawText) {
  const cleaned = String(rawText || "{}")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned || "{}");
}

// --- IMBASAN RESIT AI (GEMINI SERVER-SIDE + KUOTA 300/BULAN + AUTO FALLBACK OCR) ---
app.post("/api/scan-receipt", ensureDb, requireAuth, requireActiveSubscription, async (req, res) => {
  const { imageDataUrl } = req.body || {};
  if (!imageDataUrl || typeof imageDataUrl !== "string" || !imageDataUrl.includes(",")) {
    return res.status(400).json({ error: "Gambar resit tidak sah." });
  }

  try {
    const shopRes = await pool.query(
      `SELECT id, ai_scan_count, ai_scan_limit, ai_scan_month FROM shops WHERE id = $1`,
      [req.session.shopId]
    );
    const shop = shopRes.rows[0];
    if (!shop) return res.status(404).json({ error: "Kedai tidak ditemui." });

    const ym = getCurrentYearMonth();
    const used = shop.ai_scan_month === ym ? Number(shop.ai_scan_count || 0) : 0;
    const limit = Number(shop.ai_scan_limit ?? DEFAULT_AI_SCAN_LIMIT);

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey || used >= limit) {
      return res.json({ fallbackToOcr: true });
    }

    const base64 = imageDataUrl.split(",")[1];
    const mimeType = imageDataUrl.split(";")[0].split(":")[1] || "image/jpeg";
    const prompt = `Anda ialah pembantu akaun untuk sistem POS KiraKedai di Malaysia.
Analisis gambar resit ini dan pulangkan JSON SAHAJA (tanpa markdown) dengan medan berikut:
{
  "merchant": "Nama kedai, syarikat kurier, atau pembekal (tanpa nombor SSM/alamat)",
  "invoiceNo": "Nombor invois / resit / waybill (kosong jika tiada)",
  "date": "YYYY-MM-DD (tarikh resit, atau hari ini jika tiada)",
  "amount": 0.00,
  "notes": "Ringkasan pendek item (cth: Stok Bahan / Bateri Laptop / Postage)",
  "category": "belian_kedai" atau "ambilan_peribadi",
  "subCategory": "stok_parts" | "pos_sub_repair" | "upah_sub_repair" | "operasi_kedai",
  "reason": "Sebab ringkas dalam Bahasa Melayu kenapa ia dikelaskan begitu"
}
Panduan pengkelasan:
- "belian_kedai" + "pos_sub_repair": resit kurier/postage (GDEX, J&T, PosLaju, NinjaVan, DHL, Lalamove, Flash).
- "belian_kedai" + "upah_sub_repair": invois/resit upah sub-repair / sub-kontrak dari supplier.
- "belian_kedai" + "stok_parts": stok barang niaga, bahan mentah kedai, alat ganti, peralatan kedai.
- "belian_kedai" + "operasi_kedai": bil utiliti, internet, sewa kedai, alat tulis.
- "ambilan_peribadi": makanan/minuman peribadi, barang dapur rumah, petrol/tol peribadi, farmasi, atau perbelanjaan peribadi pemilik.`;

    const gemOut = await callGeminiWithFallback(apiKey, {
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64 } }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    });

    if (!gemOut.ok) {
      console.warn("Gemini API server error:", gemOut.status);
      return res.json({ fallbackToOcr: true });
    }

    const gemData = gemOut.data;
    const raw = gemData?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = parseGeminiJsonText(raw);
    const cleanAmt = parseFloat(String(parsed.amount ?? "").replace(/[^0-9.]/g, ""));

    await pool.query(
      `UPDATE shops
       SET ai_scan_count = CASE WHEN ai_scan_month = $1 THEN ai_scan_count + 1 ELSE 1 END,
           ai_scan_month = $1
       WHERE id = $2`,
      [ym, req.session.shopId]
    );

    const isStaff = req.session.role !== "owner";
    const resolvedCategory = !isStaff && parsed.category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
    let resolvedReason = parsed.reason || "Dianalisis secara pintar.";
    if (isStaff && /ambilan|peribadi/i.test(resolvedReason)) {
      resolvedReason = "Resit diimbas sebagai rekod Belian Kedai. Sila semak jumlah & butiran.";
    }

    res.json({
      ok: true,
      result: {
        merchant: parsed.merchant || "",
        invoiceNo: parsed.invoiceNo || "",
        date: parsed.date || new Date().toISOString().slice(0, 10),
        amount: !isNaN(cleanAmt) && cleanAmt > 0 ? cleanAmt.toFixed(2) : "",
        notes: parsed.notes || "",
        category: resolvedCategory,
        subCategory: parsed.subCategory || "stok_parts",
        reason: resolvedReason
      }
    });
  } catch (err) {
    console.error("Ralat /api/scan-receipt:", err);
    res.json({ fallbackToOcr: true });
  }
});

// --- PERMINTAAN NAIK TARAF PELAN (LEVEL 1 -> LEVEL 2 / LEVEL 3) ---
app.post("/api/subscription/request-upgrade", ensureDb, requireAuth, requireOwner, async (req, res) => {
  const { targetPlan, billingCycle } = req.body || {};
  if (!["pro", "plus"].includes(targetPlan)) {
    return res.status(400).json({ error: "Pelan pilihan tidak sah (pro atau plus sahaja)." });
  }
  const cleanCycle = billingCycle === "monthly" ? "monthly" : "yearly";
  try {
    const r = await pool.query(
      `UPDATE shops
       SET requested_plan = $1, upgrade_requested_at = NOW()
       WHERE id = $2
       RETURNING id, name, plan, requested_plan, upgrade_requested_at, trial_ends_at, ai_scan_count, ai_scan_limit, ai_scan_month`,
      [targetPlan, req.session.shopId]
    );
    const shop = r.rows[0];
    if (!shop) return res.status(404).json({ error: "Kedai tidak ditemui." });
    invalidateShopSubCache(req.session.shopId);

    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "REQUEST_UPGRADE",
      entityType: "shops",
      entityId: req.session.shopId,
      details: { targetPlan, billingCycle: cleanCycle }
    });

    res.json({ ok: true, subscription: formatSubscription(shop, true) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menghantar permintaan naik taraf." });
  }
});

// --- LEVEL 3 (KiraKedai Plus+): INVENTORI, JOBSHEET & DOKUMEN (INVOIS/RESIT/QUOTATION) ---
app.get("/api/plus/inventory", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, sku, name, category, stock_qty, min_stock, cost_price, sell_price, created_at, updated_at
       FROM inventory_items
       WHERE shop_id = $1 AND deleted_at IS NULL
       ORDER BY name ASC`,
      [req.session.shopId]
    );
    res.json({ items: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan senarai inventori." });
  }
});

function buildSkuPrefixFromName(name) {
  const stopWords = new Set(["LAPTOP", "PC", "KOMPUTER", "FOR", "UNTUK", "ORIGINAL", "ORI", "NEW", "BARU", "THE", "AND", "DAN"]);
  const words = String(name || "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (!words.length) return "ITEM";
  const first = words[0].slice(0, 3);
  const rest = words.slice(1).filter((w) => !stopWords.has(w));
  const second = (rest[0] || words[1] || "").slice(0, 3);
  return second ? `${first}-${second}` : first;
}

async function generateAutoSku(clientOrPool, shopId, itemName = "") {
  const prefix = buildSkuPrefixFromName(itemName);
  const cntRes = await clientOrPool.query(
    `SELECT COUNT(*)::int AS cnt FROM inventory_items WHERE shop_id = $1 AND UPPER(sku) LIKE $2`,
    [shopId, `${prefix}-%`]
  );
  let seq = (cntRes.rows[0]?.cnt || 0) + 1;
  for (let tries = 0; tries < 50; tries++) {
    const candidate = `${prefix}-${String(seq + tries).padStart(3, "0")}`;
    const exists = await clientOrPool.query(
      `SELECT 1 FROM inventory_items WHERE shop_id = $1 AND LOWER(sku) = LOWER($2) AND deleted_at IS NULL LIMIT 1`,
      [shopId, candidate]
    );
    if (exists.rows.length === 0) return candidate;
  }
  return `${prefix}-${Date.now().toString().slice(-4)}`;
}

app.get("/api/plus/inventory/lookup", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const sku = String(req.query.sku || "").trim();
  if (!sku) return res.status(400).json({ error: "Kod SKU diperlukan." });
  try {
    let r = await pool.query(
      `SELECT id, sku, name, category, stock_qty, min_stock, cost_price, sell_price
       FROM inventory_items
       WHERE shop_id = $1 AND deleted_at IS NULL AND LOWER(sku) = LOWER($2)
       LIMIT 1`,
      [req.session.shopId, sku]
    );
    // Fallback 1: label barcode tanpa simbol (cth: HEAENC001 -> HEA-ENC-001)
    const normSku = sku.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!r.rows[0] && normSku) {
      r = await pool.query(
        `SELECT id, sku, name, category, stock_qty, min_stock, cost_price, sell_price
         FROM inventory_items
         WHERE shop_id = $1 AND deleted_at IS NULL
           AND regexp_replace(UPPER(sku), '[^A-Z0-9]', '', 'g') = $2
         ORDER BY id ASC
         LIMIT 1`,
        [req.session.shopId, normSku]
      );
    }
    // Fallback 2: kod pantas CODE128C 8-digit (99 + ID 6-digit, cth: 99000001)
    const idMatch = normSku.match(/^99(\d{6})$/);
    if (!r.rows[0] && idMatch) {
      r = await pool.query(
        `SELECT id, sku, name, category, stock_qty, min_stock, cost_price, sell_price
         FROM inventory_items
         WHERE shop_id = $1 AND deleted_at IS NULL AND id = $2
         LIMIT 1`,
        [req.session.shopId, Number(idMatch[1])]
      );
    }
    const item = r.rows[0];
    if (!item) return res.status(404).json({ error: `Kod barcode/SKU "${sku}" tidak ditemui dalam inventori.` });
    res.json({ item });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mencari SKU inventori." });
  }
});

// AI Imbas Invois Supplier → Ekstrak senarai item stok & SKU
app.post("/api/plus/inventory/scan-invoice", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const { imageDataUrl, userApiKey } = req.body || {};
  if (!imageDataUrl || typeof imageDataUrl !== "string" || !imageDataUrl.includes(",")) {
    return res.status(400).json({ error: "Gambar invois supplier tidak sah." });
  }
  try {
    const shopRes = await pool.query(
      `SELECT id, ai_scan_count, ai_scan_limit, ai_scan_month FROM shops WHERE id = $1`,
      [req.session.shopId]
    );
    const shop = shopRes.rows[0];
    if (!shop) return res.status(404).json({ error: "Kedai tidak ditemui." });

    const ym = getCurrentYearMonth();
    const used = shop.ai_scan_month === ym ? Number(shop.ai_scan_count || 0) : 0;
    const limit = Number(shop.ai_scan_limit ?? DEFAULT_AI_SCAN_LIMIT);

    const serverKey = (process.env.GEMINI_API_KEY || "").trim();
    const customKey = typeof userApiKey === "string" ? userApiKey.trim() : "";
    const apiKey = serverKey && used < limit ? serverKey : customKey;
    if (!apiKey) {
      return res.status(400).json({
        error: serverKey
          ? "Kuota imbasan AI bulanan telah habis. Masukkan Gemini API Key sendiri di Tetapan."
          : "Gemini API Key belum dikonfigurasi di server atau Tetapan."
      });
    }

    const base64 = imageDataUrl.split(",")[1];
    const mimeType = imageDataUrl.split(";")[0].split(":")[1] || "image/jpeg";
    const prompt = `Anda ialah pembantu inventori untuk sistem POS & kedai di Malaysia.
Analisis gambar atau PDF invois / bil pembekal (supplier invoice) ini dengan teliti dan ekstrak SEMUA baris barang/stok yang dibeli.
Pulangkan JSON SAHAJA (tanpa markdown) dengan format berikut:
{
  "supplier": "Nama syarikat pembekal / supplier (ringkas & jelas)",
  "invoiceNo": "Nombor invois / bil (kosong jika tiada)",
  "invoiceDate": "YYYY-MM-DD (tarikh invois, atau kosong jika tiada)",
  "totalAmount": 0.00,
  "items": [
    {
      "sku": "Kod produk / part number / item code pada invois jika ada (huruf besar, kosong jika tiada)",
      "name": "Nama barang / model / spesifikasi ringkas & jelas",
      "qty": 1,
      "costPrice": 0.00,
      "lineTotal": 0.00
    }
  ]
}
Penting:
- "supplier" mesti nama syarikat pembekal di kepala invois (bukan nama pelanggan/pembeli).
- "costPrice" ialah HARGA SEUNIT (unit price). "lineTotal" ialah jumlah harga baris tersebut (qty * costPrice). Jika hanya ada jumlah baris & qty > 1, kira costPrice = lineTotal / qty.
- Jangan masukkan baris cukai/SST/delivery/rounding/diskaun sebagai item stok kecuali ia barang sebenar.
- Pastikan "qty" ialah nombor bulat >= 1.`;

    const gemOut = await callGeminiWithFallback(apiKey, {
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64 } }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    });

    if (!gemOut.ok) {
      console.warn("Gemini invoice scan error:", gemOut.status, gemOut.errorText);
      return res.status(502).json({ error: `Gagal membaca invois melalui AI (${gemOut.status}). Sila cuba gambar/PDF lebih jelas.` });
    }

    const gemData = gemOut.data;
    const raw = gemData?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = parseGeminiJsonText(raw);

    if (apiKey === serverKey) {
      await pool.query(
        `UPDATE shops
         SET ai_scan_count = CASE WHEN ai_scan_month = $1 THEN ai_scan_count + 1 ELSE 1 END,
             ai_scan_month = $1
         WHERE id = $2`,
        [ym, req.session.shopId]
      );
    }

    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const items = rawItems
      .map((it) => {
        const qty = Math.max(1, parseInt(it?.qty, 10) || 1);
        let cost = parseFloat(String(it?.costPrice ?? 0).replace(/[^0-9.]/g, "")) || 0;
        const lineTotal = parseFloat(String(it?.lineTotal ?? 0).replace(/[^0-9.]/g, "")) || 0;
        if (cost <= 0 && lineTotal > 0) cost = lineTotal / qty;
        const suggestedSell = cost > 0 ? Math.ceil(cost * 1.3) : 0;
        return {
          sku: String(it?.sku || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 40),
          name: String(it?.name || "").trim().slice(0, 160),
          qty,
          costPrice: Number(cost.toFixed(2)),
          sellPrice: Number(suggestedSell.toFixed(2))
        };
      })
      .filter((it) => it.name);

    res.json({
      supplier: String(parsed.supplier || "").trim().slice(0, 150),
      invoiceNo: String(parsed.invoiceNo || "").trim().slice(0, 80),
      invoiceDate: /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.invoiceDate || "")) ? parsed.invoiceDate : "",
      totalAmount: parseFloat(String(parsed.totalAmount ?? 0).replace(/[^0-9.]/g, "")) || 0,
      items
    });
  } catch (err) {
    console.error("Invoice scan error:", err);
    res.status(500).json({ error: "Gagal menganalisis invois pembekal." });
  }
});

// Simpan pukal stok dari imbasan invois (+ pilihan rekod terus ke Belian Kedai)
app.post("/api/plus/inventory/bulk-in", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const { supplier, invoiceNo, invoiceDate, recordExpense, expensePaymentMethod, items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Tiada item stok untuk disimpan." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const saved = [];
    let addedCount = 0;
    let updatedCount = 0;
    let totalCost = 0;

    for (const raw of items) {
      const name = String(raw?.name || "").trim().slice(0, 160);
      const qty = Math.max(1, parseInt(raw?.qty, 10) || 1);
      const costPrice = Math.max(0, Number(raw?.costPrice || 0));
      const sellPrice = Math.max(0, Number(raw?.sellPrice || 0));
      let sku = String(raw?.sku || "").trim().toUpperCase().slice(0, 60);
      if (!name) continue;

      totalCost += costPrice * qty;

      let existing = null;
      if (sku) {
        const exRes = await client.query(
          `SELECT id, sku, name, stock_qty, cost_price, sell_price FROM inventory_items
           WHERE shop_id = $1 AND deleted_at IS NULL AND LOWER(sku) = LOWER($2) LIMIT 1`,
          [req.session.shopId, sku]
        );
        existing = exRes.rows[0] || null;
      }
      if (!existing) {
        const exName = await client.query(
          `SELECT id, sku, name, stock_qty, cost_price, sell_price FROM inventory_items
           WHERE shop_id = $1 AND deleted_at IS NULL AND LOWER(name) = LOWER($2) LIMIT 1`,
          [req.session.shopId, name]
        );
        existing = exName.rows[0] || null;
      }

      if (existing) {
        const finalSku = existing.sku || sku || (await generateAutoSku(client, req.session.shopId, name));
        const upd = await client.query(
          `UPDATE inventory_items
           SET sku = $1,
               stock_qty = stock_qty + $2,
               cost_price = CASE WHEN $3 > 0 THEN $3 ELSE cost_price END,
               sell_price = CASE WHEN $4 > 0 THEN $4 ELSE sell_price END,
               updated_at = NOW()
           WHERE id = $5 AND shop_id = $6
           RETURNING id, sku, name, category, stock_qty, min_stock, cost_price, sell_price`,
          [finalSku, qty, costPrice.toFixed(2), sellPrice.toFixed(2), existing.id, req.session.shopId]
        );
        saved.push(upd.rows[0]);
        updatedCount++;
      } else {
        if (!sku) sku = await generateAutoSku(client, req.session.shopId, name);
        const ins = await client.query(
          `INSERT INTO inventory_items (shop_id, sku, name, category, stock_qty, min_stock, cost_price, sell_price)
           VALUES ($1, $2, $3, 'Stok Invois', $4, 2, $5, $6)
           RETURNING id, sku, name, category, stock_qty, min_stock, cost_price, sell_price`,
          [req.session.shopId, sku, name, qty, costPrice.toFixed(2), sellPrice.toFixed(2)]
        );
        saved.push(ins.rows[0]);
        addedCount++;
      }
    }

    let recordedExpense = false;
    if (recordExpense && totalCost > 0) {
      const bulkPayMethod = String(expensePaymentMethod || "Akaun Bank Syarikat").trim().slice(0, 60) || "Akaun Bank Syarikat";
      const bulkPayStatus = bulkPayMethod === "Hutang Supplier" ? "unpaid" : "paid";
      await client.query(
        `INSERT INTO expenses (shop_id, user_id, category, sub_category, merchant, invoice_no, amount, expense_date, payment_method, payment_status, notes)
         VALUES ($1, $2, 'belian_kedai', 'stok_parts', $3, $4, $5, COALESCE($6::date, CURRENT_DATE), $7, $8, $9)`,
        [
          req.session.shopId,
          req.session.userId,
          (supplier || "Pembekal Stok").trim().slice(0, 150),
          (invoiceNo || "").trim().slice(0, 80),
          totalCost.toFixed(2),
          invoiceDate || null,
          bulkPayMethod,
          bulkPayStatus,
          `Stok masuk (${saved.length} jenis barang)`
        ]
      );
      recordedExpense = true;
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "BULK_STOCK_IN",
      entityType: "inventory_items",
      entityId: saved[0]?.id || null,
      details: { supplier: supplier || "", invoiceNo: invoiceNo || "", addedCount, updatedCount, totalCost: totalCost.toFixed(2) }
    });

    await client.query("COMMIT");
    res.status(201).json({ items: saved, addedCount, updatedCount, recordedExpense });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan stok invois ke inventori." });
  } finally {
    client.release();
  }
});

app.post("/api/plus/inventory", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const { sku, name, category, stockQty, minStock, costPrice, sellPrice } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: "Nama barang inventori diperlukan." });
  try {
    const cleanSku = (sku || "").trim().toUpperCase().slice(0, 60) || (await generateAutoSku(pool, req.session.shopId, name));
    const r = await pool.query(
      `INSERT INTO inventory_items (shop_id, sku, name, category, stock_qty, min_stock, cost_price, sell_price)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, sku, name, category, stock_qty, min_stock, cost_price, sell_price, created_at`,
      [
        req.session.shopId,
        cleanSku,
        name.trim().slice(0, 160),
        (category || "Umum").trim().slice(0, 80),
        parseInt(stockQty, 10) || 0,
        parseInt(minStock, 10) || 2,
        Number(costPrice || 0).toFixed(2),
        Number(sellPrice || 0).toFixed(2)
      ]
    );
    const item = r.rows[0];
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_INVENTORY",
      entityType: "inventory_items",
      entityId: item.id,
      details: { name: item.name, stock_qty: item.stock_qty }
    });
    res.status(201).json({ item });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menambah item inventori." });
  }
});

app.put("/api/plus/inventory/:id", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const itemId = Number(req.params.id);
  const { sku, name, category, stockQty, minStock, costPrice, sellPrice } = req.body || {};
  if (!itemId || !name || !name.trim()) return res.status(400).json({ error: "ID atau nama barang tidak sah." });
  try {
    const r = await pool.query(
      `UPDATE inventory_items
       SET sku = $1, name = $2, category = $3, stock_qty = $4, min_stock = $5,
           cost_price = $6, sell_price = $7, updated_at = NOW()
       WHERE id = $8 AND shop_id = $9 AND deleted_at IS NULL
       RETURNING id, sku, name, category, stock_qty, min_stock, cost_price, sell_price, updated_at`,
      [
        (sku || "").trim().slice(0, 60),
        name.trim().slice(0, 160),
        (category || "Umum").trim().slice(0, 80),
        parseInt(stockQty, 10) || 0,
        parseInt(minStock, 10) || 2,
        Number(costPrice || 0).toFixed(2),
        Number(sellPrice || 0).toFixed(2),
        itemId,
        req.session.shopId
      ]
    );
    const item = r.rows[0];
    if (!item) return res.status(404).json({ error: "Item inventori tidak ditemui." });
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_INVENTORY",
      entityType: "inventory_items",
      entityId: item.id,
      details: { name: item.name, stock_qty: item.stock_qty }
    });
    res.json({ item });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini inventori." });
  }
});

app.delete("/api/plus/inventory/:id", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const itemId = Number(req.params.id);
  if (!itemId) return res.status(400).json({ error: "ID tidak sah." });
  try {
    const r = await pool.query(
      `UPDATE inventory_items SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL RETURNING id, name`,
      [req.session.userId, itemId, req.session.shopId]
    );
    const deleted = r.rows[0];
    if (!deleted) return res.status(404).json({ error: "Item inventori tidak ditemui." });
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_INVENTORY",
      entityType: "inventory_items",
      entityId: deleted.id,
      details: { name: deleted.name }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memadam item inventori." });
  }
});

// JOBSHEET
app.get("/api/plus/jobsheets", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, job_no, share_token, customer_name, customer_phone, customer_email,
              equipment_type, brand, device_model, serial_no, accessories,
              problem_desc, diagnosis, received_by, status,
              estimated_cost, deposit_paid, discount, final_cost, created_at, updated_at
       FROM jobsheets
       WHERE shop_id = $1 AND deleted_at IS NULL
       ORDER BY created_at DESC`,
      [req.session.shopId]
    );
    // Pastikan jobsheet lama turut mendapat share_token untuk pautan salinan PDF
    for (const row of r.rows) {
      if (!row.share_token) {
        const tok = crypto.randomBytes(12).toString("hex");
        await pool.query("UPDATE jobsheets SET share_token = $1 WHERE id = $2", [tok, row.id]);
        row.share_token = tok;
      }
    }
    res.json({ jobsheets: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan senarai jobsheet." });
  }
});

app.post("/api/plus/jobsheets", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const {
    customerName,
    customerPhone,
    customerEmail,
    equipmentType,
    brand,
    deviceModel,
    serialNo,
    accessories,
    problemDesc,
    diagnosis,
    receivedBy,
    status,
    estimatedCost,
    depositPaid,
    discount,
    finalCost
  } = req.body || {};
  if (!customerName || !deviceModel) {
    return res.status(400).json({ error: "Nama pelanggan dan model peranti/servis diperlukan." });
  }
  const shareToken = crypto.randomBytes(12).toString("hex");
  const validStatuses = [
    "diterima", "dalam_proses", "diagnose", "proceed_repair", "waiting_stock",
    "waiting_customer", "cannot_repair", "testing_qc", "siap", "ready_pickup",
    "diambil", "disposed", "case_closed", "cancel_repair"
  ];
  const validStatus = validStatuses.includes(status) ? status : "diterima";
  const cleanAcc = accessories && typeof accessories === "object" ? accessories : {};
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const seqRes = await client.query(
      `UPDATE shops SET jobsheet_seq = jobsheet_seq + 1 WHERE id = $1 RETURNING jobsheet_seq`,
      [req.session.shopId]
    );
    const nextSeq = Number(seqRes.rows[0]?.jobsheet_seq || 1);
    const jobNo = `JS-${String(nextSeq).padStart(6, "0")}`;

    const r = await client.query(
      `INSERT INTO jobsheets (
         shop_id, user_id, job_no, share_token, customer_name, customer_phone, customer_email,
         equipment_type, brand, device_model, serial_no, accessories,
         problem_desc, diagnosis, received_by, status,
         estimated_cost, deposit_paid, discount, final_cost
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, $18, $19, $20)
       RETURNING id, job_no, share_token, customer_name, customer_phone, customer_email,
                 equipment_type, brand, device_model, serial_no, accessories,
                 problem_desc, diagnosis, received_by, status,
                 estimated_cost, deposit_paid, discount, final_cost, created_at`,
      [
        req.session.shopId,
        req.session.userId,
        jobNo,
        shareToken,
        customerName.trim().slice(0, 150),
        (customerPhone || "").trim().slice(0, 40),
        (customerEmail || "").trim().slice(0, 190),
        (equipmentType || "").trim().slice(0, 80),
        (brand || "").trim().slice(0, 80),
        deviceModel.trim().slice(0, 150),
        (serialNo || "").trim().slice(0, 100),
        JSON.stringify(cleanAcc),
        (problemDesc || "").trim(),
        (diagnosis || "").trim(),
        (receivedBy || "").trim().slice(0, 100),
        validStatus,
        Number(estimatedCost || 0).toFixed(2),
        Number(depositPaid || 0).toFixed(2),
        Number(discount || 0).toFixed(2),
        Number(finalCost || 0).toFixed(2)
      ]
    );
    const job = r.rows[0];
    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_JOBSHEET",
      entityType: "jobsheets",
      entityId: job.id,
      details: { job_no: job.job_no, customer_name: job.customer_name, serial_no: job.serial_no }
    });
    await client.query("COMMIT");
    res.status(201).json({ jobsheet: job });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal mencipta jobsheet." });
  } finally {
    client.release();
  }
});

app.put("/api/plus/jobsheets/:id", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const jobId = Number(req.params.id);
  const {
    customerName,
    customerPhone,
    customerEmail,
    equipmentType,
    brand,
    deviceModel,
    serialNo,
    accessories,
    problemDesc,
    diagnosis,
    receivedBy,
    status,
    estimatedCost,
    depositPaid,
    discount,
    finalCost
  } = req.body || {};
  if (!jobId || !customerName || !deviceModel) {
    return res.status(400).json({ error: "Maklumat jobsheet tidak lengkap." });
  }
  const validStatuses = [
    "diterima", "dalam_proses", "diagnose", "proceed_repair", "waiting_stock",
    "waiting_customer", "cannot_repair", "testing_qc", "siap", "ready_pickup",
    "diambil", "disposed", "case_closed", "cancel_repair"
  ];
  const validStatus = validStatuses.includes(status) ? status : "diterima";
  const cleanAcc = accessories && typeof accessories === "object" ? JSON.stringify(accessories) : null;
  try {
    const r = await pool.query(
      `UPDATE jobsheets
       SET customer_name = $1,
           customer_phone = $2,
           customer_email = COALESCE($3, customer_email),
           equipment_type = COALESCE($4, equipment_type),
           brand = COALESCE($5, brand),
           device_model = $6,
           serial_no = $7,
           accessories = COALESCE($8::jsonb, accessories),
           problem_desc = $9,
           diagnosis = $10,
           received_by = COALESCE($11, received_by),
           status = $12,
           estimated_cost = $13,
           deposit_paid = COALESCE($14, deposit_paid),
           discount = COALESCE($15, discount),
           final_cost = $16,
           updated_at = NOW()
       WHERE id = $17 AND shop_id = $18 AND deleted_at IS NULL
       RETURNING id, job_no, customer_name, customer_phone, customer_email,
                 equipment_type, brand, device_model, serial_no, accessories,
                 problem_desc, diagnosis, received_by, status,
                 estimated_cost, deposit_paid, discount, final_cost, updated_at`,
      [
        customerName.trim().slice(0, 150),
        (customerPhone || "").trim().slice(0, 40),
        typeof customerEmail === "string" ? customerEmail.trim().slice(0, 190) : null,
        typeof equipmentType === "string" ? equipmentType.trim().slice(0, 80) : null,
        typeof brand === "string" ? brand.trim().slice(0, 80) : null,
        deviceModel.trim().slice(0, 150),
        (serialNo || "").trim().slice(0, 100),
        cleanAcc,
        (problemDesc || "").trim(),
        (diagnosis || "").trim(),
        typeof receivedBy === "string" ? receivedBy.trim().slice(0, 100) : null,
        validStatus,
        Number(estimatedCost || 0).toFixed(2),
        depositPaid !== undefined ? Number(depositPaid || 0).toFixed(2) : null,
        discount !== undefined ? Number(discount || 0).toFixed(2) : null,
        Number(finalCost || 0).toFixed(2),
        jobId,
        req.session.shopId
      ]
    );
    const job = r.rows[0];
    if (!job) return res.status(404).json({ error: "Jobsheet tidak ditemui." });
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_JOBSHEET",
      entityType: "jobsheets",
      entityId: job.id,
      details: { job_no: job.job_no, status: job.status }
    });
    res.json({ jobsheet: job });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini jobsheet." });
  }
});

app.delete("/api/plus/jobsheets/:id", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const jobId = Number(req.params.id);
  if (!jobId) return res.status(400).json({ error: "ID tidak sah." });
  try {
    const r = await pool.query(
      `UPDATE jobsheets SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL RETURNING id, job_no`,
      [req.session.userId, jobId, req.session.shopId]
    );
    const deleted = r.rows[0];
    if (!deleted) return res.status(404).json({ error: "Jobsheet tidak ditemui." });
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_JOBSHEET",
      entityType: "jobsheets",
      entityId: deleted.id,
      details: { job_no: deleted.job_no }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memadam jobsheet." });
  }
});

// DOCUMENTS (QUOTATION / INVOICE / RECEIPT + PAYMENTS)
async function nextDocumentNumber(client, shopId, prefix) {
  if (prefix === "RC") {
    const r = await client.query(
      `SELECT GREATEST(
         COALESCE((SELECT MAX(SUBSTRING(receipt_no FROM '[0-9]+$')::int) FROM document_payments WHERE shop_id = $1 AND receipt_no ~ '^RC-0[0-9]{5}$'), 0),
         COALESCE((SELECT MAX(SUBSTRING(doc_no FROM '[0-9]+$')::int) FROM documents WHERE shop_id = $1 AND doc_no ~ '^RC-0[0-9]{5}$'), 0)
       ) + 1 AS next_num`,
      [shopId]
    );
    return `RC-${String(r.rows[0].next_num).padStart(6, "0")}`;
  }
  const r = await client.query(
    `SELECT COALESCE(MAX(SUBSTRING(doc_no FROM '[0-9]+$')::int) FILTER (WHERE doc_no ~ ($2 || '-0[0-9]{5}$')), 0) + 1 AS next_num
     FROM documents
     WHERE shop_id = $1`,
    [shopId, prefix]
  );
  return `${prefix}-${String(r.rows[0].next_num).padStart(6, "0")}`;
}

app.get("/api/plus/documents", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  try {
    const [docRes, payRes] = await Promise.all([
      pool.query(
        `SELECT id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount,
                notes, status, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, created_at, updated_at
         FROM documents
         WHERE shop_id = $1 AND deleted_at IS NULL
         ORDER BY doc_date DESC, id DESC`,
        [req.session.shopId]
      ),
      pool.query(
        `SELECT id, document_id, receipt_no, share_token, amount, payment_method,
                to_char(payment_date, 'YYYY-MM-DD') AS payment_date, notes,
                (proof_image IS NOT NULL AND proof_image <> '') AS has_proof,
                created_at
         FROM document_payments
         WHERE shop_id = $1 AND deleted_at IS NULL
         ORDER BY created_at ASC`,
        [req.session.shopId]
      )
    ]);
    for (const d of docRes.rows) {
      if (!d.share_token) {
        const tok = crypto.randomBytes(12).toString("hex");
        await pool.query("UPDATE documents SET share_token = $1 WHERE id = $2", [tok, d.id]);
        d.share_token = tok;
      }
    }
    const payByDoc = {};
    for (const p of payRes.rows) {
      if (!p.share_token) {
        const tok = crypto.randomBytes(12).toString("hex");
        await pool.query("UPDATE document_payments SET share_token = $1 WHERE id = $2", [tok, p.id]);
        p.share_token = tok;
      }
      if (!payByDoc[p.document_id]) payByDoc[p.document_id] = [];
      payByDoc[p.document_id].push(p);
    }
    const documents = docRes.rows.map((d) => ({
      ...d,
      payments: payByDoc[d.id] || []
    }));
    res.json({ documents });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan senarai dokumen." });
  }
});

function sanitizeProofDataUrl(val) {
  if (typeof val !== "string") return null;
  if (val.startsWith("data:image/") || val.startsWith("data:application/pdf")) {
    return val.slice(0, 5500000);
  }
  return null;
}

app.post("/api/plus/documents", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const { docType, customerName, customerPhone, items, depositAmount, paymentMethod, recordToSales, proofImage, notes, status, docDate } = req.body || {};
  const rawProof = sanitizeProofDataUrl(proofImage);
  const validType = ["quotation", "invoice", "receipt"].includes(docType) ? docType : "invoice";
  if (!customerName || !customerName.trim()) {
    return res.status(400).json({ error: "Nama pelanggan diperlukan." });
  }
  const cleanProof =
    rawProof && validType === "invoice" && Number(depositAmount || 0) > 0
      ? await storeMediaPayload(rawProof, { shopId: req.session.shopId, folder: "proofs", prefix: "dep" })
      : null;
  const cleanItems = Array.isArray(items)
    ? items
        .map((it) => ({
          name: String(it?.name || "").trim().slice(0, 3000),
          qty: Math.max(1, parseInt(it?.qty, 10) || 1),
          price: Number(it?.price || 0),
          warranty: String(it?.warranty || "").trim().slice(0, 40)
        }))
        .filter((it) => it.name)
    : [];
  const totalAmount = Math.max(0, cleanItems.reduce((s, it) => s + it.qty * it.price, 0));
  const cleanDeposit = Math.max(0, Math.min(totalAmount, Number(depositAmount || 0)));
  const prefix = validType === "quotation" ? "QT" : validType === "receipt" ? "RC" : "INV";
  let validStatus = ["draft", "sent", "unpaid", "partial", "paid"].includes(status) ? status : null;
  if (!validStatus) {
    if (validType === "receipt" || (validType === "invoice" && totalAmount > 0 && cleanDeposit >= totalAmount)) validStatus = "paid";
    else if (validType === "invoice" && cleanDeposit > 0) validStatus = "partial";
    else if (validType === "invoice") validStatus = "unpaid";
    else validStatus = "sent";
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const docNo = await nextDocumentNumber(client, req.session.shopId, prefix);
    const docShareToken = crypto.randomBytes(12).toString("hex");
    const r = await client.query(
      `INSERT INTO documents (shop_id, user_id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, doc_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, COALESCE($13::date, CURRENT_DATE))
       RETURNING id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, created_at`,
      [
        req.session.shopId,
        req.session.userId,
        validType,
        docNo,
        docShareToken,
        customerName.trim().slice(0, 150),
        (customerPhone || "").trim().slice(0, 40),
        JSON.stringify(cleanItems),
        totalAmount.toFixed(2),
        cleanDeposit.toFixed(2),
        (notes || "").trim(),
        validStatus,
        docDate || null
      ]
    );
    const doc = r.rows[0];

    if (cleanDeposit > 0 && validType === "invoice") {
      const rcNo = await nextDocumentNumber(client, req.session.shopId, "RC");
      const payShareToken = crypto.randomBytes(12).toString("hex");
      const methodLabel = (paymentMethod || "Tunai").trim();
      const payNoteLabel = totalAmount > 0 && cleanDeposit >= totalAmount ? "Bayaran penuh" : "Deposit awal";
      await client.query(
        `INSERT INTO document_payments (shop_id, document_id, user_id, receipt_no, share_token, amount, payment_method, payment_date, notes, proof_image)
         VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::date, (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date), $9, $10)`,
        [req.session.shopId, doc.id, req.session.userId, rcNo, payShareToken, cleanDeposit.toFixed(2), methodLabel, docDate || null, payNoteLabel, cleanProof]
      );
      await client.query(
        `INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))`,
        [
          req.session.shopId,
          req.session.userId,
          customerName.trim().slice(0, 150),
          methodLabel,
          cleanDeposit.toFixed(2),
          `Bayaran ${doc.doc_no} (${rcNo}) — ${payNoteLabel}`,
          docDate || null
        ]
      );
    } else if (validType === "receipt" && totalAmount > 0) {
      const methodLabel = (paymentMethod || "Tunai").trim();
      await client.query(
        `INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))`,
        [
          req.session.shopId,
          req.session.userId,
          customerName.trim().slice(0, 150),
          methodLabel,
          totalAmount.toFixed(2),
          `Resit Rasmi ${doc.doc_no}${notes ? ` — ${notes.trim()}` : ""}`,
          docDate || null
        ]
      );
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_DOCUMENT",
      entityType: "documents",
      entityId: doc.id,
      details: { doc_type: doc.doc_type, doc_no: doc.doc_no, total_amount: doc.total_amount, deposit_amount: doc.deposit_amount }
    });
    await client.query("COMMIT");
    res.status(201).json({ document: doc });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal mencipta dokumen." });
  } finally {
    client.release();
  }
});

// Tukar Quotation -> Invois (1 klik seperti Niagawan)
app.post("/api/plus/documents/:id/convert", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const docId = Number(req.params.id);
  if (!docId) return res.status(400).json({ error: "ID dokumen tidak sah." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const qRes = await client.query(
      `SELECT id, doc_type, doc_no, customer_name, customer_phone, items, total_amount, notes
       FROM documents WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [docId, req.session.shopId]
    );
    const src = qRes.rows[0];
    if (!src) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Quotation tidak ditemui." });
    }
    const invNo = await nextDocumentNumber(client, req.session.shopId, "INV");
    const invShareToken = crypto.randomBytes(12).toString("hex");
    const invRes = await client.query(
      `INSERT INTO documents (shop_id, user_id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, doc_date)
       VALUES ($1, $2, 'invoice', $3, $4, $5, $6, $7::jsonb, $8, 0, $9, 'unpaid', CURRENT_DATE)
       RETURNING id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, created_at`,
      [
        req.session.shopId,
        req.session.userId,
        invNo,
        invShareToken,
        src.customer_name,
        src.customer_phone,
        JSON.stringify(src.items || []),
        Number(src.total_amount || 0).toFixed(2),
        src.notes ? `${src.notes} (Daripada ${src.doc_no})` : `Daripada ${src.doc_no}`
      ]
    );
    await client.query(`UPDATE documents SET status = 'paid', updated_at = NOW() WHERE id = $1 AND shop_id = $2`, [src.id, req.session.shopId]);
    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CONVERT_QUOTATION",
      entityType: "documents",
      entityId: invRes.rows[0].id,
      details: { from_quotation: src.doc_no, to_invoice: invNo }
    });
    await client.query("COMMIT");
    res.status(201).json({ invoice: invRes.rows[0] });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal menukar Quotation kepada Invois." });
  } finally {
    client.release();
  }
});

// Rekod Bayaran Separa / Deposit / Penuh & Jana Resit Bayaran (RC-xxxxxx)
app.post("/api/plus/documents/:id/payments", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const docId = Number(req.params.id);
  const { amount, paymentMethod, paymentDate, notes, recordToSales, proofImage } = req.body || {};
  const numAmount = Number(amount);
  if (!docId || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "Jumlah bayaran mesti lebih daripada RM 0." });
  }
  const rawProof = sanitizeProofDataUrl(proofImage);
  const cleanProof = rawProof
    ? await storeMediaPayload(rawProof, { shopId: req.session.shopId, folder: "proofs", prefix: "pay" })
    : null;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const docRes = await client.query(
      `SELECT id, doc_type, doc_no, customer_name, total_amount
       FROM documents WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [docId, req.session.shopId]
    );
    const doc = docRes.rows[0];
    if (!doc) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Dokumen tidak ditemui." });
    }

    const rcNo = await nextDocumentNumber(client, req.session.shopId, "RC");
    const payShareToken = crypto.randomBytes(12).toString("hex");
    const payRes = await client.query(
      `INSERT INTO document_payments (shop_id, document_id, user_id, receipt_no, share_token, amount, payment_method, payment_date, notes, proof_image)
       VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::date, CURRENT_DATE), $9, $10)
       RETURNING id, document_id, receipt_no, share_token, amount, payment_method, to_char(payment_date, 'YYYY-MM-DD') AS payment_date, notes, (proof_image IS NOT NULL) AS has_proof, created_at`,
      [
        req.session.shopId,
        docId,
        req.session.userId,
        rcNo,
        payShareToken,
        numAmount.toFixed(2),
        (paymentMethod || "Tunai").trim(),
        paymentDate || null,
        (notes || "").trim(),
        cleanProof
      ]
    );
    const payment = payRes.rows[0];

    const sumRes = await client.query(
      `SELECT COALESCE(SUM(amount), 0) AS total_paid
       FROM document_payments WHERE document_id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [docId, req.session.shopId]
    );
    const totalPaid = Number(sumRes.rows[0].total_paid || 0);
    const totalBill = Number(doc.total_amount || 0);
    const newStatus = totalBill > 0 && totalPaid >= totalBill ? "paid" : totalPaid > 0 ? "partial" : "unpaid";

    await client.query(
      `UPDATE documents SET deposit_amount = $1, status = $2, updated_at = NOW() WHERE id = $3 AND shop_id = $4`,
      [totalPaid.toFixed(2), newStatus, docId, req.session.shopId]
    );

    await client.query(
      `INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date))`,
      [
        req.session.shopId,
        req.session.userId,
        doc.customer_name,
        (paymentMethod || "Tunai").trim(),
        numAmount.toFixed(2),
        `Bayaran ${doc.doc_no} (${rcNo})${notes ? ` — ${notes.trim()}` : ""}`,
        paymentDate || null
      ]
    );

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "RECORD_PAYMENT",
      entityType: "document_payments",
      entityId: payment.id,
      details: { doc_no: doc.doc_no, receipt_no: rcNo, amount: payment.amount, new_status: newStatus }
    });

    await client.query("COMMIT");
    res.status(201).json({ payment, totalPaid, newStatus });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal merekod bayaran." });
  } finally {
    client.release();
  }
});

app.get("/api/files/proof/:id", ensureDb, requireAuth, async (req, res) => {
  const payId = Number(req.params.id);
  if (!payId) return res.status(400).send("ID bayaran tidak sah.");
  try {
    const r = await pool.query(
      `SELECT id, receipt_no, proof_image
       FROM document_payments
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [payId, req.session.shopId]
    );
    const row = r.rows[0];
    if (!row || !row.proof_image) return res.status(404).send("Slip bukti bayaran tidak ditemui.");
    return await streamStoredMedia(res, row.proof_image, "image/jpeg", `bukti-${row.receipt_no || payId}`);
  } catch (err) {
    console.error(err);
    return res.status(500).send("Gagal memuatkan slip bukti bayaran.");
  }
});

app.get("/api/plus/payments/:id/proof", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const payId = Number(req.params.id);
  if (!payId) return res.status(400).json({ error: "ID bayaran tidak sah." });
  try {
    const r = await pool.query(
      `SELECT id, receipt_no, proof_image
       FROM document_payments
       WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [payId, req.session.shopId]
    );
    const row = r.rows[0];
    if (!row || !row.proof_image) return res.status(404).json({ error: "Slip bukti bayaran tidak ditemui." });
    if (String(row.proof_image).startsWith("r2:")) {
      const isPdf = row.proof_image.toLowerCase().endsWith(".pdf");
      const ver = encodeURIComponent(row.proof_image.slice(-20));
      return res.json({
        proofImage: `/api/files/proof/${payId}?type=${isPdf ? "pdf" : "img"}&v=${ver}`,
        isPdf,
        receiptNo: row.receipt_no
      });
    }
    res.json({ proofImage: row.proof_image, receiptNo: row.receipt_no });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memuatkan slip bukti bayaran." });
  }
});

app.put("/api/plus/payments/:id/proof", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const payId = Number(req.params.id);
  const { proofImage } = req.body || {};
  const rawProof = sanitizeProofDataUrl(proofImage);
  if (!payId || !rawProof) {
    return res.status(400).json({ error: "Sila pilih gambar slip / bukti bayaran yang sah." });
  }
  try {
    const prevRes = await pool.query(
      `SELECT id, proof_image FROM document_payments WHERE id = $1 AND shop_id = $2 AND deleted_at IS NULL`,
      [payId, req.session.shopId]
    );
    if (!prevRes.rows[0]) return res.status(404).json({ error: "Rekod bayaran tidak ditemui." });
    const oldProof = prevRes.rows[0].proof_image;

    const storedProof = await storeMediaPayload(rawProof, {
      shopId: req.session.shopId,
      folder: "proofs",
      prefix: `pay_${payId}`
    });

    const r = await pool.query(
      `UPDATE document_payments
       SET proof_image = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL
       RETURNING id, receipt_no`,
      [storedProof, payId, req.session.shopId]
    );
    const row = r.rows[0];
    if (!row) return res.status(404).json({ error: "Rekod bayaran tidak ditemui." });

    if (oldProof && oldProof.startsWith("r2:") && storedProof.startsWith("r2:") && oldProof !== storedProof) {
      r2.deleteObject(oldProof.slice(3)).catch(() => {});
    }

    res.json({ ok: true, id: row.id, receiptNo: row.receipt_no, has_proof: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan slip bukti bayaran." });
  }
});

app.delete("/api/plus/payments/:id", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const payId = Number(req.params.id);
  if (!payId) return res.status(400).json({ error: "ID bayaran tidak sah." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const delRes = await client.query(
      `UPDATE document_payments SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL
       RETURNING id, document_id, receipt_no, amount`,
      [req.session.userId, payId, req.session.shopId]
    );
    const deleted = delRes.rows[0];
    if (!deleted) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod bayaran tidak ditemui." });
    }

    await client.query(
      `UPDATE sales SET deleted_at = NOW(), deleted_by = $1
       WHERE shop_id = $2 AND deleted_at IS NULL AND notes LIKE '%(' || $3 || ')%'`,
      [req.session.userId, req.session.shopId, deleted.receipt_no]
    );

    const sumRes = await client.query(
      `SELECT COALESCE(SUM(p.amount), 0) AS total_paid, d.total_amount
       FROM documents d
       LEFT JOIN document_payments p ON p.document_id = d.id AND p.deleted_at IS NULL
       WHERE d.id = $1 AND d.shop_id = $2
       GROUP BY d.total_amount`,
      [deleted.document_id, req.session.shopId]
    );
    if (sumRes.rows[0]) {
      const totalPaid = Number(sumRes.rows[0].total_paid || 0);
      const totalBill = Number(sumRes.rows[0].total_amount || 0);
      const newStatus = totalBill > 0 && totalPaid >= totalBill ? "paid" : totalPaid > 0 ? "partial" : "unpaid";
      await client.query(
        `UPDATE documents SET deposit_amount = $1, status = $2, updated_at = NOW() WHERE id = $3 AND shop_id = $4`,
        [totalPaid.toFixed(2), newStatus, deleted.document_id, req.session.shopId]
      );
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_PAYMENT",
      entityType: "document_payments",
      entityId: deleted.id,
      details: { receipt_no: deleted.receipt_no, amount: deleted.amount }
    });
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal memadam rekod bayaran." });
  } finally {
    client.release();
  }
});

app.put("/api/plus/documents/:id", ensureDb, requireAuth, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const docId = Number(req.params.id);
  const { docType, docDate, status, customerName, customerPhone, items, depositAmount, notes } = req.body || {};
  if (!docId) return res.status(400).json({ error: "ID dokumen tidak sah." });
  const validType = ["quotation", "invoice", "receipt"].includes(docType) ? docType : null;
  const validStatus = ["draft", "sent", "paid"].includes(status) ? status : null;
  let cleanItemsJson = null;
  let totalAmount = null;
  if (Array.isArray(items)) {
    const cleanItems = items
      .map((it) => ({
        name: String(it?.name || "").trim().slice(0, 3000),
        qty: Math.max(1, parseInt(it?.qty, 10) || 1),
        price: Number(it?.price || 0),
        warranty: String(it?.warranty || "").trim().slice(0, 40)
      }))
      .filter((it) => it.name);
    cleanItemsJson = JSON.stringify(cleanItems);
    totalAmount = Math.max(0, cleanItems.reduce((s, it) => s + it.qty * it.price, 0)).toFixed(2);
  }
  const cleanDeposit = depositAmount !== undefined ? Math.max(0, Number(depositAmount || 0)).toFixed(2) : null;
  try {
    const r = await pool.query(
      `UPDATE documents
       SET doc_type = COALESCE($1, doc_type),
           doc_date = COALESCE($2::date, doc_date),
           status = COALESCE($3, status),
           customer_name = COALESCE($4, customer_name),
           customer_phone = COALESCE($5, customer_phone),
           items = COALESCE($6::jsonb, items),
           total_amount = COALESCE($7, total_amount),
           deposit_amount = COALESCE($8, deposit_amount),
           notes = COALESCE($9, notes),
           updated_at = NOW()
       WHERE id = $10 AND shop_id = $11 AND deleted_at IS NULL
       RETURNING id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, updated_at`,
      [
        validType,
        docDate || null,
        validStatus,
        customerName ? customerName.trim().slice(0, 150) : null,
        customerPhone !== undefined ? String(customerPhone).trim().slice(0, 40) : null,
        cleanItemsJson,
        totalAmount,
        cleanDeposit,
        notes !== undefined ? String(notes).trim() : null,
        docId,
        req.session.shopId
      ]
    );
    const doc = r.rows[0];
    if (!doc) return res.status(404).json({ error: "Dokumen tidak ditemui." });
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_DOCUMENT",
      entityType: "documents",
      entityId: doc.id,
      details: { doc_no: doc.doc_no, status: doc.status }
    });
    res.json({ document: doc });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini dokumen." });
  }
});

app.delete("/api/plus/documents/:id", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["plus"]), async (req, res) => {
  const docId = Number(req.params.id);
  if (!docId) return res.status(400).json({ error: "ID tidak sah." });
  try {
    const r = await pool.query(
      `UPDATE documents SET deleted_at = NOW(), deleted_by = $1
       WHERE id = $2 AND shop_id = $3 AND deleted_at IS NULL RETURNING id, doc_no`,
      [req.session.userId, docId, req.session.shopId]
    );
    const deleted = r.rows[0];
    if (!deleted) return res.status(404).json({ error: "Dokumen tidak ditemui." });
    const payDelRes = await pool.query(
      `UPDATE document_payments SET deleted_at = NOW(), deleted_by = $1
       WHERE document_id = $2 AND shop_id = $3 AND deleted_at IS NULL
       RETURNING receipt_no`,
      [req.session.userId, docId, req.session.shopId]
    );
    for (const pr of payDelRes.rows) {
      await pool.query(
        `UPDATE sales SET deleted_at = NOW(), deleted_by = $1
         WHERE shop_id = $2 AND deleted_at IS NULL AND notes LIKE '%(' || $3 || ')%'`,
        [req.session.userId, req.session.shopId, pr.receipt_no]
      );
    }
    await pool.query(
      `UPDATE sales SET deleted_at = NOW(), deleted_by = $1
       WHERE shop_id = $2 AND deleted_at IS NULL AND notes LIKE 'Resit Rasmi ' || $3 || '%'`,
      [req.session.userId, req.session.shopId, deleted.doc_no]
    );
    await writeAuditLog(pool, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "SOFT_DELETE_DOCUMENT",
      entityType: "documents",
      entityId: deleted.id,
      details: { doc_no: deleted.doc_no }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memadam dokumen." });
  }
});

// --- SUPER ADMIN AUTH & FULL-CONTROL ROUTES (TERASING DARI AKAUN USER BIASA) ---
app.post("/api/admin/login", (req, res) => {
  const { username, password } = req.body || {};
  if (!safeEqualStr((username || "").trim().toLowerCase(), SUPER_ADMIN_USER.toLowerCase()) || !safeEqualStr(password || "", SUPER_ADMIN_PASSWORD)) {
    return res.status(401).json({ error: "Nama pengguna atau kata laluan Super Admin salah." });
  }
  setSuperAdminCookie(res, SUPER_ADMIN_USER);
  res.json({ ok: true, username: SUPER_ADMIN_USER });
});

app.post("/api/admin/logout", (req, res) => {
  clearSuperAdminCookie(res);
  res.json({ ok: true });
});

app.get("/api/admin/me", requireSuperAdmin, (req, res) => {
  res.json({ ok: true, username: req.superAdmin.username });
});

app.get("/api/admin/shops", ensureDb, requireSuperAdmin, async (req, res) => {
  try {
    const ym = getCurrentYearMonth();
    const result = await pool.query(
      `SELECT s.id, s.name, s.business_type, s.plan, s.requested_plan, s.upgrade_requested_at, s.trial_ends_at,
              s.ai_scan_count, s.ai_scan_limit, s.ai_scan_month, s.created_at,
              (SELECT u.name FROM users u WHERE u.shop_id = s.id AND u.role = 'owner' ORDER BY u.id ASC LIMIT 1) AS owner_name,
              (SELECT u.email FROM users u WHERE u.shop_id = s.id AND u.role = 'owner' ORDER BY u.id ASC LIMIT 1) AS owner_email,
              (SELECT COUNT(*)::int FROM users u WHERE u.shop_id = s.id) AS user_count,
              (SELECT COUNT(*)::int FROM sales sa WHERE sa.shop_id = s.id AND sa.deleted_at IS NULL) AS sales_count,
              (SELECT COUNT(*)::int FROM expenses ex WHERE ex.shop_id = s.id AND ex.deleted_at IS NULL) AS expenses_count
       FROM shops s
       ORDER BY s.id ASC`
    );

    const shops = result.rows.map((row) => {
      const sub = formatSubscription(row, true);
      return {
        id: row.id,
        name: row.name,
        businessType: row.business_type || "custom",
        ownerName: row.owner_name || "-",
        ownerEmail: row.owner_email || "-",
        userCount: row.user_count || 0,
        salesCount: row.sales_count || 0,
        expensesCount: row.expenses_count || 0,
        createdAt: row.created_at,
        ...sub
      };
    });

    const summary = {
      totalShops: shops.length,
      freeShops: shops.filter((s) => s.plan === "free").length,
      proShops: shops.filter((s) => s.plan === "pro").length,
      plusShops: shops.filter((s) => s.plan === "plus").length,
      upgradeRequests: shops.filter((s) => Boolean(s.requestedPlan)).length,
      trialShops: shops.filter((s) => s.plan === "trial" && !s.isExpired).length,
      expiredShops: shops.filter((s) => s.isExpired).length,
      totalAiScansThisMonth: shops.reduce((sum, s) => sum + s.aiScanUsed, 0),
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || "").trim()),
      currentMonth: ym
    };

    res.json({ shops, summary });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memuatkan senarai kedai." });
  }
});

app.patch("/api/admin/shops/:id", ensureDb, requireSuperAdmin, async (req, res) => {
  const shopId = Number(req.params.id);
  if (!Number.isInteger(shopId) || shopId <= 0) {
    return res.status(400).json({ error: "ID kedai tidak sah." });
  }
  const { plan, extendDays, resetAiQuota, aiScanLimit } = req.body || {};

  try {
    const sets = [];
    const params = [];
    let idx = 1;

    if (["free", "trial", "pro", "plus", "suspended"].includes(plan)) {
      sets.push(`plan = $${idx++}`);
      params.push(plan);
      sets.push(`requested_plan = NULL, upgrade_requested_at = NULL`);
    }
    if (Number.isInteger(Number(extendDays)) && Number(extendDays) > 0 && Number(extendDays) <= 3650) {
      sets.push(`trial_ends_at = GREATEST(NOW(), COALESCE(trial_ends_at, NOW())) + ($${idx++} || ' days')::interval`);
      params.push(String(Number(extendDays)));
      if (!plan) {
        sets.push(`plan = CASE WHEN plan = 'suspended' THEN 'trial' ELSE plan END`);
      }
    }
    if (resetAiQuota === true) {
      sets.push(`ai_scan_count = 0`);
    }
    if (aiScanLimit !== undefined && Number.isInteger(Number(aiScanLimit)) && Number(aiScanLimit) >= 0 && Number(aiScanLimit) <= 100000) {
      sets.push(`ai_scan_limit = $${idx++}`);
      params.push(Number(aiScanLimit));
    }

    if (sets.length === 0) {
      return res.status(400).json({ error: "Tiada perubahan diberikan." });
    }

    params.push(shopId);
    const upd = await pool.query(
      `UPDATE shops SET ${sets.join(", ")} WHERE id = $${idx}
       RETURNING id, name, plan, trial_ends_at, ai_scan_count, ai_scan_limit, ai_scan_month`,
      params
    );
    const updated = upd.rows[0];
    if (!updated) return res.status(404).json({ error: "Kedai tidak ditemui." });
    invalidateShopSubCache(shopId);

    res.json({ ok: true, shop: { id: updated.id, name: updated.name, ...formatSubscription(updated, true) } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini kedai." });
  }
});

app.delete("/api/admin/shops/:id", ensureDb, requireSuperAdmin, async (req, res) => {
  const shopId = Number(req.params.id);
  if (!Number.isInteger(shopId) || shopId <= 0) {
    return res.status(400).json({ error: "ID kedai tidak sah." });
  }
  try {
    const del = await pool.query(`DELETE FROM shops WHERE id = $1 RETURNING id, name`, [shopId]);
    if (!del.rows[0]) return res.status(404).json({ error: "Kedai tidak ditemui." });
    invalidateShopSubCache(shopId);
    res.json({ ok: true, deleted: del.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memadam kedai." });
  }
});

app.get("/api/admin/maintenance", ensureDb, requireSuperAdmin, async (req, res) => {
  const maint = await getMaintenanceState(true);
  res.json({ maintenance: { enabled: maint.enabled, message: maint.message, updatedAt: maint.updatedAt } });
});

app.put("/api/admin/maintenance", ensureDb, requireSuperAdmin, async (req, res) => {
  const { enabled, message } = req.body || {};
  const cleanEnabled = Boolean(enabled);
  const cleanMsg = (typeof message === "string" && message.trim() ? message.trim() : DEFAULT_MAINT_MSG).slice(0, 400);
  try {
    const val = { enabled: cleanEnabled, message: cleanMsg };
    const r = await pool.query(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('maintenance', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
       RETURNING value, updated_at`,
      [JSON.stringify(val)]
    );
    const row = r.rows[0];
    maintCache = {
      enabled: Boolean(row.value.enabled),
      message: row.value.message,
      updatedAt: new Date(row.updated_at).toISOString(),
      loadedAt: Date.now()
    };
    res.json({ ok: true, maintenance: { enabled: maintCache.enabled, message: maintCache.message, updatedAt: maintCache.updatedAt } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mengemas kini mod penyelenggaraan." });
  }
});

app.get("/api/admin/sales-config", requireSuperAdmin, async (req, res) => {
  const sales = await getSalesConfig(true);
  res.json({
    salesConfig: {
      whatsappNumber: sales.whatsappNumber,
      smeMonthly: sales.smeMonthly,
      smeYearly: sales.smeYearly,
      plusMonthly: sales.plusMonthly,
      plusYearly: sales.plusYearly,
      promoNote: sales.promoNote
    }
  });
});

app.put("/api/admin/sales-config", requireSuperAdmin, async (req, res) => {
  const body = req.body || {};
  const nextVal = {
    whatsappNumber: String(body.whatsappNumber || DEFAULT_SALES_CONFIG.whatsappNumber).replace(/[^\d+]/g, "").slice(0, 20) || DEFAULT_SALES_CONFIG.whatsappNumber,
    smeMonthly: Math.max(1, Number(body.smeMonthly) || DEFAULT_SALES_CONFIG.smeMonthly),
    smeYearly: Math.max(1, Number(body.smeYearly) || DEFAULT_SALES_CONFIG.smeYearly),
    plusMonthly: Math.max(1, Number(body.plusMonthly) || DEFAULT_SALES_CONFIG.plusMonthly),
    plusYearly: Math.max(1, Number(body.plusYearly) || DEFAULT_SALES_CONFIG.plusYearly),
    promoNote: (typeof body.promoNote === "string" && body.promoNote.trim() ? body.promoNote.trim() : DEFAULT_SALES_CONFIG.promoNote).slice(0, 300)
  };
  try {
    if (process.env.DATABASE_URL) {
      await pool.query(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES ('sales_config', $1::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [JSON.stringify(nextVal)]
      );
    }
    salesConfigCache = { ...nextVal, loadedAt: Date.now() };
    res.json({ ok: true, salesConfig: nextVal });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan tetapan jualan & WhatsApp." });
  }
});

// --- PENGURUSAN STORAN CLOUDFLARE R2 & MIGRASI TANPA HILANG DATA (SUPER ADMIN) ---
app.get("/api/admin/r2-status", ensureDb, requireSuperAdmin, async (req, res) => {
  try {
    await loadR2SettingsFromDb(true);
    const cfg = r2.getActiveConfig();
    const [recStat, payStat] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE image_data LIKE 'data:%')::int AS pg_count,
           COUNT(*) FILTER (WHERE image_data LIKE 'r2:%')::int AS r2_count,
           COALESCE(SUM(OCTET_LENGTH(image_data)) FILTER (WHERE image_data LIKE 'data:%'), 0)::bigint AS pg_bytes
         FROM receipts WHERE deleted_at IS NULL`
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE proof_image LIKE 'data:%')::int AS pg_count,
           COUNT(*) FILTER (WHERE proof_image LIKE 'r2:%')::int AS r2_count,
           COALESCE(SUM(OCTET_LENGTH(proof_image)) FILTER (WHERE proof_image LIKE 'data:%'), 0)::bigint AS pg_bytes
         FROM document_payments WHERE deleted_at IS NULL AND proof_image IS NOT NULL AND proof_image <> ''`
      )
    ]);
    const rRow = recStat.rows[0] || {};
    const pRow = payStat.rows[0] || {};
    const totalPgCount = Number(rRow.pg_count || 0) + Number(pRow.pg_count || 0);
    const totalR2Count = Number(rRow.r2_count || 0) + Number(pRow.r2_count || 0);
    const totalPgBytes = Number(rRow.pg_bytes || 0) + Number(pRow.pg_bytes || 0);

    res.json({
      configured: Boolean(cfg),
      source: cfg ? cfg.source : "none",
      config: cfg
        ? {
            accountId: cfg.accountId,
            bucketName: cfg.bucketName,
            accessKeyId: cfg.accessKeyId,
            hasSecretKey: Boolean(cfg.secretAccessKey),
            maskedSecret: cfg.secretAccessKey ? "••••••••" + cfg.secretAccessKey.slice(-4) : "",
            endpoint: cfg.endpoint || ""
          }
        : null,
      stats: {
        receiptsPg: Number(rRow.pg_count || 0),
        receiptsR2: Number(rRow.r2_count || 0),
        proofsPg: Number(pRow.pg_count || 0),
        proofsR2: Number(pRow.r2_count || 0),
        totalPgCount,
        totalR2Count,
        totalPgMb: Number((totalPgBytes / (1024 * 1024)).toFixed(2))
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan status storan Cloudflare R2." });
  }
});

app.put("/api/admin/r2-config", ensureDb, requireSuperAdmin, async (req, res) => {
  const { accountId, accessKeyId, secretAccessKey, bucketName, endpoint } = req.body || {};
  const cleanAccountId = String(accountId || "").trim();
  const cleanAccessKeyId = String(accessKeyId || "").trim();
  const cleanBucketName = String(bucketName || "").trim();
  const cleanEndpoint = String(endpoint || "").trim();
  let cleanSecret = String(secretAccessKey || "").trim();

  if (!cleanAccountId || !cleanAccessKeyId || !cleanBucketName) {
    return res.status(400).json({ error: "Account ID, Access Key ID, dan Nama Bucket R2 diperlukan." });
  }

  try {
    const existingRes = await pool.query(`SELECT value FROM system_settings WHERE key = 'r2_config' LIMIT 1`);
    const prevCfg = existingRes.rows[0]?.value || null;
    if (!cleanSecret && prevCfg?.secretAccessKey) {
      cleanSecret = String(prevCfg.secretAccessKey).trim();
    }
    if (!cleanSecret) {
      return res.status(400).json({ error: "Secret Access Key R2 diperlukan." });
    }

    const candidate = {
      enabled: true,
      accountId: cleanAccountId,
      accessKeyId: cleanAccessKeyId,
      secretAccessKey: cleanSecret,
      bucketName: cleanBucketName,
      endpoint: cleanEndpoint
    };

    // Uji sambungan ke bucket R2 dahulu sebelum simpan & aktifkan supaya sistem live tidak terganggu jika tersalah kunci
    r2.setDbR2Config(candidate);
    try {
      await r2.testConnection();
    } catch (testErr) {
      r2.setDbR2Config(prevCfg && prevCfg.enabled !== false ? prevCfg : null);
      return res.status(400).json({
        error: `Pengesahan Cloudflare R2 gagal. Sila semak semula kunci & nama bucket: ${testErr.message}`
      });
    }

    await pool.query(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('r2_config', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(candidate)]
    );
    r2SettingsLoaded = true;
    res.json({ ok: true, message: "Sambungan Cloudflare R2 disahkan dan diaktifkan!" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan konfigurasi Cloudflare R2." });
  }
});

app.post("/api/admin/r2-test", ensureDb, requireSuperAdmin, async (req, res) => {
  try {
    await loadR2SettingsFromDb(true);
    if (!r2.isConfigured()) {
      return res.status(400).json({ error: "Cloudflare R2 belum dikonfigurasi." });
    }
    await r2.testConnection();
    res.json({ ok: true, message: "Sambungan ke bucket Cloudflare R2 berjaya!" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/admin/r2-migrate", ensureDb, requireSuperAdmin, async (req, res) => {
  try {
    await loadR2SettingsFromDb(true);
    if (!r2.isConfigured()) {
      return res.status(400).json({ error: "Sila lengkapkan & sahkan konfigurasi Cloudflare R2 terlebih dahulu." });
    }
    await r2.testConnection();

    const batchLimit = Math.min(50, Math.max(5, Number(req.body?.batchSize) || 25));
    let migratedReceipts = 0;
    let migratedProofs = 0;
    let failedCount = 0;

    // 1. Pindahkan resit perbelanjaan (receipts.image_data)
    const recRows = await pool.query(
      `SELECT id, shop_id, expense_id, image_data
       FROM receipts
       WHERE deleted_at IS NULL AND image_data LIKE 'data:%'
       ORDER BY id ASC
       LIMIT $1`,
      [batchLimit]
    );

    for (const row of recRows.rows) {
      try {
        const up = await r2.uploadDataUrl(row.image_data, {
          shopId: row.shop_id,
          folder: "receipts",
          prefix: `exp_${row.expense_id || row.id}`
        });
        if (!up) {
          failedCount++;
          continue;
        }
        // Sahkan fail benar-benar wujud dengan saiz tepat di R2 sebelum gantikan rekod PostgreSQL
        const head = await r2.headObject(up.key);
        if (!head || head.contentLength !== up.size) {
          failedCount++;
          continue;
        }
        await pool.query(`UPDATE receipts SET image_data = $1 WHERE id = $2`, [up.ref, row.id]);
        migratedReceipts++;
      } catch (e) {
        console.error(`[R2 Migrate] Gagal resit #${row.id}:`, e.message);
        failedCount++;
      }
    }

    // 2. Pindahkan bukti bayaran invois (document_payments.proof_image)
    const remainingSlots = Math.max(0, batchLimit - recRows.rows.length);
    if (remainingSlots > 0) {
      const payRows = await pool.query(
        `SELECT id, shop_id, proof_image
         FROM document_payments
         WHERE deleted_at IS NULL AND proof_image LIKE 'data:%'
         ORDER BY id ASC
         LIMIT $1`,
        [remainingSlots]
      );
      for (const row of payRows.rows) {
        try {
          const up = await r2.uploadDataUrl(row.proof_image, {
            shopId: row.shop_id,
            folder: "proofs",
            prefix: `pay_${row.id}`
          });
          if (!up) {
            failedCount++;
            continue;
          }
          const head = await r2.headObject(up.key);
          if (!head || head.contentLength !== up.size) {
            failedCount++;
            continue;
          }
          await pool.query(`UPDATE document_payments SET proof_image = $1 WHERE id = $2`, [up.ref, row.id]);
          migratedProofs++;
        } catch (e) {
          console.error(`[R2 Migrate] Gagal bukti bayaran #${row.id}:`, e.message);
          failedCount++;
        }
      }
    }

    const [remRec, remPay] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS c FROM receipts WHERE deleted_at IS NULL AND image_data LIKE 'data:%'`),
      pool.query(`SELECT COUNT(*)::int AS c FROM document_payments WHERE deleted_at IS NULL AND proof_image LIKE 'data:%'`)
    ]);
    const remainingPg = Number(remRec.rows[0]?.c || 0) + Number(remPay.rows[0]?.c || 0);

    res.json({
      ok: true,
      migratedReceipts,
      migratedProofs,
      migratedTotal: migratedReceipts + migratedProofs,
      failedCount,
      remainingPg
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || "Gagal menjalankan migrasi ke Cloudflare R2." });
  }
});

// --- AUDIT LOG (KHUSUS OWNER LEVEL 2 & LEVEL 3 — SEMAKAN AKTIVITI STAFF SIAP TARIKH & MASA) ---
app.get("/api/audit-log", ensureDb, requireAuth, requireOwner, requireActiveSubscription, requirePlan(["pro", "plus"]), async (req, res) => {
  try {
    const role = String(req.query.role || "all").trim().toLowerCase();
    const userId = Number(req.query.userId || 0) || 0;
    const category = String(req.query.category || "all").trim().toLowerCase();
    const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dateFrom || "")) ? String(req.query.dateFrom) : "";
    const dateTo = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dateTo || "")) ? String(req.query.dateTo) : "";
    const q = String(req.query.q || "").trim().slice(0, 120);
    const limit = Math.min(500, Math.max(10, Number(req.query.limit || 200) || 200));

    const where = ["a.shop_id = $1"];
    const params = [req.session.shopId];
    let idx = 2;

    if (role === "staff" || role === "owner") {
      where.push(`a.user_role = $${idx++}`);
      params.push(role);
    }
    if (userId > 0) {
      where.push(`a.user_id = $${idx++}`);
      params.push(userId);
    }
    if (category === "alerts") {
      where.push(`(a.action LIKE 'UPDATE_%' OR a.action LIKE 'SOFT_DELETE_%' OR a.action LIKE 'DELETE_%')`);
    } else if (category === "sales") {
      where.push(`a.entity_type = 'sales'`);
    } else if (category === "expenses") {
      where.push(`a.entity_type = 'expenses'`);
    } else if (category === "auth") {
      where.push(`a.action IN ('LOGIN', 'LOGOUT', 'REGISTER_SHOP', 'CREATE_STAFF', 'UPDATE_SHOP_SETTINGS')`);
    } else if (category === "plus") {
      where.push(`a.entity_type IN ('inventory_items', 'jobsheets', 'documents', 'document_payments', 'spare_part_orders')`);
    } else if (category === "supplier") {
      where.push(`(a.entity_type = 'spare_part_orders' OR a.action = 'PAY_SUPPLIER_EXPENSE')`);
    }
    if (dateFrom) {
      where.push(`(a.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date >= $${idx++}::date`);
      params.push(dateFrom);
    }
    if (dateTo) {
      where.push(`(a.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date <= $${idx++}::date`);
      params.push(dateTo);
    }
    if (q) {
      where.push(`(COALESCE(u.name, '') ILIKE $${idx} OR a.user_email ILIKE $${idx} OR a.action ILIKE $${idx} OR a.details::text ILIKE $${idx})`);
      params.push(`%${q}%`);
      idx++;
    }

    params.push(limit);
    const [logsRes, usersRes] = await Promise.all([
      pool.query(
        `SELECT a.id, a.user_id, COALESCE(u.name, a.user_email) AS user_name,
                a.user_email, a.user_role, a.action, a.entity_type, a.entity_id, a.details, a.created_at
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE ${where.join(" AND ")}
         ORDER BY a.created_at DESC
         LIMIT $${idx}`,
        params
      ),
      pool.query(
        `SELECT id, name, email, role
         FROM users
         WHERE shop_id = $1
         ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, name ASC`,
        [req.session.shopId]
      )
    ]);

    const logs = logsRes.rows;
    const staffActions = logs.filter((l) => l.user_role !== "owner").length;
    const staffEdits = logs.filter(
      (l) => l.user_role !== "owner" && /^(UPDATE_|SOFT_DELETE_|DELETE_)/.test(String(l.action || ""))
    ).length;

    res.json({
      logs,
      summary: {
        total: logs.length,
        staffActions,
        staffEdits
      },
      users: usersRes.rows
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal membaca audit log." });
  }
});

// --- PAUTAN AWAM SALINAN PDF / JOBSHEET PELANGGAN ---
function escHtmlServer(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

app.get("/jobsheet/:token", ensureDb, async (req, res) => {
  const token = String(req.params.token || "").trim();
  if (!/^[a-f0-9]{16,64}$/i.test(token)) {
    return res.status(404).send("Salinan Jobsheet tidak ditemui.");
  }
  try {
    const r = await pool.query(
      `SELECT j.job_no, j.customer_name, j.customer_phone, j.customer_email,
              j.equipment_type, j.brand, j.device_model, j.serial_no, j.accessories,
              j.problem_desc, j.diagnosis, j.received_by, j.status,
              j.estimated_cost, j.deposit_paid, j.discount, j.final_cost, j.created_at, j.updated_at,
              s.name AS shop_name, s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms
       FROM jobsheets j
       JOIN shops s ON s.id = j.shop_id
       WHERE j.share_token = $1 AND j.deleted_at IS NULL
       LIMIT 1`,
      [token]
    );
    const j = r.rows[0];
    if (!j) return res.status(404).send("Salinan Jobsheet tidak ditemui atau telah dipadam.");

    const statusOrder = ["diterima", "dalam_proses", "siap", "diambil"];
    const statusMeta = {
      diterima: { label: "Diterima", desc: "Peranti anda telah diterima dan didaftarkan di kedai.", color: "#2563eb", bg: "#dbeafe", stepIdx: 0 },
      diagnose: { label: "Dalam Pemeriksaan (Diagnose)", desc: "Peranti anda sedang diperiksa oleh juruteknik untuk mengenal pasti punca masalah.", color: "#d97706", bg: "#fef3c7", stepIdx: 1 },
      waiting_customer: { label: "Menunggu Pengesahan Pelanggan", desc: "Menunggu pengesahan daripada anda sebelum pembaikan diteruskan.", color: "#7c3aed", bg: "#ede9fe", stepIdx: 1 },
      waiting_stock: { label: "Menunggu Stok / Alat Ganti", desc: "Menunggu stok alat ganti tiba untuk meneruskan pembaikan.", color: "#7c3aed", bg: "#ede9fe", stepIdx: 1 },
      dalam_proses: { label: "Sedang Dibaiki", desc: "Juruteknik kami sedang membaiki peranti anda.", color: "#d97706", bg: "#fef3c7", stepIdx: 1 },
      proceed_repair: { label: "Sedang Dibaiki", desc: "Juruteknik kami sedang membaiki peranti anda.", color: "#d97706", bg: "#fef3c7", stepIdx: 1 },
      testing_qc: { label: "Ujian & Kawalan Kualiti (QC)", desc: "Pembaikan selesai dan sedang menjalani ujian kualiti (QC).", color: "#0284c7", bg: "#e0f2fe", stepIdx: 1 },
      siap: { label: "Siap - Sedia Diambil", desc: "Peranti anda sudah siap! Sila datang ambil bersama salinan Jobsheet ini.", color: "#15803d", bg: "#dcfce7", stepIdx: 2 },
      ready_pickup: { label: "Siap - Sedia Diambil", desc: "Peranti anda sudah siap dan sedia untuk diambil di kedai.", color: "#15803d", bg: "#dcfce7", stepIdx: 2 },
      diambil: { label: "Sudah Diambil", desc: "Peranti telah diserahkan kepada pelanggan. Terima kasih!", color: "#475569", bg: "#e2e8f0", stepIdx: 3 },
      cannot_repair: { label: "Tidak Dapat Dibaiki", desc: "Peranti tidak dapat dibaiki. Sila hubungi kedai untuk maklumat lanjut.", color: "#dc2626", bg: "#fee2e2", stepIdx: 3 },
      cancel_repair: { label: "Pembaikan Dibatalkan", desc: "Pembaikan telah dibatalkan.", color: "#dc2626", bg: "#fee2e2", stepIdx: 3 },
      disposed: { label: "Dilupuskan", desc: "Peranti telah dilupuskan mengikut rekod kedai.", color: "#475569", bg: "#e2e8f0", stepIdx: 3 },
      case_closed: { label: "Kes Ditutup", desc: "Kes pembaikan telah ditutup.", color: "#475569", bg: "#e2e8f0", stepIdx: 3 }
    };
    const stepLabels = { diterima: "Diterima", dalam_proses: "Dalam Proses", siap: "Siap", diambil: "Selesai / Diambil" };
    const curStatus = statusMeta[j.status] ? j.status : "diterima";
    const curMeta = statusMeta[curStatus];
    const curStepIdx = typeof curMeta.stepIdx === "number" ? curMeta.stepIdx : statusOrder.indexOf(curStatus);
    const upd = new Date(j.updated_at || j.created_at || Date.now());
    const updFmt = upd.toLocaleString("ms-MY", {
      timeZone: "Asia/Kuala_Lumpur",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
    const shopWaDigits = String(j.shop_phone || "").split("/")[0].trim().replace(/[^\d]/g, "");
    const shopWaNumber = shopWaDigits ? (shopWaDigits.startsWith("0") ? "60" + shopWaDigits.slice(1) : shopWaDigits) : "";
    const shopWaBtn = shopWaNumber
      ? `<a href="https://wa.me/${shopWaNumber}?text=${encodeURIComponent(`Hi ${j.shop_name}, saya ingin bertanya mengenai Jobsheet ${j.job_no}.`)}" target="_blank" style="text-decoration:none;padding:9px 14px;border-radius:10px;background:#16a34a;color:#fff;font-weight:700;font-size:0.85rem;">WhatsApp Kedai</a>`
      : "";
    const stepsHtml = statusOrder
      .map((key, idx) => {
        const done = idx <= curStepIdx;
        const active = idx === curStepIdx;
        return `<div style="flex:1;text-align:center;position:relative;">
          <div style="width:28px;height:28px;margin:0 auto 6px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;background:${done ? curMeta.color : "#e2e8f0"};color:${done ? "#fff" : "#64748b"};${active ? "box-shadow:0 0 0 4px " + curMeta.bg + ";" : ""}">${done ? "&#10003;" : idx + 1}</div>
          <div style="font-size:11.5px;font-weight:${active ? "700" : "600"};color:${done ? "#0f172a" : "#94a3b8"};">${stepLabels[key] || statusMeta[key].label}</div>
        </div>`;
      })
      .join("");

    const acc = j.accessories && typeof j.accessories === "object" ? j.accessories : {};
    const badge = (ok) =>
      ok
        ? '<span style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#15803d;color:#fff;font-size:11px;font-weight:700;">&#10003;</span>'
        : '<span style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#dc2626;color:#fff;font-size:11px;font-weight:700;">&#10005;</span>';

    const d = new Date(j.created_at || Date.now());
    const dateFmt = `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
    const fmtRM = (n) => `RM ${Number(n || 0).toFixed(2)}`;
    const totalCharges = Number(j.final_cost > 0 ? j.final_cost : j.estimated_cost || 0);
    const shopAddr = (j.shop_address || "").split(/\r?\n/).filter(Boolean).map(escHtmlServer).join("<br/>");
    const logoHtml = j.logo_data
      ? `<img src="${j.logo_data}" alt="Logo" style="width:74px;height:74px;object-fit:contain;margin-right:14px;" />`
      : "";
    const termsLines = (j.jobsheet_terms || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const termsHtml = termsLines.length
      ? `<div style="margin-top:30px;color:#555;font-size:11.5px;line-height:1.5;">
           <div style="font-weight:700;letter-spacing:0.4px;margin-bottom:6px;">SERVICE TERM &amp; CONDITION</div>
           ${termsLines.map((line) => `<p style="margin:3px 0;">${escHtmlServer(line)}</p>`).join("")}
         </div>`
      : "";

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.send(`<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>JOBSHEET ${escHtmlServer(j.job_no)} — ${escHtmlServer(j.shop_name)}</title>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js"></script>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: "Times New Roman", Georgia, serif; color: #111; margin: 0; padding: 16px; background: #f1f5f9; }
    .toolbar { max-width: 794px; margin: 0 auto 14px; display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; font-family: system-ui, -apple-system, sans-serif; }
    .toolbar button { padding: 10px 16px; border-radius: 10px; border: none; background: #2563eb; color: #fff; font-weight: 700; font-size: 0.9rem; cursor: pointer; }
    .toolbar button.sec { background: #fff; color: #0f172a; border: 1px solid #cbd5e1; }
    .tracker-card { max-width: 794px; margin: 0 auto 16px; background: #fff; border-radius: 14px; padding: 18px 20px; box-shadow: 0 8px 24px rgba(15,23,42,0.08); font-family: system-ui, -apple-system, sans-serif; box-sizing: border-box; }
    .sheet { max-width: 794px; margin: 0 auto; background: #fff; padding: 28px 30px; border-radius: 8px; box-shadow: 0 8px 28px rgba(15,23,42,0.08); box-sizing: border-box; }
    .header { display: flex; align-items: center; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 18px; }
    .shop-meta { font-size: 13px; line-height: 1.4; }
    .shop-meta strong { font-size: 15px; display: block; }
    .title-bar { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 16px; }
    .title-bar .center { flex: 1; text-align: center; font-size: 17px; letter-spacing: 1px; }
    .title-bar .jobno { font-size: 16px; white-space: nowrap; }
    .title-bar .jobno span { color: #dc2626; font-size: 20px; font-weight: 700; }
    .grid2 { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 20px; margin-bottom: 22px; font-size: 13.5px; }
    .sec-title { font-size: 13px; letter-spacing: 0.4px; margin-bottom: 8px; font-weight: 600; }
    table.kv { width: 100%; border-collapse: collapse; }
    table.kv td { padding: 3px 4px; vertical-align: top; }
    table.kv td.lbl { width: 115px; }
    table.kv td.sep { width: 12px; }
    .eq-grid { display: grid; grid-template-columns: 1fr 0.85fr 1.15fr; gap: 6px 12px; font-size: 13.5px; margin-bottom: 22px; }
    .acc-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px 12px; font-size: 13.5px; margin-bottom: 24px; }
    .acc-item { display: flex; align-items: center; gap: 6px; }
    @media (max-width: 640px) {
      .sheet { padding: 18px; }
      .grid2, .eq-grid { grid-template-columns: 1fr; }
      .acc-grid { grid-template-columns: repeat(2, 1fr); }
    }
    @media print {
      body { padding: 0; background: #fff; }
      .toolbar, .tracker-card { display: none !important; }
      .sheet { box-shadow: none; padding: 0; border-radius: 0; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="tracker-card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
      <div>
        <div style="font-size:12px;color:#64748b;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Status Semasa Jobsheet ${escHtmlServer(j.job_no)}</div>
        <div style="margin-top:4px;display:inline-block;padding:4px 12px;border-radius:999px;background:${curMeta.bg};color:${curMeta.color};font-weight:700;font-size:14px;">${curMeta.label}</div>
      </div>
      <div style="text-align:right;font-size:12px;color:#64748b;">
        <div>Dikemas kini: <strong>${escHtmlServer(updFmt)}</strong></div>
      </div>
    </div>
    <div style="display:flex;align-items:flex-start;gap:6px;margin:12px 0 14px;">
      ${stepsHtml}
    </div>
    <div style="font-size:13px;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;">
      <div>${curMeta.desc}</div>
      ${j.diagnosis ? `<div style="margin-top:6px;"><strong>Laporan Baiki:</strong> ${escHtmlServer(j.diagnosis)}</div>` : ""}
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;justify-content:flex-end;">
      <button type="button" onclick="window.location.replace(window.location.pathname + '?t=' + Date.now())" style="padding:9px 14px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;font-weight:700;font-size:0.85rem;cursor:pointer;">Semak Status Terkini</button>
      ${shopWaBtn}
    </div>
  </div>

  <div class="toolbar">
    <button type="button" id="btnDownloadPdf">Muat Turun PDF</button>
    <button type="button" class="sec" onclick="window.print()">Cetak</button>
  </div>
  <div id="jobsheetDoc" class="sheet">
    <div class="header">
      ${logoHtml}
      <div class="shop-meta">
        <strong>${escHtmlServer((j.shop_name || "").toUpperCase())}</strong>
        ${shopAddr ? `<div>${shopAddr}</div>` : ""}
        ${j.shop_phone ? `<div>${escHtmlServer(j.shop_phone)}</div>` : ""}
        ${j.shop_email ? `<div>${escHtmlServer(j.shop_email)}</div>` : ""}
      </div>
    </div>

    <div class="title-bar">
      <div style="width:90px;"></div>
      <div class="center">JOBSHEET</div>
      <div class="jobno">No : <span>${escHtmlServer(j.job_no)}</span></div>
    </div>

    <div class="grid2">
      <div>
        <div class="sec-title">CUSTOMER DETAIL</div>
        <table class="kv">
          <tr><td class="lbl">Name</td><td class="sep">:</td><td>${escHtmlServer(j.customer_name)}</td></tr>
          <tr><td class="lbl">Phone No.</td><td class="sep">:</td><td>${escHtmlServer(j.customer_phone || "-")}</td></tr>
          <tr><td class="lbl">Email</td><td class="sep">:</td><td>${escHtmlServer(j.customer_email || "")}</td></tr>
        </table>
      </div>
      <div>
        <div class="sec-title">SERVICE DETAIL</div>
        <table class="kv">
          <tr><td class="lbl">Received</td><td class="sep">:</td><td>${dateFmt}${j.received_by ? ` / ${escHtmlServer(j.received_by.toUpperCase())}` : ""}</td></tr>
          <tr><td class="lbl">Status</td><td class="sep">:</td><td><strong>${escHtmlServer((curMeta.label || j.status || "diterima").toUpperCase())}</strong></td></tr>
        </table>
      </div>
    </div>

    <div class="sec-title">EQUIPMENT DETAIL</div>
    <div class="eq-grid">
      <div>Equipment : ${escHtmlServer(j.equipment_type || "-")}</div>
      <div>Brand : ${escHtmlServer(j.brand || "-")}</div>
      <div>Model No : ${escHtmlServer(j.device_model || "-")}</div>
      <div>S/N : <strong>${escHtmlServer(j.serial_no || "-")}</strong></div>
      <div class="acc-item">Post : ${badge(acc.post)}</div>
      <div class="acc-item">Warranty : ${badge(acc.warranty)}</div>
    </div>

    <div class="sec-title">ACCESSORIES ATTACHED</div>
    <div class="acc-grid">
      <div class="acc-item">Adaptor : ${badge(acc.adaptor)}</div>
      <div class="acc-item">Battery : ${badge(acc.battery)}</div>
      <div class="acc-item">Bag : ${badge(acc.bag)}</div>
      <div class="acc-item">Case : ${badge(acc.case)}</div>
      <div class="acc-item">HDD : ${badge(acc.hdd)}</div>
      <div class="acc-item">RAM : ${badge(acc.ram)}</div>
    </div>

    <table class="kv" style="font-size:13.5px;">
      <tr><td class="lbl">Problem Reported</td><td class="sep">:</td><td>${escHtmlServer(j.problem_desc || "-")}</td></tr>
      <tr><td class="lbl">Repair Report</td><td class="sep">:</td><td>${escHtmlServer(j.diagnosis || "")}</td></tr>
      <tr><td class="lbl">Reported By</td><td class="sep">:</td><td>${escHtmlServer(j.received_by || "")}</td></tr>
    </table>

    ${termsHtml}
  </div>
  <script>
    document.getElementById("btnDownloadPdf").addEventListener("click", function () {
      var el = document.getElementById("jobsheetDoc");
      if (typeof html2pdf !== "undefined") {
        html2pdf().set({
          margin: 10,
          filename: "JOBSHEET-${escHtmlServer(j.job_no)}.pdf",
          image: { type: "jpeg", quality: 0.98 },
          html2canvas: { scale: 2, useCORS: true },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }
        }).from(el).save();
      } else {
        window.print();
      }
    });
  </script>
</body>
</html>`);
  } catch (err) {
    console.error(err);
    res.status(500).send("Ralat pelayan semasa memuatkan Jobsheet.");
  }
});

function numberToRinggitWordsServer(amount) {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const belowThousand = (n) => {
    if (n === 0) return "";
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "");
    return ones[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + belowThousand(n % 100) : "");
  };
  const toWords = (n) => {
    if (n === 0) return "Zero";
    let res = "";
    const millions = Math.floor(n / 1000000);
    const thousands = Math.floor((n % 1000000) / 1000);
    const rest = n % 1000;
    if (millions) res += belowThousand(millions) + " Million ";
    if (thousands) res += belowThousand(thousands) + " Thousand ";
    if (rest) res += belowThousand(rest);
    return res.trim();
  };
  const val = Math.max(0, Number(amount || 0));
  const whole = Math.floor(val);
  const cents = Math.round((val - whole) * 100);
  const rmText = `${toWords(whole)} Ringgit Malaysia`;
  return cents > 0 ? `${rmText} And ${toWords(cents)} Cents Only` : `${rmText} Only`;
}

function renderPublicA4DocumentHtml({ shop, docNo, typeLabel, termsLabel, dateFmt, customerName, customerPhone, rowsHtml, words, notes, summaryRowsHtml, bankDetails, termsText, filenamePrefix }) {
  const shopName = String(shop.shop_name || "KiraKedai").toUpperCase();
  const logoHtml = shop.logo_data
    ? `<img src="${shop.logo_data}" alt="Logo" style="max-width:68px;max-height:68px;object-fit:contain;" />`
    : `<div style="width:56px;height:56px;border:1.5px solid #111;display:grid;place-items:center;font-weight:800;font-size:18px;">${escHtmlServer(shopName.slice(0, 2))}</div>`;
  const addrHtml = shop.shop_address ? escHtmlServer(shop.shop_address).replace(/\r?\n/g, "<br/>") : "";
  const contactParts = [];
  if (shop.shop_phone) contactParts.push(`Phone: ${escHtmlServer(shop.shop_phone)}`);
  if (shop.shop_email) contactParts.push(`email: ${escHtmlServer(shop.shop_email)}`);
  const defaultTerms = "1. Goods sold are neither returnable nor refundable.\n2. Please keep this document for warranty & future reference.";
  const termsHtml = escHtmlServer(termsText || defaultTerms).replace(/\r?\n/g, "<br/>");
  const bankHtml = bankDetails
    ? `<div style="margin-bottom:6px;font-size:10.5px;">${escHtmlServer(bankDetails).replace(/\r?\n/g, "<br/>")}</div>`
    : "";
  const shopWaDigits = String(shop.shop_phone || "").split("/")[0].trim().replace(/[^\d]/g, "");
  const shopWaNumber = shopWaDigits ? (shopWaDigits.startsWith("0") ? "60" + shopWaDigits.slice(1) : shopWaDigits) : "";
  const shopWaBtn = shopWaNumber
    ? `<a href="https://wa.me/${shopWaNumber}?text=${encodeURIComponent(`Hi ${shop.shop_name}, saya ingin bertanya mengenai ${typeLabel} ${docNo}.`)}" target="_blank" style="text-decoration:none;padding:9px 14px;border-radius:10px;background:#16a34a;color:#fff;font-weight:700;font-size:0.88rem;">WhatsApp Kedai</a>`
    : "";

  return `<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtmlServer(typeLabel)} ${escHtmlServer(docNo)} — ${escHtmlServer(shopName)}</title>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js"></script>
  <style>
    @page { size: A4; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 16px; background: #f1f5f9; }
    .toolbar { max-width: 794px; margin: 0 auto 14px; display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }
    .toolbar button { padding: 10px 16px; border-radius: 10px; border: none; background: #2563eb; color: #fff; font-weight: 700; font-size: 0.9rem; cursor: pointer; }
    .toolbar button.sec { background: #fff; color: #0f172a; border: 1px solid #cbd5e1; }
    .sheet { max-width: 794px; margin: 0 auto; background: #fff; padding: 26px 28px; border-radius: 8px; box-shadow: 0 8px 28px rgba(15,23,42,0.08); box-sizing: border-box; font-size: 12px; line-height: 1.45; }
    @media (max-width: 640px) { .sheet { padding: 16px; } }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none; }
      .sheet { box-shadow: none; padding: 0; border-radius: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    ${shopWaBtn}
    <button type="button" class="sec" onclick="window.print()">Cetak</button>
    <button type="button" id="btnDownloadPdf">Muat Turun PDF</button>
  </div>
  <div class="sheet" id="a4Doc">
    <div style="display:flex;gap:12px;align-items:flex-start;padding-bottom:10px;border-bottom:1.5px solid #111;">
      <div>${logoHtml}</div>
      <div>
        <div style="font-size:16px;font-weight:800;">${escHtmlServer(shopName)}</div>
        <div style="font-size:10.5px;margin-top:2px;">
          ${addrHtml ? `${addrHtml}<br/>` : ""}
          ${contactParts.join(" &nbsp; ")}
        </div>
      </div>
    </div>

    <div style="display:flex;justify-content:space-between;gap:14px;margin:12px 0;flex-wrap:wrap;">
      <div style="flex:1.2;min-width:180px;border-left:1px solid #222;border-right:1px solid #222;padding:6px 10px;">
        <strong>${escHtmlServer(customerName)}</strong><br/>
        ${customerPhone ? `TEL : ${escHtmlServer(customerPhone)}<br/>` : ""}
      </div>
      <div style="flex:1;min-width:170px;">
        <div style="font-size:14px;font-weight:800;margin-bottom:4px;">${escHtmlServer(typeLabel)} : ${escHtmlServer(docNo)}</div>
        <table style="width:100%;border-collapse:collapse;font-size:11px;">
          <tr><td style="width:65px;">Terms</td><td style="width:10px;">:</td><td>${escHtmlServer(termsLabel)}</td></tr>
          <tr><td>Date</td><td>:</td><td>${escHtmlServer(dateFmt)}</td></tr>
          <tr><td>Page</td><td>:</td><td>1 of 1</td></tr>
        </table>
      </div>
    </div>

    <table style="width:100%;border-collapse:collapse;margin-top:6px;">
      <thead>
        <tr style="border-top:1.5px solid #111;border-bottom:1.5px solid #111;font-size:10.5px;">
          <th style="text-align:center;padding:5px 4px;width:28px;">No</th>
          <th style="text-align:left;padding:5px 4px;">Description</th>
          <th style="text-align:right;padding:5px 4px;">Qty</th>
          <th style="text-align:right;padding:5px 4px;">Price</th>
          <th style="text-align:right;padding:5px 4px;">Total (RM)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div style="border-top:1.5px solid #111;margin-top:24px;padding-top:8px;">
      <div style="font-size:10px;font-weight:600;margin-bottom:6px;">${escHtmlServer(words)}</div>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div style="flex:1;font-size:10.5px;">
          ${notes ? `<strong>Nota:</strong> ${escHtmlServer(notes)}` : ""}
        </div>
        <div style="min-width:220px;text-align:right;">
          ${summaryRowsHtml}
        </div>
      </div>
    </div>

    <div style="margin-top:14px;font-size:10px;line-height:1.4;">
      ${bankHtml}
      ${termsHtml}
    </div>

    <div style="display:flex;justify-content:space-between;margin-top:34px;padding:0 10px;">
      <div style="width:140px;border-top:1px solid #111;text-align:center;padding-top:4px;font-weight:700;font-size:10.5px;">Authorised Signature</div>
      <div style="width:140px;border-top:1px solid #111;text-align:center;padding-top:4px;font-weight:700;font-size:10.5px;">Customer Signature</div>
    </div>
  </div>
  <script>
    document.getElementById("btnDownloadPdf").addEventListener("click", function () {
      var el = document.getElementById("a4Doc");
      if (typeof html2pdf !== "undefined") {
        html2pdf().set({
          margin: 10,
          filename: "${escHtmlServer((filenamePrefix || docNo).replace(/[^a-zA-Z0-9_-]/g, "_"))}.pdf",
          image: { type: "jpeg", quality: 0.98 },
          html2canvas: { scale: 2, useCORS: true },
          jsPDF: { unit: "mm", format: "a4", orientation: "portrait" }
        }).from(el).save();
      } else {
        window.print();
      }
    });
  </script>
</body>
</html>`;
}

app.get("/doc/:token", ensureDb, async (req, res) => {
  const token = String(req.params.token || "").trim();
  if (!/^[a-f0-9]{16,64}$/i.test(token)) {
    return res.status(404).send("Dokumen tidak ditemui.");
  }
  try {
    const r = await pool.query(
      `SELECT d.doc_type, d.doc_no, d.customer_name, d.customer_phone, d.items, d.total_amount, d.deposit_amount,
              d.notes, d.status, to_char(d.doc_date, 'YYYY-MM-DD') AS doc_date,
              s.name AS shop_name, s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms, s.bank_details
       FROM documents d
       JOIN shops s ON s.id = d.shop_id
       WHERE d.share_token = $1 AND d.deleted_at IS NULL
       LIMIT 1`,
      [token]
    );
    const d = r.rows[0];
    if (!d) return res.status(404).send("Dokumen tidak ditemui atau telah dipadam.");

    const typeMap = { quotation: "Quotation", invoice: "Invoice", receipt: "Official Receipt" };
    const typeLabel = typeMap[d.doc_type] || "Invoice";
    const termsLabel = d.status === "paid" ? "PAID" : d.status === "partial" ? "PARTIAL PAID" : d.status === "draft" ? "DRAFT" : "C.O.D.";
    const dObj = d.doc_date ? new Date(d.doc_date) : new Date();
    const dateFmt = isNaN(dObj.getTime()) ? String(d.doc_date || "") : `${dObj.getDate()}/${dObj.getMonth() + 1}/${dObj.getFullYear()}`;
    const items = Array.isArray(d.items) ? d.items : [];
    const rowsHtml = items
      .map((it, idx) => {
        const qty = Number(it.qty || 1);
        const price = Number(it.price || 0);
        const sub = qty * price;
        return `
          <tr>
            <td style="text-align:center;padding:6px 4px;vertical-align:top;">${idx + 1}</td>
            <td style="padding:6px 4px;vertical-align:top;">${escHtmlServer(it.name || "").replace(/\r?\n/g, "<br/>")}${it.warranty ? `<br/><small style="color:#475569;">Jaminan: ${escHtmlServer(it.warranty)}</small>` : ""}</td>
            <td style="text-align:right;padding:6px 4px;vertical-align:top;">${qty.toFixed(2)}</td>
            <td style="text-align:right;padding:6px 4px;vertical-align:top;">${price.toFixed(2)}</td>
            <td style="text-align:right;padding:6px 4px;vertical-align:top;">${sub.toFixed(2)}</td>
          </tr>`;
      })
      .join("");

    const totalAmt = Number(d.total_amount || 0);
    const depositAmt = Math.max(0, Math.min(totalAmt, Number(d.deposit_amount || 0)));
    const balanceAmt = Math.max(0, totalAmt - depositAmt);
    const summaryRowsHtml = `
      <div style="display:flex;justify-content:space-between;font-weight:700;margin-bottom:4px;">
        <span>Total Amount Due</span>
        <span>${totalAmt.toFixed(2)}</span>
      </div>
      ${depositAmt > 0 ? `
      <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
        <span>Deposit Paid</span>
        <span>- ${depositAmt.toFixed(2)}</span>
      </div>` : ""}
      <div style="border:1.2px solid #111;padding:5px 10px;display:flex;justify-content:space-between;font-weight:800;font-size:12px;">
        <span>${depositAmt > 0 ? "Balance Due (RM)" : "Total Payable (RM)"}</span>
        <span>${balanceAmt.toFixed(2)}</span>
      </div>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.send(renderPublicA4DocumentHtml({
      shop: d,
      docNo: d.doc_no,
      typeLabel,
      termsLabel,
      dateFmt,
      customerName: d.customer_name,
      customerPhone: d.customer_phone,
      rowsHtml,
      words: numberToRinggitWordsServer(balanceAmt),
      notes: d.notes,
      summaryRowsHtml,
      bankDetails: d.bank_details,
      termsText: d.jobsheet_terms,
      filenamePrefix: d.doc_no
    }));
  } catch (err) {
    console.error(err);
    res.status(500).send("Ralat pelayan semasa memuatkan dokumen.");
  }
});

app.get("/receipt/:token", ensureDb, async (req, res) => {
  const token = String(req.params.token || "").trim();
  if (!/^[a-f0-9]{16,64}$/i.test(token)) {
    return res.status(404).send("Resit tidak ditemui.");
  }
  try {
    const r = await pool.query(
      `SELECT dp.receipt_no, dp.amount, dp.payment_method, to_char(dp.payment_date, 'YYYY-MM-DD') AS payment_date, dp.notes AS pay_notes,
              d.doc_no, d.customer_name, d.customer_phone, d.total_amount, d.deposit_amount,
              s.name AS shop_name, s.logo_data, s.shop_address, s.shop_phone, s.shop_email, s.jobsheet_terms, s.bank_details
       FROM document_payments dp
       JOIN documents d ON d.id = dp.document_id
       JOIN shops s ON s.id = dp.shop_id
       WHERE dp.share_token = $1 AND dp.deleted_at IS NULL AND d.deleted_at IS NULL
       LIMIT 1`,
      [token]
    );
    const p = r.rows[0];
    if (!p) return res.status(404).send("Resit tidak ditemui atau telah dipadam.");

    const pObj = p.payment_date ? new Date(p.payment_date) : new Date();
    const dateFmt = isNaN(pObj.getTime()) ? String(p.payment_date || "") : `${pObj.getDate()}/${pObj.getMonth() + 1}/${pObj.getFullYear()}`;
    const payAmt = Number(p.amount || 0);
    const totalBill = Number(p.total_amount || 0);
    const totalPaid = Number(p.deposit_amount || 0);
    const bal = Math.max(0, totalBill - totalPaid);

    const rowsHtml = `
      <tr>
        <td style="text-align:center;padding:6px 4px;">1</td>
        <td style="padding:6px 4px;">Bayaran untuk ${escHtmlServer(p.doc_no)} (Kaedah: ${escHtmlServer(p.payment_method || "Tunai")})</td>
        <td style="text-align:right;padding:6px 4px;">1.00</td>
        <td style="text-align:right;padding:6px 4px;">${payAmt.toFixed(2)}</td>
        <td style="text-align:right;padding:6px 4px;">${payAmt.toFixed(2)}</td>
      </tr>`;

    const summaryRowsHtml = `
      <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
        <span>Jumlah Invois (${escHtmlServer(p.doc_no)})</span>
        <span>RM ${totalBill.toFixed(2)}</span>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
        <span>Jumlah Telah Dibayar</span>
        <span>RM ${totalPaid.toFixed(2)}</span>
      </div>
      <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
        <span>Baki Semasa</span>
        <span>RM ${bal.toFixed(2)}</span>
      </div>
      <div style="border:1.2px solid #111;padding:5px 10px;display:flex;justify-content:space-between;font-weight:800;font-size:12px;">
        <span>Bayaran Diterima (RM)</span>
        <span>${payAmt.toFixed(2)}</span>
      </div>`;

    const noteText = [
      `Rujukan Invois: ${p.doc_no}`,
      `Kaedah: ${p.payment_method || "Tunai"}`,
      p.pay_notes || ""
    ].filter(Boolean).join(" | ");

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.send(renderPublicA4DocumentHtml({
      shop: p,
      docNo: p.receipt_no,
      typeLabel: "Official Receipt",
      termsLabel: "PAID",
      dateFmt,
      customerName: p.customer_name,
      customerPhone: p.customer_phone,
      rowsHtml,
      words: numberToRinggitWordsServer(payAmt),
      notes: noteText,
      summaryRowsHtml,
      bankDetails: p.bank_details,
      termsText: p.jobsheet_terms,
      filenamePrefix: p.receipt_no
    }));
  } catch (err) {
    console.error(err);
    res.status(500).send("Ralat pelayan semasa memuatkan resit.");
  }
});

async function importNiagawanOkcsjb() {
  const fs = require("fs");
  const jsonPath = path.join(__dirname, "niagawan-okcsjb.json");
  if (!fs.existsSync(jsonPath)) return;

  const shopRes = await pool.query(
    `SELECT id, name FROM shops
     WHERE LOWER(REPLACE(name, ' ', '')) LIKE '%okcomputersolutionjb%'
        OR LOWER(name) LIKE '%ok computer solution jb%'
     ORDER BY id ASC LIMIT 1`
  );
  const shop = shopRes.rows[0];
  if (!shop) {
    console.log("[Niagawan Import] Kedai Ok Computer Solution JB tidak ditemui, langkau.");
    return;
  }

  const userRes = await pool.query(
    `SELECT id FROM users WHERE shop_id = $1 ORDER BY CASE WHEN role = 'owner' THEN 0 ELSE 1 END, id ASC LIMIT 1`,
    [shop.id]
  );
  const userId = userRes.rows[0]?.id;
  if (!userId) return;

  const data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  const invoices = Array.isArray(data.invoices) ? data.invoices : [];
  const receipts = Array.isArray(data.receipts) ? data.receipts : [];

  const [existingDocsRes, existingPaysRes, existingSalesRes] = await Promise.all([
    pool.query(`SELECT id, doc_no FROM documents WHERE shop_id = $1`, [shop.id]),
    pool.query(`SELECT receipt_no FROM document_payments WHERE shop_id = $1`, [shop.id]),
    pool.query(`SELECT notes FROM sales WHERE shop_id = $1 AND deleted_at IS NULL AND notes LIKE '%(R2%'`, [shop.id])
  ]);

  const docMap = new Map();
  existingDocsRes.rows.forEach((r) => docMap.set(r.doc_no, r.id));
  const existingPaySet = new Set(existingPaysRes.rows.map((r) => r.receipt_no));
  const existingSaleNotes = existingSalesRes.rows.map((r) => r.notes || "");

  const needDocs = invoices.some((inv) => !docMap.has(inv.doc_no));
  const needPays = receipts.some((rec) => !existingPaySet.has(rec.receipt_no));
  if (!needDocs && !needPays) {
    console.log(`[Niagawan Import] Semua rekod untuk ${shop.name} sudah sedia ada.`);
    return;
  }

  const client = await pool.connect();
  let addedDocs = 0;
  let addedPays = 0;
  let addedSales = 0;
  try {
    await client.query("BEGIN");

    for (const inv of invoices) {
      if (docMap.has(inv.doc_no)) continue;
      const saleAmt = Number(inv.sale || inv.total_amount || 0);
      const discAmt = Number(inv.discount || 0);
      const totAmt = Number(inv.total_amount || 0);
      const depAmt = Math.max(0, Number(inv.deposit_amount || 0));
      const cleanRemark = String(inv.remark || "").replace(/\s+/g, " ").trim();
      const items = [
        {
          name: cleanRemark ? `Servis / Jualan — ${cleanRemark.slice(0, 120)}` : `Servis / Jualan (Niagawan ${inv.doc_no})`,
          qty: 1,
          price: saleAmt
        }
      ];
      if (discAmt > 0) {
        items.push({ name: "Diskaun", qty: 1, price: -discAmt });
      }
      const noteParts = [cleanRemark, inv.by ? `Oleh: ${inv.by}` : "", "Import Niagawan"].filter(Boolean);
      const tok = crypto.randomBytes(12).toString("hex");
      const ins = await client.query(
        `INSERT INTO documents (shop_id, user_id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, doc_date)
         VALUES ($1, $2, 'invoice', $3, $4, $5, '', $6::jsonb, $7, $8, $9, $10, COALESCE($11::date, CURRENT_DATE))
         RETURNING id`,
        [
          shop.id,
          userId,
          inv.doc_no,
          tok,
          String(inv.customer_name || "Pelanggan").slice(0, 150),
          JSON.stringify(items),
          totAmt.toFixed(2),
          depAmt.toFixed(2),
          noteParts.join(" | "),
          ["paid", "partial", "unpaid"].includes(inv.status) ? inv.status : "unpaid",
          inv.doc_date || null
        ]
      );
      docMap.set(inv.doc_no, ins.rows[0].id);
      addedDocs++;
    }

    // Cipta rekod invois rujukan bagi resit 2026 yang merujuk invois 2025 (cth: S2500755)
    const orphanByInv = new Map();
    for (const rec of receipts) {
      if (!docMap.has(rec.inv_no)) {
        if (!orphanByInv.has(rec.inv_no)) orphanByInv.set(rec.inv_no, []);
        orphanByInv.get(rec.inv_no).push(rec);
      }
    }
    for (const [invNo, list] of orphanByInv.entries()) {
      const sumAmt = list.reduce((s, r) => s + Number(r.amount || 0), 0);
      const firstDate = list.map((r) => r.payment_date).filter(Boolean).sort()[0] || null;
      const custName = list[0]?.customer_name || "Pelanggan";
      const tok = crypto.randomBytes(12).toString("hex");
      const ins = await client.query(
        `INSERT INTO documents (shop_id, user_id, doc_type, doc_no, share_token, customer_name, customer_phone, items, total_amount, deposit_amount, notes, status, doc_date)
         VALUES ($1, $2, 'invoice', $3, $4, $5, '', $6::jsonb, $7, $8, 'Invois 2025 (Import Niagawan)', 'paid', COALESCE($9::date, CURRENT_DATE))
         RETURNING id`,
        [
          shop.id,
          userId,
          invNo,
          tok,
          String(custName).slice(0, 150),
          JSON.stringify([{ name: `Servis / Jualan (Niagawan ${invNo})`, qty: 1, price: sumAmt }]),
          sumAmt.toFixed(2),
          sumAmt.toFixed(2),
          firstDate
        ]
      );
      docMap.set(invNo, ins.rows[0].id);
      addedDocs++;
    }

    for (const rec of receipts) {
      if (existingPaySet.has(rec.receipt_no)) continue;
      const docId = docMap.get(rec.inv_no);
      const amt = Number(rec.amount || 0);
      if (!docId || amt <= 0) continue;
      const tok = crypto.randomBytes(12).toString("hex");
      const payNotes = [rec.bank_raw ? `Saluran: ${rec.bank_raw}` : "", rec.by ? `Oleh: ${rec.by}` : ""].filter(Boolean).join(" | ");
      await client.query(
        `INSERT INTO document_payments (shop_id, document_id, user_id, receipt_no, share_token, amount, payment_method, payment_date, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::date, CURRENT_DATE), $9)`,
        [
          shop.id,
          docId,
          userId,
          rec.receipt_no,
          tok,
          amt.toFixed(2),
          rec.payment_method || "Bank Transfer",
          rec.payment_date || null,
          payNotes
        ]
      );
      existingPaySet.add(rec.receipt_no);
      addedPays++;

      const saleNote = `Bayaran ${rec.inv_no} (${rec.receipt_no})`;
      if (!existingSaleNotes.some((n) => n.includes(rec.receipt_no))) {
        await client.query(
          `INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
           VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE))`,
          [
            shop.id,
            userId,
            String(rec.customer_name || "Pelanggan").slice(0, 150),
            rec.payment_method || "Bank Transfer",
            amt.toFixed(2),
            saleNote,
            rec.payment_date || null
          ]
        );
        addedSales++;
      }
    }

    await client.query("COMMIT");
    console.log(`[Niagawan Import] Selesai untuk ${shop.name}: +${addedDocs} invois, +${addedPays} resit, +${addedSales} jualan.`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("[Niagawan Import] Ralat:", err);
  } finally {
    client.release();
  }
}

initDatabase()
  .then(() => loadR2SettingsFromDb(true))
  .then(() => importNiagawanOkcsjb())
  .catch((err) => console.error("Ralat inisialisasi DB:", err))
  .finally(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`KedaiRepair POS berjalan di port ${PORT}`);
    });
  });
