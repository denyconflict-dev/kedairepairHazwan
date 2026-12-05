/**
 * app.js — Logik utama KedaiRepair POS & Pengurus Resit Pintar
 */
const BIZ_TEMPLATES = {
  computer: [
    { name: "Format + Install Windows & Driver", price: 60 },
    { name: "Cuci Kipas + Tukar Thermal Paste", price: 50 },
    { name: "Upah Pasang SSD / RAM", price: 35 },
    { name: "SSD 256GB + Pasang + OS", price: 165 },
    { name: "SSD 512GB + Pasang + OS", price: 235 },
    { name: "Tukar Skrin Laptop (Standard)", price: 320 },
    { name: "Tukar Keyboard Laptop", price: 150 },
    { name: "Servis Checking / Diagnosa", price: 25 }
  ],
  takoyaki: [
    { name: "Takoyaki 5 Biji (Original)", price: 6 },
    { name: "Takoyaki 8 Biji (Original)", price: 10 },
    { name: "Takoyaki 12 Biji (Jumbo)", price: 14 },
    { name: "Takoyaki Cheese Leleh (6 Biji)", price: 10 },
    { name: "Takoyaki Mix Seafood / Octopus", price: 12 },
    { name: "Air Balang / Minuman", price: 4 },
    { name: "Extra Cheese / Bonito Flakes", price: 2 },
    { name: "Set Combo Takoyaki + Air", price: 13 }
  ],
  custom: []
};

function getPresetStorageKey() {
  return currentUser ? `kr_presets_shop_${currentUser.shopId}` : null;
}

function getBrandIconForBiz(bizType) {
  if (bizType === "computer") return "💻";
  if (bizType === "takoyaki") return "🐙";
  return "🏪";
}

