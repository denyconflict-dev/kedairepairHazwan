const path = require("path");
const express = require("express");
const bcrypt = require("bcryptjs");
const { pool, initDatabase, writeAuditLog } = require("./db-pg");
const { setSessionCookie, clearSessionCookie, requireAuth, requireOwner } = require("./auth");

const app = express();
const PORT = process.env.PORT || 3000;

app.set("trust proxy", 1);
app.use(express.json({ limit: "5mb" }));
app.use(express.static(path.join(__dirname)));

function ensureDb(req, res, next) {
  if (!process.env.DATABASE_URL) {
    return res.status(503).json({ error: "Pangkalan data PostgreSQL (DATABASE_URL) belum dikonfigurasi." });
  }
  next();
}

// --- AUTH ROUTES ---
app.post("/api/auth/register-shop", ensureDb, async (req, res) => {
  const { shopName, name, email, password, businessType } = req.body || {};
  if (!shopName || !name || !email || !password || password.length < 6) {
    return res.status(400).json({ error: "Nama kedai, nama, emel dan kata laluan (min 6 aksara) diperlukan." });
  }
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
      "INSERT INTO shops (name, business_type, menu_items) VALUES ($1, $2, '[]'::jsonb) RETURNING id, name, business_type, menu_items",
      [shopName.trim(), cleanBizType]
    );
    const shop = shopRes.rows[0];
    const hash = await bcrypt.hash(password, 12);

    const userRes = await client.query(
      `INSERT INTO users (shop_id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'owner')
       RETURNING id, shop_id, name, email, role`,
      [shop.id, name.trim(), cleanEmail, hash]
    );
    const user = userRes.rows[0];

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
    setSessionCookie(res, { userId: user.id, shopId: shop.id, role: user.role, email: user.email, name: user.name });
    res.status(201).json({
      user: {
        id: user.id,
        shopId: shop.id,
        shopName: shop.name,
        businessType: shop.business_type,
        menuItems: Array.isArray(shop.menu_items) ? shop.menu_items : [],
        name: user.name,
        email: user.email,
        role: user.role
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
      `SELECT u.id, u.shop_id, u.name, u.email, u.password_hash, u.role,
              s.name AS shop_name, s.business_type, s.menu_items
       FROM users u
       JOIN shops s ON s.id = u.shop_id
       WHERE u.email = $1`,
      [cleanEmail]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Emel atau kata laluan salah." });
    }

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

    setSessionCookie(res, { userId: user.id, shopId: user.shop_id, role: user.role, email: user.email, name: user.name });
    res.json({
      user: {
        id: user.id,
        shopId: user.shop_id,
        shopName: user.shop_name,
        businessType: user.business_type || "custom",
        menuItems: Array.isArray(user.menu_items) ? user.menu_items : [],
        name: user.name,
        email: user.email,
        role: user.role
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Ralat pelayan semasa log masuk." });
  }
});

app.post("/api/auth/logout", (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get("/api/auth/me", ensureDb, requireAuth, async (req, res) => {
  const result = await pool.query(
    `SELECT u.id, u.shop_id, u.name, u.email, u.role,
            s.name AS shop_name, s.business_type, s.menu_items
     FROM users u
     JOIN shops s ON s.id = u.shop_id
     WHERE u.id = $1 AND u.shop_id = $2`,
    [req.session.userId, req.session.shopId]
  );
  const user = result.rows[0];
  if (!user) return res.status(401).json({ error: "Pengguna tidak ditemui." });
  res.json({
    user: {
      id: user.id,
      shopId: user.shop_id,
      shopName: user.shop_name,
      businessType: user.business_type || "custom",
      menuItems: Array.isArray(user.menu_items) ? user.menu_items : [],
      name: user.name,
      email: user.email,
      role: user.role
    }
  });
});

// --- SHOP SETTINGS & MENU ROUTES (DISIMPAN DALAM POSTGRESQL IKUT SHOP_ID) ---
app.get("/api/shop/settings", ensureDb, requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, business_type, menu_items FROM shops WHERE id = $1`,
      [req.session.shopId]
    );
    const shop = result.rows[0];
    if (!shop) return res.status(404).json({ error: "Kedai tidak ditemui." });
    res.json({
      shop: {
        id: shop.id,
        shopName: shop.name,
        businessType: shop.business_type || "custom",
        menuItems: Array.isArray(shop.menu_items) ? shop.menu_items : []
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan tetapan kedai." });
  }
});

app.put("/api/shop/settings", ensureDb, requireAuth, async (req, res) => {
  const { shopName, businessType, menuItems } = req.body || {};
  const cleanBizType = ["computer", "takoyaki", "custom"].includes(businessType) ? businessType : null;
  const cleanName = typeof shopName === "string" && shopName.trim() ? shopName.trim().slice(0, 120) : null;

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
           menu_items = COALESCE($3::jsonb, menu_items)
       WHERE id = $4
       RETURNING id, name, business_type, menu_items`,
      [cleanName, cleanBizType, cleanMenu ? JSON.stringify(cleanMenu) : null, req.session.shopId]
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
        menuCount: Array.isArray(shop.menu_items) ? shop.menu_items.length : 0
      }
    });

    await client.query("COMMIT");
    res.json({
      shop: {
        id: shop.id,
        shopName: shop.name,
        businessType: shop.business_type || "custom",
        menuItems: Array.isArray(shop.menu_items) ? shop.menu_items : []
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

// Owner boleh tambah akaun Staff untuk kedainya sendiri (shop_id dari sesi)
app.post("/api/auth/add-staff", ensureDb, requireAuth, requireOwner, async (req, res) => {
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

// --- SALES ROUTES (FUNGSI 1: REKOD JUALAN) ---
// Semua query ditapis dengan req.session.shopId sahaja (tidak terima shop_id dari pelayar).
app.get("/api/sales", ensureDb, requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, shop_id, user_id, customer_name, payment_method, amount, notes,
              to_char(sale_date, 'YYYY-MM-DD') AS date, created_at, updated_at
       FROM sales
       WHERE shop_id = $1 AND deleted_at IS NULL
       ORDER BY created_at DESC`,
      [req.session.shopId]
    );
    res.json({ sales: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan rekod jualan." });
  }
});

app.post("/api/sales", ensureDb, requireAuth, async (req, res) => {
  const { customerName, paymentMethod, amount, notes, saleDate } = req.body || {};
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

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "CREATE_SALE",
      entityType: "sales",
      entityId: sale.id,
      details: { amount: sale.amount, customer_name: sale.customer_name, payment_method: sale.payment_method }
    });

    await client.query("COMMIT");
    res.status(201).json({ sale });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal merekod jualan." });
  } finally {
    client.release();
  }
});

// Rekod pukal 5 pecahan jualan manual (Cash, DuitNow QR, GrabFood, Foodpanda, Transfer/Kad)
app.post("/api/sales/bulk", ensureDb, requireAuth, async (req, res) => {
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
    if (!sale) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod jualan tidak ditemui untuk kedai ini." });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_SALE",
      entityType: "sales",
      entityId: sale.id,
      details: { amount: sale.amount, customer_name: sale.customer_name, notes: sale.notes }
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
app.get("/api/expenses", ensureDb, requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT e.id, e.shop_id, e.user_id, e.category, e.sub_category, e.merchant,
              e.invoice_no, e.amount, to_char(e.expense_date, 'YYYY-MM-DD') AS date,
              e.payment_method, e.notes, e.created_at, e.updated_at,
              EXISTS (
                SELECT 1 FROM receipts r
                WHERE r.expense_id = e.id AND r.shop_id = e.shop_id AND r.deleted_at IS NULL
              ) AS has_receipt
       FROM expenses e
       WHERE e.shop_id = $1 AND e.deleted_at IS NULL
       ORDER BY e.created_at DESC`,
      [req.session.shopId]
    );
    res.json({ expenses: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal mendapatkan rekod perbelanjaan." });
  }
});

app.get("/api/expenses/:id/receipt", ensureDb, requireAuth, async (req, res) => {
  const expenseId = Number(req.params.id);
  if (!expenseId) return res.status(400).json({ error: "ID perbelanjaan tidak sah." });
  try {
    const result = await pool.query(
      `SELECT id, image_data, mime_type
       FROM receipts
       WHERE expense_id = $1 AND shop_id = $2 AND deleted_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [expenseId, req.session.shopId]
    );
    const receipt = result.rows[0];
    if (!receipt) return res.status(404).json({ error: "Gambar resit tidak ditemui." });
    res.json({ receipt });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal memuatkan gambar resit." });
  }
});

app.post("/api/expenses", ensureDb, requireAuth, async (req, res) => {
  const { category, subCategory, merchant, invoiceNo, amount, expenseDate, paymentMethod, notes, imageData } = req.body || {};
  const validCat = category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
  const numAmount = Number(amount);
  if (!merchant || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "Nama supplier/kedai dan jumlah RM yang sah diperlukan." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const expRes = await client.query(
      `INSERT INTO expenses (shop_id, user_id, category, sub_category, merchant, invoice_no, amount, expense_date, payment_method, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::date, CURRENT_DATE), $9, $10)
       RETURNING id, shop_id, user_id, category, sub_category, merchant, invoice_no, amount,
                 to_char(expense_date, 'YYYY-MM-DD') AS date, payment_method, notes, created_at, updated_at`,
      [
        req.session.shopId,
        req.session.userId,
        validCat,
        validCat === "belian_kedai" ? (subCategory || "stok_parts") : null,
        merchant.trim(),
        (invoiceNo || "").trim(),
        numAmount.toFixed(2),
        expenseDate || null,
        (paymentMethod || "Tunai Kedai").trim(),
        (notes || "").trim()
      ]
    );
    const expense = expRes.rows[0];

    let hasReceipt = false;
    if (imageData && typeof imageData === "string" && imageData.startsWith("data:image/")) {
      const mimeMatch = imageData.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
      await client.query(
        `INSERT INTO receipts (shop_id, expense_id, user_id, image_data, mime_type)
         VALUES ($1, $2, $3, $4, $5)`,
        [req.session.shopId, expense.id, req.session.userId, imageData, mimeType]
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
        has_receipt: hasReceipt
      }
    });

    await client.query("COMMIT");
    res.status(201).json({ expense: { ...expense, has_receipt: hasReceipt } });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    res.status(500).json({ error: "Gagal menyimpan rekod perbelanjaan." });
  } finally {
    client.release();
  }
});

app.put("/api/expenses/:id", ensureDb, requireAuth, async (req, res) => {
  const expenseId = Number(req.params.id);
  const { category, subCategory, merchant, invoiceNo, amount, expenseDate, paymentMethod, notes } = req.body || {};
  const validCat = category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
  const numAmount = Number(amount);
  if (!expenseId || !merchant || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: "ID, nama supplier/kedai atau jumlah RM tidak sah." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `UPDATE expenses
       SET category = $1,
           sub_category = $2,
           merchant = $3,
           invoice_no = $4,
           amount = $5,
           expense_date = COALESCE($6::date, expense_date),
           payment_method = $7,
           notes = $8,
           updated_at = NOW()
       WHERE id = $9 AND shop_id = $10 AND deleted_at IS NULL
       RETURNING id, shop_id, user_id, category, sub_category, merchant, invoice_no, amount,
                 to_char(expense_date, 'YYYY-MM-DD') AS date, payment_method, notes, created_at, updated_at`,
      [
        validCat,
        validCat === "belian_kedai" ? (subCategory || "stok_parts") : null,
        merchant.trim(),
        (invoiceNo || "").trim(),
        numAmount.toFixed(2),
        expenseDate || null,
        (paymentMethod || "Tunai Kedai").trim(),
        (notes || "").trim(),
        expenseId,
        req.session.shopId
      ]
    );
    const expense = result.rows[0];
    if (!expense) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Rekod perbelanjaan tidak ditemui untuk kedai ini." });
    }

    await writeAuditLog(client, {
      shopId: req.session.shopId,
      userId: req.session.userId,
      userEmail: req.session.email,
      userRole: req.session.role,
      action: "UPDATE_EXPENSE",
      entityType: "expenses",
      entityId: expense.id,
      details: { category: expense.category, merchant: expense.merchant, amount: expense.amount }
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

// --- AUDIT LOG ---
app.get("/api/audit-log", ensureDb, requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, user_email, user_role, action, entity_type, entity_id, details, created_at
       FROM audit_log
       WHERE shop_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.session.shopId]
    );
    res.json({ logs: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Gagal membaca audit log." });
  }
});

initDatabase()
  .catch((err) => console.error("Ralat inisialisasi DB:", err))
  .finally(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`KedaiRepair POS berjalan di port ${PORT}`);
    });
  });