function getActivePresets() {
  if (!currentUser) return [];
  if (Array.isArray(currentUser.menuItems)) return currentUser.menuItems;
  const key = getPresetStorageKey();
  const customSaved = key ? localStorage.getItem(key) : null;
  if (customSaved) {
    try {
      const parsed = JSON.parse(customSaved);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

async function saveActivePresets(list) {
  const cleanList = Array.isArray(list) ? list : [];
  if (currentUser) {
    currentUser.menuItems = cleanList;
    const key = getPresetStorageKey();
    if (key) localStorage.setItem(key, JSON.stringify(cleanList));
  }
  renderPresets();
  renderSettingsPresetsList();

  if (currentUser) {
    try {
      const { shop } = await apiFetch("/api/shop/settings", {
        method: "PUT",
        body: JSON.stringify({ menuItems: cleanList })
      });
      if (shop && currentUser) {
        currentUser.menuItems = shop.menuItems;
        currentUser.shopName = shop.shopName;
        currentUser.businessType = shop.businessType;
      }
    } catch (err) {
      showToast(`Gagal simpan menu ke pelayan: ${err.message}`);
    }
  }
}

async function migrateLocalPresetsIfNeeded() {
  if (!currentUser) return;
  if (Array.isArray(currentUser.menuItems) && currentUser.menuItems.length > 0) return;
  const key = getPresetStorageKey();
  const localSaved = key ? localStorage.getItem(key) : null;
  if (!localSaved) return;
  try {
    const parsed = JSON.parse(localSaved);
    if (Array.isArray(parsed) && parsed.length > 0) {
      await saveActivePresets(parsed);
    }
  } catch {}
}

let transactions = [];
let cart = [];
let cameraStream = null;
let currentReceiptImage = null;
let currentUser = null;

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 503 && data.maintenance) {
      applyMaintenanceState({ enabled: true, message: data.message || data.error });
    }
    if (res.status === 401 && !url.startsWith("/api/auth/")) {
      currentUser = null;
      transactions = [];
      updateAuthUI();
      renderAll();
      $("authModal").classList.remove("hidden");
      showToast("Sesi anda telah tamat. Sila log masuk semula.");
    }
    const err = new Error(data.error || `Ralat pelayan (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function applyMaintenanceState(maint) {
  const overlay = $("maintenanceOverlay");
  if (!overlay) return;
  if (maint && maint.enabled) {
    if ($("maintenanceMessageText")) {
      $("maintenanceMessageText").textContent =
        maint.message || "Sistem KiraKedai sedang diselenggara buat sementara waktu. Kami akan kembali sebentar lagi.";
    }
    overlay.classList.remove("hidden");
  } else {
    overlay.classList.add("hidden");
  }
}

async function checkSystemMaintenance() {
  try {
    const res = await fetch("/api/system/status", { credentials: "same-origin" });
    if (!res.ok) return;
    const data = await res.json();
    const wasHidden = $("maintenanceOverlay")?.classList.contains("hidden");
    applyMaintenanceState(data.maintenance);
    if (!wasHidden && !data.maintenance?.enabled) {
      showToast("Penyelenggaraan selesai! Sistem kembali beroperasi.");
      if (currentUser) refreshTransactions();
    }
  } catch {}
}

function getCurrentPlan() {
  return currentUser?.subscription?.plan || "free";
}

function updateSubscriptionUI() {
  const banner = $("trialBanner");
  const sub = currentUser?.subscription;
  const plan = getCurrentPlan();
  const isPlus = plan === "plus";
  const isProOrPlus = plan === "pro" || plan === "plus";

  // Kawalan UI mengikut Level 1 (free), Level 2 (pro), Level 3 (plus)
  if ($("simpleIncomeCard")) $("simpleIncomeCard").classList.toggle("hidden", isProOrPlus);
  if ($("posFullWrap")) $("posFullWrap").classList.toggle("hidden", !isProOrPlus);
  if ($("channelBreakdownCard")) $("channelBreakdownCard").classList.toggle("hidden", !isProOrPlus);
  if ($("navPosLabel")) $("navPosLabel").textContent = isProOrPlus ? "POS Jualan" : "Duit Masuk";
  if ($("btnQuickPos")) $("btnQuickPos").textContent = isProOrPlus ? "➕ Rekod Jualan POS" : "➕ Catat Duit Masuk";
  if ($("plusLockedCard")) $("plusLockedCard").classList.toggle("hidden", isPlus);
  if ($("plusMainWrap")) $("plusMainWrap").classList.toggle("hidden", !isPlus);

  if (!banner) return;
  if (!currentUser || !sub) {
    banner.classList.add("hidden");
    banner.classList.remove("expired");
    return;
  }

  if (sub.isExpired) {
    banner.classList.remove("hidden");
    banner.classList.add("expired");
    banner.innerHTML = `
      <span>⚠️ Akaun kedai anda sedang digantung. Sila hubungi admin KiraKedai.</span>
    `;
  } else if (sub.plan === "free") {
    banner.classList.remove("hidden", "expired");
    const pendingNote = sub.requestedPlan
      ? ` • <strong>Permintaan naik taraf ke ${sub.requestedPlan === "plus" ? "Level 3 (Plus+)" : "Level 2 (SME)"} dihantar!</strong>`
      : "";
    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span>🌱 <strong>Level 1 (Percuma)</strong>: Catat Duit Keluar/Masuk &amp; Imbas Resit${pendingNote}</span>
        <button type="button" class="btn btn-primary btn-sm" onclick="openUpgradeModal()">💎 Naik Taraf Level 2 / 3</button>
      </div>
    `;
  } else if (sub.plan === "pro") {
    banner.classList.remove("hidden", "expired");
    const pendingNote = sub.requestedPlan === "plus"
      ? ` • <strong>Permintaan naik taraf ke Plus+ dihantar!</strong>`
      : "";
    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span>⭐ <strong>Level 2 (SME)</strong> Aktif${pendingNote}</span>
        <button type="button" class="btn btn-accent btn-sm" onclick="openUpgradeModal()">🚀 Naik Taraf Plus+</button>
      </div>
    `;
  } else {
    banner.classList.add("hidden");
  }
}

function updateAuthUI() {
  const btn = $("btnAccount");
  if (currentUser) {
    btn.textContent = `${currentUser.role === "owner" ? "👑" : "👤"} ${currentUser.name}`;
    $("shopTitle").textContent = currentUser.shopName || "Jualan • Belian Kedai • Ambilan";
    $("settingShopName").value = currentUser.shopName || "";
    $("settingBizType").value = currentUser.businessType || "custom";
    $("authGuestPane").classList.add("hidden");
    $("authUserPane").classList.remove("hidden");
    const sub = currentUser.subscription;
    const planLabel = sub
      ? sub.plan === "plus"
        ? "LEVEL 3 • PLUS+"
        : sub.plan === "pro"
          ? "LEVEL 2 • SME"
          : sub.plan === "free"
            ? "LEVEL 1 • PERCUMA"
            : sub.isExpired
              ? "DIGANTUNG"
              : `TRIAL (${sub.daysLeft} HARI)`
      : "LEVEL 1";
    $("authUserInfo").innerHTML = `
      <strong>Kedai:</strong> ${escapeHtml(currentUser.shopName)}<br/>
      <strong>Pengguna:</strong> ${escapeHtml(currentUser.name)} (${escapeHtml(currentUser.email)})<br/>
      <strong>Peranan:</strong> <span class="tag tag-jualan">${currentUser.role.toUpperCase()}</span>
      <span class="tag tag-kedai" style="margin-left:4px;">${planLabel}</span>
      <div style="margin-top:8px;">
        <button type="button" class="btn btn-primary btn-sm" onclick="openUpgradeModal()">💎 Pilih / Naik Taraf Pelan</button>
      </div>
    `;
    const isProOrPlus = sub && (sub.plan === "pro" || sub.plan === "plus");
    $("ownerTools").classList.toggle("hidden", currentUser.role !== "owner" || !isProOrPlus);
  } else {
    btn.textContent = "🔐 Log Masuk";
    $("shopTitle").textContent = "Jualan • Belian Kedai • Ambilan";
    $("settingShopName").value = "";
    $("settingBizType").value = "custom";
    $("authGuestPane").classList.remove("hidden");
    $("authUserPane").classList.add("hidden");
    $("auditLogBox").classList.add("hidden");
  }
  updateSubscriptionUI();
  renderPresets();
  renderSettingsPresetsList();
}

async function refreshTransactions() {
  if (!currentUser) {
    transactions = [];
    renderAll();
    return;
  }
  try {
    const [{ sales }, { expenses }] = await Promise.all([
      apiFetch("/api/sales"),
      apiFetch("/api/expenses")
    ]);
    const mappedSales = sales.map((s) => ({
      id: `sale_${s.id}`,
      dbId: s.id,
      type: "jualan",
      date: s.date,
      customer: s.customer_name,
      paymentMethod: s.payment_method,
      amount: Number(s.amount),
      notes: s.notes,
      createdAt: s.created_at
    }));
    const mappedExpenses = expenses.map((ex) => ({
      id: `exp_${ex.id}`,
      dbId: ex.id,
      type: ex.category,
      subCategory: ex.sub_category,
      date: ex.date,
      merchant: ex.merchant,
      invoiceNo: ex.invoice_no,
      paymentMethod: ex.payment_method,
      amount: Number(ex.amount),
      notes: ex.notes,
      hasReceipt: Boolean(ex.has_receipt),
      createdAt: ex.created_at
    }));
    transactions = [...mappedSales, ...mappedExpenses].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );
    if (getCurrentPlan() === "plus") {
      loadPlusData();
    }
  } catch (err) {
    console.warn("Gagal muat rekod dari pelayan:", err);
    if (err.status === 401) {
      transactions = [];
    }
  }
  renderAll();
}

const $ = (id) => document.getElementById(id);

function formatRM(num) {
  return `RM ${Number(num || 0).toFixed(2)}`;
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function showToast(msg) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), 2800);
}

// --- Navigation ---
function switchView(viewName) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
  const target = $(`view-${viewName}`);
  if (target) target.classList.add("active");
  document.querySelectorAll(`.nav-btn[data-goto="${viewName}"]`).forEach((b) => b.classList.add("active"));
  if (viewName !== "receipt") stopCamera();
}

// --- Settings ---
function loadSettings() {
  const shopName = currentUser?.shopName || "Jualan • Belian Kedai • Ambilan";
  const bizType = currentUser?.businessType || "custom";
  $("shopTitle").textContent = shopName;
  $("settingShopName").value = currentUser?.shopName || "";
  $("settingBizType").value = bizType;
  updateSubscriptionUI();
  renderSettingsPresetsList();
}

// --- Dashboard ---
function renderDashboard() {
  const period = $("dashPeriod").value;
  const today = todayStr();
  const monthPrefix = today.slice(0, 7);

  const filtered = transactions.filter((tx) => {
    if (period === "today") return tx.date === today;
    if (period === "month") return (tx.date || "").startsWith(monthPrefix);
    return true;
  });

  let sales = 0, salesCount = 0;
  let shop = 0, shopCount = 0;
  let personal = 0, personalCount = 0;

  filtered.forEach((tx) => {
    const amt = Number(tx.amount || 0);
    if (tx.type === "jualan") {
      sales += amt;
      salesCount++;
    } else if (tx.type === "belian_kedai") {
      shop += amt;
      shopCount++;
    } else if (tx.type === "ambilan_peribadi") {
      personal += amt;
      personalCount++;
    }
  });

  const profit = sales - shop;
  const netCash = profit - personal;

  $("kpiSales").textContent = formatRM(sales);
  $("kpiSalesCount").textContent = `${salesCount} transaksi`;
  $("kpiShop").textContent = formatRM(shop);
  $("kpiShopCount").textContent = `${shopCount} resit`;
  $("kpiPersonal").textContent = formatRM(personal);
  $("kpiPersonalCount").textContent = `${personalCount} resit`;
  $("kpiProfit").textContent = formatRM(profit);
  $("kpiNetAfterDraw").textContent = `Baki tunai lepas ambilan: ${formatRM(netCash)}`;

  const allSales = transactions.filter((t) => t.type === "jualan");
  const dailyTotal = allSales.filter((t) => t.date === today).reduce((s, t) => s + Number(t.amount || 0), 0);
  const monthlyTotal = allSales.filter((t) => (t.date || "").startsWith(monthPrefix)).reduce((s, t) => s + Number(t.amount || 0), 0);
  if ($("sumDailySales")) $("sumDailySales").textContent = formatRM(dailyTotal);
  if ($("sumCurrentSales")) $("sumCurrentSales").textContent = formatRM(sales);
  if ($("sumMonthlySales")) $("sumMonthlySales").textContent = formatRM(monthlyTotal);

  renderChannelBreakdown(filtered.filter((t) => t.type === "jualan"));

  const recentEl = $("recentList");
  const recent = transactions.slice(0, 20);
  if (recentEl) {
    recentEl.innerHTML = recent.length
      ? recent.map(renderTxRow).join("")
      : '<p class="empty-msg">Belum ada transaksi. Mula rekod jualan atau imbas resit!</p>';
  }
}

const SUBCAT_LABELS = {
  stok_parts: { short: "Stok / Alat Ganti", niagawan: "Belian / Kos Jualan (Alat Ganti)" },
  pos_sub_repair: { short: "🚚 Pos Sub-Repair", niagawan: "Kos Jualan - Pos & Kurier Sub-Repair" },
  upah_sub_repair: { short: "🔧 Upah Sub-Repair", niagawan: "Kos Jualan - Upah Sub-Repair Supplier" },
  operasi_kedai: { short: "⚡ Operasi Kedai", niagawan: "Perbelanjaan Operasi Kedai" }
};

function getTypeLabel(type) {
  if (type === "jualan") return "Jualan POS";
  if (type === "belian_kedai") return "Belian Kedai";
  return "Ambilan Peribadi";
}

function getNiagawanCategory(tx) {
  if (tx.type === "jualan") return "Jualan / Hasil Servis";
  if (tx.type === "ambilan_peribadi") return "Ambilan Pemilik (Drawings)";
  return SUBCAT_LABELS[tx.subCategory]?.niagawan || "Belian / Kos Jualan";
}

function renderTxRow(tx) {
  const sign = tx.type === "jualan" ? "+" : "-";
  const title = tx.type === "jualan" ? (tx.customer || "Pelanggan Walk-in") : (tx.merchant || "Pembekal");
  const hasImg = Boolean(tx.imageData || tx.hasReceipt);
  const subLabel = tx.type === "belian_kedai" && tx.subCategory && SUBCAT_LABELS[tx.subCategory]
    ? `<span class="tag" style="background:rgba(245,158,11,.12);color:#fcd34d;">${SUBCAT_LABELS[tx.subCategory].short}</span>`
    : "";
  const editHandler = tx.type === "jualan" ? `openEditSale('${tx.id}')` : `openEditExpense('${tx.id}')`;
  return `
    <div class="tx-item" data-id="${tx.id}">
      <div class="tx-left">
        <div class="tx-title">${escapeHtml(title)}${tx.invoiceNo ? ` <small style="color:var(--muted);font-weight:400;">#${escapeHtml(tx.invoiceNo)}</small>` : ""}</div>
        <div class="tx-meta">${tx.date}${tx.notes ? ` • ${escapeHtml(tx.notes)}` : tx.paymentMethod ? ` • ${escapeHtml(tx.paymentMethod)}` : ""}</div>
        <div>
          <span class="tag tag-${tx.type}">${getTypeLabel(tx.type)}</span>
          ${subLabel}
          ${hasImg ? '<span class="tag" style="background:rgba(59,130,246,.15);color:#93c5fd;">📎 Ada Resit</span>' : ""}
        </div>
      </div>
      <div class="tx-right">
        <span class="tx-amount amt-${tx.type}">${sign} ${formatRM(tx.amount)}</span>
        <div style="display:flex;gap:6px;">
          ${hasImg ? `<button class="btn btn-secondary btn-sm" onclick="viewReceipt('${tx.id}')">👁️ Resit</button>` : ""}
          ${tx.dbId ? `<button class="btn btn-secondary btn-sm" onclick="${editHandler}" title="Edit">✏️</button>` : ""}
          ${(!tx.dbId || (currentUser && currentUser.role === "owner")) ? `<button class="btn btn-secondary btn-sm" onclick="removeTx('${tx.id}')" title="Padam">🗑️</button>` : ""}
        </div>
      </div>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function computeChannelTotals(salesList) {
  const channels = {
    Tunai: { label: "💵 Cash (Tunai)", total: 0, count: 0, color: "var(--accent)" },
    "DuitNow QR": { label: "📱 DuitNow QR", total: 0, count: 0, color: "var(--primary)" },
    GrabFood: { label: "🟢 GrabFood", total: 0, count: 0, color: "#10b981" },
    Foodpanda: { label: "🩷 Foodpanda", total: 0, count: 0, color: "#ec4899" },
    ShopeeFood: { label: "🟠 ShopeeFood", total: 0, count: 0, color: "#f97316" },
    Lain: { label: "🏦 Transfer / Kad", total: 0, count: 0, color: "#8b5cf6" }
  };
  salesList.forEach((tx) => {
    const amt = Number(tx.amount || 0);
    const pm = (tx.paymentMethod || "Tunai").trim();
    const key = channels[pm] ? pm : "Lain";
    channels[key].total += amt;
    channels[key].count++;
  });
  return channels;
}

function renderChannelBreakdown(salesList) {
  const channels = computeChannelTotals(salesList);
  $("channelBreakdown").innerHTML = Object.values(channels)
    .map(
      (c) => `
      <div class="kpi-card" style="border-left:4px solid ${c.color};">
        <span class="kpi-label">${c.label}</span>
        <strong class="kpi-value">${formatRM(c.total)}</strong>
        <span class="kpi-sub">${c.count} bil</span>
      </div>`
    )
    .join("");
}

let lastReportFocusDate = null;

function buildFullSalesReportData(focusDate = null) {
  const today = todayStr();
  const targetDate = focusDate || today;
  const targetMonth = targetDate.slice(0, 7);
  const period = $("dashPeriod")?.value || "month";

  const allSales = transactions.filter((t) => t.type === "jualan");
  const dailySales = allSales.filter((t) => t.date === today);
  const currentSales = focusDate
    ? allSales.filter((t) => t.date === focusDate)
    : allSales.filter((t) => {
        if (period === "today") return t.date === today;
        if (period === "month") return (t.date || "").startsWith(today.slice(0, 7));
        return true;
      });
  const monthlySales = allSales.filter((t) => (t.date || "").startsWith(targetMonth));
  const monthlyShopExp = transactions
    .filter((t) => t.type === "belian_kedai" && (t.date || "").startsWith(targetMonth))
    .reduce((s, t) => s + Number(t.amount || 0), 0);

  const sumAmt = (list) => list.reduce((s, t) => s + Number(t.amount || 0), 0);
  const currentLabel = focusDate
    ? `Tarikh ${focusDate}`
    : period === "today"
      ? `Hari Ini (${today})`
      : period === "month"
        ? `Bulan Ini (${today.slice(0, 7)})`
        : "Semua Masa";

  return {
    shopTitle: $("shopTitle")?.textContent || "KiraKedai POS",
    today,
    targetMonth,
    currentLabel,
    dailyTotal: sumAmt(dailySales),
    dailyCount: dailySales.length,
    dailyChannels: computeChannelTotals(dailySales),
    currentTotal: sumAmt(currentSales),
    currentCount: currentSales.length,
    currentChannels: computeChannelTotals(currentSales),
    monthlyTotal: sumAmt(monthlySales),
    monthlyCount: monthlySales.length,
    monthlyChannels: computeChannelTotals(monthlySales),
    monthlyShopExp,
    monthlyGrossProfit: sumAmt(monthlySales) - monthlyShopExp
  };
}

function buildWhatsAppSalesReportText(focusDate = null) {
  const r = buildFullSalesReportData(focusDate);
  const ch = r.currentChannels;
  return [
    `📊 *LAPORAN JUALAN — ${r.shopTitle}*`,
    `-------------------------`,
    `📅 *Jualan Harian (${r.today}):* ${formatRM(r.dailyTotal)} (${r.dailyCount} rekod)`,
    `⚡ *Jualan Semasa (${r.currentLabel}):* ${formatRM(r.currentTotal)} (${r.currentCount} rekod)`,
    `🗓️ *Jualan Bulanan (${r.targetMonth}):* ${formatRM(r.monthlyTotal)} (${r.monthlyCount} rekod)`,
    `-------------------------`,
    `*Pecahan 6 Saluran (${r.currentLabel}):*`,
    `💵 Cash (Tunai): ${formatRM(ch.Tunai.total)} (${ch.Tunai.count} bil)`,
    `📱 DuitNow QR: ${formatRM(ch["DuitNow QR"].total)} (${ch["DuitNow QR"].count} bil)`,
    `🟢 GrabFood: ${formatRM(ch.GrabFood.total)} (${ch.GrabFood.count} bil)`,
    `🩷 Foodpanda: ${formatRM(ch.Foodpanda.total)} (${ch.Foodpanda.count} bil)`,
    `🟠 ShopeeFood: ${formatRM(ch.ShopeeFood.total)} (${ch.ShopeeFood.count} bil)`,
    `🏦 Transfer/Kad: ${formatRM(ch.Lain.total)} (${ch.Lain.count} bil)`,
    `-------------------------`,
    `🏪 Belian Kedai (${r.targetMonth}): ${formatRM(r.monthlyShopExp)}`,
    `💰 *Untung Kasar Bulanan:* ${formatRM(r.monthlyGrossProfit)}`
  ].join("\n");
}

function openSalesReportModal(focusDate = null) {
  lastReportFocusDate = focusDate;
  const r = buildFullSalesReportData(focusDate);
  const ch = r.currentChannels;
  $("salesReportBody").innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">
      <div class="kpi-card" style="padding:10px;border-left:4px solid #10b981;">
        <span class="kpi-label" style="font-size:0.72rem;">📅 Harian (${r.today})</span>
        <strong class="kpi-value" style="font-size:1rem;">${formatRM(r.dailyTotal)}</strong>
        <span class="kpi-sub">${r.dailyCount} rekod</span>
      </div>
      <div class="kpi-card" style="padding:10px;border-left:4px solid #3b82f6;">
        <span class="kpi-label" style="font-size:0.72rem;">⚡ Semasa (${escapeHtml(r.currentLabel)})</span>
        <strong class="kpi-value" style="font-size:1rem;">${formatRM(r.currentTotal)}</strong>
        <span class="kpi-sub">${r.currentCount} rekod</span>
      </div>
      <div class="kpi-card" style="padding:10px;border-left:4px solid #8b5cf6;">
        <span class="kpi-label" style="font-size:0.72rem;">🗓️ Bulanan (${r.targetMonth})</span>
        <strong class="kpi-value" style="font-size:1rem;">${formatRM(r.monthlyTotal)}</strong>
        <span class="kpi-sub">${r.monthlyCount} rekod</span>
      </div>
    </div>

    <div style="background:var(--glass-subtle);padding:10px 12px;border-radius:12px;margin-bottom:10px;">
      <strong style="display:block;margin-bottom:6px;">Pecahan 6 Saluran (${escapeHtml(r.currentLabel)}):</strong>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>💵 Cash (Tunai)</span><strong>${formatRM(ch.Tunai.total)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>📱 DuitNow QR</span><strong>${formatRM(ch["DuitNow QR"].total)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>🟢 GrabFood</span><strong>${formatRM(ch.GrabFood.total)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>🩷 Foodpanda</span><strong>${formatRM(ch.Foodpanda.total)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>🟠 ShopeeFood</span><strong>${formatRM(ch.ShopeeFood.total)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>🏦 Transfer / Kad</span><strong>${formatRM(ch.Lain.total)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:6px 0 0;margin-top:4px;border-top:1px solid var(--border);"><span><strong>Jumlah (${escapeHtml(r.currentLabel)})</strong></span><strong>${formatRM(r.currentTotal)}</strong></div>
    </div>

    <div style="background:var(--glass-subtle);padding:10px 12px;border-radius:12px;">
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>🗓️ Jumlah Jualan Bulan ${r.targetMonth}</span><strong>${formatRM(r.monthlyTotal)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>🏪 Belian Kedai Bulan ${r.targetMonth}</span><strong>${formatRM(r.monthlyShopExp)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:4px 0 0;margin-top:4px;border-top:1px solid var(--border);"><span>💰 <strong>Untung Kasar Bulanan</strong></span><strong>${formatRM(r.monthlyGrossProfit)}</strong></div>
    </div>
  `;
  $("salesReportModal").classList.remove("hidden");
}

// --- POS ---
function renderPresets() {
  const list = getActivePresets();
  $("presetGrid").innerHTML = list.length
    ? list
        .map(
          (s, idx) => `
          <button type="button" class="preset-btn" onclick="addToCartPreset(${idx})">
            <strong>${escapeHtml(s.name)}</strong>
            <span>${formatRM(s.price)}</span>
          </button>
        `
        )
        .join("")
    : '<p class="empty-msg" style="grid-column:1/-1;">Tiada menu pantas. Tekan "✏️ Ubah Menu" untuk tambah item kedai anda.</p>';
}

function renderSettingsPresetsList() {
  const el = $("customPresetsList");
  if (!el) return;
  const list = getActivePresets();
  el.innerHTML = list.length
    ? list
        .map(
          (item, idx) => `
          <div style="display:flex;justify-content:space-between;align-items:center;background:var(--glass-subtle);padding:6px 10px;border-radius:9px;font-size:0.8rem;">
            <span>${escapeHtml(item.name)} — <strong>${formatRM(item.price)}</strong></span>
            <button type="button" class="link-btn danger" onclick="deletePresetItem(${idx})">Padam</button>
          </div>
        `
        )
        .join("")
    : '<p class="empty-msg" style="padding:6px;">Tiada item lagi.</p>';
}

window.deletePresetItem = function (idx) {
  const list = [...getActivePresets()];
  list.splice(idx, 1);
  saveActivePresets(list);
};

window.addToCartPreset = function (idx) {
  const item = getActivePresets()[idx];
  if (item) addToCart(item.name, item.price);
};

function addToCart(name, price) {
  const existing = cart.find((c) => c.name === name && c.price === price);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({ name, price: Number(price), qty: 1 });
  }
  renderCart();
}

window.changeCartQty = function (idx, delta) {
  if (!cart[idx]) return;
  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) cart.splice(idx, 1);
  renderCart();
};

function renderCart() {
  const el = $("cartItems");
  if (!cart.length) {
    el.innerHTML = '<p class="empty-msg">Tiada item dipilih lagi.</p>';
    $("cartTotal").textContent = "RM 0.00";
    return;
  }
  let total = 0;
  el.innerHTML = cart
    .map((c, idx) => {
      const sub = c.price * c.qty;
      total += sub;
      return `
        <div class="cart-item">
          <div class="tx-left">
            <div class="tx-title">${escapeHtml(c.name)}</div>
            <div class="tx-meta">${formatRM(c.price)} x ${c.qty} = ${formatRM(sub)}</div>
          </div>
          <div class="qty-ctrl">
            <button type="button" onclick="changeCartQty(${idx}, -1)">-</button>
            <span>${c.qty}</span>
            <button type="button" onclick="changeCartQty(${idx}, 1)">+</button>
          </div>
        </div>
      `;
    })
    .join("");
  $("cartTotal").textContent = formatRM(total);
}

// --- Camera & Receipt Permission ---
async function checkCameraPermissionState() {
  if (!navigator.permissions || !navigator.permissions.query) return;
  try {
    const status = await navigator.permissions.query({ name: "camera" });
    updatePermissionLabel(status.state);
    status.onchange = () => updatePermissionLabel(status.state);
  } catch {
    // Pelayar tertentu (Safari iOS) tidak sokong permissions.query("camera")
  }
}

function updatePermissionLabel(state) {
  const el = $("permText");
  if (state === "granted") el.textContent = "Dibenarkan ✅";
  else if (state === "denied") el.textContent = "Disekat ❌ (Sila benarkan di tetapan pelayar atau guna Pilih Dari Galeri)";
  else el.textContent = "Menunggu kebenaran pengguna";
}

function stopCamera() {
  // Menggunakan kamera asal telefon (capture="environment"), tiada aliran video web untuk ditutup.
}

async function handleReceiptImageSelected(rawDataUrl) {
  const compressed = await compressImage(rawDataUrl);
  currentReceiptImage = compressed;

  $("receiptPreviewImg").src = compressed;
  $("receiptPreviewWrap").classList.remove("hidden");
  $("manualQuickFill").classList.add("hidden");
  $("receiptAnalyzerCard").classList.remove("hidden");
  $("scanBadge").textContent = "Mengimbas resit...";
  $("aiReasonBox").classList.add("hidden");
  $("recDate").value = todayStr();

  try {
    const res = await analyzeReceiptImage(compressed, Boolean(currentUser));
    applyScanResult(res);
  } catch (err) {
    if (err.subscriptionExpired) {
      $("scanBadge").textContent = "Trial Tamat";
      showToast(err.message);
      return;
    }
    $("scanBadge").textContent = "Isian Manual";
    showToast("Tidak dapat membaca teks resit secara automatik. Sila isi butiran.");
  }
}

async function handleReceiptPDFSelected(file) {
  $("receiptAnalyzerCard").classList.remove("hidden");
  $("manualQuickFill").classList.add("hidden");
  $("receiptPreviewWrap").classList.add("hidden");
  $("scanBadge").textContent = "Membaca PDF...";
  $("aiReasonBox").classList.add("hidden");
  $("recDate").value = todayStr();

  try {
    const buffer = await file.arrayBuffer();
    const res = await analyzeReceiptPDF(buffer, Boolean(currentUser));
    if (res.previewDataUrl) {
      currentReceiptImage = await compressImage(res.previewDataUrl);
      $("receiptPreviewImg").src = currentReceiptImage;
      $("receiptPreviewWrap").classList.remove("hidden");
    } else {
      currentReceiptImage = null;
    }
    applyScanResult(res);
  } catch (err) {
    console.error(err);
    currentReceiptImage = null;
    if (err.subscriptionExpired) {
      $("scanBadge").textContent = "Trial Tamat";
      showToast(err.message);
      return;
    }
    $("scanBadge").textContent = "Isian Manual";
    showToast("Gagal membaca fail PDF. Sila isi butiran secara manual.");
  }
}

function applyScanResult(res) {
  $("scanBadge").textContent = `Siap (${res.source})`;
  $("recMerchant").value = res.merchant || "";
  $("recInvoiceNo").value = res.invoiceNo || "";
  $("recAmount").value = res.amount || "";
  $("recDate").value = res.date || todayStr();
  $("recNotes").value = res.notes || "";
  setReceiptCategory(res.category, res.subCategory);

  if (res.reason) {
    $("aiReasonBox").textContent = `🤖 Pengesanan Pintar: ${res.reason}`;
    $("aiReasonBox").classList.remove("hidden");
  }
}

function openManualNoReceipt() {
  stopCamera();
  currentReceiptImage = null;
  $("receiptForm").reset();
  $("recDate").value = todayStr();
  $("receiptPreviewWrap").classList.add("hidden");
  $("manualQuickFill").classList.remove("hidden");
  $("aiReasonBox").classList.add("hidden");
  $("scanBadge").textContent = "Tanpa Resit (Manual)";
  $("receiptAnalyzerCard").classList.remove("hidden");
  setReceiptCategory("ambilan_peribadi");
}

function setReceiptCategory(cat, subCat) {
  const valid = cat === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
  $("recCategory").value = valid;
  $("subCategoryWrap").classList.toggle("hidden", valid !== "belian_kedai");
  if (subCat && $("recSubCategory").querySelector(`option[value="${subCat}"]`)) {
    $("recSubCategory").value = subCat;
  }
  document.querySelectorAll(".cat-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.cat === valid);
  });
}

// --- Records & CSV Export ---
function renderRecords() {
  const typeFilter = $("filterType").value;
  const query = $("searchRecords").value.trim().toLowerCase();

  const filtered = transactions.filter((tx) => {
    if (typeFilter !== "all" && tx.type !== typeFilter) return false;
    if (query) {
      const hay = `${tx.merchant || ""} ${tx.invoiceNo || ""} ${tx.customer || ""} ${tx.notes || ""} ${tx.date}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  $("allRecordsList").innerHTML = filtered.length
    ? filtered.map(renderTxRow).join("")
    : '<p class="empty-msg">Tiada rekod ditemui.</p>';
}

window.viewReceipt = async function (id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx) return;
  let imgSrc = tx.imageData || "";
  if (!imgSrc && tx.hasReceipt && tx.dbId) {
    try {
      const { receipt } = await apiFetch(`/api/expenses/${tx.dbId}/receipt`);
      imgSrc = receipt?.image_data || "";
    } catch (err) {
      showToast(err.message);
    }
  }
  $("modalTitle").textContent = `${tx.merchant || "Resit"} (${formatRM(tx.amount)})`;
  $("modalBody").innerHTML = `
    ${imgSrc ? `<img src="${imgSrc}" alt="Gambar Resit" />` : ""}
    <p><strong>Kategori:</strong> ${getTypeLabel(tx.type)}</p>
    <p><strong>No. Invois / Resit:</strong> ${escapeHtml(tx.invoiceNo || "-")}</p>
    <p><strong>Tarikh:</strong> ${tx.date}</p>
    <p><strong>Sumber Duit:</strong> ${escapeHtml(tx.paymentMethod || "-")}</p>
    <p><strong>Nota:</strong> ${escapeHtml(tx.notes || "-")}</p>
  `;
  $("receiptModal").classList.remove("hidden");
};

window.openEditExpense = function (id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx || !tx.dbId) return;
  $("editExpId").value = tx.dbId;
  $("editExpCat").value = tx.type === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai";
  $("editExpSubWrap").classList.toggle("hidden", $("editExpCat").value !== "belian_kedai");
  if (tx.subCategory) $("editExpSub").value = tx.subCategory;
  $("editExpMerchant").value = tx.merchant || "";
  $("editExpInvoice").value = tx.invoiceNo || "";
  $("editExpAmount").value = Number(tx.amount).toFixed(2);
  $("editExpDate").value = tx.date || todayStr();
  $("editExpNotes").value = tx.notes || "";
  $("editExpenseModal").classList.remove("hidden");
};

window.openEditSale = function (id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx || !tx.dbId) return;
  $("editSaleId").value = tx.dbId;
  $("editSaleCustomer").value = tx.customer || "Pelanggan Walk-in";
  $("editSaleAmount").value = Number(tx.amount).toFixed(2);
  $("editSalePayment").value = tx.paymentMethod || "Tunai";
  $("editSaleNotes").value = tx.notes || "";
  $("editSaleModal").classList.remove("hidden");
};

window.removeTx = async function (id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx) return;
  if (!confirm("Padam rekod ini?")) return;

  if (tx.dbId) {
    const endpoint = tx.type === "jualan" ? `/api/sales/${tx.dbId}` : `/api/expenses/${tx.dbId}`;
    try {
      await apiFetch(endpoint, { method: "DELETE" });
      await refreshTransactions();
      showToast("Rekod dipadam (soft delete).");
    } catch (err) {
      showToast(err.message);
    }
    return;
  }

  await deleteTransaction(id);
  await refreshTransactions();
  showToast("Rekod dipadam.");
};

function exportCSV() {
  if (!transactions.length) {
    showToast("Tiada data untuk dieksport.");
    return;
  }
  const headers = ["Tarikh", "Jenis", "Kategori Akaun", "Nama/Supplier", "No. Invois/Resit", "Jumlah (RM)", "Kaedah Bayaran", "Nota", "Ada Resit Digital"];
  const rows = transactions.map((t) => [
    t.date,
    getTypeLabel(t.type),
    `"${getNiagawanCategory(t)}"`,
    `"${String(t.type === "jualan" ? t.customer || "Walk-in" : t.merchant || "").replace(/"/g, '""')}"`,
    `"${String(t.invoiceNo || "").replace(/"/g, '""')}"`,
    Number(t.amount || 0).toFixed(2),
    `"${String(t.paymentMethod || "").replace(/"/g, '""')}"`,
    `"${String(t.notes || "").replace(/"/g, '""')}"`,
    t.imageData || t.hasReceipt ? "Ya" : "Tidak"
  ]);
  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const safeShopSlug = (currentUser?.shopName || "kirakedai").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "kirakedai";
  a.download = `rekod-${safeShopSlug}-${todayStr()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Fail CSV berjaya dimuat turun!");
}

function renderAll() {
  renderDashboard();
  renderRecords();
}

// --- Init Events ---
document.addEventListener("DOMContentLoaded", async () => {
  loadSettings();
  renderPresets();
  renderCart();
  checkCameraPermissionState();

  await checkSystemMaintenance();
  setInterval(checkSystemMaintenance, 20000);
  $("btnRetryMaintenance")?.addEventListener("click", checkSystemMaintenance);

  try {
    const { user } = await apiFetch("/api/auth/me");
    currentUser = user;
    await migrateLocalPresetsIfNeeded();
  } catch {
    currentUser = null;
  }
  updateAuthUI();
  loadSettings();
  await refreshTransactions();
  if (!currentUser) {
    $("authModal").classList.remove("hidden");
  }

  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });

  $("dashPeriod").addEventListener("change", renderDashboard);
  $("filterType").addEventListener("change", renderRecords);
  $("searchRecords").addEventListener("input", renderRecords);

  // POS events
  $("btnAddCustomItem").addEventListener("click", () => {
    const name = $("customItemName").value.trim();
    const price = parseFloat($("customItemPrice").value);
    if (!name || isNaN(price) || price <= 0) {
      showToast("Sila masukkan nama item dan harga yang sah.");
      return;
    }
    addToCart(name, price);
    $("customItemName").value = "";
    $("customItemPrice").value = "";
  });

  $("btnClearCart").addEventListener("click", () => {
    cart = [];
    renderCart();
  });

  $("btnCompleteSale").addEventListener("click", async () => {
    if (!cart.length) {
      showToast("Sila tambah sekurang-kurangnya 1 servis atau barang.");
      return;
    }
    if (!currentUser) {
      showToast("Sila log masuk akaun kedai dahulu untuk rekod jualan.");
      $("authModal").classList.remove("hidden");
      return;
    }
    const total = cart.reduce((sum, c) => sum + c.price * c.qty, 0);
    const notes = cart.map((c) => `${c.name} x${c.qty}`).join(", ");
    try {
      await apiFetch("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          customerName: $("customerName").value.trim() || "Pelanggan Walk-in",
          paymentMethod: $("paymentMethod").value,
          amount: total,
          notes,
          saleDate: todayStr()
        })
      });
      await refreshTransactions();
      cart = [];
      $("customerName").value = "";
      renderCart();
      showToast(`Jualan ${formatRM(total)} berjaya direkod ke pangkalan data!`);
      switchView("dashboard");
    } catch (err) {
      showToast(err.message);
    }
  });

  // Receipt / Camera events (Guna kamera asal telefon untuk gambar tajam)
  $("btnRequestCamera").addEventListener("click", () => $("cameraReceiptInput").click());
  $("btnPickFile").addEventListener("click", () => $("fileReceiptInput").click());
  $("btnManualNoReceipt").addEventListener("click", openManualNoReceipt);

  $("cameraReceiptInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    updatePermissionLabel("granted");
    const reader = new FileReader();
    reader.onload = () => handleReceiptImageSelected(reader.result);
    reader.readAsDataURL(file);
    e.target.value = "";
  });

  document.querySelectorAll(".quick-manual").forEach((btn) => {
    btn.addEventListener("click", () => {
      setReceiptCategory(btn.dataset.cat, btn.dataset.sub);
      $("recMerchant").value = btn.dataset.merchant || "";
      $("recNotes").value = btn.dataset.notes || "";
      $("recAmount").focus();
    });
  });

  $("fileReceiptInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    updatePermissionLabel("granted");
    if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
      handleReceiptPDFSelected(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => handleReceiptImageSelected(reader.result);
      reader.readAsDataURL(file);
    }
    e.target.value = "";
  });

  document.querySelectorAll(".cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => setReceiptCategory(btn.dataset.cat));
  });

  $("receiptForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) {
      showToast("Sila log masuk akaun kedai dahulu untuk simpan rekod.");
      $("authModal").classList.remove("hidden");
      return;
    }
    const amount = parseFloat($("recAmount").value);
    if (isNaN(amount) || amount <= 0) {
      showToast("Sila masukkan jumlah RM yang sah.");
      return;
    }
    const cat = $("recCategory").value;
    try {
      await apiFetch("/api/expenses", {
        method: "POST",
        body: JSON.stringify({
          category: cat,
          subCategory: cat === "belian_kedai" ? $("recSubCategory").value : null,
          expenseDate: $("recDate").value || todayStr(),
          merchant: $("recMerchant").value.trim(),
          invoiceNo: $("recInvoiceNo").value.trim(),
          amount,
          paymentMethod: $("recPayment").value,
          notes: $("recNotes").value.trim(),
          imageData: currentReceiptImage
        })
      });
      await refreshTransactions();
      currentReceiptImage = null;
      $("receiptForm").reset();
      $("receiptAnalyzerCard").classList.add("hidden");
      showToast(`${getTypeLabel(cat)} (${formatRM(amount)}) berjaya disimpan ke pangkalan data!`);
      switchView("dashboard");
    } catch (err) {
      showToast(err.message);
    }
  });

  // Export & Modals
  $("btnExportCSV").addEventListener("click", exportCSV);
  $("btnCloseModal").addEventListener("click", () => $("receiptModal").classList.add("hidden"));
  $("btnSettings").addEventListener("click", () => $("settingsModal").classList.remove("hidden"));
  $("btnCloseSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
  $("btnApplyBizTemplate").addEventListener("click", async () => {
    if (!currentUser) {
      showToast("Sila log masuk akaun kedai dahulu.");
      $("authModal").classList.remove("hidden");
      return;
    }
    const selectedBiz = $("settingBizType").value;
    const template = BIZ_TEMPLATES[selectedBiz] || [];
    const existing = getActivePresets();
    if (existing.length > 0 && !confirm("Ganti senarai menu sedia ada dengan templat yang dipilih?")) {
      return;
    }
    currentUser.businessType = selectedBiz;
    await saveActivePresets(template);
    try {
      await apiFetch("/api/shop/settings", {
        method: "PUT",
        body: JSON.stringify({ businessType: selectedBiz, menuItems: template })
      });
    } catch {}
    updateAuthUI();
    showToast("Templat menu berjaya dimuatkan & disimpan!");
  });

  $("btnSaveSettings").addEventListener("click", async () => {
    if (!currentUser) {
      $("settingsModal").classList.add("hidden");
      showToast("Sila log masuk untuk simpan tetapan kedai.");
      return;
    }
    const newShopName = $("settingShopName").value.trim() || currentUser.shopName;
    const newBiz = $("settingBizType").value;
    try {
      const { shop } = await apiFetch("/api/shop/settings", {
        method: "PUT",
        body: JSON.stringify({
          shopName: newShopName,
          businessType: newBiz,
          menuItems: getActivePresets()
        })
      });
      currentUser.shopName = shop.shopName;
      currentUser.businessType = shop.businessType;
      currentUser.menuItems = shop.menuItems;
      updateAuthUI();
      loadSettings();
      $("settingsModal").classList.add("hidden");
      showToast("Tetapan kedai & menu POS disimpan ke pangkalan data!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnAddPresetItem").addEventListener("click", async () => {
    if (!currentUser) {
      showToast("Sila log masuk akaun kedai dahulu untuk menambah item menu.");
      $("authModal").classList.remove("hidden");
      return;
    }
    const name = $("newPresetName").value.trim();
    const price = parseFloat($("newPresetPrice").value);
    if (!name || isNaN(price) || price <= 0) {
      showToast("Masukkan nama item dan harga RM yang sah.");
      return;
    }
    const list = [...getActivePresets(), { name, price }];
    await saveActivePresets(list);
    $("newPresetName").value = "";
    $("newPresetPrice").value = "";
    showToast("Item menu ditambah & disimpan ke akaun kedai!");
  });

  // Manual 5-Channel Sales Entry & Full Report (Harian, Semasa, Bulanan)
  const updateManualChannelTotal = () => {
    const sum = ["mcTunai", "mcDuitNow", "mcGrabFood", "mcFoodpanda", "mcShopeeFood", "mcTransfer"].reduce((acc, id) => {
      const val = parseFloat($(id)?.value);
      return acc + (!isNaN(val) && val > 0 ? val : 0);
    }, 0);
    if ($("mcInputTotal")) $("mcInputTotal").textContent = formatRM(sum);
  };

  document.querySelectorAll(".mc-amount-input").forEach((inp) => {
    inp.addEventListener("input", updateManualChannelTotal);
  });

  $("btnToggleManualChannels").addEventListener("click", () => {
    const wrap = $("manualChannelFormWrap");
    wrap.classList.toggle("hidden");
    if (!wrap.classList.contains("hidden") && !$("mcDate").value) {
      $("mcDate").value = todayStr();
    }
    updateManualChannelTotal();
  });

  $("btnCloseManualChannels").addEventListener("click", () => {
    $("manualChannelFormWrap").classList.add("hidden");
  });

  $("manualChannelForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) {
      showToast("Sila log masuk akaun kedai dahulu untuk simpan pecahan jualan.");
      $("authModal").classList.remove("hidden");
      return;
    }

    const channelInputs = [
      { id: "mcTunai", paymentMethod: "Tunai" },
      { id: "mcDuitNow", paymentMethod: "DuitNow QR" },
      { id: "mcGrabFood", paymentMethod: "GrabFood" },
      { id: "mcFoodpanda", paymentMethod: "Foodpanda" },
      { id: "mcShopeeFood", paymentMethod: "ShopeeFood" },
      { id: "mcTransfer", paymentMethod: "Bank Transfer" }
    ];

    const entries = channelInputs
      .map((c) => ({ paymentMethod: c.paymentMethod, amount: parseFloat($(c.id).value) }))
      .filter((c) => !isNaN(c.amount) && c.amount > 0);

    if (!entries.length) {
      showToast("Sila masukkan sekurang-kurangnya satu jumlah RM pada pecahan jualan.");
      return;
    }

    const saleDate = $("mcDate").value || todayStr();
    const notes = $("mcNotes").value.trim() || "Pecahan Jualan Manual";

    try {
      const res = await apiFetch("/api/sales/bulk", {
        method: "POST",
        body: JSON.stringify({ saleDate, notes, entries })
      });
      await refreshTransactions();
      $("manualChannelForm").reset();
      $("mcDate").value = saleDate;
      updateManualChannelTotal();
      $("manualChannelFormWrap").classList.add("hidden");
      showToast(`Pecahan jualan ${formatRM(res.totalAmount)} berjaya disimpan!`);
      openSalesReportModal(saleDate);
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnShowFullSalesReport").addEventListener("click", () => openSalesReportModal(null));
  $("btnCloseSalesReport").addEventListener("click", () => $("salesReportModal").classList.add("hidden"));

  const copyReportText = async (focusDate) => {
    const text = buildWhatsAppSalesReportText(focusDate);
    try {
      await navigator.clipboard.writeText(text);
      showToast("Laporan (Harian, Semasa & Bulanan) disalin! Boleh terus tampal di WhatsApp.");
    } catch {
      prompt("Salin laporan ini:", text);
    }
  };

  $("btnCopyFullSalesReport").addEventListener("click", () => copyReportText(lastReportFocusDate));
  $("btnCopyDailyReport").addEventListener("click", () => copyReportText(null));

  // Auth & Edit Sale events
  $("btnAccount").addEventListener("click", () => $("authModal").classList.remove("hidden"));
  $("btnCloseAuth").addEventListener("click", () => $("authModal").classList.add("hidden"));
  $("btnCloseEditSale").addEventListener("click", () => $("editSaleModal").classList.add("hidden"));
  $("btnCloseEditExpense").addEventListener("click", () => $("editExpenseModal").classList.add("hidden"));
  $("editExpCat").addEventListener("change", () => {
    $("editExpSubWrap").classList.toggle("hidden", $("editExpCat").value !== "belian_kedai");
  });

  $("editExpenseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const expId = $("editExpId").value;
    const cat = $("editExpCat").value;
    try {
      await apiFetch(`/api/expenses/${expId}`, {
        method: "PUT",
        body: JSON.stringify({
          category: cat,
          subCategory: cat === "belian_kedai" ? $("editExpSub").value : null,
          merchant: $("editExpMerchant").value.trim(),
          invoiceNo: $("editExpInvoice").value.trim(),
          amount: parseFloat($("editExpAmount").value),
          expenseDate: $("editExpDate").value,
          notes: $("editExpNotes").value.trim()
        })
      });
      $("editExpenseModal").classList.add("hidden");
      await refreshTransactions();
      showToast("Rekod duit keluar dikemas kini!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("tabLogin").addEventListener("click", () => {
    $("tabLogin").classList.add("active");
    $("tabRegister").classList.remove("active");
    $("loginForm").classList.remove("hidden");
    $("registerForm").classList.add("hidden");
  });

  $("tabRegister").addEventListener("click", () => {
    $("tabRegister").classList.add("active");
    $("tabLogin").classList.remove("active");
    $("registerForm").classList.remove("hidden");
    $("loginForm").classList.add("hidden");
  });

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { user } = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: $("loginEmail").value.trim(),
          password: $("loginPassword").value
        })
      });
      currentUser = user;
      await migrateLocalPresetsIfNeeded();
      updateAuthUI();
      loadSettings();
      await refreshTransactions();
      $("authModal").classList.add("hidden");
      showToast(`Selamat datang, ${user.name}!`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $("registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { user } = await apiFetch("/api/auth/register-shop", {
        method: "POST",
        body: JSON.stringify({
          shopName: $("regShopName").value.trim(),
          businessType: $("regBizType").value,
          name: $("regName").value.trim(),
          email: $("regEmail").value.trim(),
          password: $("regPassword").value
        })
      });
      currentUser = user;
      const initialTemplate = BIZ_TEMPLATES[user.businessType] || [];
      if (initialTemplate.length > 0) {
        await saveActivePresets(initialTemplate);
      }
      updateAuthUI();
      loadSettings();
      await refreshTransactions();
      $("authModal").classList.add("hidden");
      showToast(`Kedai ${user.shopName} berjaya didaftarkan!`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $("addStaffForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { staff } = await apiFetch("/api/auth/add-staff", {
        method: "POST",
        body: JSON.stringify({
          name: $("staffName").value.trim(),
          email: $("staffEmail").value.trim(),
          password: $("staffPassword").value
        })
      });
      $("addStaffForm").reset();
      showToast(`Akaun staff ${staff.name} dicipta!`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnLogout").addEventListener("click", async () => {
    await apiFetch("/api/auth/logout", { method: "POST" });
    currentUser = null;
    updateAuthUI();
    await refreshTransactions();
    $("authModal").classList.add("hidden");
    showToast("Berjaya log keluar.");
  });

  $("btnViewAudit").addEventListener("click", async () => {
    const box = $("auditLogBox");
    box.classList.toggle("hidden");
    if (box.classList.contains("hidden")) return;
    try {
      const { logs } = await apiFetch("/api/audit-log");
      box.innerHTML = logs.length
        ? logs.map((l) => `<div style="border-bottom:1px solid var(--border);padding:4px 0;"><strong>${escapeHtml(l.action)}</strong> • ${escapeHtml(l.user_email)} (${l.user_role})<br/><span style="color:var(--muted);">${new Date(l.created_at).toLocaleString()}</span></div>`).join("")
        : "Tiada rekod audit lagi.";
    } catch (err) {
      box.textContent = err.message;
    }
  });

  $("editSaleForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const saleId = $("editSaleId").value;
    try {
      await apiFetch(`/api/sales/${saleId}`, {
        method: "PUT",
        body: JSON.stringify({
          customerName: $("editSaleCustomer").value.trim(),
          amount: parseFloat($("editSaleAmount").value),
          paymentMethod: $("editSalePayment").value,
          notes: $("editSaleNotes").value.trim()
        })
      });
      $("editSaleModal").classList.add("hidden");
      await refreshTransactions();
      showToast("Rekod jualan dikemas kini!");
    } catch (err) {
      showToast(err.message);
    }
  });

  // --- LEVEL 1: CATAT DUIT MASUK RINGKAS ---
  if ($("simpleIncDate")) $("simpleIncDate").value = todayStr();
  $("simpleIncomeForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) {
      $("authModal").classList.remove("hidden");
      showToast("Sila log masuk dahulu.");
      return;
    }
    const amount = parseFloat($("simpleIncAmount").value);
    if (isNaN(amount) || amount <= 0) return showToast("Masukkan jumlah RM yang sah.");
    try {
      await apiFetch("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          customerName: $("simpleIncTitle").value.trim(),
          paymentMethod: "Tunai",
          amount,
          notes: $("simpleIncNotes").value.trim(),
          saleDate: $("simpleIncDate").value || todayStr()
        })
      });
      $("simpleIncomeForm").reset();
      $("simpleIncDate").value = todayStr();
      await refreshTransactions();
      showToast(`Duit masuk ${formatRM(amount)} berjaya disimpan!`);
      switchView("dashboard");
    } catch (err) {
      showToast(err.message);
    }
  });

  // --- MODAL NAIK TARAF PELAN ---
  $("btnCloseUpgrade")?.addEventListener("click", () => $("upgradeModal").classList.add("hidden"));
  $("btnCloseDocPreview")?.addEventListener("click", () => $("docPreviewModal").classList.add("hidden"));

  // --- LEVEL 3 (KiraKedai Plus+): JOBSHEET, DOKUMEN & INVENTORI ---
  if ($("docDate")) $("docDate").value = todayStr();
  document.querySelectorAll(".plus-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".plus-tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".plus-subtab").forEach((p) => p.classList.add("hidden"));
      $(`plus-tab-${btn.dataset.plustab}`)?.classList.remove("hidden");
    });
  });

  $("jobsheetForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/api/plus/jobsheets", {
        method: "POST",
        body: JSON.stringify({
          customerName: $("jsCustomer").value.trim(),
          customerPhone: $("jsPhone").value.trim(),
          deviceModel: $("jsDevice").value.trim(),
          serialNo: $("jsSerial").value.trim(),
          estimatedCost: parseFloat($("jsEst").value) || 0,
          status: $("jsStatus").value,
          problemDesc: $("jsProblem").value.trim()
        })
      });
      $("jobsheetForm").reset();
      await loadPlusData();
      showToast("Jobsheet berjaya disimpan!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnAddDocItem")?.addEventListener("click", () => {
    const name = $("docItemName").value.trim();
    const qty = parseInt($("docItemQty").value, 10) || 1;
    const price = parseFloat($("docItemPrice").value) || 0;
    if (!name) return showToast("Masukkan nama item dokumen.");
    docDraftItems.push({ name, qty, price });
    $("docItemName").value = "";
    $("docItemQty").value = "1";
    $("docItemPrice").value = "";
    renderDocDraftItems();
  });

  $("docForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!docDraftItems.length) return showToast("Tambah sekurang-kurangnya 1 item.");
    try {
      await apiFetch("/api/plus/documents", {
        method: "POST",
        body: JSON.stringify({
          docType: $("docType").value,
          docDate: $("docDate").value || todayStr(),
          customerName: $("docCustomer").value.trim(),
          customerPhone: $("docPhone").value.trim(),
          items: docDraftItems,
          notes: $("docNotes").value.trim()
        })
      });
      docDraftItems = [];
      renderDocDraftItems();
      $("docForm").reset();
      $("docDate").value = todayStr();
      await loadPlusData();
      showToast("Dokumen berjaya dijana!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("inventoryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/api/plus/inventory", {
        method: "POST",
        body: JSON.stringify({
          name: $("invName").value.trim(),
          sku: $("invSku").value.trim(),
          stockQty: parseInt($("invQty").value, 10) || 0,
          minStock: parseInt($("invMin").value, 10) || 2,
          costPrice: parseFloat($("invCost").value) || 0,
          sellPrice: parseFloat($("invSell").value) || 0
        })
      });
      $("inventoryForm").reset();
      await loadPlusData();
      showToast("Barang inventori disimpan!");
    } catch (err) {
      showToast(err.message);
    }
  });
});

let docDraftItems = [];
let plusDocsCache = [];

window.openUpgradeModal = function () {
  $("upgradeModal")?.classList.remove("hidden");
};

window.requestPlanUpgrade = async function (targetPlan) {
  if (!currentUser) {
    $("upgradeModal").classList.add("hidden");
    $("authModal").classList.remove("hidden");
    return showToast("Sila log masuk akaun kedai dahulu.");
  }
  try {
    const { subscription } = await apiFetch("/api/subscription/request-upgrade", {
      method: "POST",
      body: JSON.stringify({ targetPlan })
    });
    currentUser.subscription = subscription;
    updateSubscriptionUI();
    $("upgradeModal").classList.add("hidden");
    showToast(`Permintaan naik taraf ke ${targetPlan === "plus" ? "Level 3 (Plus+)" : "Level 2 (SME)"} berjaya dihantar! Admin akan aktifkan akaun anda.`);
  } catch (err) {
    showToast(err.message);
  }
};

function renderDocDraftItems() {
  const el = $("docDraftItems");
  if (!el) return;
  el.innerHTML = docDraftItems
    .map(
      (it, idx) => `
      <div class="tx-item" style="padding:7px 10px;">
        <span>${escapeHtml(it.name)} (x${it.qty}) — <strong>${formatRM(it.qty * it.price)}</strong></span>
        <button type="button" class="link-btn danger" onclick="docDraftItems.splice(${idx},1);renderDocDraftItems();">Buang</button>
      </div>`
    )
    .join("");
}

async function loadPlusData() {
  if (!currentUser || getCurrentPlan() !== "plus") return;
  try {
    const [{ jobsheets }, { documents }, { items }] = await Promise.all([
      apiFetch("/api/plus/jobsheets"),
      apiFetch("/api/plus/documents"),
      apiFetch("/api/plus/inventory")
    ]);
    plusDocsCache = documents;

    const jsStatusLabels = { diterima: "Diterima", dalam_proses: "Dalam Proses", siap: "Siap", diambil: "Sudah Diambil" };
    $("jobsheetsList").innerHTML = jobsheets.length
      ? jobsheets
          .map(
            (j) => `
            <div class="tx-item">
              <div class="tx-left">
                <div class="tx-title">${escapeHtml(j.job_no)} • ${escapeHtml(j.customer_name)}</div>
                <div class="tx-meta">${escapeHtml(j.device_model)}${j.problem_desc ? ` • ${escapeHtml(j.problem_desc)}` : ""}</div>
                <div><span class="tag tag-jualan">${jsStatusLabels[j.status] || j.status}</span></div>
              </div>
              <div class="tx-right">
                <span class="tx-amount">${formatRM(j.estimated_cost)}</span>
                <div style="display:flex;gap:4px;">
                  <select class="select-sm" onchange="updateJobsheetStatus(${j.id}, this.value)" style="padding:3px 6px;font-size:0.72rem;">
                    ${Object.entries(jsStatusLabels).map(([k, v]) => `<option value="${k}" ${j.status === k ? "selected" : ""}>${v}</option>`).join("")}
                  </select>
                  ${currentUser.role === "owner" ? `<button class="btn btn-secondary btn-sm" onclick="deletePlusItem('jobsheets', ${j.id})">🗑️</button>` : ""}
                </div>
              </div>
            </div>`
          )
          .join("")
      : '<p class="empty-msg">Belum ada jobsheet.</p>';

    const docTypeLabels = { quotation: "QUOTATION", invoice: "INVOIS", receipt: "RESIT RASMI" };
    $("documentsList").innerHTML = documents.length
      ? documents
          .map(
            (d) => `
            <div class="tx-item">
              <div class="tx-left">
                <div class="tx-title">${escapeHtml(d.doc_no)} • ${escapeHtml(d.customer_name)}</div>
                <div class="tx-meta">${d.doc_date} • ${docTypeLabels[d.doc_type] || d.doc_type} (${d.status.toUpperCase()})</div>
              </div>
              <div class="tx-right">
                <span class="tx-amount amt-jualan">${formatRM(d.total_amount)}</span>
                <div style="display:flex;gap:5px;">
                  <button class="btn btn-secondary btn-sm" onclick="previewPlusDoc(${d.id})">👁️ Lihat</button>
                  ${currentUser.role === "owner" ? `<button class="btn btn-secondary btn-sm" onclick="deletePlusItem('documents', ${d.id})">🗑️</button>` : ""}
                </div>
              </div>
            </div>`
          )
          .join("")
      : '<p class="empty-msg">Belum ada dokumen.</p>';

    $("inventoryList").innerHTML = items.length
      ? items
          .map((it) => {
            const low = it.stock_qty <= it.min_stock;
            return `
              <div class="tx-item">
                <div class="tx-left">
                  <div class="tx-title">${escapeHtml(it.name)} ${it.sku ? `<small style="color:var(--muted);">(${escapeHtml(it.sku)})</small>` : ""}</div>
                  <div class="tx-meta">Kos: ${formatRM(it.cost_price)} • Jual: ${formatRM(it.sell_price)}</div>
                  <div><span class="tag ${low ? "tag-ambilan_peribadi" : "tag-jualan"}">Stok: ${it.stock_qty} ${low ? "⚠️ Rendah" : ""}</span></div>
                </div>
                <div class="tx-right">
                  <div class="qty-ctrl">
                    <button type="button" onclick="adjustInventory(${it.id}, -1)">-</button>
                    <span>${it.stock_qty}</span>
                    <button type="button" onclick="adjustInventory(${it.id}, 1)">+</button>
                  </div>
                  ${currentUser.role === "owner" ? `<button class="btn btn-secondary btn-sm" onclick="deletePlusItem('inventory', ${it.id})">🗑️</button>` : ""}
                </div>
              </div>`;
          })
          .join("")
      : '<p class="empty-msg">Belum ada barang inventori.</p>';
  } catch (err) {
    console.warn("Gagal muat data Plus+:", err);
  }
}

window.updateJobsheetStatus = async function (id, status) {
  try {
    const { jobsheets } = await apiFetch("/api/plus/jobsheets");
    const j = jobsheets.find((x) => x.id === id);
    if (!j) return;
    await apiFetch(`/api/plus/jobsheets/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        customerName: j.customer_name,
        customerPhone: j.customer_phone,
        deviceModel: j.device_model,
        serialNo: j.serial_no,
        problemDesc: j.problem_desc,
        diagnosis: j.diagnosis,
        estimatedCost: j.estimated_cost,
        finalCost: j.final_cost,
        status
      })
    });
    showToast("Status jobsheet dikemas kini!");
  } catch (err) {
    showToast(err.message);
  }
};

window.adjustInventory = async function (id, delta) {
  try {
    const { items } = await apiFetch("/api/plus/inventory");
    const it = items.find((x) => x.id === id);
    if (!it) return;
    await apiFetch(`/api/plus/inventory/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        sku: it.sku,
        name: it.name,
        category: it.category,
        stockQty: Math.max(0, Number(it.stock_qty) + delta),
        minStock: it.min_stock,
        costPrice: it.cost_price,
        sellPrice: it.sell_price
      })
    });
    await loadPlusData();
  } catch (err) {
    showToast(err.message);
  }
};

window.deletePlusItem = async function (resource, id) {
  if (!confirm("Padam rekod ini?")) return;
  try {
    await apiFetch(`/api/plus/${resource}/${id}`, { method: "DELETE" });
    await loadPlusData();
    showToast("Rekod dipadam (soft delete).");
  } catch (err) {
    showToast(err.message);
  }
};

window.previewPlusDoc = function (id) {
  const doc = plusDocsCache.find((d) => d.id === id);
  if (!doc) return;
  const typeTitle = doc.doc_type === "quotation" ? "QUOTATION" : doc.doc_type === "receipt" ? "RESIT RASMI" : "INVOIS";
  const itemsHtml = (doc.items || [])
    .map((it) => `<tr><td style="padding:5px 0;">${escapeHtml(it.name)} (x${it.qty})</td><td style="text-align:right;">${formatRM(it.qty * it.price)}</td></tr>`)
    .join("");
  $("docPreviewTitle").textContent = `${typeTitle} #${doc.doc_no}`;
  $("docPreviewBody").innerHTML = `
    <div style="font-size:0.86rem;line-height:1.5;">
      <strong>${escapeHtml(currentUser?.shopName || "KiraKedai")}</strong><br/>
      Kepada: <strong>${escapeHtml(doc.customer_name)}</strong> (${escapeHtml(doc.customer_phone || "-")})<br/>
      Tarikh: ${doc.doc_date} • Status: <strong>${doc.status.toUpperCase()}</strong>
      <table style="width:100%;margin:10px 0;border-top:1px solid var(--border);border-bottom:1px solid var(--border);">
        ${itemsHtml}
      </table>
      <div style="display:flex;justify-content:space-between;font-size:1rem;">
        <strong>JUMLAH BESAR</strong>
        <strong>${formatRM(doc.total_amount)}</strong>
      </div>
      ${doc.notes ? `<p class="hint" style="margin-top:8px;">Nota: ${escapeHtml(doc.notes)}</p>` : ""}
      <button type="button" class="btn btn-primary full-width" style="margin-top:12px;" onclick="window.print()">🖨️ Cetak / Simpan PDF</button>
    </div>
  `;
  $("docPreviewModal").classList.remove("hidden");
};
