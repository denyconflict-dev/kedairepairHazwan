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
  if (bizType === "computer") return "";
  if (bizType === "takoyaki") return "";
  return "";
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

let salesConfigState = {
  whatsappNumber: "60177275653",
  smeMonthly: 30,
  smeYearly: 360,
  plusMonthly: 69,
  plusYearly: 590,
  promoNote: "Langgan pelan Tahunan dan dapatkan bantuan setup profil/logo kedai serta migrasi rekod invois lama secara percuma."
};
let upgradeBillingCycle = "monthly";
let pendingUpgradePlanFromUrl = null;

async function checkSystemMaintenance() {
  try {
    const res = await fetch("/api/system/status", { credentials: "same-origin" });
    if (!res.ok) return;
    const data = await res.json();
    if (data.salesConfig && typeof data.salesConfig === "object") {
      salesConfigState = { ...salesConfigState, ...data.salesConfig };
      if (typeof window.renderUpgradeModalPrices === "function") {
        window.renderUpgradeModalPrices();
      }
    }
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

function isStaffUser() {
  return Boolean(currentUser && currentUser.role !== "owner");
}

function isOwnerProOrPlus() {
  const plan = getCurrentPlan();
  return Boolean(currentUser && currentUser.role === "owner" && (plan === "pro" || plan === "plus"));
}

function applyPaymentOptionsForPlan(isPersonal, selectId = "recPayment", allowDebt = true) {
  const sel = $(selectId);
  if (!sel) return;
  const current = sel.value;
  const canUseDebt = Boolean(allowDebt && getCurrentPlan() === "plus");
  const opts = isPersonal
    ? [
        ["Tunai", "Tunai"],
        ["Bank / QR / Transfer", "Bank / QR / Transfer"],
        ["Kad Kredit / Debit", "Kad Kredit / Debit"]
      ]
    : [
        ["Tunai Kedai", "Tunai Kedai (Laci)"],
        ["Akaun Bank Syarikat", "Akaun Bank Syarikat"],
        ["Duit Sendiri (Claim)", "Duit Sendiri (Nak Claim)"],
        ...(canUseDebt ? [["Hutang Supplier", "Hutang Supplier (Belum Bayar)"]] : [])
      ];
  sel.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  if (opts.some(([v]) => v === current)) {
    sel.value = current;
  } else {
    sel.value = opts[0][0];
  }
}

function updateSubscriptionUI() {
  const banner = $("trialBanner");
  const sub = currentUser?.subscription;
  const plan = getCurrentPlan();
  const isPlus = plan === "plus";
  const isProOrPlus = plan === "pro" || plan === "plus";
  const isPersonal = !isProOrPlus;
  const isStaff = isStaffUser();
  const canViewAudit = isOwnerProOrPlus();

  // Kawalan UI mengikut Level 1 (free/personal), Level 2 (pro), Level 3 (plus)
  if ($("simpleIncomeCard")) $("simpleIncomeCard").classList.toggle("hidden", isProOrPlus);
  if ($("posFullWrap")) $("posFullWrap").classList.toggle("hidden", !isProOrPlus);
  if ($("posBarcodeCard")) $("posBarcodeCard").classList.toggle("hidden", !isPlus);
  if ($("channelBreakdownCard")) $("channelBreakdownCard").classList.toggle("hidden", !isProOrPlus);
  if ($("navPosLabel")) $("navPosLabel").textContent = isProOrPlus ? "POS" : "Masuk";
  if ($("btnQuickPos")) $("btnQuickPos").textContent = isProOrPlus ? "Rekod Jualan POS" : "Catat Duit Masuk";
  if ($("plusLockedCard")) $("plusLockedCard").classList.toggle("hidden", isPlus);
  if ($("plusMainWrap")) $("plusMainWrap").classList.toggle("hidden", !isPlus);

  // Kawalan Tab Khas Hutang Supplier & Order Spare Part (Khusus Level 3 Plus+ Sahaja)
  const hasPlusSession = Boolean(currentUser && isPlus);
  if ($("dashSupplierShortcut")) $("dashSupplierShortcut").classList.toggle("hidden", !hasPlusSession);
  if ($("recordsSubNav")) $("recordsSubNav").classList.toggle("hidden", !hasPlusSession);
  if ($("supplierPlusHubBar")) $("supplierPlusHubBar").classList.toggle("hidden", !hasPlusSession);
  if ($("supplierSmeNav")) $("supplierSmeNav").classList.add("hidden");
  if (!hasPlusSession && $("view-supplier")?.classList.contains("active")) {
    switchView("dashboard");
  }

  // Kawalan butang Log Aktiviti / Audit (Owner Level 2 & Level 3 sahaja)
  if ($("btnDashAuditLog")) $("btnDashAuditLog").classList.toggle("hidden", !canViewAudit);
  if ($("btnViewAudit")) $("btnViewAudit").classList.toggle("hidden", !canViewAudit);

  // Pengoptimuman Level 1 (Personal Use) & Sekatan Staff (Sembunyikan fungsi Ambilan Peribadi)
  if ($("kpiShopCard")) $("kpiShopCard").classList.toggle("hidden", !isStaff && isPersonal);
  if ($("kpiPersonalCard")) $("kpiPersonalCard").classList.remove("hidden");
  if (!isStaff) {
    if ($("kpiSalesLabel")) $("kpiSalesLabel").textContent = isPersonal ? "Jumlah Duit Masuk" : "Jumlah Jualan (Masuk)";
    if ($("kpiShopLabel")) $("kpiShopLabel").textContent = "Belian Kedai (Kos)";
    if ($("kpiPersonalLabel")) $("kpiPersonalLabel").textContent = isPersonal ? "Jumlah Duit Keluar" : "Ambilan Peribadi";
    if ($("kpiProfitLabel")) $("kpiProfitLabel").textContent = isPersonal ? "Baki Bersih (Masuk - Keluar)" : "Untung Kedai (Jualan - Belian)";
  }
  if ($("recCatToggleWrap")) $("recCatToggleWrap").classList.toggle("hidden", isPersonal || isStaff);
  if ($("recInvoiceWrap")) $("recInvoiceWrap").classList.toggle("hidden", isPersonal);
  if ($("recMerchantLabel")) $("recMerchantLabel").textContent = isPersonal ? "Perbelanjaan (Pilihan)" : "Nama Supplier / Kedai";
  if ($("recMerchant")) {
    $("recMerchant").required = !isPersonal;
    $("recMerchant").placeholder = isPersonal ? "cth: Pasaraya / Grab / Bil Api" : "cth: S Laptop Specialist / GDEX";
  }
  if ($("recNotes")) {
    $("recNotes").placeholder = isPersonal ? "cth: Makan tengahari / Bil elektrik" : "cth: Bateri Asus / Postage";
  }
  if ($("receiptHintText")) {
    $("receiptHintText").innerHTML = isStaff
      ? "Tak perlu simpan kertas resit! Gambar resit disimpan terus ke sistem untuk rekod <strong>Belian Kedai</strong>."
      : "Tak perlu simpan kertas resit! Gambar resit disimpan terus dalam telefon/pelayar dan sistem akan kesan automatik sama ada ia <strong>Belian Kedai</strong> atau <strong>Ambilan Peribadi</strong>.";
  }
  if ($("btnManualNoReceipt")) {
    $("btnManualNoReceipt").textContent = isStaff
      ? "Isi Manual (Tanpa Resit — Belian Kedai)"
      : "Isi Manual (Tanpa Resit — cth: Makan Tepi Jalan)";
  }
  document.querySelectorAll(".quick-manual-shop").forEach((b) => b.classList.toggle("hidden", isPersonal));
  document.querySelectorAll(".quick-manual-personal").forEach((b) => b.classList.toggle("hidden", !isPersonal || isStaff));
  document.querySelectorAll(".quick-manual-ambilan").forEach((b) => {
    if (isStaff) {
      b.classList.add("hidden");
    } else if (!b.classList.contains("quick-manual-personal")) {
      b.classList.remove("hidden");
    }
  });
  const optAmbilan = $("optFilterAmbilan");
  if (optAmbilan) {
    optAmbilan.hidden = isStaff;
    optAmbilan.disabled = isStaff;
    if (isStaff && $("filterType")?.value === "ambilan_peribadi") {
      $("filterType").value = "all";
    }
  }
  const optHutang = $("optFilterHutang");
  if (optHutang) {
    optHutang.hidden = !isPlus;
    optHutang.disabled = !isPlus;
    if (!isPlus && $("filterType")?.value === "hutang_supplier") {
      $("filterType").value = "all";
    }
  }
  const allowRecDebt = isPlus && ($("recCategory")?.value !== "ambilan_peribadi" || isStaff);
  applyPaymentOptionsForPlan(isPersonal, "recPayment", allowRecDebt);
  if (isStaff && $("recCategory")) {
    setReceiptCategory("belian_kedai");
  } else if (isPersonal && $("recCategory")) {
    setReceiptCategory("ambilan_peribadi");
  }
  if ($("settingsPersonalWrap")) $("settingsPersonalWrap").classList.toggle("hidden", !isPersonal);
  if ($("settingsShopWrap")) $("settingsShopWrap").classList.toggle("hidden", isPersonal);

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
      <span>Akaun kedai anda sedang digantung. Sila hubungi admin KiraKedai.</span>
    `;
  } else if (sub.plan === "free") {
    banner.classList.remove("hidden", "expired");
    const pendingNote = sub.requestedPlan
      ? ` • <strong>Permintaan naik taraf ke ${sub.requestedPlan === "plus" ? "Level 3 (Plus+)" : "Level 2 (SME)"} dihantar!</strong>`
      : "";
    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span><strong>Level 1 (Percuma)</strong>: Catat Duit Keluar/Masuk &amp; Imbas Resit${pendingNote}</span>
        ${!isStaff ? `<button type="button" class="btn btn-primary btn-sm" onclick="openUpgradeModal()">Naik Taraf Level 2 / 3</button>` : ""}
      </div>
    `;
  } else if (sub.plan === "pro") {
    banner.classList.remove("hidden", "expired");
    const pendingNote = sub.requestedPlan === "plus"
      ? ` • <strong>Permintaan naik taraf ke Plus+ dihantar!</strong>`
      : "";
    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span><strong>Level 2 (SME)</strong> Aktif${pendingNote}</span>
        ${!isStaff ? `<button type="button" class="btn btn-accent btn-sm" onclick="openUpgradeModal()">Naik Taraf Plus+</button>` : ""}
      </div>
    `;
  } else {
    banner.classList.add("hidden");
  }
}

let staffDefaultPeriodApplied = false;

function updateAuthUI() {
  const btn = $("btnAccount");
  if (currentUser) {
    const plan = getCurrentPlan();
    const isPersonal = plan === "free";
    const isStaff = isStaffUser();
    $("btnWelcomeInfo")?.classList.toggle("hidden", isStaff);
    btn.textContent = `${currentUser.role === "owner" ? "" : ""} ${currentUser.name}`;
    const displayTitle = isPersonal
      ? (currentUser.shopName && currentUser.shopName !== "Akaun Peribadi" ? currentUser.shopName : "Kewangan Peribadi")
      : (currentUser.shopName || (isStaff ? "Jualan • Belian Kedai" : "Jualan • Belian Kedai • Ambilan"));
    $("shopTitle").textContent = displayTitle;
    $("settingShopName").value = currentUser.shopName || "";
    if ($("settingPersonalName")) {
      $("settingPersonalName").value = currentUser.shopName && currentUser.shopName !== "Akaun Peribadi" ? currentUser.shopName : "";
    }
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
            ? "LEVEL 1 • PERSONAL"
            : sub.isExpired
              ? "DIGANTUNG"
              : `TRIAL (${sub.daysLeft} HARI)`
      : "LEVEL 1";
    const profileLine = isPersonal
      ? `<strong>Profil:</strong> ${escapeHtml(displayTitle)} (Personal Use)<br/>`
      : `<strong>Kedai:</strong> ${escapeHtml(currentUser.shopName)}<br/>`;
    $("authUserInfo").innerHTML = `
      ${profileLine}
      <strong>Pengguna:</strong> ${escapeHtml(currentUser.name)} (${escapeHtml(currentUser.email)})<br/>
      <strong>Peranan:</strong> <span class="tag tag-jualan">${currentUser.role.toUpperCase()}</span>
      <span class="tag tag-kedai" style="margin-left:4px;">${planLabel}</span>
      ${!isStaff ? `<div style="margin-top:8px;"><button type="button" class="btn btn-primary btn-sm" onclick="openUpgradeModal()">Pilih / Naik Taraf Pelan</button></div>` : ""}
    `;
    const isProOrPlus = sub && (sub.plan === "pro" || sub.plan === "plus");
    $("ownerTools").classList.toggle("hidden", currentUser.role !== "owner" || !isProOrPlus);
    if (isStaff && !staffDefaultPeriodApplied && $("dashPeriod")) {
      $("dashPeriod").value = "today";
      staffDefaultPeriodApplied = true;
    }
    if (isOwnerProOrPlus()) {
      loadShopStaffList();
    } else if ($("staffListWrap")) {
      $("staffListWrap").innerHTML = "";
    }
  } else {
    staffDefaultPeriodApplied = false;
    $("btnWelcomeInfo")?.classList.remove("hidden");
    btn.textContent = "Log Masuk";
    $("shopTitle").textContent = "Jualan • Belian Kedai • Ambilan";
    $("settingShopName").value = "";
    $("settingBizType").value = "custom";
    $("authGuestPane").classList.remove("hidden");
    $("authUserPane").classList.add("hidden");
    $("auditLogBox").classList.add("hidden");
    if ($("staffListWrap")) $("staffListWrap").innerHTML = "";
  }
  updateSubscriptionUI();
  renderPresets();
  renderSettingsPresetsList();
}

let lastTransactionsFetchAt = 0;
let transactionsFetchPromise = null;
let lastPlusDataFetchAt = 0;

async function refreshTransactions(options = {}) {
  const { force = true } = options;
  if (!currentUser) {
    transactions = [];
    lastTransactionsFetchAt = 0;
    if (typeof sparePartOrdersCache !== "undefined") sparePartOrdersCache = [];
    renderAll();
    return;
  }
  if (!force && lastTransactionsFetchAt > 0 && Date.now() - lastTransactionsFetchAt < 25000) {
    return;
  }
  if (transactionsFetchPromise && !force) {
    return transactionsFetchPromise;
  }
  const run = (async () => {
    try {
      const [{ sales }, { expenses }] = await Promise.all([
        apiFetch("/api/sales"),
        apiFetch("/api/expenses")
      ]);
      const isStaff = isStaffUser();
      const mappedSales = sales.map((s) => ({
        id: `sale_${s.id}`,
        dbId: s.id,
        type: "jualan",
        date: s.date,
        customer: s.customer_name,
        paymentMethod: s.payment_method,
        amount: Number(s.amount),
        notes: s.notes,
        recordedByName: s.recorded_by_name || "",
        recordedByRole: s.recorded_by_role || "",
        createdAt: s.created_at,
        updatedAt: s.updated_at
      }));
      const mappedExpenses = expenses
        .filter((ex) => !isStaff || ex.category !== "ambilan_peribadi")
        .map((ex) => ({
          id: `exp_${ex.id}`,
          dbId: ex.id,
          type: ex.category,
          subCategory: ex.sub_category,
          date: ex.date,
          merchant: ex.merchant,
          invoiceNo: ex.invoice_no,
          paymentMethod: ex.payment_method,
          paymentStatus: ex.payment_status || (ex.payment_method === "Hutang Supplier" ? "unpaid" : "paid"),
          paidDate: ex.paid_date || "",
          paidVia: ex.paid_via || "",
          paidNotes: ex.paid_notes || "",
          hasPaidProof: Boolean(ex.has_paid_proof),
          amount: Number(ex.amount),
          notes: ex.notes,
          hasReceipt: Boolean(ex.has_receipt),
          recordedByName: ex.recorded_by_name || "",
          recordedByRole: ex.recorded_by_role || "",
          createdAt: ex.created_at,
          updatedAt: ex.updated_at
        }));
      transactions = [...mappedSales, ...mappedExpenses].sort(
        (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
      );
      lastTransactionsFetchAt = Date.now();
      const plan = getCurrentPlan();
      if (plan === "plus") {
        if (Date.now() - lastPlusDataFetchAt > 4000) {
          loadPlusData();
        }
        loadSparePartOrders();
      }
    } catch (err) {
      console.warn("Gagal muat rekod dari pelayan:", err);
      if (err.status === 401) {
        transactions = [];
        lastTransactionsFetchAt = 0;
      }
    }
    renderAll();
  })();
  transactionsFetchPromise = run.finally(() => {
    if (transactionsFetchPromise === run) transactionsFetchPromise = null;
  });
  return transactionsFetchPromise;
}

const $ = (id) => document.getElementById(id);

function formatRM(num) {
  return `RM ${Number(num || 0).toFixed(2)}`;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const KK_TOAST_ICONS = {
  success: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  error: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  warning: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  info: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
};

const KK_DIALOG_ICONS = {
  danger: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>',
  warning: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  primary: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
};

function inferToastType(text) {
  const s = String(text || "").trim();
  if (/\b(gagal|ralat|tidak sah|tidak ditemui|tidak boleh|terlalu besar|tamat|disekat|ditolak|error)\b/i.test(s)) {
    return "error";
  }
  if (/^(sila |masukkan |tambah |tiada |bukti bayaran hanya|sekurang-kurangnya|nama item tidak)/i.test(s)) {
    return "warning";
  }
  if (/^(untuk aktifkan|skrip google|memuatkan)/i.test(s)) {
    return "info";
  }
  return "success";
}

function getToastStackEl() {
  let stack = document.getElementById("kkToastStack");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "kkToastStack";
    stack.className = "kk-toast-stack";
    stack.setAttribute("aria-live", "polite");
    document.body.appendChild(stack);
  }
  return stack;
}

function showToast(msg, opts = {}) {
  const text = String(msg || "").trim();
  if (!text) return;
  const type = opts.type || inferToastType(text);
  const titles = { success: "Berjaya", error: "Ralat", warning: "Perhatian", info: "Makluman" };
  const title = opts.title || titles[type] || "Makluman";
  const duration = Number(opts.duration) || (type === "error" || text.length > 75 ? 4400 : 3400);

  const stack = getToastStackEl();
  while (stack.children.length >= 4) {
    stack.firstElementChild?.remove();
  }

  const card = document.createElement("div");
  card.className = "kk-toast";
  card.dataset.type = type;
  card.style.setProperty("--kk-dur", `${duration}ms`);
  card.innerHTML = `
    <div class="kk-toast-icon">${KK_TOAST_ICONS[type] || KK_TOAST_ICONS.info}</div>
    <div class="kk-toast-body">
      <div class="kk-toast-title">${escapeHtml(title)}</div>
      <div class="kk-toast-msg">${escapeHtml(text)}</div>
    </div>
    <button type="button" class="kk-toast-close" aria-label="Tutup">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>
    <div class="kk-toast-bar"></div>
  `;

  let dismissed = false;
  let remaining = duration;
  let startedAt = Date.now();
  let timerId = null;

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    clearTimeout(timerId);
    card.classList.add("is-leaving");
    setTimeout(() => card.remove(), 220);
  };

  card.querySelector(".kk-toast-close")?.addEventListener("click", dismiss);
  card.addEventListener("mouseenter", () => {
    clearTimeout(timerId);
    remaining = Math.max(600, remaining - (Date.now() - startedAt));
  });
  card.addEventListener("mouseleave", () => {
    startedAt = Date.now();
    timerId = setTimeout(dismiss, remaining);
  });

  stack.appendChild(card);
  timerId = setTimeout(dismiss, duration);
}

window.kkConfirm = function ({
  title = "Sahkan Tindakan",
  message = "",
  confirmText = "Sahkan",
  cancelText = "Batal",
  variant = "primary"
} = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "kk-dialog-backdrop";
    backdrop.setAttribute("data-lenis-prevent", "");
    backdrop.innerHTML = `
      <div class="kk-dialog" role="dialog" aria-modal="true">
        <div class="kk-dialog-head">
          <div class="kk-dialog-icon ${escapeHtml(variant)}">${KK_DIALOG_ICONS[variant] || KK_DIALOG_ICONS.primary}</div>
          <div style="flex:1;min-width:0;">
            <div class="kk-dialog-title">${escapeHtml(title)}</div>
            <p class="kk-dialog-desc">${escapeHtml(message)}</p>
          </div>
        </div>
        <div class="kk-dialog-actions">
          <button type="button" class="kk-btn-cancel" data-act="cancel">${escapeHtml(cancelText)}</button>
          <button type="button" class="kk-btn-confirm ${escapeHtml(variant)}" data-act="confirm">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      backdrop.classList.add("is-leaving");
      setTimeout(() => {
        backdrop.remove();
        resolve(val);
      }, 160);
    };

    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(false);
    });
    backdrop.querySelector('[data-act="cancel"]')?.addEventListener("click", () => finish(false));
    backdrop.querySelector('[data-act="confirm"]')?.addEventListener("click", () => finish(true));
    document.addEventListener("keydown", onKey);

    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-act="confirm"]')?.focus();
  });
};

window.kkPrompt = function ({
  title = "Masukkan Maklumat",
  message = "",
  fields = [],
  confirmText = "Simpan",
  cancelText = "Batal",
  variant = "primary"
} = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "kk-dialog-backdrop";
    backdrop.setAttribute("data-lenis-prevent", "");
    const fieldsHtml = fields
      .map((f, i) => {
        const id = `kkField_${i}_${Date.now()}`;
        const labelHtml = f.label ? `<label for="${id}" style="margin-bottom:4px;">${escapeHtml(f.label)}</label>` : "";
        if (f.multiline) {
          return `<div>${labelHtml}<textarea id="${id}" data-key="${escapeHtml(f.key)}" rows="${f.rows || 4}" ${f.readonly ? "readonly" : ""} style="resize:vertical;">${escapeHtml(f.value ?? "")}</textarea></div>`;
        }
        return `<div>${labelHtml}<input id="${id}" data-key="${escapeHtml(f.key)}" type="${escapeHtml(f.type || "text")}" value="${escapeHtml(f.value ?? "")}" ${f.step ? `step="${escapeHtml(f.step)}"` : ""} ${f.min !== undefined ? `min="${escapeHtml(String(f.min))}"` : ""} ${f.placeholder ? `placeholder="${escapeHtml(f.placeholder)}"` : ""} ${f.readonly ? "readonly" : ""} /></div>`;
      })
      .join("");

    backdrop.innerHTML = `
      <form class="kk-dialog" role="dialog" aria-modal="true" novalidate>
        <div class="kk-dialog-head">
          <div class="kk-dialog-icon ${escapeHtml(variant)}">${KK_DIALOG_ICONS[variant] || KK_DIALOG_ICONS.primary}</div>
          <div style="flex:1;min-width:0;">
            <div class="kk-dialog-title">${escapeHtml(title)}</div>
            ${message ? `<p class="kk-dialog-desc">${escapeHtml(message)}</p>` : ""}
          </div>
        </div>
        <div class="kk-dialog-fields">${fieldsHtml}</div>
        <div class="kk-dialog-actions">
          <button type="button" class="kk-btn-cancel" data-act="cancel">${escapeHtml(cancelText)}</button>
          <button type="submit" class="kk-btn-confirm ${escapeHtml(variant)}">${escapeHtml(confirmText)}</button>
        </div>
      </form>
    `;

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      backdrop.classList.add("is-leaving");
      setTimeout(() => {
        backdrop.remove();
        resolve(val);
      }, 160);
    };

    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(null);
      }
    };

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(null);
    });
    backdrop.querySelector('[data-act="cancel"]')?.addEventListener("click", () => finish(null));
    backdrop.querySelector("form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const out = {};
      backdrop.querySelectorAll("[data-key]").forEach((inp) => {
        out[inp.dataset.key] = inp.value;
      });
      finish(out);
    });
    document.addEventListener("keydown", onKey);

    document.body.appendChild(backdrop);
    const firstInput = backdrop.querySelector("[data-key]");
    if (firstInput) {
      firstInput.focus();
      if (typeof firstInput.select === "function") firstInput.select();
    }
  });
};

// --- Navigation ---
function switchView(viewName, navHint = "") {
  if (viewName === "supplier" && getCurrentPlan() !== "plus") {
    openUpgradeModal();
    return;
  }
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
  const target = $(`view-${viewName}`);
  if (target) target.classList.add("active");
  const navKey = viewName === "supplier"
    ? (navHint || "plus")
    : viewName;
  document.querySelectorAll(`.nav-btn[data-goto="${navKey}"]`).forEach((b) => b.classList.add("active"));
  if (viewName === "receipt") {
    if (typeof window.preloadReceiptScanners === "function") window.preloadReceiptScanners();
  } else {
    stopCamera();
  }
  if ((viewName === "dashboard" || viewName === "records" || viewName === "supplier") && currentUser) {
    renderAll();
    refreshTransactions({ force: false });
  }
}

// --- Settings ---
function getThermalSettings() {
  const sid = currentUser?.shopId || "guest";
  try {
    const raw = JSON.parse(localStorage.getItem(`kr_thermal_cfg_${sid}`) || "{}");
    return {
      width: raw.width === "80mm" ? "80mm" : "58mm",
      autoPrint: Boolean(raw.autoPrint),
      showOrderQueue: raw.showOrderQueue !== false
    };
  } catch {
    return { width: "58mm", autoPrint: false, showOrderQueue: true };
  }
}

function saveThermalSettings(cfg) {
  const sid = currentUser?.shopId || "guest";
  localStorage.setItem(`kr_thermal_cfg_${sid}`, JSON.stringify({
    width: cfg.width === "80mm" ? "80mm" : "58mm",
    autoPrint: Boolean(cfg.autoPrint),
    showOrderQueue: cfg.showOrderQueue !== false
  }));
}

function getOrderQueueKey() {
  const sid = currentUser?.shopId || "guest";
  return `kr_pos_queue_${sid}_${todayStr()}`;
}

function getOrderQueue() {
  try {
    const list = JSON.parse(localStorage.getItem(getOrderQueueKey()) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveOrderQueue(list) {
  localStorage.setItem(getOrderQueueKey(), JSON.stringify(list));
}

function nextOrderQueueNo() {
  const sid = currentUser?.shopId || "guest";
  const seqKey = `kr_pos_seq_${sid}_${todayStr()}`;
  const next = (parseInt(localStorage.getItem(seqKey) || "0", 10) || 0) + 1;
  localStorage.setItem(seqKey, String(next));
  return `#${String(next).padStart(2, "0")}`;
}

let lastCompletedPosOrder = null;

function renderPosOrderQueue() {
  const card = $("posOrderQueueCard");
  const listEl = $("posOrderQueueList");
  if (!card || !listEl) return;
  const cfg = getThermalSettings();
  const queue = getOrderQueue();
  if (!cfg.showOrderQueue || !queue.length) {
    card.classList.add("hidden");
    listEl.innerHTML = "";
    return;
  }
  card.classList.remove("hidden");
  listEl.innerHTML = queue
    .map((o) => {
      const itemsSummary = Array.isArray(o.items) && o.items.length
        ? o.items.map((it) => `<strong>${it.qty}x</strong> ${escapeHtml(it.name)}`).join(" • ")
        : escapeHtml(o.notes || "");
      return `
        <div class="tx-item" style="align-items:flex-start;gap:10px;">
          <div class="tx-left" style="flex:1;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
              <span style="display:inline-block;background:var(--primary);color:#fff;font-weight:800;font-size:0.95rem;padding:2px 9px;border-radius:8px;letter-spacing:0.5px;">${escapeHtml(o.orderNo)}</span>
              <strong style="font-size:0.95rem;">${escapeHtml(o.customerName)}</strong>
              <span style="font-size:0.75rem;color:var(--muted);">${escapeHtml(o.timeStr || "")} • ${escapeHtml(o.paymentMethod || "")}</span>
            </div>
            <div style="font-size:0.84rem;line-height:1.45;color:var(--text);">${itemsSummary}</div>
          </div>
          <div class="tx-right" style="align-items:flex-end;gap:5px;">
            <span class="tx-amount amt-jualan" style="font-size:0.9rem;">${formatRM(o.amount)}</span>
            <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
              <button type="button" class="btn btn-secondary btn-sm" onclick="printQueueOrder('${escapeHtml(o.id)}', 'receipt')" title="Cetak Resit Thermal">Resit</button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="printQueueOrder('${escapeHtml(o.id)}', 'kitchen')" title="Cetak Tiket Dapur">Dapur</button>
              <button type="button" class="btn btn-accent btn-sm" onclick="completeQueueOrder('${escapeHtml(o.id)}')">Siap</button>
            </div>
          </div>
        </div>`;
    })
    .join("");
}

window.completeQueueOrder = function (orderId) {
  const queue = getOrderQueue().filter((o) => o.id !== orderId);
  saveOrderQueue(queue);
  renderPosOrderQueue();
  showToast("Order ditanda siap!");
};

window.printQueueOrder = function (orderId, mode = "receipt") {
  const o = getOrderQueue().find((x) => x.id === orderId);
  if (o) window.printThermalReceipt(o, mode);
};

window.reprintSaleThermal = function (txId) {
  const tx = transactions.find((t) => t.id === txId);
  if (!tx) return;
  const parsedItems = String(tx.notes || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^(.*)\s+x(\d+)$/i);
      return m ? { name: m[1].trim(), qty: parseInt(m[2], 10) || 1, price: null } : { name: part, qty: 1, price: null };
    });
  window.printThermalReceipt({
    orderNo: tx.dbId ? `#${tx.dbId}` : "#RESIT",
    customerName: tx.merchant || "Pelanggan Walk-in",
    paymentMethod: tx.paymentMethod || "Tunai",
    amount: Number(tx.amount || 0),
    dateStr: tx.date || todayStr(),
    timeStr: "",
    items: parsedItems.length ? parsedItems : [{ name: tx.notes || "Jualan POS", qty: 1, price: Number(tx.amount || 0) }]
  }, "receipt");
};

window.printThermalReceipt = function (order, mode = "receipt") {
  if (!order) return;
  const cfg = getThermalSettings();
  const is80 = cfg.width === "80mm";
  const pageMm = is80 ? "80mm" : "58mm";
  const bodyMm = is80 ? "72mm" : "48mm";
  const W = is80 ? 44 : 32;
  const isKitchen = mode === "kitchen";
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const shopAddr = String(currentUser?.shopAddress || "").replace(/\r?\n/g, " ").trim();
  const shopPhone = String(currentUser?.shopPhone || "").trim();
  const cashierName = String(currentUser?.name || "Staff").trim();
  const items = Array.isArray(order.items) ? order.items : [];

  const padR = (s, n) => {
    const str = String(s || "");
    return str.length >= n ? str.slice(0, n) : str + " ".repeat(n - str.length);
  };
  const padL = (s, n) => {
    const str = String(s || "");
    return str.length >= n ? str.slice(0, n) : " ".repeat(n - str.length) + str;
  };
  const center = (s) => {
    const str = String(s || "").trim();
    if (str.length >= W) return wrapLine(str).join("\n");
    const leftPad = Math.floor((W - str.length) / 2);
    return " ".repeat(leftPad) + str;
  };
  const wrapLine = (s) => {
    const words = String(s || "").trim().split(/\s+/);
    const out = [];
    let cur = "";
    words.forEach((w) => {
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= W) cur += " " + w;
      else { out.push(cur); cur = w; }
    });
    if (cur) out.push(cur);
    return out;
  };
  const row2 = (left, right) => {
    const l = String(left || "");
    const r = String(right || "");
    const space = W - l.length - r.length;
    if (space >= 1) return l + " ".repeat(space) + r;
    return l.slice(0, Math.max(1, W - r.length - 1)) + " " + r;
  };
  const dash = "-".repeat(W);
  const eq = "=".repeat(W);

  const rawDate = String(order.dateStr || todayStr());
  const dateDisplay = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? `${rawDate.slice(8, 10)}/${rawDate.slice(5, 7)}/${rawDate.slice(0, 4)}`
    : rawDate;
  const dateTimeStr = [dateDisplay, order.timeStr || ""].filter(Boolean).join(" ");

  const lines = [];
  lines.push(center(shopName));
  if (shopAddr && !isKitchen) {
    wrapLine(shopAddr).forEach((ln) => lines.push(center(ln)));
  }
  if (shopPhone && !isKitchen) {
    lines.push(center(`Tel: ${shopPhone}`));
  }
  lines.push(eq);
  lines.push(center(isKitchen ? "TIKET DAPUR / ORDER" : "RESIT JUALAN"));
  lines.push(dash);
  lines.push(`Order #    : ${order.orderNo || "#01"}`);
  lines.push(`Customer   : ${String(order.customerName || "WALK-IN").toUpperCase().slice(0, W - 13)}`);
  lines.push(`Sales Date : ${dateTimeStr}`);
  if (!isKitchen) {
    lines.push(`Cashier    : ${cashierName.slice(0, W - 13)}`);
  }
  lines.push(dash);

  let totalQty = 0;
  items.forEach((it) => {
    const qty = Number(it.qty || 1);
    totalQty += qty;
    const hasPrice = it.price !== null && it.price !== undefined && !isNaN(Number(it.price));
    const unit = hasPrice ? Number(it.price).toFixed(2) : "";
    const sub = hasPrice ? (qty * Number(it.price)).toFixed(2) : "";
    const title = `${qty} X ${String(it.name || "").trim()}`;
    if (isKitchen) {
      wrapLine(title).forEach((ln) => lines.push(ln));
    } else if (hasPrice) {
      const rightCols = `${padL(unit, 8)} ${padL(sub, 8)}`;
      const maxTitle = W - rightCols.length - 1;
      if (title.length <= maxTitle) {
        lines.push(padR(title, maxTitle + 1) + rightCols);
      } else {
        wrapLine(title).forEach((ln) => lines.push(ln));
        lines.push(padL(rightCols, W));
      }
    } else {
      wrapLine(title).forEach((ln) => lines.push(ln));
    }
  });

  lines.push(dash);
  lines.push(row2("Total Items:", String(totalQty)));
  if (!isKitchen) {
    lines.push(row2("TOTAL (RM):", Number(order.amount || 0).toFixed(2)));
    lines.push(dash);
    lines.push(row2("Payment:", order.paymentMethod || "Tunai"));
    lines.push(eq);
    lines.push(center("Terima kasih kerana berurusan!"));
  } else {
    lines.push(row2("Bayaran:", order.paymentMethod || "Tunai"));
    lines.push(eq);
  }
  lines.push("");
  lines.push("");

  const receiptText = lines.join("\n");
  const html = `<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${isKitchen ? "TIKET DAPUR" : "RESIT"} ${escapeHtml(order.orderNo || "")}</title>
  <style>
    @page { size: ${pageMm} auto; margin: 2mm 0 8mm 0; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 12px; background: #f1f5f9; font-family: system-ui, sans-serif; color: #000; }
    .no-print { max-width: 340px; margin: 0 auto 10px; display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; }
    .no-print button { padding: 8px 12px; border-radius: 8px; border: none; background: #111; color: #fff; font-weight: 700; font-size: 12px; cursor: pointer; }
    .no-print button.sec { background: #fff; color: #111; border: 1px solid #cbd5e1; }
    .ticket-wrap { width: fit-content; min-width: ${bodyMm}; max-width: 100%; margin: 0 auto; background: #fff; padding: 8px 6px; border: 1px dashed #cbd5e1; }
    pre.receipt-pre {
      margin: 0;
      font-family: "Courier New", Courier, monospace;
      font-size: ${is80 ? "10.5px" : "9.5px"};
      font-weight: ${isKitchen ? "700" : "600"};
      line-height: 1.38;
      white-space: pre;
      color: #000;
    }
    @media print {
      body { background: #fff; padding: 0; margin: 0; }
      .no-print { display: none !important; }
      .ticket-wrap { width: ${bodyMm}; border: none; padding: 0; margin: 0; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button type="button" onclick="window.print()">Cetak (${pageMm})</button>
    <button type="button" class="sec" onclick="navigator.clipboard && navigator.clipboard.writeText(document.getElementById('rcPre').textContent)">Salin Teks</button>
    <button type="button" class="sec" onclick="window.close()">Tutup</button>
  </div>
  <div class="ticket-wrap">
    <pre id="rcPre" class="receipt-pre">${escapeHtml(receiptText)}</pre>
    <div style="height:10mm;">&nbsp;</div>
  </div>
  <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body>
</html>`;

  const win = window.open("", "_blank", "width=380,height=660");
  if (!win) {
    showToast("Sila benarkan pop-up pelayar untuk mencetak resit thermal.");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
};

function loadSettings() {
  const isStaff = isStaffUser();
  const shopName = currentUser?.shopName || (isStaff ? "Jualan • Belian Kedai" : "Jualan • Belian Kedai • Ambilan");
  const bizType = currentUser?.businessType || "custom";
  $("shopTitle").textContent = shopName;
  $("settingShopName").value = currentUser?.shopName || "";
  $("settingBizType").value = bizType;
  const tCfg = getThermalSettings();
  if ($("settingThermalWidth")) $("settingThermalWidth").value = tCfg.width;
  if ($("settingThermalAutoPrint")) $("settingThermalAutoPrint").checked = tCfg.autoPrint;
  if ($("settingShowOrderQueue")) $("settingShowOrderQueue").checked = tCfg.showOrderQueue;
  updateSubscriptionUI();
  renderSettingsPresetsList();
  renderPosOrderQueue();
}

function formatShortTimeMY(isoStr) {
  if (!isoStr) return "";
  try {
    return new Intl.DateTimeFormat("ms-MY", {
      timeZone: "Asia/Kuala_Lumpur",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    }).format(new Date(isoStr));
  } catch {
    return "";
  }
}

// --- Dashboard ---
function renderDashboard() {
  const period = $("dashPeriod").value;
  const today = todayStr();
  const monthPrefix = today.slice(0, 7);
  const weekRange = getReportRange("weekly", today);
  const isStaff = isStaffUser();

  const filtered = transactions.filter((tx) => {
    if (isStaff && tx.type === "ambilan_peribadi") return false;
    if (period === "today") return tx.date === today;
    if (period === "week") return (tx.date || "") >= weekRange.start && (tx.date || "") <= weekRange.end;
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

  const allSales = transactions.filter((t) => t.type === "jualan");
  const dailySalesList = allSales.filter((t) => t.date === today);
  const weeklySalesList = allSales.filter((t) => (t.date || "") >= weekRange.start && (t.date || "") <= weekRange.end);
  const monthlySalesList = allSales.filter((t) => (t.date || "").startsWith(monthPrefix));

  const dailyTotal = dailySalesList.reduce((s, t) => s + Number(t.amount || 0), 0);
  const weeklyTotal = weeklySalesList.reduce((s, t) => s + Number(t.amount || 0), 0);
  const monthlyTotal = monthlySalesList.reduce((s, t) => s + Number(t.amount || 0), 0);

  if ($("sumDailySales")) $("sumDailySales").textContent = formatRM(dailyTotal);
  if ($("sumWeeklySales")) $("sumWeeklySales").textContent = formatRM(weeklyTotal);
  if ($("sumMonthlySales")) $("sumMonthlySales").textContent = formatRM(monthlyTotal);

  if (isStaff) {
    // Mod Staff: hanya paparkan jualan Harian, Mingguan & Bulanan tanpa sebarang tolakan ambilan
    const periodTitleMap = {
      today: "Jumlah Jualan (Hari Ini)",
      week: "Jumlah Jualan (Minggu Ini)",
      month: "Jumlah Jualan (Bulan Ini)",
      all: "Jumlah Jualan (Semua Masa)"
    };
    if ($("heroCardTitle")) $("heroCardTitle").textContent = "Ringkasan Jualan";
    if ($("heroCashflowBarWrap")) $("heroCashflowBarWrap").classList.add("hidden");
    if ($("kpiProfitLabel")) $("kpiProfitLabel").textContent = periodTitleMap[period] || "Jumlah Jualan";
    $("kpiProfit").textContent = formatRM(sales);
    $("kpiNetAfterDraw").textContent = `${salesCount} transaksi jualan`;

    if ($("kpiShopCard")) $("kpiShopCard").classList.remove("hidden");
    if ($("kpiPersonalCard")) $("kpiPersonalCard").classList.remove("hidden");
    if ($("kpiShopDot")) $("kpiShopDot").className = "dot dot-in";
    if ($("kpiPersonalDot")) $("kpiPersonalDot").className = "dot dot-in";

    if ($("kpiSalesLabel")) $("kpiSalesLabel").textContent = "Jualan Harian";
    $("kpiSales").textContent = formatRM(dailyTotal);
    $("kpiSalesCount").textContent = `${dailySalesList.length} transaksi`;

    if ($("kpiShopLabel")) $("kpiShopLabel").textContent = "Jualan Mingguan";
    $("kpiShop").textContent = formatRM(weeklyTotal);
    $("kpiShopCount").textContent = `${weeklySalesList.length} transaksi`;

    if ($("kpiPersonalLabel")) $("kpiPersonalLabel").textContent = "Jualan Bulanan";
    $("kpiPersonal").textContent = formatRM(monthlyTotal);
    $("kpiPersonalCount").textContent = `${monthlySalesList.length} transaksi`;
  } else {
    const isPersonal = getCurrentPlan() === "free";
    const totalOut = shop + personal;
    const totalOutCount = shopCount + personalCount;
    const profit = isPersonal ? sales - totalOut : sales - shop;
    const netCash = sales - shop - personal;

    if ($("heroCardTitle")) $("heroCardTitle").textContent = "Ringkasan Kewangan";
    if ($("heroCashflowBarWrap")) $("heroCashflowBarWrap").classList.remove("hidden");
    if ($("kpiShopCard")) $("kpiShopCard").classList.toggle("hidden", isPersonal);
    if ($("kpiShopDot")) $("kpiShopDot").className = "dot dot-shop";
    if ($("kpiPersonalDot")) $("kpiPersonalDot").className = "dot dot-out";
    if ($("kpiSalesLabel")) $("kpiSalesLabel").textContent = isPersonal ? "Jumlah Duit Masuk" : "Jumlah Jualan (Masuk)";
    if ($("kpiShopLabel")) $("kpiShopLabel").textContent = "Belian Kedai (Kos)";
    if ($("kpiPersonalLabel")) $("kpiPersonalLabel").textContent = isPersonal ? "Jumlah Duit Keluar" : "Ambilan Peribadi";
    if ($("kpiProfitLabel")) $("kpiProfitLabel").textContent = isPersonal ? "Baki Bersih (Masuk - Keluar)" : "Untung Kedai (Jualan - Belian)";

    $("kpiSales").textContent = formatRM(sales);
    $("kpiSalesCount").textContent = `${salesCount} transaksi`;
    $("kpiShop").textContent = formatRM(shop);
    $("kpiShopCount").textContent = `${shopCount} resit`;
    $("kpiPersonal").textContent = formatRM(isPersonal ? totalOut : personal);
    $("kpiPersonalCount").textContent = `${isPersonal ? totalOutCount : personalCount} resit`;
    $("kpiProfit").textContent = formatRM(profit);
    $("kpiNetAfterDraw").textContent = isPersonal
      ? `Baki bersih tempoh ini: ${formatRM(profit)}`
      : `Baki tunai lepas ambilan: ${formatRM(netCash)}`;

    const barBase = Math.max(1, sales + totalOut);
    const inPct = sales + totalOut === 0 ? 50 : Math.round((sales / barBase) * 100);
    const outPct = sales + totalOut === 0 ? 0 : 100 - inPct;
    if ($("heroInBar")) $("heroInBar").style.width = `${inPct}%`;
    if ($("heroOutBar")) $("heroOutBar").style.width = `${outPct}%`;
  }

  renderChannelBreakdown(filtered.filter((t) => t.type === "jualan"));

  const visibleTx = isStaff ? transactions.filter((t) => t.type !== "ambilan_peribadi") : transactions;
  const dashRecentEl = $("dashRecentList");
  if (dashRecentEl) {
    const top4 = visibleTx.slice(0, 4);
    dashRecentEl.innerHTML = top4.length
      ? top4.map(renderTxRow).join("")
      : '<p class="empty-msg">Belum ada transaksi. Mula rekod jualan atau imbas resit!</p>';
  }

  const recentEl = $("recentList");
  const recent = visibleTx.slice(0, 20);
  if (recentEl) {
    recentEl.innerHTML = recent.length
      ? recent.map(renderTxRow).join("")
      : '<p class="empty-msg">Belum ada transaksi. Mula rekod jualan atau imbas resit!</p>';
  }
}

const SUBCAT_LABELS = {
  stok_parts: { short: "Stok / Alat Ganti", niagawan: "Belian / Kos Jualan (Alat Ganti)" },
  pos_sub_repair: { short: "Pos Sub-Repair", niagawan: "Kos Jualan - Pos & Kurier Sub-Repair" },
  upah_sub_repair: { short: "Upah Sub-Repair", niagawan: "Kos Jualan - Upah Sub-Repair Supplier" },
  operasi_kedai: { short: "Operasi Kedai", niagawan: "Perbelanjaan Operasi Kedai" }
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

function isUnpaidSupplierTx(tx) {
  return Boolean(tx && tx.type === "belian_kedai" && (tx.paymentStatus === "unpaid" || tx.paymentMethod === "Hutang Supplier"));
}

function renderTxRow(tx) {
  const sign = tx.type === "jualan" ? "+" : "-";
  const title = tx.type === "jualan" ? (tx.customer || "Pelanggan Walk-in") : (tx.merchant || "Pembekal");
  const hasImg = Boolean(tx.imageData || tx.hasReceipt);
  const isUnpaidDebt = isUnpaidSupplierTx(tx);
  const isSettledDebt = Boolean(tx.type === "belian_kedai" && !isUnpaidDebt && tx.paidVia);
  const subLabel = tx.type === "belian_kedai" && tx.subCategory && SUBCAT_LABELS[tx.subCategory]
    ? `<span class="tag" style="background:rgba(245,158,11,.12);color:#fcd34d;">${SUBCAT_LABELS[tx.subCategory].short}</span>`
    : "";
  const debtBadge = isUnpaidDebt
    ? `<span class="tag tag-hutang-pending">Hutang Supplier • Belum Bayar</span>`
    : isSettledDebt
      ? `<span class="tag tag-hutang-settled">Hutang Lunas (${escapeHtml(tx.paidDate || tx.paidVia)})</span>`
      : "";
  const editHandler = tx.type === "jualan" ? `openEditSale('${tx.id}')` : `openEditExpense('${tx.id}')`;
  const showAuditMeta = isOwnerProOrPlus() && tx.dbId;
  const timeStr = showAuditMeta ? formatShortTimeMY(tx.createdAt) : "";
  const isEdited = showAuditMeta && tx.updatedAt && tx.createdAt && (new Date(tx.updatedAt) - new Date(tx.createdAt) > 5000);
  const recorderMeta = showAuditMeta && tx.recordedByName
    ? ` • Oleh: ${escapeHtml(tx.recordedByName)} (${tx.recordedByRole === "owner" ? "Owner" : "Staff"})`
    : "";
  const sourceMeta = tx.type !== "jualan" && tx.paymentMethod
    ? ` • ${escapeHtml(tx.paymentMethod)}`
    : "";
  return `
    <div class="tx-item ${isUnpaidDebt ? "tx-item-unpaid" : ""}" data-id="${tx.id}">
      <div class="tx-left">
        <div class="tx-title">${escapeHtml(title)}${tx.invoiceNo ? ` <small style="color:var(--muted);font-weight:400;">#${escapeHtml(tx.invoiceNo)}</small>` : ""}</div>
        <div class="tx-meta">${tx.date}${timeStr ? ` • ${timeStr}` : ""}${tx.notes ? ` • ${escapeHtml(tx.notes)}` : ""}${sourceMeta}${recorderMeta}</div>
        <div>
          <span class="tag tag-${tx.type}">${getTypeLabel(tx.type)}</span>
          ${subLabel}
          ${debtBadge}
          ${hasImg ? '<span class="tag" style="background:rgba(59,130,246,.15);color:#93c5fd;">Ada Resit</span>' : ""}
          ${isEdited ? '<span class="tag tag-edited">Diedit</span>' : ""}
        </div>
      </div>
      <div class="tx-right">
        <span class="tx-amount amt-${tx.type}">${sign} ${formatRM(tx.amount)}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
          ${isUnpaidDebt && tx.dbId && getCurrentPlan() === "plus" ? `<button class="btn btn-primary btn-sm" onclick="openPaySupplierModal(${tx.dbId})" title="Selesaikan Bayaran Supplier">Bayar</button>` : ""}
          ${tx.type === "jualan" ? `<button class="btn btn-secondary btn-sm" onclick="reprintSaleThermal('${tx.id}')" title="Cetak Resit Thermal">Cetak</button>` : ""}
          ${hasImg || tx.hasPaidProof ? `<button class="btn btn-secondary btn-sm" onclick="viewReceipt('${tx.id}')">Resit</button>` : ""}
          ${tx.dbId ? `<button class="btn btn-secondary btn-sm" onclick="${editHandler}" title="Edit">Edit</button>` : ""}
          ${(!tx.dbId || (currentUser && currentUser.role === "owner")) ? `<button class="btn btn-secondary btn-sm" onclick="removeTx('${tx.id}')" title="Padam">Padam</button>` : ""}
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
    Tunai: { label: "Cash (Tunai)", total: 0, count: 0, color: "var(--accent)" },
    "DuitNow QR": { label: "DuitNow QR", total: 0, count: 0, color: "var(--primary)" },
    GrabFood: { label: "GrabFood", total: 0, count: 0, color: "#10b981" },
    Foodpanda: { label: "Foodpanda", total: 0, count: 0, color: "#ec4899" },
    ShopeeFood: { label: "ShopeeFood", total: 0, count: 0, color: "#f97316" },
    Lain: { label: "Transfer / Kad", total: 0, count: 0, color: "#8b5cf6" }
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
let reportPeriodType = "daily"; // daily | weekly | monthly
let reportRefDate = null;

function ymdLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getReportRange(periodType, refDate) {
  const ref = refDate || todayStr();
  const [y, m, d] = ref.split("-").map(Number);
  const base = new Date(y, m - 1, d);
  if (periodType === "weekly") {
    const dow = (base.getDay() + 6) % 7; // Isnin = 0
    const start = new Date(base);
    start.setDate(base.getDate() - dow);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const s = ymdLocal(start);
    const e = ymdLocal(end);
    return { start: s, end: e, label: `Mingguan (${s} hingga ${e})`, short: "Minggu Ini" };
  }
  if (periodType === "monthly") {
    const start = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0);
    return { start: ymdLocal(start), end: ymdLocal(end), label: `Bulanan (${ref.slice(0, 7)})`, short: "Bulan Ini" };
  }
  return { start: ref, end: ref, label: `Harian (${ref})`, short: "Hari Ini" };
}

function buildPeriodReportData(periodType, refDate) {
  const range = getReportRange(periodType, refDate);
  const inRange = (t) => (t.date || "") >= range.start && (t.date || "") <= range.end;
  const sales = transactions.filter((t) => t.type === "jualan" && inRange(t));
  const shopExp = transactions
    .filter((t) => t.type === "belian_kedai" && inRange(t))
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const total = sales.reduce((s, t) => s + Number(t.amount || 0), 0);
  const channels = Object.values(computeChannelTotals(sales)).filter((c) => c.count > 0 || c.total !== 0);
  return {
    shopTitle: $("shopTitle")?.textContent || "KiraKedai POS",
    range,
    total,
    count: sales.length,
    channels,
    shopExp,
    grossProfit: total - shopExp
  };
}

function buildWhatsAppSalesReportText(periodType = reportPeriodType, refDate = reportRefDate) {
  const r = buildPeriodReportData(periodType, refDate);
  const lines = [
    `*LAPORAN JUALAN — ${r.shopTitle}*`,
    `*${r.range.label}*`,
    `-------------------------`
  ];
  if (!r.count) {
    lines.push(`Tiada jualan direkod untuk tempoh ini.`);
  } else {
    lines.push(`*Jumlah Jualan:* ${formatRM(r.total)} (${r.count} rekod)`);
    lines.push(`-------------------------`);
    lines.push(`*Pecahan Saluran:*`);
    r.channels.forEach((c) => lines.push(`${c.label}: ${formatRM(c.total)} (${c.count} bil)`));
  }
  if (!isStaffUser() && r.shopExp > 0) {
    lines.push(`-------------------------`);
    lines.push(`Belian Kedai: ${formatRM(r.shopExp)}`);
    lines.push(`*Untung Kasar:* ${formatRM(r.grossProfit)}`);
  }
  return lines.join("\n");
}

function openSalesReportModal(focusDate = null, periodType = null) {
  lastReportFocusDate = focusDate;
  if (focusDate) {
    reportRefDate = focusDate;
    reportPeriodType = periodType || "daily";
  } else {
    reportRefDate = todayStr();
    if (periodType) reportPeriodType = periodType;
  }
  renderSalesReportModal();
  $("salesReportModal").classList.remove("hidden");
}

function renderSalesReportModal() {
  const r = buildPeriodReportData(reportPeriodType, reportRefDate);
  const isStaff = isStaffUser();
  const tabBtn = (key, label) =>
    `<button type="button" class="btn btn-sm ${reportPeriodType === key ? "btn-primary" : "btn-secondary"}" onclick="setReportPeriod('${key}')">${label}</button>`;
  const channelRows = r.channels
    .map((c) => `<div style="display:flex;justify-content:space-between;padding:3px 0;"><span>${c.label} <small style="color:var(--muted);">(${c.count} bil)</small></span><strong>${formatRM(c.total)}</strong></div>`)
    .join("");

  $("salesReportBody").innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
      ${tabBtn("daily", "Harian")}
      ${tabBtn("weekly", "Mingguan")}
      ${tabBtn("monthly", "Bulanan")}
    </div>
    <div style="margin-bottom:12px;">
      <label for="reportRefDateInput" style="font-size:0.78rem;">Pilih Tarikh (rujukan tempoh)</label>
      <input type="date" id="reportRefDateInput" value="${reportRefDate}" max="${todayStr()}" onchange="setReportRefDate(this.value)" />
    </div>

    <div class="kpi-card" style="padding:12px;border-left:4px solid #10b981;margin-bottom:10px;">
      <span class="kpi-label" style="font-size:0.78rem;">${escapeHtml(r.range.label)}</span>
      <strong class="kpi-value" style="font-size:1.25rem;">${formatRM(r.total)}</strong>
      <span class="kpi-sub">${r.count} rekod</span>
    </div>

    ${r.count ? `
    <div style="background:var(--glass-subtle);padding:10px 12px;border-radius:12px;margin-bottom:10px;">
      <strong style="display:block;margin-bottom:6px;">Pecahan Saluran:</strong>
      ${channelRows}
    </div>` : `<p class="empty-msg" style="padding:8px;">Tiada jualan direkod untuk tempoh ini.</p>`}

    ${!isStaff && r.shopExp > 0 ? `
    <div style="background:var(--glass-subtle);padding:10px 12px;border-radius:12px;">
      <div style="display:flex;justify-content:space-between;padding:3px 0;"><span>Belian Kedai</span><strong>${formatRM(r.shopExp)}</strong></div>
      <div style="display:flex;justify-content:space-between;padding:4px 0 0;margin-top:4px;border-top:1px solid var(--border);"><span><strong>Untung Kasar</strong></span><strong>${formatRM(r.grossProfit)}</strong></div>
    </div>` : ""}
  `;
}

window.setReportPeriod = function (key) {
  reportPeriodType = ["daily", "weekly", "monthly"].includes(key) ? key : "daily";
  renderSalesReportModal();
};

window.setReportRefDate = function (val) {
  reportRefDate = val && val <= todayStr() ? val : todayStr();
  renderSalesReportModal();
};

window.sendSalesReportWhatsApp = function () {
  const text = buildWhatsAppSalesReportText(reportPeriodType, reportRefDate);
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
};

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

// --- POS ---
let quickMenuEditMode = false;

function renderPresets() {
  const list = getActivePresets();
  const grid = $("presetGrid");
  if (!grid) return;
  if (!list.length) {
    grid.innerHTML = '<p class="empty-msg" style="grid-column:1/-1;">Tiada menu pantas. Tekan "+ Tambah / Ubah Menu" untuk tambah item kedai anda.</p>';
    return;
  }
  if (quickMenuEditMode) {
    grid.innerHTML = list
      .map(
        (s, idx) => `
          <div class="preset-btn" style="cursor:default;justify-content:space-between;gap:8px;">
            <div>
              <strong>${escapeHtml(s.name)}</strong>
              <div style="font-size:0.78rem;color:var(--accent);font-weight:600;margin-top:2px;">${formatRM(s.price)}</div>
            </div>
            <div style="display:flex;gap:6px;justify-content:flex-end;">
              <button type="button" class="btn btn-secondary btn-sm" style="padding:3px 8px;font-size:0.72rem;" onclick="editPresetItem(${idx})">Edit</button>
              <button type="button" class="btn btn-secondary btn-sm" style="padding:3px 8px;font-size:0.72rem;color:var(--danger);" onclick="deletePresetItem(${idx})">Padam</button>
            </div>
          </div>
        `
      )
      .join("");
    return;
  }
  grid.innerHTML = list
    .map(
      (s, idx) => `
          <button type="button" class="preset-btn" onclick="addToCartPreset(${idx})">
            <strong>${escapeHtml(s.name)}</strong>
            <span>${formatRM(s.price)}</span>
          </button>
        `
    )
    .join("");
}

window.editPresetItem = async function (idx) {
  const list = [...getActivePresets()];
  const cur = list[idx];
  if (!cur) return;
  const res = await kkPrompt({
    title: "Edit Item Menu Pantas",
    message: "Kemas kini nama dan harga bagi Menu / Servis Pantas kedai anda.",
    fields: [
      { key: "name", label: "Nama Servis / Barang", value: cur.name },
      { key: "price", label: "Harga (RM)", type: "number", step: "0.01", min: "0", value: Number(cur.price).toFixed(2) }
    ],
    confirmText: "Simpan Perubahan",
    variant: "primary"
  });
  if (!res) return;
  const cleanName = String(res.name || "").trim();
  if (!cleanName) return showToast("Nama item tidak boleh kosong.");
  const cleanPrice = parseFloat(res.price);
  if (isNaN(cleanPrice) || cleanPrice <= 0) return showToast("Sila masukkan harga RM yang sah.");
  list[idx] = { name: cleanName, price: cleanPrice };
  await saveActivePresets(list);
  showToast("Item Menu / Servis Pantas dikemas kini.");
};

async function addQuickMenuPreset(rawName, rawPrice) {
  if (!currentUser) {
    showToast("Sila log masuk akaun kedai dahulu untuk simpan menu pantas.");
    $("authModal")?.classList.remove("hidden");
    return false;
  }
  const name = String(rawName || "").trim();
  const price = parseFloat(rawPrice);
  if (!name || isNaN(price) || price <= 0) {
    showToast("Sila masukkan nama item dan harga RM yang sah.");
    return false;
  }
  const list = [...getActivePresets()];
  const existingIdx = list.findIndex((x) => String(x.name || "").trim().toLowerCase() === name.toLowerCase());
  if (existingIdx >= 0) {
    list[existingIdx] = { name, price };
    await saveActivePresets(list);
    showToast(`Harga "${name}" dikemas kini dalam Menu / Servis Pantas.`);
  } else {
    list.push({ name, price });
    await saveActivePresets(list);
    showToast(`"${name}" ditambah ke Menu / Servis Pantas.`);
  }
  return true;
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

function addToCart(name, price, extra = {}) {
  const invId = extra.inventoryId || null;
  const sku = extra.sku || "";
  const existing = cart.find((c) => (invId ? c.inventoryId === invId : !c.inventoryId && c.name === name && c.price === Number(price)));
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({ name, price: Number(price), qty: 1, inventoryId: invId, sku });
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
  if (state === "granted") el.textContent = "Dibenarkan ";
  else if (state === "denied") el.textContent = "Disekat (Sila benarkan di tetapan pelayar atau guna Pilih Dari Galeri)";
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
  const isStaff = isStaffUser();
  $("scanBadge").textContent = `Siap (${res.source})`;
  $("recMerchant").value = res.merchant || "";
  $("recInvoiceNo").value = res.invoiceNo || "";
  $("recAmount").value = res.amount || "";
  $("recDate").value = res.date || todayStr();
  $("recNotes").value = res.notes || "";
  setReceiptCategory(isStaff ? "belian_kedai" : res.category, res.subCategory);

  if (res.reason) {
    const isPersonal = getCurrentPlan() === "free";
    let reasonText = isPersonal && /belian kedai/i.test(res.reason)
      ? `Resit diimbas (${res.source}) — sila semak jumlah & butiran di bawah.`
      : res.reason;
    if (isStaff && /ambilan|peribadi/i.test(reasonText)) {
      reasonText = `Resit diimbas sebagai Belian Kedai (${res.source}) — sila semak jumlah & butiran di bawah.`;
    }
    $("aiReasonBox").textContent = `Pengesanan Pintar: ${reasonText}`;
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
  setReceiptCategory(isStaffUser() ? "belian_kedai" : "ambilan_peribadi");
}

function setReceiptCategory(cat, subCat) {
  const isPersonal = getCurrentPlan() === "free";
  const isStaff = isStaffUser();
  const valid = isStaff
    ? "belian_kedai"
    : (isPersonal || cat === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai");
  $("recCategory").value = valid;
  $("subCategoryWrap").classList.toggle("hidden", isPersonal || valid !== "belian_kedai");
  if (subCat && $("recSubCategory").querySelector(`option[value="${subCat}"]`)) {
    $("recSubCategory").value = subCat;
  }
  applyPaymentOptionsForPlan(isPersonal, "recPayment", !isPersonal && valid === "belian_kedai");
  document.querySelectorAll("#recCatToggleWrap .cat-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.cat === valid);
  });
}

// --- Records & CSV Export ---
const RECORDS_PAGE_STEP = 60;
let recordsRenderLimit = RECORDS_PAGE_STEP;

window.loadMoreRecords = function () {
  recordsRenderLimit += RECORDS_PAGE_STEP;
  renderRecords();
};

function renderRecords() {
  const isStaff = isStaffUser();
  const typeFilter = $("filterType").value;
  const query = $("searchRecords").value.trim().toLowerCase();

  const filtered = transactions.filter((tx) => {
    if (isStaff && tx.type === "ambilan_peribadi") return false;
    if (typeFilter === "hutang_supplier") {
      if (!isUnpaidSupplierTx(tx)) return false;
    } else if (typeFilter !== "all" && tx.type !== typeFilter) {
      return false;
    }
    if (query) {
      const hay = `${tx.merchant || ""} ${tx.invoiceNo || ""} ${tx.customer || ""} ${tx.notes || ""} ${tx.paymentMethod || ""} ${tx.date}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    $("allRecordsList").innerHTML = '<p class="empty-msg">Tiada rekod ditemui.</p>';
    return;
  }

  const visibleSlice = filtered.slice(0, recordsRenderLimit);
  const remaining = filtered.length - visibleSlice.length;
  const loadMoreHtml =
    remaining > 0
      ? `<div style="padding:10px 0 4px;text-align:center;">
           <button type="button" class="btn btn-secondary full-width" onclick="loadMoreRecords()">
             Paparkan Lagi Rekod (${Math.min(RECORDS_PAGE_STEP, remaining)} daripada ${remaining} baki)
           </button>
         </div>`
      : "";

  $("allRecordsList").innerHTML = visibleSlice.map(renderTxRow).join("") + loadMoreHtml;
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
  let paidProofSrc = "";
  if (tx.hasPaidProof && tx.dbId) {
    try {
      const data = await apiFetch(`/api/expenses/${tx.dbId}/paid-proof`);
      paidProofSrc = data?.proofImage || "";
    } catch {}
  }

  const isUnpaidDebt = isUnpaidSupplierTx(tx);
  $("modalTitle").textContent = `${tx.merchant || "Resit"} (${formatRM(tx.amount)})`;
  const receiptPreviewHtml = imgSrc
    ? renderProofPreviewHtml(imgSrc, `resit-${tx.dbId || tx.id}`)
    : "";
  const paidProofHtml = paidProofSrc
    ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">
         <p style="margin:0 0 6px;font-weight:700;font-size:0.84rem;color:var(--accent);">Slip / Bukti Bayaran Supplier:</p>
         ${renderProofPreviewHtml(paidProofSrc, `slip-supplier-${tx.dbId || tx.id}`)}
       </div>`
    : "";
  const debtStatusHtml = isUnpaidDebt
    ? `<div class="pay-supplier-alert">
         <div>
           <strong>Status: BELUM BAYAR (Hutang Supplier)</strong>
           <small style="display:block;color:var(--muted);">Resit telah direkod. Tekan butang di bawah apabila bayaran kepada supplier telah dibuat.</small>
         </div>
         ${tx.dbId && getCurrentPlan() === "plus" ? `<button type="button" class="btn btn-primary full-width" style="margin-top:8px;" onclick="$('receiptModal').classList.add('hidden');openPaySupplierModal(${tx.dbId});">Bayar Resit Supplier Ini Sekarang</button>` : ""}
       </div>`
    : tx.paidVia
      ? `<div class="pay-supplier-settled-box">
           <strong>Status Hutang: LUNAS</strong><br/>
           <small>Dibayar pada <strong>${escapeHtml(tx.paidDate || "-")}</strong> melalui <strong>${escapeHtml(tx.paidVia)}</strong>${tx.paidNotes ? ` • Nota: ${escapeHtml(tx.paidNotes)}` : ""}</small>
         </div>`
      : "";

  $("modalBody").innerHTML = `
    ${receiptPreviewHtml}
    ${debtStatusHtml}
    <p><strong>Kategori:</strong> ${getTypeLabel(tx.type)}</p>
    <p><strong>No. Invois / Resit:</strong> ${escapeHtml(tx.invoiceNo || "-")}</p>
    <p><strong>Tarikh Resit:</strong> ${tx.date}</p>
    <p><strong>Sumber Duit:</strong> ${escapeHtml(isUnpaidDebt ? "Hutang Supplier (Belum Bayar)" : (tx.paymentMethod || "-"))}</p>
    <p><strong>Nota:</strong> ${escapeHtml(tx.notes || "-")}</p>
    ${paidProofHtml}
  `;
  $("receiptModal").classList.remove("hidden");
};

window.openEditExpense = function (id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx || !tx.dbId) return;
  const isPersonal = getCurrentPlan() === "free";
  const isStaff = isStaffUser();
  if (isStaff && tx.type === "ambilan_peribadi") return;
  $("editExpId").value = tx.dbId;
  const catVal = isStaff
    ? "belian_kedai"
    : (isPersonal || tx.type === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai");
  $("editExpCat").value = catVal;
  if ($("editExpCatWrap")) $("editExpCatWrap").classList.toggle("hidden", isPersonal || isStaff);
  $("editExpSubWrap").classList.toggle("hidden", isPersonal || catVal !== "belian_kedai");
  if ($("editExpInvoiceWrap")) $("editExpInvoiceWrap").classList.toggle("hidden", isPersonal);
  if ($("editExpMerchantLabel")) $("editExpMerchantLabel").textContent = isPersonal ? "Perbelanjaan (Pilihan)" : "Nama Supplier / Kedai";
  $("editExpMerchant").required = !isPersonal;
  if (tx.subCategory) $("editExpSub").value = tx.subCategory;
  $("editExpMerchant").value = tx.merchant || "";
  $("editExpInvoice").value = tx.invoiceNo || "";
  $("editExpAmount").value = Number(tx.amount).toFixed(2);
  $("editExpDate").value = tx.date || todayStr();
  applyPaymentOptionsForPlan(isPersonal, "editExpPayment", !isPersonal && catVal === "belian_kedai");
  if ($("editExpPayment")) {
    const targetPay = isUnpaidSupplierTx(tx) ? "Hutang Supplier" : (tx.paymentMethod || "");
    if (Array.from($("editExpPayment").options).some((o) => o.value === targetPay)) {
      $("editExpPayment").value = targetPay;
    }
  }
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
  const txTitle = tx.type === "jualan" ? (tx.customer || "Pelanggan Walk-in") : (tx.merchant || "Pembekal");
  const ok = await kkConfirm({
    title: "Padam Rekod Transaksi?",
    message: `Padam rekod "${txTitle}" (${formatRM(tx.amount)}) daripada senarai aktif kedai anda?`,
    confirmText: "Ya, Padam",
    cancelText: "Batal",
    variant: "danger"
  });
  if (!ok) return;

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
  const exportList = isStaffUser()
    ? transactions.filter((t) => t.type !== "ambilan_peribadi")
    : transactions;
  if (!exportList.length) {
    showToast("Tiada data untuk dieksport.");
    return;
  }
  const headers = ["Tarikh", "Jenis", "Kategori Akaun", "Nama/Supplier", "No. Invois/Resit", "Jumlah (RM)", "Kaedah Bayaran", "Nota", "Ada Resit Digital"];
  const rows = exportList.map((t) => [
    t.date,
    getTypeLabel(t.type),
    `"${getNiagawanCategory(t)}"`,
    `"${String(t.type === "jualan" ? t.customer || "Walk-in" : t.merchant || "").replace(/"/g, '""')}"`,
    `"${String(t.invoiceNo || "").replace(/"/g, '""')}"`,
    Number(t.amount || 0).toFixed(2),
    `"${String(isUnpaidSupplierTx(t) ? "Hutang Supplier (Belum Bayar)" : (t.paymentMethod || "")).replace(/"/g, '""')}"`,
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
  if (typeof renderSupplierHub === "function") renderSupplierHub();
}

async function handleGoogleCredentialResponse(response) {
  if (!response?.credential) return;
  try {
    const res = await apiFetch("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential: response.credential })
    });
    currentUser = res.user;
    await migrateLocalPresetsIfNeeded();
    updateAuthUI();
    loadSettings();
    await refreshTransactions();
    $("authModal")?.classList.add("hidden");
    showToast(`Selamat datang, ${currentUser.name}!`);
  } catch (err) {
    showToast(err.message);
  }
}

async function initGoogleSignIn() {
  const customBtn = $("btnGoogleSignIn");
  const renderedWrap = $("googleBtnRendered");
  let googleClientId = "";
  try {
    const cfg = await apiFetch("/api/auth/config");
    googleClientId = cfg?.googleClientId || "";
  } catch {
    googleClientId = "";
  }

  const setupGsi = () => {
    if (!googleClientId || !window.google?.accounts?.id) return false;
    window.google.accounts.id.initialize({
      client_id: googleClientId,
      callback: handleGoogleCredentialResponse
    });
    if (renderedWrap) {
      renderedWrap.innerHTML = "";
      window.google.accounts.id.renderButton(renderedWrap, {
        theme: "outline",
        size: "large",
        shape: "pill",
        width: 340,
        text: "continue_with"
      });
      renderedWrap.classList.remove("hidden");
      customBtn?.classList.add("hidden");
    }
    return true;
  };

  if (googleClientId) {
    if (!setupGsi()) {
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        if (setupGsi() || tries > 20) clearInterval(t);
      }, 250);
    }
  }

  customBtn?.addEventListener("click", () => {
    if (!googleClientId) {
      showToast("Untuk aktifkan Log Masuk Google, tambah GOOGLE_CLIENT_ID di tetapan server Railway.");
      return;
    }
    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt();
    } else {
      showToast("Skrip Google Sign-In sedang dimuatkan, cuba sebentar lagi.");
    }
  });
}

// --- Init Events ---
document.addEventListener("DOMContentLoaded", async () => {
  loadSettings();
  renderPresets();
  renderCart();
  checkCameraPermissionState();

  setInterval(() => {
    if (!document.hidden) checkSystemMaintenance();
  }, 60000);
  $("btnRetryMaintenance")?.addEventListener("click", checkSystemMaintenance);

  const [, authResult] = await Promise.all([
    checkSystemMaintenance(),
    apiFetch("/api/auth/me").catch(() => null)
  ]);
  if (authResult && authResult.user) {
    currentUser = authResult.user;
    await migrateLocalPresetsIfNeeded();
  } else {
    currentUser = null;
  }
  initGoogleSignIn();
  updateAuthUI();
  loadSettings();
  await refreshTransactions();
  if (!currentUser) {
    $("authModal").classList.remove("hidden");
  }

  // Sokong pautan terus dari halaman jualan /welcome (?register=1&mode=shop&biz=computer&plan=plus&cycle=yearly)
  try {
    const params = new URLSearchParams(window.location.search);
    const urlCycle = params.get("cycle");
    if (urlCycle === "monthly" || urlCycle === "yearly") {
      upgradeBillingCycle = urlCycle;
      if (typeof window.renderUpgradeModalPrices === "function") window.renderUpgradeModalPrices();
    }
    const urlPlan = params.get("plan");
    if (urlPlan === "pro" || urlPlan === "plus") {
      pendingUpgradePlanFromUrl = urlPlan;
    }
    if (!currentUser) {
      if (params.get("register") === "1") {
        $("authModal")?.classList.remove("hidden");
        setTimeout(() => {
          $("tabRegister")?.click();
          if (params.get("mode") === "personal") {
            $("btnAuthModePersonal")?.click();
          } else {
            $("btnAuthModeShop")?.click();
          }
          const biz = params.get("biz");
          if (biz && ["computer", "takoyaki", "custom"].includes(biz) && $("regBizType")) {
            $("regBizType").value = biz;
            $("regBizTypeWrap")?.classList.remove("hidden");
          }
        }, 40);
      } else if (params.get("login") === "1") {
        $("authModal")?.classList.remove("hidden");
        setTimeout(() => $("tabLogin")?.click(), 40);
      }
    } else if (pendingUpgradePlanFromUrl && !isStaffUser()) {
      window.openUpgradeModal();
    }
    if (params.has("register") || params.has("login") || params.has("plan") || params.has("mode")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  } catch {}

  document.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.goto));
  });

  $("dashPeriod").addEventListener("change", renderDashboard);
  $("filterType").addEventListener("change", () => {
    recordsRenderLimit = RECORDS_PAGE_STEP;
    renderRecords();
  });
  let searchRecordsTimer = null;
  $("searchRecords").addEventListener("input", () => {
    recordsRenderLimit = RECORDS_PAGE_STEP;
    if (searchRecordsTimer) clearTimeout(searchRecordsTimer);
    searchRecordsTimer = setTimeout(renderRecords, 120);
  });

  // POS events
  $("btnToggleQuickMenuEdit")?.addEventListener("click", () => {
    quickMenuEditMode = !quickMenuEditMode;
    const editor = $("inlineMenuEditor");
    const btn = $("btnToggleQuickMenuEdit");
    if (editor) editor.classList.toggle("hidden", !quickMenuEditMode);
    if (btn) btn.textContent = quickMenuEditMode ? "Selesai Ubah" : "+ Tambah / Ubah Menu";
    renderPresets();
    if (quickMenuEditMode) $("inlinePresetName")?.focus();
  });

  const handleInlineAddPreset = async () => {
    const ok = await addQuickMenuPreset($("inlinePresetName")?.value, $("inlinePresetPrice")?.value);
    if (ok) {
      if ($("inlinePresetName")) $("inlinePresetName").value = "";
      if ($("inlinePresetPrice")) $("inlinePresetPrice").value = "";
      $("inlinePresetName")?.focus();
    }
  };

  $("btnInlineAddPreset")?.addEventListener("click", handleInlineAddPreset);
  $("inlinePresetPrice")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleInlineAddPreset();
    }
  });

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

  $("btnSaveCustomToMenu")?.addEventListener("click", async () => {
    const ok = await addQuickMenuPreset($("customItemName")?.value, $("customItemPrice")?.value);
    if (ok) {
      $("customItemName").value = "";
      $("customItemPrice").value = "";
    }
  });

  $("btnClearCart").addEventListener("click", () => {
    cart = [];
    renderCart();
  });

  if ($("posSaleDate")) {
    $("posSaleDate").value = todayStr();
    $("posSaleDate").max = todayStr();
    $("posSaleDate").addEventListener("focus", () => { $("posSaleDate").max = todayStr(); });
  }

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
    const saleDateVal = ($("posSaleDate")?.value || "").trim() || todayStr();
    if (saleDateVal > todayStr()) {
      showToast("Tarikh jualan tidak boleh melebihi hari ini.");
      return;
    }
    const total = cart.reduce((sum, c) => sum + c.price * c.qty, 0);
    const notes = cart.map((c) => `${c.name}${c.sku ? ` [${c.sku}]` : ""} x${c.qty}`).join(", ");
    const custNameVal = $("customerName").value.trim() || "Pelanggan Walk-in";
    const payMethodVal = $("paymentMethod").value;
    const cartSnapshot = cart.map((c) => ({ name: c.name, qty: c.qty, price: c.price }));
    const inventoryDeductions = cart
      .filter((c) => c.inventoryId)
      .map((c) => ({ inventoryId: c.inventoryId, qty: c.qty }));
    try {
      const res = await apiFetch("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          customerName: custNameVal,
          paymentMethod: payMethodVal,
          amount: total,
          notes,
          saleDate: saleDateVal,
          inventoryDeductions
        })
      });
      await refreshTransactions();
      if (inventoryDeductions.length > 0) {
        await loadPlusData();
      }
      const orderNo = nextOrderQueueNo();
      const nowObj = new Date();
      const timeStr = `${String(nowObj.getHours()).padStart(2, "0")}:${String(nowObj.getMinutes()).padStart(2, "0")}`;
      const orderObj = {
        id: `ord_${Date.now()}`,
        orderNo,
        customerName: custNameVal,
        paymentMethod: payMethodVal,
        amount: total,
        dateStr: saleDateVal,
        timeStr,
        items: cartSnapshot,
        notes
      };
      lastCompletedPosOrder = orderObj;
      if (saleDateVal === todayStr()) {
        const qList = getOrderQueue();
        qList.push(orderObj);
        saveOrderQueue(qList);
        renderPosOrderQueue();
      }
      cart = [];
      $("customerName").value = "";
      if ($("posSaleDate")) $("posSaleDate").value = todayStr();
      renderCart();
      const deductedMsg = res.deductedItems?.length ? ` • Stok inventori ditolak automatik (${res.deductedItems.length} item)` : "";
      const dateMsg = saleDateVal !== todayStr() ? ` (Tarikh: ${saleDateVal})` : "";
      showToast(`Order ${orderNo} (${formatRM(total)}) direkod${dateMsg}!${deductedMsg}`);

      const sumEl = $("posOrderDoneSummary");
      if (sumEl) {
        sumEl.innerHTML = `
          <div style="display:inline-block;background:var(--primary);color:#fff;font-weight:800;font-size:1.5rem;padding:6px 18px;border-radius:12px;margin-bottom:8px;letter-spacing:1px;">ORDER ${escapeHtml(orderNo)}</div>
          <div style="font-size:1.05rem;font-weight:700;">${escapeHtml(custNameVal)}</div>
          <div style="font-size:0.85rem;color:var(--muted);margin-top:2px;">${formatRM(total)} • ${escapeHtml(payMethodVal)} • ${timeStr}</div>`;
      }
      $("posOrderDoneModal")?.classList.remove("hidden");
      if (getThermalSettings().autoPrint) {
        window.printThermalReceipt(orderObj, "receipt");
      }
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnClosePosOrderDone")?.addEventListener("click", () => $("posOrderDoneModal")?.classList.add("hidden"));
  $("btnPosNextOrder")?.addEventListener("click", () => {
    $("posOrderDoneModal")?.classList.add("hidden");
    $("customerName")?.focus();
  });
  $("btnPosGoDash")?.addEventListener("click", () => {
    $("posOrderDoneModal")?.classList.add("hidden");
    switchView("dashboard");
  });
  $("btnPrintLastThermal")?.addEventListener("click", () => {
    if (lastCompletedPosOrder) window.printThermalReceipt(lastCompletedPosOrder, "receipt");
  });
  $("btnPrintLastKitchen")?.addEventListener("click", () => {
    if (lastCompletedPosOrder) window.printThermalReceipt(lastCompletedPosOrder, "kitchen");
  });
  $("btnClearOrderQueue")?.addEventListener("click", async () => {
    const ok = await kkConfirm({
      title: "Kosongkan Giliran Order?",
      message: "Semua giliran order aktif hari ini akan dikosongkan. Rekod jualan dalam pangkalan data tidak akan dipadam.",
      confirmText: "Kosongkan Giliran",
      cancelText: "Batal",
      variant: "warning"
    });
    if (!ok) return;
    saveOrderQueue([]);
    renderPosOrderQueue();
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

  document.querySelectorAll("#recCatToggleWrap .cat-btn").forEach((btn) => {
    btn.addEventListener("click", () => setReceiptCategory(btn.dataset.cat));
  });

  $("receiptForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) {
      showToast("Sila log masuk akaun dahulu untuk simpan rekod.");
      $("authModal").classList.remove("hidden");
      return;
    }
    const amount = parseFloat($("recAmount").value);
    if (isNaN(amount) || amount <= 0) {
      showToast("Sila masukkan jumlah RM yang sah.");
      return;
    }
    const isPersonal = getCurrentPlan() === "free";
    const isStaff = isStaffUser();
    const cat = isStaff ? "belian_kedai" : (isPersonal ? "ambilan_peribadi" : $("recCategory").value);
    const selectedPay = $("recPayment").value;
    const notesVal = $("recNotes").value.trim();
    const merchantVal = $("recMerchant").value.trim() || (isPersonal ? (notesVal || "Perbelanjaan Peribadi") : "");
    try {
      await apiFetch("/api/expenses", {
        method: "POST",
        body: JSON.stringify({
          category: cat,
          subCategory: cat === "belian_kedai" ? $("recSubCategory").value : null,
          expenseDate: $("recDate").value || todayStr(),
          merchant: merchantVal,
          invoiceNo: isPersonal ? "" : $("recInvoiceNo").value.trim(),
          amount,
          paymentMethod: selectedPay,
          notes: notesVal,
          imageData: currentReceiptImage
        })
      });
      await refreshTransactions();
      currentReceiptImage = null;
      $("receiptForm").reset();
      if (isStaff) setReceiptCategory("belian_kedai");
      else if (isPersonal) setReceiptCategory("ambilan_peribadi");
      else setReceiptCategory("belian_kedai");
      $("receiptAnalyzerCard").classList.add("hidden");
      if (cat === "belian_kedai" && selectedPay === "Hutang Supplier") {
        showToast(`Hutang Supplier (${formatRM(amount)}) direkod ke Bayaran Pending Supplier!`);
        openSupplierHub("pending_pay");
      } else {
        showToast(`${isPersonal ? "Perbelanjaan" : getTypeLabel(cat)} (${formatRM(amount)}) berjaya disimpan!`);
        switchView("dashboard");
      }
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
    if (existing.length > 0) {
      const ok = await kkConfirm({
        title: "Ganti Senarai Menu Pantas?",
        message: "Senarai Menu / Servis Pantas sedia ada akan digantikan dengan templat perniagaan yang dipilih.",
        confirmText: "Ya, Ganti Menu",
        cancelText: "Batal",
        variant: "warning"
      });
      if (!ok) return;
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
      showToast("Sila log masuk untuk simpan tetapan.");
      return;
    }
    const isPersonal = getCurrentPlan() === "free";
    const newShopName = isPersonal
      ? ($("settingPersonalName")?.value.trim() || "Akaun Peribadi")
      : ($("settingShopName").value.trim() || currentUser.shopName);
    const newBiz = isPersonal ? (currentUser.businessType || "custom") : $("settingBizType").value;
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
      saveThermalSettings({
        width: $("settingThermalWidth")?.value || "58mm",
        autoPrint: Boolean($("settingThermalAutoPrint")?.checked),
        showOrderQueue: Boolean($("settingShowOrderQueue")?.checked ?? true)
      });
      updateAuthUI();
      loadSettings();
      $("settingsModal").classList.add("hidden");
      showToast(isPersonal ? "Tetapan profil disimpan!" : "Tetapan kedai & menu POS disimpan ke pangkalan data!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnAddPresetItem")?.addEventListener("click", async () => {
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

  const copyReportText = async (periodType, refDate) => {
    const text = buildWhatsAppSalesReportText(periodType, refDate);
    try {
      await navigator.clipboard.writeText(text);
      showToast("Laporan disalin! Boleh terus tampal di WhatsApp.");
    } catch {
      await kkPrompt({
        title: "Salin Laporan Jualan",
        message: "Tekan Ctrl+C / Salin teks laporan di bawah:",
        fields: [{ key: "report", multiline: true, rows: 7, readonly: true, value: text }],
        confirmText: "Tutup",
        cancelText: "Batal",
        variant: "primary"
      });
    }
  };

  $("btnCopyFullSalesReport").addEventListener("click", () => copyReportText(reportPeriodType, reportRefDate));
  if ($("btnSendSalesReportWa")) $("btnSendSalesReportWa").addEventListener("click", () => window.sendSalesReportWhatsApp());
  $("btnCopyDailyReport").addEventListener("click", () => openSalesReportModal(null));

  // Auth & Edit Sale events
  $("btnAccount").addEventListener("click", () => $("authModal").classList.remove("hidden"));
  $("btnCloseAuth").addEventListener("click", () => $("authModal").classList.add("hidden"));
  $("btnCloseEditSale").addEventListener("click", () => $("editSaleModal").classList.add("hidden"));
  $("btnCloseEditExpense").addEventListener("click", () => $("editExpenseModal").classList.add("hidden"));
  $("btnCloseEditJobsheet")?.addEventListener("click", () => $("editJobsheetModal").classList.add("hidden"));
  $("btnCloseEditInventory")?.addEventListener("click", () => $("editInventoryModal").classList.add("hidden"));
  $("btnCloseRecordPay")?.addEventListener("click", () => $("recordPaymentModal").classList.add("hidden"));
  $("filterDocsType")?.addEventListener("change", () => renderDocumentsList(true));
  $("searchDocuments")?.addEventListener("input", () => renderDocumentsList(true));

  $("payProofInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      draftPayProofImage = await readProofFileAsDataUrl(file);
      const isPdf = draftPayProofImage.startsWith("data:application/pdf");
      if ($("payProofPreviewImg")) {
        $("payProofPreviewImg").src = isPdf ? "" : draftPayProofImage;
        $("payProofPreviewImg").classList.toggle("hidden", isPdf);
      }
      if ($("payProofPdfBadge")) {
        $("payProofPdfBadge").textContent = isPdf ? `PDF dipilih: ${file.name}` : "";
        $("payProofPdfBadge").classList.toggle("hidden", !isPdf);
      }
      $("payProofPreviewWrap")?.classList.remove("hidden");
    } catch (err) {
      showToast(err.message);
      e.target.value = "";
    }
  });

  $("recordPaymentForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const docId = Number($("payDocId").value);
    const amount = parseFloat($("payAmount").value);
    if (!docId || isNaN(amount) || amount <= 0) return showToast("Masukkan jumlah bayaran yang sah.");
    try {
      const res = await apiFetch(`/api/plus/documents/${docId}/payments`, {
        method: "POST",
        body: JSON.stringify({
          amount,
          paymentMethod: $("payMethod").value,
          paymentDate: $("payDate").value || todayStr(),
          notes: $("payNotes").value.trim(),
          recordToSales: Boolean($("payRecordToSales")?.checked),
          proofImage: draftPayProofImage
        })
      });
      draftPayProofImage = null;
      if ($("payProofInput")) $("payProofInput").value = "";
      $("payProofPreviewWrap")?.classList.add("hidden");
      $("recordPaymentModal").classList.add("hidden");
      await loadPlusData();
      await refreshTransactions();
      showToast(`Bayaran ${formatRM(amount)} direkod ke Jualan Utama! Resit ${res.payment.receipt_no} dijana.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnCloseEditDoc")?.addEventListener("click", () => $("editDocModal").classList.add("hidden"));

  const bindDocItemMultiline = (el) => {
    if (!el) return;
    const autoFit = () => {
      el.style.height = "auto";
      el.style.height = Math.min(240, Math.max(38, el.scrollHeight)) + "px";
    };
    el.addEventListener("input", autoFit);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
      }
    });
  };
  bindDocItemMultiline($("docItemName"));
  bindDocItemMultiline($("editDocNewName"));

  $("btnAddEditDocItem")?.addEventListener("click", () => {
    const name = $("editDocNewName").value.trim();
    const qty = Math.max(1, parseInt($("editDocNewQty").value, 10) || 1);
    const price = parseFloat($("editDocNewPrice").value) || 0;
    const warranty = $("editDocNewWarranty")?.value || "";
    if (!name) return showToast("Masukkan nama item.");
    editDocItemsCache.push({ name, qty, price, warranty });
    $("editDocNewName").value = "";
    $("editDocNewName").style.height = "";
    $("editDocNewQty").value = "1";
    $("editDocNewPrice").value = "";
    if ($("editDocNewWarranty")) $("editDocNewWarranty").value = "";
    renderEditDocItems();
  });

  $("editDocForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = Number($("editDocId").value);
    if (!id) return;
    if (!editDocItemsCache.length) return showToast("Sekurang-kurangnya 1 item diperlukan.");
    try {
      await apiFetch(`/api/plus/documents/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          docType: $("editDocType").value,
          status: $("editDocStatus").value,
          customerName: $("editDocCustomer").value.trim(),
          customerPhone: $("editDocPhone").value.trim(),
          docDate: $("editDocDate").value || todayStr(),
          depositAmount: parseFloat($("editDocDeposit").value) || 0,
          items: editDocItemsCache,
          notes: $("editDocNotes").value.trim()
        })
      });
      $("editDocModal").classList.add("hidden");
      await loadPlusData();
      showToast("Dokumen berjaya dikemas kini!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("editInventoryForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = Number($("editInvId").value);
    if (!id) return;
    try {
      await apiFetch(`/api/plus/inventory/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: $("editInvName").value.trim(),
          sku: $("editInvSku").value.trim(),
          category: $("editInvCategory").value.trim() || "Umum",
          stockQty: parseInt($("editInvQty").value, 10) || 0,
          minStock: parseInt($("editInvMin").value, 10) || 2,
          costPrice: parseFloat($("editInvCost").value) || 0,
          sellPrice: parseFloat($("editInvSell").value) || 0
        })
      });
      $("editInventoryModal").classList.add("hidden");
      await loadPlusData();
      showToast("Barang inventori berjaya dikemas kini!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("editJobsheetForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = Number($("editJsId").value);
    if (!id) return;
    try {
      await apiFetch(`/api/plus/jobsheets/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          customerName: $("editJsCustomer").value.trim(),
          customerPhone: $("editJsPhone").value.trim(),
          customerEmail: $("editJsEmail").value.trim(),
          receivedBy: $("editJsReceivedBy").value.trim(),
          equipmentType: $("editJsEquipType").value.trim(),
          brand: $("editJsBrand").value.trim(),
          deviceModel: $("editJsDevice").value.trim(),
          serialNo: $("editJsSerial").value.trim(),
          accessories: $("editJsAccessories").value.trim(),
          problemDesc: $("editJsProblem").value.trim(),
          diagnosis: $("editJsDiagnosis").value.trim(),
          estimatedCost: 0,
          depositPaid: 0,
          discount: 0,
          finalCost: 0,
          status: $("editJsStatus").value
        })
      });
      $("editJobsheetModal").classList.add("hidden");
      await loadPlusData();
      showToast("Jobsheet berjaya dikemas kini!");
    } catch (err) {
      showToast(err.message);
    }
  });
  $("editExpCat").addEventListener("change", () => {
    const isPersonal = getCurrentPlan() === "free";
    const isBelian = $("editExpCat").value === "belian_kedai";
    $("editExpSubWrap").classList.toggle("hidden", !isBelian);
    applyPaymentOptionsForPlan(isPersonal, "editExpPayment", !isPersonal && isBelian);
  });

  $("editExpenseForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const isPersonal = getCurrentPlan() === "free";
    const isStaff = isStaffUser();
    const expId = $("editExpId").value;
    const cat = isStaff ? "belian_kedai" : (isPersonal ? "ambilan_peribadi" : $("editExpCat").value);
    const notesVal = $("editExpNotes").value.trim();
    const merchantVal = $("editExpMerchant").value.trim() || (isPersonal ? (notesVal || "Perbelanjaan Peribadi") : "");
    const payVal = $("editExpPayment")?.value || undefined;
    try {
      await apiFetch(`/api/expenses/${expId}`, {
        method: "PUT",
        body: JSON.stringify({
          category: cat,
          subCategory: cat === "belian_kedai" ? $("editExpSub").value : null,
          merchant: merchantVal,
          invoiceNo: isPersonal ? "" : $("editExpInvoice").value.trim(),
          amount: parseFloat($("editExpAmount").value),
          expenseDate: $("editExpDate").value,
          paymentMethod: payVal,
          notes: notesVal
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

  $("regShopName")?.addEventListener("input", () => {
    const hasShop = Boolean($("regShopName").value.trim());
    $("regBizTypeWrap")?.classList.toggle("hidden", !hasShop);
  });

  $("registerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const shopInput = $("regShopName").value.trim();
      const { user } = await apiFetch("/api/auth/register-shop", {
        method: "POST",
        body: JSON.stringify({
          shopName: shopInput,
          businessType: shopInput ? $("regBizType").value : "custom",
          name: $("regName").value.trim(),
          email: $("regEmail").value.trim(),
          password: $("regPassword").value
        })
      });
      currentUser = user;
      const initialTemplate = shopInput ? (BIZ_TEMPLATES[user.businessType] || []) : [];
      if (initialTemplate.length > 0) {
        await saveActivePresets(initialTemplate);
      }
      updateAuthUI();
      loadSettings();
      await refreshTransactions();
      $("authModal").classList.add("hidden");
      showToast(`Selamat datang, ${user.name}! Akaun berjaya didaftarkan.`);
      if (pendingUpgradePlanFromUrl) {
        pendingUpgradePlanFromUrl = null;
        setTimeout(() => window.openUpgradeModal(), 250);
      }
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
      loadShopStaffList();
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

  $("btnViewAudit")?.addEventListener("click", () => {
    $("authModal")?.classList.add("hidden");
    openAuditLogModal();
  });

  $("btnDashAuditLog")?.addEventListener("click", () => {
    openAuditLogModal();
  });

  $("btnCloseAuditModal")?.addEventListener("click", () => {
    $("auditLogModal")?.classList.add("hidden");
  });

  $("auditLogModal")?.querySelector(".modal-backdrop")?.addEventListener("click", () => {
    $("auditLogModal")?.classList.add("hidden");
  });

  $("btnRefreshAudit")?.addEventListener("click", () => loadAuditLogs());
  $("auditFilterRole")?.addEventListener("change", () => loadAuditLogs());
  $("auditFilterCategory")?.addEventListener("change", () => loadAuditLogs());
  $("auditDateFrom")?.addEventListener("change", () => {
    document.querySelectorAll(".audit-date-preset").forEach((b) => b.classList.remove("active"));
    loadAuditLogs();
  });
  $("auditDateTo")?.addEventListener("change", () => {
    document.querySelectorAll(".audit-date-preset").forEach((b) => b.classList.remove("active"));
    loadAuditLogs();
  });
  $("auditSearchInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      loadAuditLogs();
    }
  });
  document.querySelectorAll(".audit-date-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".audit-date-preset").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const preset = btn.dataset.preset;
      const today = todayStr();
      if (preset === "today") {
        $("auditDateFrom").value = today;
        $("auditDateTo").value = today;
      } else if (preset === "7d") {
        const d = new Date();
        d.setDate(d.getDate() - 6);
        $("auditDateFrom").value = ymdLocal(d);
        $("auditDateTo").value = today;
      } else if (preset === "month") {
        $("auditDateFrom").value = `${today.slice(0, 7)}-01`;
        $("auditDateTo").value = today;
      } else {
        $("auditDateFrom").value = "";
        $("auditDateTo").value = "";
      }
      loadAuditLogs();
    });
  });
  $("btnExportAuditCsv")?.addEventListener("click", exportAuditLogsCsv);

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
  $("searchJobsheets")?.addEventListener("input", () => renderJobsheetsList(true));
  $("filterJobsheetStatus")?.addEventListener("change", () => renderJobsheetsList(true));
  $("searchInventory")?.addEventListener("input", renderInventoryList);

  // --- Penjana SKU Pintar Live (cth: "kipas laptop acer" -> "KIP-ACE-001") ---
  function generateSmartSkuPreview(name) {
    const stopWords = new Set(["LAPTOP", "PC", "KOMPUTER", "FOR", "UNTUK", "ORIGINAL", "ORI", "NEW", "BARU", "THE", "AND", "DAN"]);
    const words = String(name || "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 2);
    if (!words.length) return "";
    const first = words[0].slice(0, 3);
    const rest = words.slice(1).filter((w) => !stopWords.has(w));
    const second = (rest[0] || words[1] || "").slice(0, 3);
    const prefix = second ? `${first}-${second}` : first;

    const usedSkus = new Set(plusInventoryCache.map((it) => String(it.sku || "").trim().toUpperCase()));
    let num = 1;
    while (usedSkus.has(`${prefix}-${String(num).padStart(3, "0")}`) && num < 999) {
      num++;
    }
    return `${prefix}-${String(num).padStart(3, "0")}`;
  }

  let invSkuManuallyEdited = false;
  $("invSku")?.addEventListener("input", () => {
    invSkuManuallyEdited = Boolean($("invSku").value.trim());
  });
  $("invName")?.addEventListener("input", () => {
    if (invSkuManuallyEdited) return;
    const skuInp = $("invSku");
    if (skuInp) skuInp.value = generateSmartSkuPreview($("invName").value);
  });
  $("btnGenSmartSku")?.addEventListener("click", () => {
    invSkuManuallyEdited = false;
    const skuInp = $("invSku");
    if (skuInp) {
      skuInp.value = generateSmartSkuPreview($("invName")?.value || "ITEM");
    }
  });
  $("inventoryForm")?.addEventListener("reset", () => {
    invSkuManuallyEdited = false;
  });

  // --- POS BARCODE SCANNER (IMBAS SKU -> AUTO HARGA & TOLAK STOK) ---
  async function handlePosBarcodeScan() {
    const inp = $("posBarcodeInput");
    const statusEl = $("posBarcodeStatus");
    const sku = (inp?.value || "").trim().toUpperCase();
    if (!sku) return;
    inp.value = "";
    try {
      const normSku = (v) => String(v || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      let item = plusInventoryCache.find((x) => String(x.sku || "").trim().toUpperCase() === sku);
      // Label baharu mengenkod SKU tanpa "-" (cth: HEAENC001) atau kod pantas 99 + ID (cth: 99000001)
      if (!item && normSku(sku)) item = plusInventoryCache.find((x) => normSku(x.sku) === normSku(sku));
      const idMatch = sku.match(/^99(\d{6})$/);
      if (!item && idMatch) item = plusInventoryCache.find((x) => Number(x.id) === Number(idMatch[1]));
      if (!item) {
        const res = await apiFetch(`/api/plus/inventory/lookup?sku=${encodeURIComponent(sku)}`);
        item = res.item;
      }
      if (!item) return showToast(`SKU "${sku}" tidak ditemui.`);
      const sellPrice = Number(item.sell_price || 0);
      addToCart(item.name, sellPrice, { inventoryId: item.id, sku: item.sku });
      playScanBeep();
      if (statusEl) {
        statusEl.textContent = `${item.name} (${formatRM(sellPrice)}) • Baki stok: ${item.stock_qty}`;
        statusEl.style.color = "#10b981";
      }
      showToast(`+${item.name} (${formatRM(sellPrice)}) ditambah ke bil!`);
      inp.focus();
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `${err.message}`;
        statusEl.style.color = "var(--danger)";
      }
      showToast(err.message);
      inp?.focus();
    }
  }

  $("posBarcodeInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      handlePosBarcodeScan();
    }
  });
  // Jika scanner tidak hantar Enter, auto-cari selepas 250ms bagi kod label 8-digit (99xxxxxx)
  let posBarcodeIdleTimer = null;
  $("posBarcodeInput")?.addEventListener("input", () => {
    clearTimeout(posBarcodeIdleTimer);
    const val = ($("posBarcodeInput")?.value || "").trim();
    if (/^99\d{6}$/.test(val)) {
      posBarcodeIdleTimer = setTimeout(handlePosBarcodeScan, 220);
    }
  });
  // Tangkap imbasan scanner walaupun kotak SKU belum diklik (bila tab POS aktif & tiada input lain fokus)
  let scanBuf = "";
  let scanLastAt = 0;
  document.addEventListener("keydown", (e) => {
    const posCard = $("posBarcodeCard");
    if (!posCard || posCard.classList.contains("hidden")) return;
    const posTab = $("tab-pos");
    if (posTab && posTab.classList.contains("hidden")) return;
    const active = document.activeElement;
    if (active && active !== document.body && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")) return;
    const now = Date.now();
    if (now - scanLastAt > 120) scanBuf = "";
    scanLastAt = now;
    if ((e.key === "Enter" || e.key === "Tab") && scanBuf.length >= 4) {
      e.preventDefault();
      const inp = $("posBarcodeInput");
      if (inp) {
        inp.value = scanBuf;
        scanBuf = "";
        handlePosBarcodeScan();
      }
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      scanBuf += e.key;
    }
  });
  $("btnPosBarcodeAdd")?.addEventListener("click", handlePosBarcodeScan);

  // --- AI IMBAS INVOIS SUPPLIER -> AUTO MASUK STOK & SKU ---
  let invScanDraftItems = [];

  function renderInvScanDraftRows() {
    const wrap = $("invScanItemsList");
    if (!wrap) return;
    if (!invScanDraftItems.length) {
      wrap.innerHTML = '<p class="empty-msg" style="padding:8px;">Tiada item. Tekan "+ Tambah Baris" untuk tambah secara manual.</p>';
      return;
    }
    let grandTotal = 0;
    const rowsHtml = invScanDraftItems
      .map((it, idx) => {
        const qty = Math.max(1, parseInt(it.qty, 10) || 1);
        const cost = Math.max(0, Number(it.costPrice || 0));
        const lineTotal = qty * cost;
        grandTotal += lineTotal;
        return `
        <div style="background:var(--glass-subtle);border:1px solid var(--border);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;gap:6px;align-items:center;">
            <input type="text" value="${escapeHtml(it.sku)}" placeholder="SKU (Auto)" onchange="updateInvDraft(${idx}, 'sku', this.value)" style="max-width:110px;padding:6px 8px;font-size:0.78rem;font-family:monospace;" />
            <input type="text" value="${escapeHtml(it.name)}" placeholder="Nama Barang" onchange="updateInvDraft(${idx}, 'name', this.value)" style="flex:1;padding:6px 8px;font-size:0.8rem;" />
            <button type="button" class="link-btn danger" onclick="removeInvDraft(${idx})" title="Buang baris">✕</button>
          </div>
          <div style="display:grid;grid-template-columns:68px 1fr 1fr;gap:6px;">
            <div>
              <small style="display:block;font-size:0.68rem;color:var(--muted);">Kuantiti</small>
              <input type="number" value="${qty}" min="1" placeholder="Qty" onchange="updateInvDraft(${idx}, 'qty', this.value)" style="padding:6px 8px;font-size:0.78rem;" />
            </div>
            <div>
              <small style="display:block;font-size:0.68rem;color:var(--muted);">Harga Seunit (RM)</small>
              <input type="number" value="${cost}" step="0.01" min="0" placeholder="Kos RM" onchange="updateInvDraft(${idx}, 'costPrice', this.value)" style="padding:6px 8px;font-size:0.78rem;" />
            </div>
            <div>
              <small style="display:block;font-size:0.68rem;color:var(--muted);">Harga Jual (RM)</small>
              <input type="number" value="${it.sellPrice}" step="0.01" min="0" placeholder="Jual RM" onchange="updateInvDraft(${idx}, 'sellPrice', this.value)" style="padding:6px 8px;font-size:0.78rem;" />
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:0.76rem;color:var(--muted);padding-top:2px;">
            <span>Jumlah Baris (${qty} × ${formatRM(cost)}):</span>
            <strong style="color:var(--text);">${formatRM(lineTotal)}</strong>
          </div>
        </div>`;
      })
      .join("");
    wrap.innerHTML = `${rowsHtml}
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:10px;background:var(--glass-subtle);border:1px solid var(--border);font-size:0.86rem;margin-top:4px;">
        <span><strong>Jumlah Kos Invois (${invScanDraftItems.length} item):</strong></span>
        <strong style="color:var(--shop);font-size:1rem;">${formatRM(grandTotal)}</strong>
      </div>`;
  }

  window.updateInvDraft = function (idx, field, val) {
    if (!invScanDraftItems[idx]) return;
    if (field === "qty") invScanDraftItems[idx].qty = Math.max(1, parseInt(val, 10) || 1);
    else if (field === "costPrice" || field === "sellPrice") invScanDraftItems[idx][field] = Math.max(0, parseFloat(val) || 0);
    else if (field === "sku") invScanDraftItems[idx].sku = String(val || "").trim().toUpperCase();
    else invScanDraftItems[idx][field] = String(val || "").trim();
    if (field === "qty" || field === "costPrice") renderInvScanDraftRows();
  };

  window.removeInvDraft = function (idx) {
    invScanDraftItems.splice(idx, 1);
    renderInvScanDraftRows();
  };

  async function processSupplierInvoiceDataUrl(rawDataUrl) {
    const badge = $("invScanBadge");
    if (badge) badge.textContent = "AI sedang baca invois...";
    try {
      const isPdf = String(rawDataUrl || "").startsWith("data:application/pdf");
      const payloadDataUrl = isPdf ? rawDataUrl : await compressImage(rawDataUrl, 1800, 0.9);
      const userApiKey = localStorage.getItem("kr_gemini_key") || "";
      const res = await apiFetch("/api/plus/inventory/scan-invoice", {
        method: "POST",
        body: JSON.stringify({ imageDataUrl: payloadDataUrl, userApiKey })
      });
      if ($("invScanSupplier")) $("invScanSupplier").value = res.supplier || "";
      if ($("invScanNo")) $("invScanNo").value = res.invoiceNo || "";
      if ($("invScanDate")) $("invScanDate").value = res.invoiceDate || todayStr();
      invScanDraftItems = Array.isArray(res.items) ? res.items : [];
      renderInvScanDraftRows();
      $("invScanReviewBox")?.classList.remove("hidden");
      if (badge) badge.textContent = `Siap (${invScanDraftItems.length} item)`;
      showToast(`AI berjaya kesan ${invScanDraftItems.length} item daripada invois!`);
    } catch (err) {
      if (badge) badge.textContent = "Gagal Imbas";
      showToast(err.message);
    }
  }

  async function processSupplierInvoiceFile(file) {
    if (!file) return;
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf && file.size > 4 * 1024 * 1024) {
      showToast("Fail PDF terlalu besar (maksimum 4MB).");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => processSupplierInvoiceDataUrl(reader.result);
    reader.readAsDataURL(file);
  }

  $("btnInvCamera")?.addEventListener("click", () => $("invCameraInput")?.click());
  $("btnInvFile")?.addEventListener("click", () => $("invFileInput")?.click());
  $("invCameraInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) processSupplierInvoiceFile(f);
    e.target.value = "";
  });
  $("invFileInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) processSupplierInvoiceFile(f);
    e.target.value = "";
  });

  $("btnInvScanAddRow")?.addEventListener("click", () => {
    invScanDraftItems.push({ sku: "", name: "", qty: 1, costPrice: 0, sellPrice: 0 });
    renderInvScanDraftRows();
  });

  $("btnCancelInvScan")?.addEventListener("click", () => {
    invScanDraftItems = [];
    $("invScanReviewBox")?.classList.add("hidden");
    if ($("invScanBadge")) $("invScanBadge").textContent = "AI Gemini";
  });

  $("invScanRecordExpense")?.addEventListener("change", () => {
    if ($("invScanPayMethod")) {
      $("invScanPayMethod").disabled = !$("invScanRecordExpense").checked;
    }
  });

  $("btnConfirmInvScan")?.addEventListener("click", async () => {
    const valid = invScanDraftItems.filter((it) => it.name && it.qty > 0);
    if (!valid.length) return showToast("Sila pastikan sekurang-kurangnya 1 item mempunyai nama.");
    try {
      const expPayMethod = $("invScanPayMethod")?.value || "Akaun Bank Syarikat";
      const res = await apiFetch("/api/plus/inventory/bulk-in", {
        method: "POST",
        body: JSON.stringify({
          supplier: $("invScanSupplier")?.value.trim() || "",
          invoiceNo: $("invScanNo")?.value.trim() || "",
          invoiceDate: $("invScanDate")?.value || todayStr(),
          recordExpense: Boolean($("invScanRecordExpense")?.checked),
          expensePaymentMethod: expPayMethod,
          items: valid
        })
      });
      invScanDraftItems = [];
      $("invScanReviewBox")?.classList.add("hidden");
      if ($("invScanBadge")) $("invScanBadge").textContent = "AI Gemini";
      await loadPlusData();
      if (res.recordedExpense) await refreshTransactions();
      const expNote = res.recordedExpense
        ? (expPayMethod === "Hutang Supplier" ? " & direkod ke Hutang Supplier (Pending)" : " & direkod ke Belian Kedai")
        : "";
      showToast(`Berjaya! ${res.addedCount} item baru, ${res.updatedCount} stok ditambah${expNote}!`);
    } catch (err) {
      showToast(err.message);
    }
  });
  document.querySelectorAll(".plus-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.plustab === "supplier") {
        openSupplierHub("all", "plus");
        return;
      }
      document.querySelectorAll(".plus-tab-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".plus-subtab").forEach((p) => p.classList.add("hidden"));
      $(`plus-tab-${btn.dataset.plustab}`)?.classList.remove("hidden");
    });
  });

  // --- Profil & Logo Jobsheet Kedai (Level 3) ---
  let draftShopLogoData = null;

  function resizeLogoImage(dataUrl, maxDim = 420) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/png"));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  $("btnToggleShopBranding")?.addEventListener("click", () => {
    const form = $("shopBrandingForm");
    if (!form) return;
    form.classList.toggle("hidden");
    if (!form.classList.contains("hidden")) {
      populateShopBrandingForm();
    }
  });

  $("jsProfileLogoInput")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      draftShopLogoData = await resizeLogoImage(reader.result, 420);
      const preview = $("jsProfileLogoPreview");
      if (preview) {
        preview.src = draftShopLogoData;
        preview.classList.remove("hidden");
      }
      $("btnRemoveShopLogo")?.classList.remove("hidden");
      showToast("Logo dipilih. Tekan Simpan Profil untuk menyimpan.");
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  });

  $("btnRemoveShopLogo")?.addEventListener("click", () => {
    draftShopLogoData = "";
    const preview = $("jsProfileLogoPreview");
    if (preview) {
      preview.src = "";
      preview.classList.add("hidden");
    }
    $("btnRemoveShopLogo")?.classList.add("hidden");
    showToast("Logo dibuang. Tekan Simpan Profil untuk sahkan.");
  });

  $("btnFillDefaultTerms")?.addEventListener("click", () => {
    const sName = (currentUser?.shopName || "KEDAI KAMI").toUpperCase();
    const sample = [
      `1. ${sName} tidak menjamin keselamatan data pelanggan dan tidak bertanggungjawab atas sebarang kehilangan data semasa proses pembaikan atau servis.`,
      `2. ${sName} tidak bertanggungjawab atas sebarang calar, kemek atau kerosakan fizikal sedia ada pada peranti. Pelanggan hendaklah memeriksa peranti sebelum diserahkan.`,
      `3. Waranti servis hanya meliputi alat ganti (hardware) yang diganti dan tidak merangkumi sistem operasi (OS) atau perisian.`,
      `4. Pelanggan dikehendaki membawa salinan Jobsheet dan Kad Pengenalan (IC) / Pasport semasa mengambil peranti.`,
      `5. Segala bayaran yang telah dibuat tidak boleh dikembalikan.`,
      `6. Jika peranti yang siap dibaiki tidak dituntut dalam tempoh tiga (3) bulan, ${sName} berhak melupuskan unit tersebut.`
    ].join("\n");
    if ($("jsProfileTerms")) $("jsProfileTerms").value = sample;
    showToast("Contoh terma & syarat diisi. Anda boleh ubah ikut kesesuaian kedai.");
  });

  $("shopBrandingForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return showToast("Sila log masuk dahulu.");
    try {
      const payload = {
        shopAddress: $("jsProfileAddress").value.trim(),
        shopPhone: $("jsProfilePhone").value.trim(),
        shopEmail: $("jsProfileEmail").value.trim(),
        jobsheetTerms: $("jsProfileTerms").value.trim(),
        bankDetails: $("jsProfileBank")?.value.trim() || ""
      };
      if (draftShopLogoData !== null) {
        payload.logoData = draftShopLogoData;
      }
      const { shop } = await apiFetch("/api/shop/settings", {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      if (shop && currentUser) {
        currentUser.logoData = shop.logoData || "";
        currentUser.shopAddress = shop.shopAddress || "";
        currentUser.shopPhone = shop.shopPhone || "";
        currentUser.shopEmail = shop.shopEmail || "";
        currentUser.jobsheetTerms = shop.jobsheetTerms || "";
        currentUser.bankDetails = shop.bankDetails || "";
      }
      draftShopLogoData = null;
      populateShopBrandingForm();
      $("shopBrandingForm").classList.add("hidden");
      showToast("Profil & logo jobsheet kedai berjaya disimpan!");
    } catch (err) {
      showToast(err.message);
    }
  });

  // --- Sokongan USB / Bluetooth Barcode Scanner untuk No. Siri (S/N) ---
  function playScanBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1180, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {}
  }

  $("btnFocusBarcodeSN")?.addEventListener("click", () => {
    const inp = $("jsSerial");
    if (!inp) return;
    inp.focus();
    inp.select();
    const st = $("snScanStatus");
    if (st) {
      st.textContent = "Sedia imbas! Tembak barcode S/N sekarang...";
      st.style.color = "#10b981";
    }
  });

  $("jsSerial")?.addEventListener("keydown", (e) => {
    // USB / Bluetooth barcode scanner sentiasa menghantar kekunci Enter di hujung bacaan.
    // Sekat Enter supaya borang Jobsheet tidak tersubmit secara tidak sengaja!
    if (e.key === "Enter") {
      e.preventDefault();
      const cleaned = $("jsSerial").value.trim().toUpperCase();
      $("jsSerial").value = cleaned;
      if (cleaned) {
        playScanBeep();
        const st = $("snScanStatus");
        if (st) {
          st.textContent = `S/N Diimbas: ${cleaned}`;
          st.style.color = "#10b981";
        }
        showToast(`Barcode S/N dibaca: ${cleaned}`);
        $("jsProblem")?.focus();
      }
    }
  });

  $("jobsheetForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const accessories = {
        adaptor: Boolean($("accAdaptor")?.checked),
        battery: Boolean($("accBattery")?.checked),
        bag: Boolean($("accBag")?.checked),
        case: Boolean($("accCase")?.checked),
        hdd: Boolean($("accHdd")?.checked),
        ram: Boolean($("accRam")?.checked),
        post: Boolean($("accPost")?.checked),
        warranty: Boolean($("accWarranty")?.checked)
      };
      const rawPhone = $("jsPhone").value.trim();
      const phoneCode = $("jsPhoneCode")?.value || "";
      let fullPhone = rawPhone;
      if (rawPhone) {
        if (rawPhone.startsWith("+")) {
          fullPhone = "+" + rawPhone.replace(/[^\d]/g, "");
        } else if (phoneCode) {
          const digits = rawPhone.replace(/[^\d]/g, "").replace(/^0+/, "");
          const codeDigits = phoneCode.replace(/[^\d]/g, "");
          fullPhone = digits.startsWith(codeDigits) ? `+${digits}` : `${phoneCode}${digits}`;
        }
      }
      await apiFetch("/api/plus/jobsheets", {
        method: "POST",
        body: JSON.stringify({
          customerName: $("jsCustomer").value.trim(),
          customerPhone: fullPhone,
          customerEmail: $("jsCustomerEmail")?.value.trim() || "",
          receivedBy: $("jsReceivedBy")?.value.trim() || "",
          equipmentType: $("jsEquipType")?.value.trim() || "",
          brand: $("jsBrand")?.value.trim() || "",
          deviceModel: $("jsDevice").value.trim(),
          serialNo: $("jsSerial").value.trim().toUpperCase(),
          accessories,
          estimatedCost: 0,
          depositPaid: 0,
          discount: 0,
          status: $("jsStatus").value,
          problemDesc: $("jsProblem").value.trim(),
          diagnosis: $("jsDiagnosis")?.value.trim() || ""
        })
      });
      $("jobsheetForm").reset();
      if ($("jsPhoneCode")) $("jsPhoneCode").value = "+60";
      if ($("snScanStatus")) {
        $("snScanStatus").textContent = "Klik kotak S/N & imbas barcode";
        $("snScanStatus").style.color = "var(--muted)";
      }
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
    const warranty = $("docItemWarranty")?.value || "";
    if (!name) return showToast("Masukkan nama item dokumen.");
    docDraftItems.push({ name, qty, price, warranty });
    $("docItemName").value = "";
    $("docItemName").style.height = "";
    $("docItemQty").value = "1";
    $("docItemPrice").value = "";
    if ($("docItemWarranty")) $("docItemWarranty").value = "";
    renderDocDraftItems();
  });

  $("docDeposit")?.addEventListener("input", updateDocSummaryUI);

  document.querySelectorAll(".doc-warranty-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.target || "docNotes";
      const inp = $(targetId);
      if (!inp) return;
      const wText = btn.dataset.warranty || "";
      // Buang teks jaminan lama jika ada, kekalkan nota lain (cth: Rujukan Jobsheet)
      const cleaned = inp.value
        .replace(/\s*\|\s*Jaminan:[^|]*/gi, "")
        .replace(/^Jaminan:[^|]*(\s*\|\s*)?/i, "")
        .trim();
      inp.value = wText ? (cleaned ? `${cleaned} | ${wText}` : wText) : cleaned;
      document.querySelectorAll(`.doc-warranty-btn[data-target="${targetId}"]`).forEach((b) => {
        b.classList.toggle("btn-primary", b === btn);
        b.classList.toggle("btn-secondary", b !== btn);
      });
    });
  });

  let draftDocDepositProof = null;
  $("docDepositProofInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      draftDocDepositProof = await readProofFileAsDataUrl(file);
      const isPdf = draftDocDepositProof.startsWith("data:application/pdf");
      if ($("docDepositProofPreviewImg")) {
        $("docDepositProofPreviewImg").src = isPdf ? "" : draftDocDepositProof;
        $("docDepositProofPreviewImg").classList.toggle("hidden", isPdf);
      }
      if ($("docDepositProofPdfBadge")) {
        $("docDepositProofPdfBadge").textContent = isPdf ? `PDF dipilih: ${file.name}` : "";
        $("docDepositProofPdfBadge").classList.toggle("hidden", !isPdf);
      }
      $("docDepositProofPreviewWrap")?.classList.remove("hidden");
    } catch (err) {
      showToast(err.message);
      e.target.value = "";
    }
  });

  $("docForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pendingName = $("docItemName")?.value.trim() || "";
    if (!docDraftItems.length && pendingName) {
      const pendingQty = parseInt($("docItemQty")?.value, 10) || 1;
      const pendingPrice = parseFloat($("docItemPrice")?.value) || 0;
      const pendingWarranty = $("docItemWarranty")?.value || "";
      docDraftItems.push({ name: pendingName, qty: pendingQty, price: pendingPrice, warranty: pendingWarranty });
      if ($("docItemName")) {
        $("docItemName").value = "";
        $("docItemName").style.height = "";
      }
      if ($("docItemQty")) $("docItemQty").value = "1";
      if ($("docItemPrice")) $("docItemPrice").value = "";
      if ($("docItemWarranty")) $("docItemWarranty").value = "";
      renderDocDraftItems();
    }
    if (!docDraftItems.length) {
      $("docItemName")?.scrollIntoView({ behavior: "smooth", block: "center" });
      $("docItemName")?.focus();
      return showToast("Sila tambah sekurang-kurangnya 1 item dokumen (isi nama & harga kemudian tekan +).");
    }
    const custNameVal = $("docCustomer")?.value.trim() || "";
    if (!custNameVal) {
      $("docCustomer")?.scrollIntoView({ behavior: "smooth", block: "center" });
      $("docCustomer")?.focus();
      return showToast("Sila masukkan Nama Pelanggan / Syarikat di bahagian atas borang.");
    }
    const docTypeVal = $("docType").value;
    const depositVal = parseFloat($("docDeposit")?.value) || 0;
    const recordDepositToSales = Boolean($("docRecordDepositToSales")?.checked ?? true);
    if (draftDocDepositProof && (docTypeVal !== "invoice" || depositVal <= 0)) {
      return showToast("Bukti bayaran hanya disimpan untuk Invois yang ada Deposit Dibayar. Isi jumlah deposit atau buang lampiran.");
    }
    const submitBtn = $("btnSubmitDoc") || $("docForm")?.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Menjana & Menyimpan...";
    }
    try {
      const { document: createdDoc } = await apiFetch("/api/plus/documents", {
        method: "POST",
        body: JSON.stringify({
          docType: docTypeVal,
          docDate: $("docDate").value || todayStr(),
          customerName: custNameVal,
          customerPhone: $("docPhone").value.trim(),
          items: docDraftItems,
          depositAmount: depositVal,
          paymentMethod: $("docDepositMethod")?.value || "Tunai",
          recordToSales: recordDepositToSales,
          proofImage: draftDocDepositProof,
          notes: $("docNotes").value.trim()
        })
      });
      docDraftItems = [];
      draftDocDepositProof = null;
      if ($("docDepositProofInput")) $("docDepositProofInput").value = "";
      $("docDepositProofPreviewWrap")?.classList.add("hidden");
      renderDocDraftItems();
      $("docForm").reset();
      if ($("docType")) $("docType").value = docTypeVal;
      $("docDate").value = todayStr();
      if ($("docRecordDepositToSales")) $("docRecordDepositToSales").checked = true;
      updateDocSummaryUI();
      if ($("filterDocsType") && $("filterDocsType").value !== "all" && $("filterDocsType").value !== docTypeVal) {
        $("filterDocsType").value = "all";
      }
      await loadPlusData();
      if ((depositVal > 0 && docTypeVal === "invoice") || docTypeVal === "receipt") {
        await refreshTransactions();
      }
      showToast(`Dokumen ${createdDoc?.doc_no || ""} berjaya dijana!`);
      if (createdDoc?.id) {
        window.previewPlusDoc(createdDoc.id);
      }
    } catch (err) {
      showToast(err.message || "Gagal menjana dokumen.");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Jana & Simpan Dokumen";
      }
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

function formatSalesWaPhone(raw) {
  const digits = String(raw || "").replace(/\D+/g, "");
  if (!digits) return "60177275653";
  if (digits.startsWith("0")) return `6${digits}`;
  if (digits.startsWith("1")) return `60${digits}`;
  return digits;
}

function buildUpgradeWhatsAppUrl(targetPlan) {
  const phone = formatSalesWaPhone(salesConfigState.whatsappNumber);
  const smeM = Number(salesConfigState.smeMonthly) || 30;
  const smeY = Number(salesConfigState.smeYearly) || 360;
  const plusM = Number(salesConfigState.plusMonthly) || 69;
  const plusY = Number(salesConfigState.plusYearly) || 590;

  const isPlus = targetPlan === "plus";
  const planName = isPlus ? "Level 3 (KiraKedai Plus+)" : "Level 2 (Peniaga Kecil / SME)";
  const priceLabel = upgradeBillingCycle === "yearly"
    ? `Tahunan — RM ${isPlus ? plusY : smeY}/tahun`
    : `Bulanan — RM ${isPlus ? plusM : smeM}/bulan`;

  const lines = [
    `Salam Admin KiraKedai, saya ingin aktifkan langganan *${planName}*.`,
    `• Pakej: ${priceLabel}`
  ];
  if (currentUser) {
    if (currentUser.shopName) lines.push(`• Nama Kedai: ${currentUser.shopName}`);
    if (currentUser.name) lines.push(`• Nama Pemilik: ${currentUser.name}`);
    if (currentUser.email) lines.push(`• Emel Akaun: ${currentUser.email}`);
  }
  lines.push("", "Mohon kongsikan QR DuitNow / maklumat pembayaran untuk pengaktifan akaun.");
  return `https://wa.me/${phone}?text=${encodeURIComponent(lines.join("\n"))}`;
}

window.renderUpgradeModalPrices = function () {
  const smeM = Number(salesConfigState.smeMonthly) || 30;
  const smeY = Number(salesConfigState.smeYearly) || 360;
  const plusM = Number(salesConfigState.plusMonthly) || 69;
  const plusY = Number(salesConfigState.plusYearly) || 590;

  const smeSave = Math.max(0, smeM * 12 - smeY);
  const plusSave = Math.max(0, plusM * 12 - plusY);
  const smePerDay = smeM / 30;
  const dailyStr = Number.isInteger(smePerDay) ? `RM ${smePerDay}` : `RM ${smePerDay.toFixed(2)}`;

  $("btnUpCycleMonthly")?.classList.toggle("active", upgradeBillingCycle === "monthly");
  $("btnUpCycleYearly")?.classList.toggle("active", upgradeBillingCycle === "yearly");
  if ($("upCycleSaveBadge")) {
    $("upCycleSaveBadge").textContent = plusSave > 0 ? `Jimat RM ${plusSave}` : "Jimat";
  }

  if (upgradeBillingCycle === "yearly") {
    const smePerM = smeY / 12;
    const plusPerM = plusY / 12;
    if ($("upPriceSmeMain")) {
      $("upPriceSmeMain").innerHTML = `RM ${Number.isInteger(smePerM) ? smePerM : smePerM.toFixed(2)}<small>/bln</small>`;
    }
    if ($("upPriceSmeSub")) {
      $("upPriceSmeSub").textContent = smeSave > 0
        ? `Dibayar RM ${smeY}/tahun (Jimat RM ${smeSave})`
        : `Cuma ${dailyStr} sehari! (Dibayar RM ${smeY}/tahun)`;
    }
    if ($("upPricePlusMain")) {
      $("upPricePlusMain").innerHTML = `RM ${Number.isInteger(plusPerM) ? plusPerM : Math.round(plusPerM)}<small>/bln</small>`;
    }
    if ($("upPricePlusSub")) {
      $("upPricePlusSub").textContent = `Dibayar RM ${plusY}/tahun${plusSave > 0 ? ` (Jimat RM ${plusSave})` : ""}`;
    }
    if ($("upPromoNoteText")) {
      $("upPromoNoteText").textContent = salesConfigState.promoNote
        || "Bonus Tahunan: Percuma setup profil/logo kedai & bantuan import rekod lama.";
      $("upPromoNoteText").classList.remove("hidden");
    }
  } else {
    if ($("upPriceSmeMain")) {
      $("upPriceSmeMain").innerHTML = `RM ${smeM}<small>/bln</small>`;
    }
    if ($("upPriceSmeSub")) {
      $("upPriceSmeSub").textContent = smeSave > 0
        ? `Cuma ${dailyStr} sehari! (Atau RM ${smeY}/thn — jimat RM ${smeSave})`
        : `Cuma ${dailyStr} sehari! (RM ${smeM}/bln @ RM ${smeY}/thn)`;
    }
    if ($("upPricePlusMain")) {
      $("upPricePlusMain").innerHTML = `RM ${plusM}<small>/bln</small>`;
    }
    if ($("upPricePlusSub")) {
      $("upPricePlusSub").textContent = `Atau pilih Tahunan RM ${plusY}/thn (Jimat RM ${plusSave})`;
    }
    if ($("upPromoNoteText")) {
      $("upPromoNoteText").textContent = `Tip: Pilih pelan Tahunan Plus+ untuk jimat RM ${plusSave} + percuma setup logo & import rekod.`;
    }
  }
};

window.setUpgradeBillingCycle = function (cycle) {
  upgradeBillingCycle = cycle === "monthly" ? "monthly" : "yearly";
  window.renderUpgradeModalPrices();
};

window.openWhatsAppSalesInquiry = function () {
  const phone = formatSalesWaPhone(salesConfigState.whatsappNumber);
  const shopInfo = currentUser?.shopName ? ` (Kedai: ${currentUser.shopName})` : "";
  const msg = `Salam Team KiraKedai, saya ingin bertanya lanjut mengenai pelan langganan KiraKedai${shopInfo}.`;
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
};

window.openUpgradeModal = function () {
  window.renderUpgradeModalPrices();
  $("upgradeModal")?.classList.remove("hidden");
};

window.requestPlanUpgrade = async function (targetPlan) {
  const waUrl = buildUpgradeWhatsAppUrl(targetPlan);
  if (!currentUser) {
    pendingUpgradePlanFromUrl = targetPlan;
    $("upgradeModal")?.classList.add("hidden");
    $("authModal")?.classList.remove("hidden");
    setTimeout(() => $("tabRegister")?.click(), 30);
    window.open(waUrl, "_blank", "noopener");
    return showToast("Sila daftar atau log masuk akaun kedai anda supaya pelan boleh terus diaktifkan.");
  }

  // Buka WhatsApp closing terus dalam klik pengguna (elak sekatan popup pelayar)
  window.open(waUrl, "_blank", "noopener");

  try {
    const { subscription } = await apiFetch("/api/subscription/request-upgrade", {
      method: "POST",
      body: JSON.stringify({ targetPlan, billingCycle: upgradeBillingCycle })
    });
    currentUser.subscription = subscription;
    updateSubscriptionUI();
    $("upgradeModal").classList.add("hidden");
    showToast(`Permintaan naik taraf ke ${targetPlan === "plus" ? "Level 3 (Plus+)" : "Level 2 (SME)"} direkodkan & WhatsApp dibuka!`);
  } catch (err) {
    showToast(err.message);
  }
};

function updateDocSummaryUI() {
  const total = docDraftItems.reduce((s, it) => s + Number(it.qty || 1) * Number(it.price || 0), 0);
  const deposit = Math.max(0, Math.min(total, parseFloat($("docDeposit")?.value) || 0));
  const balance = Math.max(0, total - deposit);
  if ($("docSumTotal")) $("docSumTotal").textContent = formatRM(total);
  if ($("docSumDeposit")) $("docSumDeposit").textContent = formatRM(deposit);
  if ($("docSumBalance")) $("docSumBalance").textContent = formatRM(balance);
}

function renderWarrantySelectHtml(currentVal, onChangeExpr) {
  const opts = [
    ["", "Tiada Jaminan"],
    ["1 Bulan", "Jaminan 1 Bln"],
    ["3 Bulan", "Jaminan 3 Bln"],
    ["6 Bulan", "Jaminan 6 Bln"],
    ["12 Bulan / 1 Tahun", "Jaminan 1 Thn"]
  ];
  return `<select class="select-sm" style="padding:3px 6px;font-size:0.74rem;" onchange="${onChangeExpr}">${opts
    .map(([v, l]) => `<option value="${v}" ${currentVal === v ? "selected" : ""}>${l}</option>`)
    .join("")}</select>`;
}

function renderDocDraftItems() {
  const el = $("docDraftItems");
  if (!el) return;
  el.innerHTML = docDraftItems
    .map(
      (it, idx) => `
      <div class="tx-item" style="padding:7px 10px;flex-direction:row;align-items:flex-start;gap:8px;flex-wrap:wrap;">
        <span style="flex:1;min-width:140px;line-height:1.45;">${escapeHtml(it.name).replace(/\r?\n/g, "<br/>")} (x${it.qty}) — <strong>${formatRM(it.qty * it.price)}</strong></span>
        ${renderWarrantySelectHtml(it.warranty || "", `docDraftItems[${idx}].warranty=this.value`)}
        <button type="button" class="link-btn danger" onclick="docDraftItems.splice(${idx},1);renderDocDraftItems();">Buang</button>
      </div>`
    )
    .join("");
  updateDocSummaryUI();
}

window.createInvoiceFromJobsheet = function (id) {
  const j = plusJobsheetsCache.find((x) => x.id === id);
  if (!j) return;

  // Tukar ke sub-tab Invois/Quote
  document.querySelectorAll(".plus-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.plustab === "docs"));
  document.querySelectorAll(".plus-subtab").forEach((p) => p.classList.add("hidden"));
  $("plus-tab-docs")?.classList.remove("hidden");

  if ($("docType")) $("docType").value = "invoice";
  if ($("docDate")) $("docDate").value = todayStr();
  if ($("docCustomer")) $("docCustomer").value = j.customer_name || "";
  if ($("docPhone")) $("docPhone").value = j.customer_phone || "";
  if ($("docDeposit")) $("docDeposit").value = Number(j.deposit_paid || 0) > 0 ? Number(j.deposit_paid).toFixed(2) : "";
  if ($("docNotes")) $("docNotes").value = `Rujukan Jobsheet ${j.job_no || ""}`;

  const deviceStr = [j.brand, j.device_model].filter(Boolean).join(" ").trim();
  const svcDesc = [deviceStr, j.diagnosis || j.problem_desc].filter(Boolean).join(" — ");
  docDraftItems = [];
  if ($("docItemName")) $("docItemName").value = svcDesc || "Servis Baiki";
  if ($("docItemQty")) $("docItemQty").value = "1";
  if ($("docItemPrice")) {
    const est = Number(j.final_cost > 0 ? j.final_cost : j.estimated_cost || 0);
    $("docItemPrice").value = est > 0 ? est.toFixed(2) : "";
    $("docItemPrice").focus();
  }
  renderDocDraftItems();
  showToast(`Maklumat ${j.job_no} dimuatkan! Masukkan harga servis & tekan +.`);
  $("plus-tab-docs")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

let plusJobsheetsCache = [];

function populateShopBrandingForm() {
  if (!currentUser) return;
  if ($("jsProfileAddress")) $("jsProfileAddress").value = currentUser.shopAddress || "";
  if ($("jsProfilePhone")) $("jsProfilePhone").value = currentUser.shopPhone || "";
  if ($("jsProfileEmail")) $("jsProfileEmail").value = currentUser.shopEmail || "";
  if ($("jsProfileTerms")) $("jsProfileTerms").value = currentUser.jobsheetTerms || "";
  if ($("jsProfileBank")) $("jsProfileBank").value = currentUser.bankDetails || "";

  const preview = $("jsProfileLogoPreview");
  const removeBtn = $("btnRemoveShopLogo");
  if (currentUser.logoData) {
    if (preview) {
      preview.src = currentUser.logoData;
      preview.classList.remove("hidden");
    }
    removeBtn?.classList.remove("hidden");
  } else {
    if (preview) {
      preview.src = "";
      preview.classList.add("hidden");
    }
    removeBtn?.classList.add("hidden");
  }

  const summary = $("shopBrandingSummary");
  if (summary) {
    const parts = [];
    if (currentUser.logoData) parts.push("Logo siap");
    if (currentUser.shopAddress) parts.push("Alamat siap");
    if (currentUser.shopPhone) parts.push(`${currentUser.shopPhone}`);
    if (currentUser.shopEmail) parts.push(`${currentUser.shopEmail}`);
    if (currentUser.jobsheetTerms) parts.push("Terma siap");
    summary.textContent = parts.length
      ? parts.join(" • ")
      : "Muat naik logo kedai, alamat, no. telefon, emel dan terma & syarat servis anda untuk dipaparkan pada cetakan Jobsheet A4.";
  }
}

let jobsheetCurrentPage = 1;
const JOBSHEETS_PER_PAGE = 10;

window.changeJobsheetPage = function (delta) {
  jobsheetCurrentPage = Math.max(1, jobsheetCurrentPage + delta);
  renderJobsheetsList();
};

const JS_STATUS_LABELS = {
  diterima: "Diterima",
  diagnose: "Dalam Pemeriksaan (Diagnose)",
  waiting_customer: "Menunggu Pengesahan Pelanggan",
  waiting_stock: "Menunggu Stok / Alat Ganti",
  dalam_proses: "Sedang Dibaiki",
  testing_qc: "Ujian & Kawalan Kualiti (QC)",
  siap: "Siap - Sedia Diambil",
  diambil: "Sudah Diambil",
  cannot_repair: "Tidak Dapat Dibaiki",
  cancel_repair: "Pembaikan Dibatalkan",
  disposed: "Dilupuskan",
  case_closed: "Kes Ditutup"
};
const JS_STATUS_FALLBACK = {
  ...JS_STATUS_LABELS,
  proceed_repair: "Sedang Dibaiki",
  ready_pickup: "Siap - Sedia Diambil"
};
const ARCHIVED_JS_STATUSES = ["diambil", "disposed", "case_closed", "cancel_repair"];

window.showJobsheetArchive = function () {
  const sel = $("filterJobsheetStatus");
  if (sel) sel.value = "archived";
  renderJobsheetsList(true);
};

function renderJobsheetsList(resetPage = false) {
  const el = $("jobsheetsList");
  const pagerEl = $("jobsheetsPager");
  if (!el) return;
  if (resetPage) jobsheetCurrentPage = 1;

  const q = ($("searchJobsheets")?.value || "").trim().toLowerCase();
  const statusFilter = $("filterJobsheetStatus")?.value || "active";
  const jsStatusLabels = JS_STATUS_LABELS;

  const filtered = plusJobsheetsCache.filter((j) => {
    const isArchived = ARCHIVED_JS_STATUSES.includes(j.status);
    if (!q) {
      if (statusFilter === "active" && isArchived) return false;
      if (statusFilter === "archived" && !isArchived) return false;
      if (statusFilter !== "all" && statusFilter !== "active" && statusFilter !== "archived" && j.status !== statusFilter) return false;
    } else {
      if (statusFilter === "archived" && !isArchived) return false;
      if (statusFilter !== "all" && statusFilter !== "active" && statusFilter !== "archived" && j.status !== statusFilter) return false;
    }
    if (!q) return true;
    const hay = `${j.job_no || ""} ${j.customer_name || ""} ${j.customer_phone || ""} ${j.brand || ""} ${j.device_model || ""} ${j.serial_no || ""} ${j.problem_desc || ""}`.toLowerCase();
    const digitsOnlyQ = q.replace(/[^\d]/g, "");
    const phoneDigits = String(j.customer_phone || "").replace(/[^\d]/g, "");
    return hay.includes(q) || (digitsOnlyQ.length >= 3 && phoneDigits.includes(digitsOnlyQ));
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / JOBSHEETS_PER_PAGE));
  if (jobsheetCurrentPage > totalPages) jobsheetCurrentPage = totalPages;
  const startIdx = (jobsheetCurrentPage - 1) * JOBSHEETS_PER_PAGE;
  const pageItems = filtered.slice(startIdx, startIdx + JOBSHEETS_PER_PAGE);

  el.innerHTML = pageItems.length
    ? pageItems
        .map(
          (j) => `
            <div class="tx-item">
              <div class="tx-left">
                <div class="tx-title">${escapeHtml(j.job_no)} • ${escapeHtml(j.customer_name)}</div>
                <div class="tx-meta">${[j.brand, j.device_model].filter(Boolean).map(escapeHtml).join(" ")}${j.customer_phone ? ` • ${escapeHtml(j.customer_phone)}` : ""}${j.serial_no ? ` • S/N: <strong>${escapeHtml(j.serial_no)}</strong>` : ""}${j.problem_desc ? ` • ${escapeHtml(j.problem_desc)}` : ""}</div>
                <div><span class="tag tag-jualan">${JS_STATUS_FALLBACK[j.status] || j.status}</span></div>
              </div>
              <div class="tx-right">
                <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
                  <button class="btn btn-secondary btn-sm" onclick="sendJobsheetWhatsApp(${j.id})" title="Hantar salinan ke WhatsApp pelanggan">WhatsApp</button>
                  <button class="btn btn-secondary btn-sm" onclick="printJobsheet(${j.id})" title="Cetak Jobsheet A4">Cetak</button>
                  <button class="btn btn-primary btn-sm" onclick="createInvoiceFromJobsheet(${j.id})" title="Buat Invois dari Jobsheet">Invois</button>
                  <button class="btn btn-secondary btn-sm" onclick="openEditJobsheet(${j.id})" title="Edit Jobsheet">Edit</button>
                  <select class="select-sm" onchange="updateJobsheetStatus(${j.id}, this.value)" style="padding:3px 6px;font-size:0.72rem;">
                    ${Object.entries(jsStatusLabels).map(([k, v]) => `<option value="${k}" ${j.status === k ? "selected" : ""}>${v}</option>`).join("")}
                  </select>
                  ${currentUser.role === "owner" ? `<button class="btn btn-secondary btn-sm" onclick="deletePlusItem('jobsheets', ${j.id})" title="Padam Jobsheet">Padam</button>` : ""}
                </div>
              </div>
            </div>`
        )
        .join("")
    : `<p class="empty-msg">${plusJobsheetsCache.length ? (statusFilter === "active" && !q ? "Tiada jobsheet aktif di kedai." : "Tiada jobsheet sepadan dengan carian anda.") : "Belum ada jobsheet."}</p>`;

  const archivedCount = plusJobsheetsCache.filter((j) => ARCHIVED_JS_STATUSES.includes(j.status)).length;
  if (statusFilter === "active" && archivedCount > 0) {
    el.innerHTML += `
      <div style="text-align:center;margin-top:8px;">
        <button type="button" class="btn btn-secondary btn-sm" onclick="showJobsheetArchive()">Lihat Arkib (${archivedCount})</button>
      </div>`;
  }

  if (pagerEl) {
    if (filtered.length > JOBSHEETS_PER_PAGE) {
      pagerEl.classList.remove("hidden");
      pagerEl.innerHTML = `
        <button type="button" class="btn btn-secondary btn-sm" onclick="changeJobsheetPage(-1)" ${jobsheetCurrentPage <= 1 ? "disabled" : ""}>← Sebelumnya</button>
        <span style="color:var(--muted);">Muka <strong>${jobsheetCurrentPage} / ${totalPages}</strong> (${filtered.length} jobsheet)</span>
        <button type="button" class="btn btn-secondary btn-sm" onclick="changeJobsheetPage(1)" ${jobsheetCurrentPage >= totalPages ? "disabled" : ""}>Seterusnya →</button>
      `;
    } else {
      pagerEl.classList.add("hidden");
      pagerEl.innerHTML = "";
    }
  }
}

async function loadPlusData() {
  if (!currentUser || getCurrentPlan() !== "plus") return;
  populateShopBrandingForm();
  try {
    const [{ jobsheets }, { documents }, { items }] = await Promise.all([
      apiFetch("/api/plus/jobsheets"),
      apiFetch("/api/plus/documents"),
      apiFetch("/api/plus/inventory")
    ]);
    plusJobsheetsCache = jobsheets;
    plusDocsCache = documents;
    lastPlusDataFetchAt = Date.now();

    renderJobsheetsList();
    renderDocumentsList();
    plusInventoryCache = items;
    renderInventoryList();
  } catch (err) {
    console.warn("Gagal muat data Plus+:", err);
  }
}

let plusInventoryCache = [];

function renderInventoryList() {
  const el = $("inventoryList");
  if (!el) return;
  const q = ($("searchInventory")?.value || "").trim().toLowerCase();
  const filtered = plusInventoryCache.filter((it) => {
    if (!q) return true;
    if (`${it.sku || ""} ${it.name || ""} ${it.category || ""}`.toLowerCase().includes(q)) return true;
    // Sokong imbasan label barcode (SKU tanpa "-", cth: heaenc001 atau kod pantas 99000001)
    const qNorm = q.replace(/[^a-z0-9]/g, "");
    const idMatch = qNorm.match(/^99(\d{6})$/);
    if (idMatch && Number(it.id) === Number(idMatch[1])) return true;
    return qNorm.length >= 3 && String(it.sku || "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(qNorm);
  });

  el.innerHTML = filtered.length
    ? filtered
        .map((it) => {
          const low = it.stock_qty <= it.min_stock;
          return `
            <div class="tx-item">
              <div class="tx-left">
                <div class="tx-title">${escapeHtml(it.name)} ${it.sku ? `<small style="color:var(--muted);font-family:monospace;">(${escapeHtml(it.sku)})</small>` : ""}</div>
                <div class="tx-meta">Kos: ${formatRM(it.cost_price)} • Jual: <strong>${formatRM(it.sell_price)}</strong></div>
                <div><span class="tag ${low ? "tag-ambilan_peribadi" : "tag-jualan"}">Stok: ${it.stock_qty} ${low ? "Rendah" : ""}</span></div>
              </div>
              <div class="tx-right">
                <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
                  <button type="button" class="btn btn-secondary btn-sm" onclick="printInventoryLabel(${it.id})" title="Cetak Label Barcode Thermal">Label</button>
                  <button type="button" class="btn btn-secondary btn-sm" onclick="openEditInventory(${it.id})" title="Edit Barang Inventori">Edit</button>
                  <div class="qty-ctrl">
                    <button type="button" onclick="adjustInventory(${it.id}, -1)">-</button>
                    <span>${it.stock_qty}</span>
                    <button type="button" onclick="adjustInventory(${it.id}, 1)">+</button>
                  </div>
                  ${currentUser.role === "owner" ? `<button class="btn btn-secondary btn-sm" onclick="deletePlusItem('inventory', ${it.id})" title="Padam Item">Padam</button>` : ""}
                </div>
              </div>
            </div>`;
        })
        .join("")
    : `<p class="empty-msg">${plusInventoryCache.length ? "Tiada barang sepadan dengan carian." : "Belum ada barang inventori."}</p>`;
}

window.printInventoryLabel = function (id) {
  const it = plusInventoryCache.find((x) => x.id === id);
  if (!it) return showToast("Item inventori tidak ditemui.");
  const sku = (it.sku || `SKU-${String(it.id).padStart(4, "0")}`).toUpperCase();
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const defaultQty = Math.max(1, Math.min(50, parseInt(it.stock_qty, 10) || 1));

  const win = window.open("", "_blank", "width=520,height=600");
  if (!win) return showToast("Sila benarkan pop-up pelayar untuk mencetak label barcode.");
  win.document.write(`<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="UTF-8" />
  <title>Label Barcode ${escapeHtml(sku)}</title>
  <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"></script>
  <style>
    @page { size: 40mm 30mm; margin: 0; }
    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 14px; background: #f1f5f9; color: #111; }
    .controls { background: #fff; border-radius: 12px; padding: 12px; margin-bottom: 14px; box-shadow: 0 4px 12px rgba(0,0,0,0.08); display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .controls label { font-size: 12px; font-weight: 700; color: #475569; }
    .controls select, .controls input { padding: 6px 8px; border-radius: 8px; border: 1px solid #cbd5e1; font-size: 13px; }
    .controls button { padding: 8px 14px; border-radius: 8px; border: none; background: #2563eb; color: #fff; font-weight: 700; cursor: pointer; }
    .controls button.sec { background: #e2e8f0; color: #0f172a; }
    #labelsWrap { display: flex; flex-direction: column; align-items: center; gap: 10px; }
    .label-box {
      width: 40mm; height: 30mm; box-sizing: border-box;
      background: #fff; border: 1px dashed #94a3b8; padding: 1.5mm 1mm 1.2mm;
      display: flex; flex-direction: column; align-items: center; justify-content: space-between;
      text-align: center; page-break-after: always; overflow: hidden;
    }
    .lbl-shop { font-size: 6.5pt; font-weight: 700; letter-spacing: 0.3px; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; line-height: 1.1; }
    .lbl-name { font-size: 7pt; font-weight: 700; line-height: 1.1; max-height: 2.2em; overflow: hidden; }
    .lbl-price { font-size: 9pt; font-weight: 800; line-height: 1.1; }
    .lbl-code { display: flex; flex-direction: column; align-items: center; line-height: 1; }
    .lbl-sku { font-size: 6pt; font-weight: 600; letter-spacing: 0.4px; margin-top: 0.3mm; font-family: ui-monospace, Consolas, monospace; }
    svg.barcode { display: block; shape-rendering: crispEdges; image-rendering: pixelated; }
    #lblInfo { font-size: 11px; color: #475569; width: 100%; }
    #lblInfo.warn { color: #b45309; font-weight: 700; }
    @media print {
      body { padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .controls { display: none !important; }
      #labelsWrap { gap: 0; }
      .label-box { border: none; margin: 0; }
    }
  </style>
</head>
<body>
  <div class="controls">
    <div>
      <label>Saiz:</label>
      <select id="lblSize">
        <option value="40x30" selected>40×30mm</option>
        <option value="50x30">50×30mm</option>
        <option value="60x40">60×40mm</option>
      </select>
    </div>
    <div>
      <label>Salinan:</label>
      <input type="number" id="lblCopies" value="1" min="1" max="100" style="width:58px;" />
      <button type="button" class="sec" onclick="document.getElementById('lblCopies').value=${defaultQty};renderLabels();">Ikut Stok (${defaultQty})</button>
    </div>
    <div>
      <label>Printer:</label>
      <select id="lblDpi">
        <option value="203" selected>203 dpi (biasa)</option>
        <option value="300">300 dpi</option>
      </select>
    </div>
    <button type="button" onclick="window.print()">Cetak Label</button>
    <div id="lblInfo"></div>
  </div>
  <div id="labelsWrap"></div>
  <script>
    const SKU = ${JSON.stringify(sku)};
    const NAME = ${JSON.stringify(it.name || "")};
    const SHOP = ${JSON.stringify(shopName)};
    const PRICE = ${JSON.stringify(formatRM(it.sell_price))};
    // Kod angka 8-digit (99 + ID 6-digit) supaya JsBarcode guna CODE128C (ketumpatan berganda):
    // garisan jadi jauh lebih tebal (~0.375mm / 15 mil) & zon senyap penuh untuk bacaan pantas.
    const CODE = "99" + String(${Number(it.id) || 0}).padStart(6, "0");
    let QUIET = 10; // zon senyap (modul) kiri & kanan — wajib untuk scanner

    // Kira lebar 1 modul (garisan paling nipis) supaya tepat ikut titik printer thermal (tiada kabur/herot).
    function computeBarcodeLayout(labelW, dpi) {
      const dotMM = 25.4 / dpi;
      const availMM = labelW - 2; // tolak padding kiri+kanan label (1mm + 1mm)
      const tmp = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      JsBarcode(tmp, CODE, { format: "CODE128", width: 1, height: 10, margin: 0, displayValue: false });
      const dataModules = parseFloat(tmp.getAttribute("width")) || 79;
      const maxDots = Math.max(1, Math.round(0.45 / dotMM));
      const targetDots = Math.max(2, Math.round(0.32 / dotMM));
      let best = null;
      // Utamakan garisan tebal (>=0.32mm); kecilkan zon senyap 10 -> 7 modul hanya jika perlu.
      for (let q = 10; q >= 7; q--) {
        let dots = Math.floor(availMM / dotMM / (dataModules + q * 2));
        dots = Math.max(1, Math.min(maxDots, dots));
        if (!best || dots > best.dots) best = { dots: dots, q: q };
        if (dots >= targetDots) break;
      }
      QUIET = best.q;
      const totalModules = dataModules + QUIET * 2;
      const moduleMM = best.dots * dotMM;
      return { totalModules: totalModules, moduleMM: moduleMM, widthMM: totalModules * moduleMM, availMM: availMM };
    }

    function renderLabels() {
      const sizeVal = document.getElementById("lblSize").value;
      const [w, h] = sizeVal.split("x").map(Number);
      const copies = Math.max(1, Math.min(100, parseInt(document.getElementById("lblCopies").value, 10) || 1));
      const dpi = parseInt(document.getElementById("lblDpi").value, 10) || 203;
      const hasLib = typeof JsBarcode !== "undefined";
      const layout = hasLib ? computeBarcodeLayout(w, dpi) : null;
      const barMM = h >= 40 ? 15 : 10.5;

      const info = document.getElementById("lblInfo");
      if (layout) {
        const thin = layout.moduleMM < 0.19 || layout.widthMM > layout.availMM + 0.01;
        info.className = thin ? "warn" : "";
        info.textContent = (thin
          ? "SKU panjang — garisan terlalu halus untuk scanner. Pilih saiz label lebih besar atau pendekkan SKU. "
          : "Barcode dioptimumkan untuk scanner. ") +
          "Kod: " + CODE + " • Garisan: " + layout.moduleMM.toFixed(3) + "mm • Lebar: " + layout.widthMM.toFixed(1) + "mm. " +
          "Semasa cetak: Scale 100% / Default, Margins: None.";
      } else {
        info.className = "warn";
        info.textContent = "Pustaka barcode gagal dimuat. Semak sambungan internet & buka semula.";
      }

      let styleEl = document.getElementById("dynPageStyle");
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "dynPageStyle";
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = "@page { size: " + w + "mm " + h + "mm; margin: 0; } .label-box { width: " + w + "mm; height: " + h + "mm; }";

      const wrap = document.getElementById("labelsWrap");
      wrap.innerHTML = "";
      for (let i = 0; i < copies; i++) {
        const box = document.createElement("div");
        box.className = "label-box";
        box.innerHTML =
          '<div class="lbl-shop"></div>' +
          '<div class="lbl-name"></div>' +
          '<div class="lbl-code"><svg class="barcode"></svg><div class="lbl-sku"></div></div>' +
          '<div class="lbl-price"></div>';
        box.querySelector(".lbl-shop").textContent = SHOP;
        box.querySelector(".lbl-name").textContent = NAME;
        box.querySelector(".lbl-sku").textContent = SKU;
        box.querySelector(".lbl-price").textContent = PRICE;
        wrap.appendChild(box);
        if (layout) {
          const svg = box.querySelector("svg.barcode");
          JsBarcode(svg, CODE, {
            format: "CODE128",
            width: 1,
            height: 100,
            displayValue: false,
            marginTop: 0,
            marginBottom: 0,
            marginLeft: QUIET,
            marginRight: QUIET,
            background: "#ffffff",
            lineColor: "#000000"
          });
          svg.setAttribute("preserveAspectRatio", "none");
          svg.style.width = layout.widthMM + "mm";
          svg.style.height = barMM + "mm";
        }
      }
    }
    document.getElementById("lblSize").addEventListener("change", renderLabels);
    document.getElementById("lblDpi").addEventListener("change", renderLabels);
    document.getElementById("lblCopies").addEventListener("input", renderLabels);
    renderLabels();
  </script>
</body>
</html>`);
  win.document.close();
};

window.sendJobsheetWhatsApp = function (id) {
  const j = plusJobsheetsCache.find((x) => x.id === id);
  if (!j) return showToast("Jobsheet tidak ditemui.");

  const jsStatusLabels = JS_STATUS_FALLBACK;
  const acc = j.accessories && typeof j.accessories === "object" ? j.accessories : {};
  const attachedList = [
    acc.adaptor ? "Adaptor" : null,
    acc.battery ? "Battery" : null,
    acc.bag ? "Bag" : null,
    acc.case ? "Case" : null,
    acc.hdd ? "HDD/SSD" : null,
    acc.ram ? "RAM" : null,
    acc.post ? "Post" : null,
    acc.warranty ? "Warranty" : null
  ].filter(Boolean);

  const d = new Date(j.created_at || Date.now());
  const dateFmt = `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const totalCharges = Number(j.final_cost > 0 ? j.final_cost : j.estimated_cost || 0);
  const deposit = Number(j.deposit_paid || 0);
  const discount = Number(j.discount || 0);
  const balance = Math.max(0, totalCharges - deposit - discount);

  const pdfLink = j.share_token ? `${window.location.origin}/jobsheet/${j.share_token}` : "";

  const lines = [
    `*SALINAN JOBSHEET — ${shopName}*`,
    currentUser?.shopAddress ? `Alamat: ${currentUser.shopAddress.replace(/\r?\n/g, ", ")}` : null,
    currentUser?.shopPhone ? `Tel: ${currentUser.shopPhone}` : null,
    `-------------------------`,
    `*No. Jobsheet:* ${j.job_no}`,
    `*Tarikh:* ${dateFmt}${j.received_by ? ` (${j.received_by})` : ""}`,
    `*Status:* ${jsStatusLabels[j.status] || j.status}`,
    `-------------------------`,
    `• *Pelanggan:* ${j.customer_name}`,
    j.customer_phone ? `• *Telefon:* ${j.customer_phone}` : null,
    `• *Peranti:* ${[j.equipment_type, j.brand, j.device_model].filter(Boolean).join(" / ")}`,
    j.serial_no ? `• *S/N:* ${j.serial_no}` : null,
    attachedList.length ? `• *Aksesori:* ${attachedList.join(", ")}` : null,
    j.problem_desc ? `• *Masalah:* ${j.problem_desc}` : null,
    j.diagnosis ? `• *Laporan Baiki:* ${j.diagnosis}` : null,
    pdfLink ? `-------------------------\n*Semak Status Online (Live) & Muat Turun PDF Rasmi:*\n${pdfLink}` : null,
    `-------------------------`,
    `*PENTING — SILA BACA TERMA & SYARAT:*\nMohon kerjasama tuan/puan untuk *membaca dengan teliti Terma & Syarat servis kami* di dalam pautan Jobsheet di atas bagi mengelakkan sebarang salah faham atau masalah pada masa akan datang.`,
    `-------------------------`,
    `Terima kasih kerana memilih *${shopName}*. Sila simpan salinan Jobsheet ini untuk rujukan semasa pengambilan peranti.`
  ].filter(Boolean);

  let waPhone = String(j.customer_phone || "").trim();
  if (waPhone.startsWith("+")) {
    waPhone = waPhone.replace(/[^\d]/g, "");
  } else {
    waPhone = waPhone.replace(/[^\d]/g, "");
    if (waPhone.startsWith("0")) {
      waPhone = "60" + waPhone.slice(1);
    }
  }

  const encoded = encodeURIComponent(lines.join("\n"));
  const waUrl = waPhone ? `https://wa.me/${waPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  if (!waPhone) {
    showToast("Tiada no. telefon pada jobsheet — pilih kenalan dalam WhatsApp.");
  }
  window.open(waUrl, "_blank");
};

window.printJobsheet = function (id) {
  const j = plusJobsheetsCache.find((x) => x.id === id);
  if (!j) return showToast("Jobsheet tidak ditemui.");
  const jsStatusLabels = JS_STATUS_FALLBACK;
  const acc = j.accessories && typeof j.accessories === "object" ? j.accessories : {};
  const badge = (ok) =>
    ok
      ? '<span style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#15803d;color:#fff;font-size:11px;font-weight:700;">&#10003;</span>'
      : '<span style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;background:#dc2626;color:#fff;font-size:11px;font-weight:700;">&#10005;</span>';

  const d = new Date(j.created_at || Date.now());
  const dateFmt = `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
  const shopName = currentUser?.shopName || "KiraKedai";
  const shopAddr = (currentUser?.shopAddress || "").split(/\r?\n/).filter(Boolean).map(escapeHtml).join("<br/>");
  const shopPhone = escapeHtml(currentUser?.shopPhone || "");
  const shopEmail = escapeHtml(currentUser?.shopEmail || "");
  const logoHtml = currentUser?.logoData
    ? `<img src="${currentUser.logoData}" alt="Logo" style="width:74px;height:74px;object-fit:contain;margin-right:14px;" />`
    : "";
  const termsLines = (currentUser?.jobsheetTerms || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const termsHtml = termsLines.length
    ? `<div style="margin-top:34px;color:#555;font-size:11.5px;line-height:1.5;">
         <div style="font-weight:700;letter-spacing:0.4px;margin-bottom:6px;">SERVICE TERM &amp; CONDITION</div>
         ${termsLines.map((line) => `<p style="margin:3px 0;">${escapeHtml(line)}</p>`).join("")}
       </div>`
    : "";

  const win = window.open("", "_blank", "width=850,height=1050");
  if (!win) return showToast("Sila benarkan pop-up pelayar untuk mencetak Jobsheet.");
  win.document.open();
  win.document.write(`<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="UTF-8" />
  <title>JOBSHEET ${escapeHtml(j.job_no)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: "Times New Roman", Georgia, serif; color: #111; margin: 0; padding: 22px; background: #fff; }
    .no-print { display: flex; gap: 10px; justify-content: flex-end; margin-bottom: 14px; font-family: system-ui, sans-serif; }
    .no-print button { padding: 8px 16px; border-radius: 8px; border: 1px solid #cbd5e1; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
    .no-print button.sec { background: #f1f5f9; color: #111; }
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
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <button type="button" class="sec" onclick="window.close()">Tutup</button>
    <button type="button" onclick="window.print()">Cetak / Simpan PDF</button>
  </div>

  <div class="header">
    ${logoHtml}
    <div class="shop-meta">
      <strong>${escapeHtml(shopName.toUpperCase())}</strong>
      ${shopAddr ? `<div>${shopAddr}</div>` : ""}
      ${shopPhone ? `<div>${shopPhone}</div>` : ""}
      ${shopEmail ? `<div>${shopEmail}</div>` : ""}
    </div>
  </div>

  <div class="title-bar">
    <div style="width:120px;"></div>
    <div class="center">JOBSHEET</div>
    <div class="jobno">No : <span>${escapeHtml(j.job_no)}</span></div>
  </div>

  <div class="grid2">
    <div>
      <div class="sec-title">CUSTOMER DETAIL</div>
      <table class="kv">
        <tr><td class="lbl">Name</td><td class="sep">:</td><td>${escapeHtml(j.customer_name)}</td></tr>
        <tr><td class="lbl">Phone No.</td><td class="sep">:</td><td>${escapeHtml(j.customer_phone || "-")}</td></tr>
        <tr><td class="lbl">Email</td><td class="sep">:</td><td>${escapeHtml(j.customer_email || "")}</td></tr>
      </table>
    </div>
    <div>
      <div class="sec-title">SERVICE DETAIL</div>
      <table class="kv">
        <tr><td class="lbl">Received</td><td class="sep">:</td><td>${dateFmt}${j.received_by ? ` / ${escapeHtml(j.received_by.toUpperCase())}` : ""}</td></tr>
        <tr><td class="lbl">Status</td><td class="sep">:</td><td><strong>${escapeHtml((jsStatusLabels[j.status] || j.status || "diterima").toUpperCase())}</strong></td></tr>
      </table>
    </div>
  </div>

  <div class="sec-title">EQUIPMENT DETAIL</div>
  <div class="eq-grid">
    <div>Equipment : ${escapeHtml(j.equipment_type || "-")}</div>
    <div>Brand : ${escapeHtml(j.brand || "-")}</div>
    <div>Model No : ${escapeHtml(j.device_model || "-")}</div>
    <div>S/N : <strong>${escapeHtml(j.serial_no || "-")}</strong></div>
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
    <tr><td class="lbl">Problem Reported</td><td class="sep">:</td><td>${escapeHtml(j.problem_desc || "-")}</td></tr>
    <tr><td class="lbl">Repair Report</td><td class="sep">:</td><td>${escapeHtml(j.diagnosis || "")}</td></tr>
    <tr><td class="lbl">Reported By</td><td class="sep">:</td><td>${escapeHtml(j.received_by || "")}</td></tr>
  </table>

  ${termsHtml}
</body>
</html>`);
  win.document.close();
};

window.openEditInventory = function (id) {
  const it = plusInventoryCache.find((x) => x.id === id);
  if (!it) return;
  $("editInvId").value = it.id;
  $("editInvName").value = it.name || "";
  $("editInvSku").value = it.sku || "";
  $("editInvCategory").value = it.category || "Umum";
  $("editInvQty").value = Number(it.stock_qty || 0);
  $("editInvMin").value = Number(it.min_stock ?? 2);
  $("editInvCost").value = Number(it.cost_price || 0).toFixed(2);
  $("editInvSell").value = Number(it.sell_price || 0).toFixed(2);
  $("editInventoryModal").classList.remove("hidden");
};

window.openEditJobsheet = function (id) {
  const j = plusJobsheetsCache.find((x) => x.id === id);
  if (!j) return;
  $("editJsId").value = j.id;
  $("editJsModalTitle").textContent = `Edit Jobsheet ${j.job_no || ""}`;
  $("editJsCustomer").value = j.customer_name || "";
  $("editJsPhone").value = j.customer_phone || "";
  $("editJsEmail").value = j.customer_email || "";
  $("editJsReceivedBy").value = j.received_by || "";
  $("editJsEquipType").value = j.equipment_type || "";
  $("editJsBrand").value = j.brand || "";
  $("editJsDevice").value = j.device_model || "";
  $("editJsSerial").value = j.serial_no || "";
  $("editJsAccessories").value = j.accessories || "";
  $("editJsProblem").value = j.problem_desc || "";
  $("editJsDiagnosis").value = j.diagnosis || "";
  $("editJsStatus").value = j.status || "diterima";
  $("editJobsheetModal").classList.remove("hidden");
};

window.updateJobsheetStatus = async function (id, status) {
  try {
    const j = plusJobsheetsCache.find((x) => x.id === id);
    if (!j) return;
    if (ARCHIVED_JS_STATUSES.includes(status) && !ARCHIVED_JS_STATUSES.includes(j.status)) {
      const label = JS_STATUS_LABELS[status] || status;
      const ok = await kkConfirm({
        title: `Pindah ${j.job_no} ke Arkib?`,
        message: `Tanda jobsheet pelanggan ${j.customer_name} sebagai "${label}"?\n\nJobsheet ini akan dipindahkan ke Arkib dan boleh dibuka semula melalui penapis Arkib.`,
        confirmText: "Ya, Pindah ke Arkib",
        cancelText: "Batal",
        variant: "warning"
      });
      if (!ok) {
        renderJobsheetsList();
        return;
      }
    }
    await apiFetch(`/api/plus/jobsheets/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        customerName: j.customer_name,
        customerPhone: j.customer_phone,
        customerEmail: j.customer_email,
        equipmentType: j.equipment_type,
        brand: j.brand,
        deviceModel: j.device_model,
        serialNo: j.serial_no,
        accessories: j.accessories,
        problemDesc: j.problem_desc,
        diagnosis: j.diagnosis,
        receivedBy: j.received_by,
        estimatedCost: j.estimated_cost,
        depositPaid: j.deposit_paid,
        discount: j.discount,
        finalCost: j.final_cost,
        status
      })
    });
    await loadPlusData();
    showToast(
      status === "siap" || status === "ready_pickup"
        ? `Status dikemas kini ke ${JS_STATUS_LABELS[status] || status}! Pelanggan boleh terus semak online atau klik WhatsApp untuk maklumkan.`
        : ARCHIVED_JS_STATUSES.includes(status)
          ? `${j.job_no} dipindah ke Arkib (${JS_STATUS_LABELS[status] || status}). Pilih 'Arkib' untuk lihat semula.`
          : `Status jobsheet dikemas kini ke ${JS_STATUS_LABELS[status] || status}.`
    );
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
  const titleMap = {
    documents: "Padam Dokumen?",
    jobsheets: "Padam Rekod Jobsheet?",
    inventory: "Padam Item Inventori?"
  };
  const ok = await kkConfirm({
    title: titleMap[resource] || "Padam Rekod?",
    message: "Rekod ini akan dialihkan daripada senarai aktif kedai anda.",
    confirmText: "Ya, Padam",
    cancelText: "Batal",
    variant: "danger"
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/plus/${resource}/${id}`, { method: "DELETE" });
    await loadPlusData();
    if (resource === "documents") {
      await refreshTransactions();
    }
    showToast("Rekod telah dipadam.");
  } catch (err) {
    showToast(err.message);
  }
};

function numberToRinggitWords(amount) {
  const ones = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE",
    "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];
  const tens = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];

  function convertChunk(n) {
    if (n === 0) return "";
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "");
    return ones[Math.floor(n / 100)] + " HUNDRED" + (n % 100 ? " " + convertChunk(n % 100) : "");
  }

  function toWords(num) {
    if (num === 0) return "ZERO";
    const scales = ["", "THOUSAND", "MILLION", "BILLION"];
    let res = "";
    let i = 0;
    while (num > 0) {
      const chunk = num % 1000;
      if (chunk > 0) {
        const part = convertChunk(chunk) + (scales[i] ? " " + scales[i] : "");
        res = res ? part + " " + res : part;
      }
      num = Math.floor(num / 1000);
      i++;
    }
    return res.trim();
  }

  const fixed = Number(amount || 0).toFixed(2);
  const [wholeStr, centsStr] = fixed.split(".");
  const whole = parseInt(wholeStr, 10) || 0;
  const cents = parseInt(centsStr, 10) || 0;
  let out = `RINGGIT MALAYSIA : ${toWords(whole)}`;
  if (cents > 0) out += ` AND CENTS ${toWords(cents)}`;
  return `${out} ONLY`;
}

function buildPlusDocA4Html(doc) {
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const logoHtml = currentUser?.logoData
    ? `<img src="${currentUser.logoData}" alt="Logo" style="max-width:74px;max-height:74px;object-fit:contain;" />`
    : `<div style="width:64px;height:64px;border:1.5px solid #111;display:grid;place-items:center;font-weight:800;font-size:20px;">${escapeHtml(shopName.slice(0, 2))}</div>`;
  const addrHtml = currentUser?.shopAddress ? escapeHtml(currentUser.shopAddress).replace(/\r?\n/g, "<br/>") : "";
  const contactParts = [];
  if (currentUser?.shopPhone) contactParts.push(`Phone: ${escapeHtml(currentUser.shopPhone)}`);
  if (currentUser?.shopEmail) contactParts.push(`email: ${escapeHtml(currentUser.shopEmail)}`);

  const typeMap = { quotation: "Quotation", invoice: "Invoice", receipt: "Official Receipt" };
  const typeLabel = typeMap[doc.doc_type] || "Invoice";
  const dObj = doc.doc_date ? new Date(doc.doc_date) : new Date();
  const dateFmt = isNaN(dObj.getTime())
    ? escapeHtml(doc.doc_date || "")
    : `${dObj.getDate()}/${dObj.getMonth() + 1}/${dObj.getFullYear()}`;
  const termsLabel = doc.status === "paid" ? "PAID" : doc.status === "draft" ? "DRAFT" : "C.O.D.";

  const rowsHtml = (doc.items || [])
    .map((it, idx) => {
      const qty = Number(it.qty || 1);
      const price = Number(it.price || 0);
      const sub = qty * price;
      return `
        <tr>
          <td class="c" style="vertical-align:top;">${idx + 1}</td>
          <td style="vertical-align:top;">${escapeHtml(it.name).replace(/\r?\n/g, "<br/>")}${it.warranty ? `<br/><small style="color:#444;">Jaminan: ${escapeHtml(it.warranty)}</small>` : ""}</td>
          <td class="r" style="vertical-align:top;">${qty.toFixed(2)}</td>
          <td class="r" style="vertical-align:top;">${price.toFixed(2)}</td>
          <td class="r" style="vertical-align:top;">${sub.toFixed(2)}</td>
          <td class="r" style="vertical-align:top;">${sub.toFixed(2)}</td>
        </tr>`;
    })
    .join("");

  const totalAmt = Number(doc.total_amount || 0);
  const depositAmt = Math.max(0, Math.min(totalAmt, Number(doc.deposit_amount || 0)));
  const balanceAmt = Math.max(0, totalAmt - depositAmt);
  const words = numberToRinggitWords(balanceAmt);
  const defaultTerms = "1. Goods sold are neither returnable nor refundable.\n2. Please keep this document for warranty & future reference.";
  const termsHtml = escapeHtml(currentUser?.jobsheetTerms || defaultTerms).replace(/\r?\n/g, "<br/>");

  const bankHtml = currentUser?.bankDetails
    ? `<div style="margin-bottom:8px;font-size:10.5px;">${escapeHtml(currentUser.bankDetails).replace(/\r?\n/g, "<br/>")}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(typeLabel)} ${escapeHtml(doc.doc_no)}</title>
  <style>
    @page { size: A4; margin: 14mm 15mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11.5px; line-height: 1.45; background: #fff; }
    .hdr { display: flex; gap: 14px; align-items: flex-start; padding-bottom: 10px; border-bottom: 1.5px solid #111; }
    .shop-name { font-size: 17px; font-weight: 800; letter-spacing: 0.2px; }
    .shop-meta { font-size: 11px; margin-top: 2px; }
    .meta-row { display: flex; justify-content: space-between; gap: 16px; margin: 14px 0 12px; }
    .cust-box { flex: 1.25; border: 1px solid #222; border-top: none; border-bottom: none; padding: 6px 12px; position: relative; min-height: 82px; }
    .cust-box::before, .cust-box::after { content: ""; position: absolute; left: 0; right: 0; height: 1px; background: linear-gradient(90deg, #222 0 18px, transparent 18px calc(100% - 18px), #222 calc(100% - 18px)); }
    .cust-box::before { top: 0; }
    .cust-box::after { bottom: 0; }
    .doc-meta { flex: 1; }
    .doc-title { font-size: 15px; font-weight: 800; margin-bottom: 4px; }
    .kv { width: 100%; border-collapse: collapse; font-size: 11px; }
    .kv td { padding: 1.5px 0; }
    .kv .lbl { width: 88px; }
    .kv .sep { width: 12px; text-align: center; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 8px; min-height: 180px; }
    table.items thead th { border-top: 1.5px solid #111; border-bottom: 1.5px solid #111; padding: 6px 5px; font-size: 10.5px; text-align: left; }
    table.items thead th.r, table.items td.r { text-align: right; }
    table.items thead th.c, table.items td.c { text-align: center; width: 32px; }
    table.items tbody td { padding: 6px 5px; vertical-align: top; font-size: 11px; }
    .spacer-row td { height: 160px; }
    .summary-top { border-top: 1.5px solid #111; padding-top: 6px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-top: 6px; }
    .words { font-size: 10.5px; font-weight: 600; margin-bottom: 8px; }
    .total-due-row { display: flex; justify-content: flex-end; gap: 22px; font-weight: 700; font-size: 11.5px; margin-bottom: 6px; }
    .payable-box { border: 1.2px solid #111; padding: 6px 12px; display: inline-flex; gap: 24px; align-items: center; float: right; font-size: 12px; }
    .terms-block { margin-top: 14px; font-size: 10px; line-height: 1.4; clear: both; }
    .signs { display: flex; justify-content: space-between; margin-top: 52px; padding: 0 18px; }
    .sign-line { width: 190px; border-top: 1px solid #111; text-align: center; padding-top: 4px; font-weight: 700; font-size: 11px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="hdr">
    <div>${logoHtml}</div>
    <div>
      <div class="shop-name">${escapeHtml(shopName)}</div>
      <div class="shop-meta">
        ${addrHtml ? `${addrHtml}<br/>` : ""}
        ${contactParts.join(" &nbsp; ")}
      </div>
    </div>
  </div>

  <div class="meta-row">
    <div class="cust-box">
      <strong>${escapeHtml(doc.customer_name)}</strong><br/>
      ${doc.customer_phone ? `TEL : ${escapeHtml(doc.customer_phone)}<br/>` : ""}
    </div>
    <div class="doc-meta">
      <div class="doc-title">${escapeHtml(typeLabel)} : ${escapeHtml(doc.doc_no)}</div>
      <table class="kv">
        <tr><td class="lbl">Terms</td><td class="sep">:</td><td>${termsLabel}</td></tr>
        <tr><td class="lbl">Date</td><td class="sep">:</td><td>${dateFmt}</td></tr>
        <tr><td class="lbl">Page</td><td class="sep">:</td><td>1 of 1</td></tr>
      </table>
    </div>
  </div>

  <table class="items">
    <thead>
      <tr>
        <th class="c">No</th>
        <th>Description</th>
        <th class="r">Qty</th>
        <th class="r">Price/Unit</th>
        <th class="r">Sub Total</th>
        <th class="r">Total (RM)</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="spacer-row"><td colspan="6"></td></tr>
    </tbody>
  </table>

  <div class="words">${escapeHtml(words)}</div>

  <div class="summary-top">
    <div style="flex:1;font-size:10.5px;">
      ${doc.notes ? `<strong>Nota:</strong> ${escapeHtml(doc.notes)}` : ""}
    </div>
    <div style="min-width:240px;">
      <div class="total-due-row">
        <span>Total Amount Due</span>
        <span>${totalAmt.toFixed(2)}</span>
      </div>
      ${depositAmt > 0 ? `
      <div class="total-due-row" style="font-weight:500;">
        <span>Deposit Paid</span>
        <span>- ${depositAmt.toFixed(2)}</span>
      </div>` : ""}
      <div class="payable-box">
        <span>${depositAmt > 0 ? "Balance Due (RM)" : "Total Payable (RM)"}</span>
        <strong>${balanceAmt.toFixed(2)}</strong>
      </div>
    </div>
  </div>

  <div class="terms-block">
    ${bankHtml}
    ${termsHtml}
  </div>

  <div class="signs">
    <div class="sign-line">Authorised Signature</div>
    <div class="sign-line">Customer Signature</div>
  </div>

  <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body>
</html>`;
}

let docsCurrentPage = 1;
const DOCS_PER_PAGE = 20;

window.changeDocsPage = function (delta) {
  docsCurrentPage = Math.max(1, docsCurrentPage + delta);
  renderDocumentsList(false);
};

function renderDocsPager(totalCount) {
  const pagerEl = $("documentsPager");
  if (!pagerEl) return;
  const totalPages = Math.max(1, Math.ceil(totalCount / DOCS_PER_PAGE));
  if (totalCount > DOCS_PER_PAGE) {
    pagerEl.classList.remove("hidden");
    pagerEl.innerHTML = `
      <button type="button" class="btn btn-secondary btn-sm" onclick="changeDocsPage(-1)" ${docsCurrentPage <= 1 ? "disabled" : ""}>← Sebelum</button>
      <span style="color:var(--muted);">Halaman <strong>${docsCurrentPage}</strong> / ${totalPages} (${totalCount} rekod)</span>
      <button type="button" class="btn btn-secondary btn-sm" onclick="changeDocsPage(1)" ${docsCurrentPage >= totalPages ? "disabled" : ""}>Seterusnya →</button>`;
  } else {
    pagerEl.classList.add("hidden");
    pagerEl.innerHTML = "";
  }
}

function renderDocumentsList(resetPage = false) {
  const el = $("documentsList");
  if (!el) return;
  if (resetPage) docsCurrentPage = 1;
  const filter = $("filterDocsType")?.value || "all";
  const q = ($("searchDocuments")?.value || "").trim().toLowerCase();
  const docTypeLabels = { quotation: "QUOTATION", invoice: "INVOIS", receipt: "RESIT RASMI" };
  const statusMap = {
    draft: { label: "DRAFT", cls: "tag-kedai" },
    sent: { label: "DIHANTAR", cls: "tag-kedai" },
    unpaid: { label: "BELUM BAYAR", cls: "tag-ambilan_peribadi" },
    partial: { label: "BAYAR SEPARA", cls: "tag-belian_kedai" },
    paid: { label: "LUNAS", cls: "tag-jualan" }
  };

  if (filter === "payments") {
    const allPayments = [];
    plusDocsCache.forEach((d) => {
      (d.payments || []).forEach((p) => {
        if (q) {
          const hay = `${p.receipt_no || ""} ${d.doc_no || ""} ${d.customer_name || ""} ${p.payment_method || ""} ${p.payment_date || ""} ${p.notes || ""}`.toLowerCase();
          if (!hay.includes(q)) return;
        }
        allPayments.push({ doc: d, p });
      });
    });
    allPayments.sort((a, b) => String(b.p.payment_date || b.p.created_at || "").localeCompare(String(a.p.payment_date || a.p.created_at || "")) || (b.p.id - a.p.id));
    const totalPages = Math.max(1, Math.ceil(allPayments.length / DOCS_PER_PAGE));
    if (docsCurrentPage > totalPages) docsCurrentPage = totalPages;
    const startIdx = (docsCurrentPage - 1) * DOCS_PER_PAGE;
    const pagePayments = allPayments.slice(startIdx, startIdx + DOCS_PER_PAGE);
    el.innerHTML = pagePayments.length
      ? pagePayments
          .map(({ doc, p }) => `
            <div class="tx-item">
              <div class="tx-left">
                <div class="tx-title">${escapeHtml(p.receipt_no)} • ${escapeHtml(doc.customer_name)}</div>
                <div class="tx-meta">${p.payment_date} • Rujukan: <strong>${escapeHtml(doc.doc_no)}</strong> • ${escapeHtml(p.payment_method)}${p.notes ? ` • ${escapeHtml(p.notes)}` : ""}</div>
                <div><span class="tag tag-jualan">RESIT BAYARAN</span></div>
              </div>
              <div class="tx-right">
                <span class="tx-amount amt-jualan">${formatRM(p.amount)}</span>
                <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                  <button class="btn ${p.has_proof ? "btn-primary" : "btn-secondary"} btn-sm" onclick="viewPaymentProof(${p.id}, ${p.has_proof ? "true" : "false"})">Bukti Bayaran${p.has_proof ? "" : " (tiada)"}</button>
                  <button class="btn btn-secondary btn-sm" onclick="previewPaymentReceipt(${doc.id}, ${p.id})">Resit</button>
                  <button class="btn btn-secondary btn-sm" onclick="sendPaymentReceiptWhatsApp(${doc.id}, ${p.id})">WA</button>
                </div>
              </div>
            </div>`)
          .join("")
      : '<p class="empty-msg">Belum ada resit bayaran ditemui.</p>';
    renderDocsPager(allPayments.length);
    return;
  }

  const filtered = plusDocsCache.filter((d) => {
    if (filter === "quotation" && d.doc_type !== "quotation") return false;
    if (filter === "unpaid_partial" && !(d.doc_type === "invoice" && d.status !== "paid")) return false;
    if (filter === "paid" && !(d.doc_type === "invoice" && d.status === "paid")) return false;
    if (filter === "receipt" && d.doc_type !== "receipt") return false;
    if (!q) return true;
    const payNos = (d.payments || []).map((p) => p.receipt_no || "").join(" ");
    const hay = `${d.doc_no || ""} ${d.customer_name || ""} ${d.customer_phone || ""} ${d.doc_date || ""} ${d.notes || ""} ${payNos}`.toLowerCase();
    return hay.includes(q);
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / DOCS_PER_PAGE));
  if (docsCurrentPage > totalPages) docsCurrentPage = totalPages;
  const startIdx = (docsCurrentPage - 1) * DOCS_PER_PAGE;
  const pageDocs = filtered.slice(startIdx, startIdx + DOCS_PER_PAGE);

  el.innerHTML = pageDocs.length
    ? pageDocs
        .map((d) => {
          const tot = Number(d.total_amount || 0);
          const dep = Number(d.deposit_amount || 0);
          const bal = Math.max(0, tot - dep);
          const st =
            d.doc_type === "quotation" && d.status === "paid"
              ? { label: "SUDAH JADI INVOIS", cls: "tag-jualan" }
              : statusMap[d.status] || { label: (d.status || "").toUpperCase(), cls: "tag-kedai" };
          const payments = Array.isArray(d.payments) ? d.payments : [];
          const payCount = payments.length;
          const receiptsStrip = payCount > 0
            ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);display:flex;flex-direction:column;gap:5px;">
                ${payments.map((p) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:0.78rem;background:var(--glass-subtle);padding:6px 8px;border-radius:8px;">
                    <span><strong>${escapeHtml(p.receipt_no)}</strong> • ${p.payment_date} (${escapeHtml(p.payment_method)}) — <strong>${formatRM(p.amount)}</strong>${p.notes ? ` <span style="color:var(--muted);">(${escapeHtml(p.notes)})</span>` : ""}</span>
                    <span style="display:flex;gap:4px;flex-wrap:wrap;">
                      <button type="button" class="btn ${p.has_proof ? "btn-primary" : "btn-secondary"} btn-sm" onclick="viewPaymentProof(${p.id}, ${p.has_proof ? "true" : "false"})">Bukti Bayaran${p.has_proof ? "" : " (tiada)"}</button>
                      <button type="button" class="btn btn-secondary btn-sm" onclick="previewPaymentReceipt(${d.id}, ${p.id})">Resit</button>
                      <button type="button" class="btn btn-secondary btn-sm" onclick="sendPaymentReceiptWhatsApp(${d.id}, ${p.id})">WA</button>
                    </span>
                  </div>`).join("")}
              </div>`
            : "";
          return `
            <div class="tx-item" style="flex-direction:column;align-items:stretch;">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
                <div class="tx-left">
                  <div class="tx-title">${escapeHtml(d.doc_no)} • ${escapeHtml(d.customer_name)}</div>
                  <div class="tx-meta">${d.doc_date} • ${docTypeLabels[d.doc_type] || d.doc_type}${dep > 0 ? ` • Dibayar: ${formatRM(dep)}` : ""}${payCount > 0 ? ` (${payCount} resit)` : ""}</div>
                  <div><span class="tag ${st.cls}">${st.label}</span></div>
                </div>
                <div class="tx-right">
                  <div style="text-align:right;">
                    <span class="tx-amount amt-jualan">${formatRM(tot)}</span>
                    ${d.doc_type === "invoice" && bal > 0 ? `<div class="tx-meta">Baki: <strong>${formatRM(bal)}</strong></div>` : ""}
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                    ${d.doc_type === "quotation" && d.status !== "paid" ? `<button class="btn btn-primary btn-sm" onclick="convertQuotationToInvoice(${d.id})">Buat Invois (1 Klik)</button>` : ""}
                    ${d.doc_type === "invoice" && bal > 0 ? `<button class="btn btn-accent btn-sm" onclick="openRecordPaymentModal(${d.id})">Rekod Bayaran</button>` : ""}
                    <button class="btn btn-secondary btn-sm" onclick="sendPlusDocWhatsApp(${d.id})">WhatsApp</button>
                    <button class="btn btn-secondary btn-sm" onclick="previewPlusDoc(${d.id})">Lihat</button>
                    <button class="btn btn-secondary btn-sm" onclick="openEditPlusDoc(${d.id})">Edit</button>
                    ${currentUser.role === "owner" ? `<button class="btn btn-secondary btn-sm" onclick="deletePlusItem('documents', ${d.id})">Padam</button>` : ""}
                  </div>
                </div>
              </div>
              ${receiptsStrip}
            </div>`;
        })
        .join("")
    : '<p class="empty-msg">Tiada dokumen ditemui.</p>';
  renderDocsPager(filtered.length);
}

const convertingQuotationIds = new Set();

window.convertQuotationToInvoice = async function (id) {
  if (convertingQuotationIds.has(id)) return;
  const d = plusDocsCache.find((x) => x.id === id);
  if (!d) return;
  convertingQuotationIds.add(id);
  try {
    const { invoice } = await apiFetch(`/api/plus/documents/${id}/convert`, { method: "POST" });
    if ($("filterDocsType") && $("filterDocsType").value === "quotation") {
      $("filterDocsType").value = "all";
    }
    await loadPlusData();
    showToast(`Invois ${invoice.doc_no} terus dijana daripada ${d.doc_no}!`);
    if (invoice?.id) {
      window.previewPlusDoc(invoice.id);
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    convertingQuotationIds.delete(id);
  }
};

let draftPayProofImage = null;

window.openRecordPaymentModal = function (id) {
  const d = plusDocsCache.find((x) => x.id === id);
  if (!d) return;
  const tot = Number(d.total_amount || 0);
  const dep = Number(d.deposit_amount || 0);
  const bal = Math.max(0, tot - dep);
  draftPayProofImage = null;
  if ($("payProofInput")) $("payProofInput").value = "";
  $("payProofPreviewWrap")?.classList.add("hidden");
  $("payDocId").value = d.id;
  $("payDocTitle").textContent = `Rekod Bayaran — ${d.doc_no}`;
  $("payDocSummary").innerHTML = `Pelanggan: <strong>${escapeHtml(d.customer_name)}</strong> • Jumlah Bil: <strong>${formatRM(tot)}</strong> • Baki Tertunggak: <strong style="color:var(--accent);">${formatRM(bal)}</strong>`;
  $("payAmount").value = bal > 0 ? bal.toFixed(2) : "";
  $("payDate").value = todayStr();
  $("payNotes").value = dep === 0 ? "Deposit awal" : "Bayaran baki";
  $("recordPaymentModal").classList.remove("hidden");
};

let editDocItemsCache = [];

function renderEditDocItems() {
  const el = $("editDocItemsList");
  if (!el) return;
  el.innerHTML = editDocItemsCache
    .map(
      (it, idx) => `
      <div class="tx-item" style="padding:7px 10px;flex-direction:row;align-items:flex-start;gap:8px;flex-wrap:wrap;">
        <span style="font-size:0.82rem;flex:1;min-width:130px;line-height:1.45;">${escapeHtml(it.name).replace(/\r?\n/g, "<br/>")} (x${it.qty}) — <strong>${formatRM(Number(it.qty) * Number(it.price))}</strong></span>
        ${renderWarrantySelectHtml(it.warranty || "", `editDocItemsCache[${idx}].warranty=this.value`)}
        <button type="button" class="link-btn danger" onclick="editDocItemsCache.splice(${idx},1);renderEditDocItems();">Buang</button>
      </div>`
    )
    .join("");
}

window.openEditPlusDoc = function (id) {
  const d = plusDocsCache.find((x) => x.id === id);
  if (!d) return;
  $("editDocId").value = d.id;
  $("editDocTitle").textContent = `Edit ${d.doc_no || "Dokumen"}`;
  $("editDocType").value = d.doc_type || "invoice";
  $("editDocStatus").value = d.status || "sent";
  $("editDocCustomer").value = d.customer_name || "";
  $("editDocPhone").value = d.customer_phone || "";
  $("editDocDate").value = d.doc_date || todayStr();
  $("editDocDeposit").value = Number(d.deposit_amount || 0).toFixed(2);
  $("editDocNotes").value = d.notes || "";
  editDocItemsCache = (d.items || []).map((it) => ({
    name: it.name,
    qty: Number(it.qty || 1),
    price: Number(it.price || 0),
    warranty: it.warranty || ""
  }));
  renderEditDocItems();
  $("editDocModal").classList.remove("hidden");
};

window.markPlusDocPaid = async function (id) {
  const d = plusDocsCache.find((x) => x.id === id);
  if (!d) return;
  const tot = Number(d.total_amount || 0);
  const dep = Number(d.deposit_amount || 0);
  const bal = Math.max(0, tot - dep);
  const ok = await kkConfirm({
    title: `Sahkan Bayaran Penuh ${d.doc_no}?`,
    message: `Baki sebanyak ${formatRM(bal)} akan direkod selesai dan status dokumen bertukar kepada LUNAS.`,
    confirmText: "Sahkan Lunas",
    cancelText: "Batal",
    variant: "primary"
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/plus/documents/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        status: "paid",
        depositAmount: tot
      })
    });
    await loadPlusData();
    showToast(`${d.doc_no} ditanda LUNAS (Bayaran Penuh)!`);
  } catch (err) {
    showToast(err.message);
  }
};

window.sendPlusDocWhatsApp = function (id) {
  const d = plusDocsCache.find((x) => x.id === id);
  if (!d) return;
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const typeLabel = d.doc_type === "quotation" ? "QUOTATION" : d.doc_type === "receipt" ? "RESIT RASMI" : "INVOIS";
  const tot = Number(d.total_amount || 0);
  const dep = Math.max(0, Math.min(tot, Number(d.deposit_amount || 0)));
  const bal = Math.max(0, tot - dep);
  const isPaid = d.status === "paid" || bal <= 0;

  const itemLines = (d.items || [])
    .map((it, i) => `${i + 1}. ${it.name}${it.warranty ? ` [Jaminan: ${it.warranty}]` : ""} (x${it.qty}) — ${formatRM(Number(it.qty) * Number(it.price))}`)
    .join("\n");

  const docLink = d.share_token ? `${window.location.origin}/doc/${d.share_token}` : "";

  const lines = [
    `*${typeLabel} — ${shopName}*`,
    currentUser?.shopPhone ? `Tel: ${currentUser.shopPhone}` : null,
    `-------------------------`,
    `*No. Dokumen:* ${d.doc_no}`,
    `*Tarikh:* ${d.doc_date}`,
    `*Kepada:* ${d.customer_name}`,
    `*Status:* ${isPaid ? "LUNAS / PAID" : "BELUM LUNAS"}`,
    `-------------------------`,
    itemLines,
    `-------------------------`,
    `• *Jumlah Bil:* ${formatRM(tot)}`,
    dep > 0 && !isPaid ? `• *Deposit Dibayar:* ${formatRM(dep)}` : null,
    `• *${isPaid ? "Baki Bayaran:" : "Baki Perlu Dibayar:"}* ${formatRM(isPaid ? 0 : bal)}`,
    d.notes ? `• *Nota:* ${d.notes}` : null,
    `-------------------------`,
    docLink ? `*Lihat / Muat Turun PDF:* ${docLink}` : null,
    `Terima kasih kerana berurusan dengan *${shopName}*.`
  ].filter(Boolean);

  let waPhone = String(d.customer_phone || "").trim();
  if (waPhone.startsWith("+")) {
    waPhone = waPhone.replace(/\D/g, "");
  } else {
    waPhone = waPhone.replace(/\D/g, "");
    if (waPhone.startsWith("0")) waPhone = "60" + waPhone.slice(1);
  }
  const encoded = encodeURIComponent(lines.join("\n"));
  const url = waPhone ? `https://wa.me/${waPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  window.open(url, "_blank");
};

window.printPlusDoc = function (id) {
  const doc = plusDocsCache.find((d) => d.id === id);
  if (!doc) return;
  const win = window.open("", "_blank");
  if (!win) {
    showToast("Sila benarkan pop-up pelayar untuk mencetak PDF.");
    return;
  }
  win.document.open();
  win.document.write(buildPlusDocA4Html(doc));
  win.document.close();
};

function buildDocPaperMarkup(doc) {
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const logoHtml = currentUser?.logoData
    ? `<img src="${currentUser.logoData}" alt="Logo" style="max-width:68px;max-height:68px;object-fit:contain;" />`
    : `<div style="width:56px;height:56px;border:1.5px solid #111;display:grid;place-items:center;font-weight:800;font-size:18px;">${escapeHtml(shopName.slice(0, 2))}</div>`;
  const addrHtml = currentUser?.shopAddress ? escapeHtml(currentUser.shopAddress).replace(/\r?\n/g, "<br/>") : "";
  const contactParts = [];
  if (currentUser?.shopPhone) contactParts.push(`Phone: ${escapeHtml(currentUser.shopPhone)}`);
  if (currentUser?.shopEmail) contactParts.push(`email: ${escapeHtml(currentUser.shopEmail)}`);

  const typeMap = { quotation: "Quotation", invoice: "Invoice", receipt: "Official Receipt" };
  const typeLabel = typeMap[doc.doc_type] || "Invoice";
  const dObj = doc.doc_date ? new Date(doc.doc_date) : new Date();
  const dateFmt = isNaN(dObj.getTime())
    ? escapeHtml(doc.doc_date || "")
    : `${dObj.getDate()}/${dObj.getMonth() + 1}/${dObj.getFullYear()}`;
  const termsLabel = doc.status === "paid" ? "PAID" : doc.status === "partial" ? "PARTIAL PAID" : doc.status === "draft" ? "DRAFT" : "C.O.D.";

  const rowsHtml = (doc.items || [])
    .map((it, idx) => {
      const qty = Number(it.qty || 1);
      const price = Number(it.price || 0);
      const sub = qty * price;
      return `
        <tr>
          <td style="text-align:center;padding:6px 4px;vertical-align:top;">${idx + 1}</td>
          <td style="padding:6px 4px;vertical-align:top;">${escapeHtml(it.name).replace(/\r?\n/g, "<br/>")}${it.warranty ? `<br/><small style="color:#475569;">Jaminan: ${escapeHtml(it.warranty)}</small>` : ""}</td>
          <td style="text-align:right;padding:6px 4px;vertical-align:top;">${qty.toFixed(2)}</td>
          <td style="text-align:right;padding:6px 4px;vertical-align:top;">${price.toFixed(2)}</td>
          <td style="text-align:right;padding:6px 4px;vertical-align:top;">${sub.toFixed(2)}</td>
        </tr>`;
    })
    .join("");

  const totalAmt = Number(doc.total_amount || 0);
  const depositAmt = Math.max(0, Math.min(totalAmt, Number(doc.deposit_amount || 0)));
  const balanceAmt = Math.max(0, totalAmt - depositAmt);
  const words = numberToRinggitWords(balanceAmt);
  const defaultTerms = "1. Goods sold are neither returnable nor refundable.\n2. Please keep this document for warranty & future reference.";
  const termsHtml = escapeHtml(currentUser?.jobsheetTerms || defaultTerms).replace(/\r?\n/g, "<br/>");
  const bankHtml = currentUser?.bankDetails
    ? `<div style="margin-bottom:6px;font-size:10.5px;">${escapeHtml(currentUser.bankDetails).replace(/\r?\n/g, "<br/>")}</div>`
    : "";

  return `
    <div style="background:#fff;color:#111;padding:18px;border:1px solid #cbd5e1;border-radius:8px;font-family:Arial,Helvetica,sans-serif;font-size:11.5px;line-height:1.45;">
      <div style="display:flex;gap:12px;align-items:flex-start;padding-bottom:10px;border-bottom:1.5px solid #111;">
        <div>${logoHtml}</div>
        <div>
          <div style="font-size:16px;font-weight:800;">${escapeHtml(shopName)}</div>
          <div style="font-size:10.5px;margin-top:2px;">
            ${addrHtml ? `${addrHtml}<br/>` : ""}
            ${contactParts.join(" &nbsp; ")}
          </div>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;gap:14px;margin:12px 0;flex-wrap:wrap;">
        <div style="flex:1.2;min-width:180px;border-left:1px solid #222;border-right:1px solid #222;padding:6px 10px;">
          <strong>${escapeHtml(doc.customer_name)}</strong><br/>
          ${doc.customer_phone ? `TEL : ${escapeHtml(doc.customer_phone)}<br/>` : ""}
        </div>
        <div style="flex:1;min-width:170px;">
          <div style="font-size:14px;font-weight:800;margin-bottom:4px;">${escapeHtml(typeLabel)} : ${escapeHtml(doc.doc_no)}</div>
          <table style="width:100%;border-collapse:collapse;font-size:11px;">
            <tr><td style="width:65px;">Terms</td><td style="width:10px;">:</td><td>${termsLabel}</td></tr>
            <tr><td>Date</td><td>:</td><td>${dateFmt}</td></tr>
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
        <div style="font-size:10px;font-weight:600;margin-bottom:6px;">${escapeHtml(words)}</div>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div style="flex:1;font-size:10.5px;">
            ${doc.notes ? `<strong>Nota:</strong> ${escapeHtml(doc.notes)}` : ""}
          </div>
          <div style="min-width:210px;text-align:right;">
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
            </div>
          </div>
        </div>
      </div>

      <div style="margin-top:12px;font-size:10px;line-height:1.4;">
        ${bankHtml}
        ${termsHtml}
      </div>

      <div style="display:flex;justify-content:space-between;margin-top:34px;padding:0 10px;">
        <div style="width:140px;border-top:1px solid #111;text-align:center;padding-top:4px;font-weight:700;font-size:10.5px;">Authorised Signature</div>
        <div style="width:140px;border-top:1px solid #111;text-align:center;padding-top:4px;font-weight:700;font-size:10.5px;">Customer Signature</div>
      </div>
    </div>
  `;
}

function readProofFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf && file.size > 4 * 1024 * 1024) {
      reject(new Error("Fail PDF terlalu besar (maksimum 4MB)."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Gagal membaca fail."));
    reader.onload = async () => {
      try {
        resolve(isPdf ? reader.result : await compressImage(reader.result, 1000, 0.78));
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsDataURL(file);
  });
}

function renderProofPreviewHtml(dataUrl, filename = "bukti-bayaran") {
  const s = String(dataUrl || "");
  if (s.startsWith("data:application/pdf") || /[?&]type=pdf\b/i.test(s)) {
    return `
      <div style="text-align:center;">
        <iframe src="${s}" style="width:100%;height:60vh;border:1px solid var(--border);border-radius:8px;background:#fff;"></iframe>
        <div style="margin-top:8px;">
          <a href="${s}" target="_blank" rel="noopener" download="${escapeHtml(filename)}.pdf" class="btn btn-primary btn-sm">Muat Turun / Buka PDF</a>
        </div>
      </div>`;
  }
  return `<img src="${s}" alt="Bukti Bayaran" style="max-width:100%;max-height:70vh;border-radius:8px;border:1px solid var(--border);" />`;
}

window.viewPaymentProof = async function (paymentId, hasProof = true) {
  const findPay = () => {
    for (const d of plusDocsCache) {
      const p = (d.payments || []).find((x) => x.id === paymentId);
      if (p) return { d, p };
    }
    return null;
  };
  const found = findPay();
  const receiptLabel = found?.p?.receipt_no || "";
  if (!hasProof) {
    $("modalTitle").textContent = `Bukti Bayaran Pelanggan — ${receiptLabel}`;
    $("modalBody").innerHTML = `
      <div style="text-align:center;padding:18px 8px;">
        <div style="font-size:2rem;margin-bottom:6px;"></div>
        <p style="margin:0 0 6px;font-weight:600;">Tiada fail bukti bayaran dimuat naik untuk ${escapeHtml(receiptLabel)}.</p>
        <p style="margin:0 0 12px;font-size:0.82rem;color:var(--muted);">Bukti hanya disimpan jika fail dilampirkan di medan <strong>Lampir Bukti</strong> semasa buat invois (bersama deposit) atau semasa Rekod Bayaran.</p>
        <button type="button" class="btn btn-secondary btn-sm" onclick="$('receiptModal').classList.add('hidden');attachPaymentProof(${paymentId}, ${found?.d?.id || "null"});">Muat Naik Bukti Sekarang</button>
      </div>`;
    $("receiptModal").classList.remove("hidden");
    return;
  }
  try {
    $("modalTitle").textContent = `Bukti Bayaran Pelanggan — ${receiptLabel}`;
    $("modalBody").innerHTML = `<p style="text-align:center;color:var(--muted);">Memuatkan fail bukti...</p>`;
    $("receiptModal").classList.remove("hidden");
    const { proofImage, receiptNo } = await apiFetch(`/api/plus/payments/${paymentId}/proof`);
    $("modalTitle").textContent = `Bukti Bayaran Pelanggan — ${receiptNo}`;
    $("modalBody").innerHTML = `
      <div style="text-align:center;">
        ${renderProofPreviewHtml(proofImage, `bukti-${receiptNo}`)}
      </div>
      <div style="margin-top:10px;text-align:right;">
        <button type="button" class="btn btn-secondary btn-sm" onclick="$('receiptModal').classList.add('hidden');attachPaymentProof(${paymentId}, ${found?.d?.id || "null"});">Tukar Fail</button>
      </div>`;
  } catch (err) {
    $("receiptModal").classList.add("hidden");
    showToast(err.message);
  }
};

window.previewPlusDoc = function (id) {
  const doc = plusDocsCache.find((d) => d.id === id);
  if (!doc) return;
  const typeTitle = doc.doc_type === "quotation" ? "QUOTATION" : doc.doc_type === "receipt" ? "RESIT RASMI" : "INVOIS";
  const totalAmt = Number(doc.total_amount || 0);
  const depositAmt = Math.max(0, Math.min(totalAmt, Number(doc.deposit_amount || 0)));
  const balanceAmt = Math.max(0, totalAmt - depositAmt);

  const paymentsHtml = Array.isArray(doc.payments) && doc.payments.length
    ? `<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:8px;">
         <strong style="font-size:0.84rem;">Sejarah Bayaran &amp; Resit Pelanggan:</strong>
         <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
           ${doc.payments
             .map(
               (p) => `
               <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:var(--glass-subtle);padding:8px 10px;border-radius:8px;font-size:0.78rem;flex-wrap:wrap;">
                 <div>
                   <strong>${escapeHtml(p.receipt_no)}</strong> • ${p.payment_date} (${escapeHtml(p.payment_method)})<br/>
                   <span style="color:var(--muted);">${escapeHtml(p.notes || "Bayaran diterima")}</span>
                 </div>
                 <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                   <strong>${formatRM(p.amount)}</strong>
                   ${p.has_proof ? `<button type="button" class="btn btn-secondary btn-sm" onclick="viewPaymentProof(${p.id})">Lihat Slip</button>` : ""}
                   <button type="button" class="btn btn-secondary btn-sm" onclick="printPaymentReceipt(${doc.id}, ${p.id})">Cetak Resit</button>
                   <button type="button" class="btn btn-secondary btn-sm" onclick="sendPaymentReceiptWhatsApp(${doc.id}, ${p.id})">WA</button>
                 </div>
               </div>`
             )
             .join("")}
         </div>
       </div>`
    : "";

  $("docPreviewTitle").textContent = `${typeTitle} #${doc.doc_no}`;
  $("docPreviewBody").innerHTML = `
    <div style="overflow-x:auto;">
      ${buildDocPaperMarkup(doc)}
    </div>
    ${paymentsHtml}
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
      ${doc.doc_type === "quotation" && doc.status !== "paid" ? `<button type="button" class="btn btn-accent" style="flex:1;min-width:170px;" onclick="convertQuotationToInvoice(${doc.id})">Buat Invois Terus (1 Klik)</button>` : ""}
      ${doc.doc_type === "invoice" && balanceAmt > 0 ? `<button type="button" class="btn btn-accent" style="flex:1;min-width:170px;" onclick="$('docPreviewModal').classList.add('hidden');openRecordPaymentModal(${doc.id});">Rekod Bayaran / Lampir Slip</button>` : ""}
      <button type="button" class="btn btn-secondary" style="flex:1;min-width:130px;" onclick="sendPlusDocWhatsApp(${doc.id})">WhatsApp</button>
      <button type="button" class="btn btn-primary" style="flex:1;min-width:170px;" onclick="printPlusDoc(${doc.id})">Cetak / Simpan PDF (A4)</button>
    </div>
  `;
  $("docPreviewModal").classList.remove("hidden");
};

let pendingAttachProofTarget = null;

window.attachPaymentProof = function (paymentId, docId = null) {
  const inp = $("attachPaymentProofInput");
  if (!inp) return;
  pendingAttachProofTarget = { paymentId, docId };
  inp.value = "";
  inp.onchange = async () => {
    const file = inp.files?.[0];
    if (!file || !pendingAttachProofTarget) return;
    const target = pendingAttachProofTarget;
    try {
      const dataUrl = await readProofFileAsDataUrl(file);
      await apiFetch(`/api/plus/payments/${target.paymentId}/proof`, {
        method: "PUT",
        body: JSON.stringify({ proofImage: dataUrl })
      });
      await loadPlusData();
      showToast("Bukti bayaran / slip pelanggan berjaya dilampirkan!");
      if (target.docId && !$("docPreviewModal")?.classList.contains("hidden")) {
        window.previewPaymentReceipt(target.docId, target.paymentId);
      }
    } catch (err) {
      showToast(err.message);
    }
  };
  inp.click();
};

window.previewPaymentReceipt = async function (docId, paymentId) {
  const doc = plusDocsCache.find((d) => d.id === docId);
  const p = doc?.payments?.find((x) => x.id === paymentId);
  if (!doc || !p) return;
  const tot = Number(doc.total_amount || 0);
  const paid = Number(doc.deposit_amount || 0);
  const bal = Math.max(0, tot - paid);
  const receiptDoc = {
    ...doc,
    doc_type: "receipt",
    doc_no: p.receipt_no,
    doc_date: p.payment_date,
    status: "paid",
    items: [
      {
        name: `Bayaran untuk ${doc.doc_no} (${p.payment_method})${p.notes ? ` — ${p.notes}` : ""}`,
        qty: 1,
        price: Number(p.amount || 0)
      }
    ],
    total_amount: Number(p.amount || 0),
    deposit_amount: Number(p.amount || 0),
    notes: `Rujukan Invois: ${doc.doc_no} | Jumlah Invois: ${formatRM(tot)} | Telah Dibayar: ${formatRM(paid)} | Baki: ${formatRM(bal)}`
  };
  $("docPreviewTitle").textContent = `BUKTI BAYARAN & RESIT #${p.receipt_no}`;
  $("docPreviewBody").innerHTML = `
    <div id="paymentProofInlineBox" style="margin-bottom:12px;padding:10px;border-radius:10px;background:var(--glass-subtle);border:1px solid var(--border);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
        <strong style="font-size:0.84rem;">Bukti Transaksi / Slip Pelanggan (${escapeHtml(p.payment_method)})</strong>
        <button type="button" class="btn btn-secondary btn-sm" onclick="attachPaymentProof(${p.id}, ${doc.id})">${p.has_proof ? "Tukar Slip" : "Lampir Slip"}</button>
      </div>
      ${p.has_proof ? `<div id="paymentProofInlineImgWrap" style="text-align:center;"><span style="font-size:0.8rem;color:var(--muted);">Memuatkan gambar slip...</span></div>` : `<p style="margin:0;font-size:0.8rem;color:var(--muted);">Tiada slip transfer dilampirkan lagi. Tekan <strong>Lampir Slip</strong> di atas untuk muat naik resit bank/DuitNow pelanggan.</p>`}
    </div>
    <div style="overflow-x:auto;">
      ${buildDocPaperMarkup(receiptDoc)}
    </div>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
      <button type="button" class="btn btn-secondary" style="flex:1;" onclick="sendPaymentReceiptWhatsApp(${doc.id}, ${p.id})">WhatsApp Resit</button>
      <button type="button" class="btn btn-primary" style="flex:1;" onclick="printPaymentReceipt(${doc.id}, ${p.id})">Cetak / Simpan PDF</button>
    </div>
  `;
  $("docPreviewModal").classList.remove("hidden");
  if (p.has_proof) {
    try {
      const { proofImage } = await apiFetch(`/api/plus/payments/${p.id}/proof`);
      const wrap = $("paymentProofInlineImgWrap");
      if (wrap) wrap.innerHTML = renderProofPreviewHtml(proofImage, `bukti-${p.receipt_no}`);
    } catch {
      const wrap = $("paymentProofInlineImgWrap");
      if (wrap) wrap.innerHTML = `<span style="font-size:0.8rem;color:var(--danger);">Gagal memuatkan fail bukti bayaran.</span>`;
    }
  }
};

window.printPaymentReceipt = function (docId, paymentId) {
  const doc = plusDocsCache.find((d) => d.id === docId);
  const p = doc?.payments?.find((x) => x.id === paymentId);
  if (!doc || !p) return;
  const tot = Number(doc.total_amount || 0);
  const paid = Number(doc.deposit_amount || 0);
  const bal = Math.max(0, tot - paid);
  const receiptDoc = {
    ...doc,
    doc_type: "receipt",
    doc_no: p.receipt_no,
    doc_date: p.payment_date,
    status: "paid",
    items: [
      {
        name: `Bayaran untuk ${doc.doc_no} (${p.payment_method})${p.notes ? ` — ${p.notes}` : ""}`,
        qty: 1,
        price: Number(p.amount)
      }
    ],
    total_amount: Number(p.amount),
    deposit_amount: 0,
    notes: `Jumlah Invois: ${formatRM(tot)} | Jumlah Telah Dibayar: ${formatRM(paid)} | Baki Semasa: ${formatRM(bal)}`
  };
  const win = window.open("", "_blank");
  if (!win) return showToast("Sila benarkan pop-up pelayar untuk mencetak resit.");
  win.document.open();
  win.document.write(buildPlusDocA4Html(receiptDoc));
  win.document.close();
};

window.sendPaymentReceiptWhatsApp = function (docId, paymentId) {
  const doc = plusDocsCache.find((d) => d.id === docId);
  const p = doc?.payments?.find((x) => x.id === paymentId);
  if (!doc || !p) return;
  const shopName = (currentUser?.shopName || "KiraKedai").toUpperCase();
  const tot = Number(doc.total_amount || 0);
  const paid = Number(doc.deposit_amount || 0);
  const bal = Math.max(0, tot - paid);
  const receiptLink = p.share_token ? `${window.location.origin}/receipt/${p.share_token}` : "";
  const lines = [
    `*RESIT BAYARAN — ${shopName}*`,
    `-------------------------`,
    `*No. Resit:* ${p.receipt_no}`,
    `*Rujukan Invois:* ${doc.doc_no}`,
    `*Pelanggan:* ${doc.customer_name}`,
    `*Tarikh Bayar:* ${p.payment_date}`,
    `*Kaedah:* ${p.payment_method}`,
    `*Jumlah Diterima:* ${formatRM(p.amount)}`,
    p.notes ? `*Nota:* ${p.notes}` : null,
    `-------------------------`,
    `• *Jumlah Invois:* ${formatRM(tot)}`,
    `• *Jumlah Telah Dibayar:* ${formatRM(paid)}`,
    `• *Baki Semasa:* ${formatRM(bal)}`,
    `-------------------------`,
    receiptLink ? `*Lihat / Muat Turun Resit PDF:* ${receiptLink}` : null,
    `Terima kasih kerana berurusan dengan *${shopName}*.`
  ].filter(Boolean);
  let waPhone = String(doc.customer_phone || "").trim();
  waPhone = waPhone.startsWith("+") ? waPhone.replace(/\D/g, "") : waPhone.replace(/\D/g, "").replace(/^0/, "60");
  const encoded = encodeURIComponent(lines.join("\n"));
  window.open(waPhone ? `https://wa.me/${waPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`, "_blank");
};

// --- LOG AKTIVITI & AUDIT REKOD (OWNER LEVEL 2 & LEVEL 3 SAHAJA) ---
let auditLogsCache = [];

const AUDIT_ACTION_META = {
  LOGIN: { label: "Log Masuk", tone: "info" },
  LOGOUT: { label: "Log Keluar", tone: "muted" },
  REGISTER_SHOP: { label: "Daftar Akaun Kedai", tone: "info" },
  CREATE_STAFF: { label: "Cipta Akaun Staff", tone: "info" },
  UPDATE_SHOP_SETTINGS: { label: "Ubah Tetapan Kedai", tone: "warn" },
  CREATE_SALE: { label: "Rekod Jualan POS", tone: "ok" },
  CREATE_BULK_SALES: { label: "Rekod Jualan Manual (Pukal)", tone: "ok" },
  UPDATE_SALE: { label: "Edit Rekod Jualan", tone: "warn" },
  SOFT_DELETE_SALE: { label: "Padam Rekod Jualan", tone: "danger" },
  CREATE_EXPENSE: { label: "Rekod Perbelanjaan", tone: "ok" },
  PAY_SUPPLIER_EXPENSE: { label: "Bayar Hutang Supplier", tone: "ok" },
  UPDATE_EXPENSE: { label: "Edit Perbelanjaan", tone: "warn" },
  SOFT_DELETE_EXPENSE: { label: "Padam Perbelanjaan", tone: "danger" },
  CREATE_SPARE_PART_ORDER: { label: "Tambah Spare Part (Order)", tone: "ok" },
  MARK_SPARE_PART_ORDERED: { label: "Tandakan Part Dah Di-Order", tone: "info" },
  MARK_SPARE_PART_RECEIVED: { label: "Tandakan Part Dah Sampai", tone: "ok" },
  UPDATE_SPARE_PART_ORDER: { label: "Edit Rekod Spare Part", tone: "warn" },
  SOFT_DELETE_SPARE_PART_ORDER: { label: "Padam Rekod Spare Part", tone: "danger" },
  REQUEST_UPGRADE: { label: "Mohon Naik Taraf Pelan", tone: "info" },
  BULK_STOCK_IN: { label: "Stok Masuk Pukal (AI)", tone: "ok" },
  BULK_IN_INVENTORY: { label: "Stok Masuk Pukal", tone: "ok" },
  CREATE_INVENTORY: { label: "Tambah Item Stok", tone: "ok" },
  UPDATE_INVENTORY: { label: "Edit Item Stok", tone: "warn" },
  SOFT_DELETE_INVENTORY: { label: "Padam Item Stok", tone: "danger" },
  CREATE_JOBSHEET: { label: "Cipta Jobsheet", tone: "ok" },
  UPDATE_JOBSHEET: { label: "Edit Jobsheet", tone: "warn" },
  SOFT_DELETE_JOBSHEET: { label: "Padam Jobsheet", tone: "danger" },
  CREATE_DOCUMENT: { label: "Cipta Dokumen", tone: "ok" },
  CONVERT_QUOTATION_TO_INVOICE: { label: "Tukar Quotation ke Invois", tone: "ok" },
  CREATE_DOCUMENT_PAYMENT: { label: "Rekod Bayaran Dokumen", tone: "ok" },
  UPDATE_DOCUMENT: { label: "Edit Dokumen", tone: "warn" },
  SOFT_DELETE_DOCUMENT: { label: "Padam Dokumen", tone: "danger" },
  SOFT_DELETE_DOCUMENT_PAYMENT: { label: "Padam Bayaran Dokumen", tone: "danger" }
};

function formatAuditDateTimeMY(isoStr) {
  if (!isoStr) return { date: "-", time: "-", full: "-" };
  try {
    const dt = new Date(isoStr);
    const date = new Intl.DateTimeFormat("ms-MY", {
      timeZone: "Asia/Kuala_Lumpur",
      day: "2-digit",
      month: "short",
      year: "numeric"
    }).format(dt);
    const time = new Intl.DateTimeFormat("ms-MY", {
      timeZone: "Asia/Kuala_Lumpur",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    }).format(dt);
    return { date, time, full: `${date}, ${time}` };
  } catch {
    return { date: String(isoStr), time: "", full: String(isoStr) };
  }
}

function summarizeAuditDetailsText(log) {
  const d = log.details || {};
  const parts = [];
  if (Array.isArray(d.changes) && d.changes.length) {
    parts.push("Perubahan: " + d.changes.map((c) => `${c.field} (${c.from} -> ${c.to})`).join("; "));
  }
  if (d.part_name) parts.push(`Spare Part: ${d.part_name}${d.qty ? ` x${d.qty}` : ""}`);
  if (d.amount !== undefined && d.amount !== null && d.amount !== "") {
    parts.push(`Jumlah: RM ${Number(d.amount).toFixed(2)}`);
  }
  if (d.totalAmount !== undefined) {
    parts.push(`Jumlah Pukal: RM ${Number(d.totalAmount).toFixed(2)} (${d.count || 0} saluran)`);
  }
  if (d.customer_name) parts.push(`Pelanggan: ${d.customer_name}`);
  if (d.merchant || d.supplier_name) parts.push(`Supplier/Kedai: ${d.merchant || d.supplier_name}`);
  if (d.category) parts.push(`Kategori: ${d.category === "ambilan_peribadi" ? "Ambilan Peribadi" : "Belian Kedai"}`);
  if (d.payment_method) parts.push(`Kaedah: ${d.payment_method}`);
  if (d.tracking_no) parts.push(`Tracking: ${d.tracking_no}`);
  if (d.staffName || d.staffEmail) parts.push(`Staff: ${d.staffName || ""} (${d.staffEmail || ""})`);
  if (d.doc_no) parts.push(`Dokumen: ${d.doc_no}`);
  if (d.job_no) parts.push(`Jobsheet: ${d.job_no}`);
  if (d.notes) parts.push(`Nota: ${d.notes}`);
  return parts.join(" | ") || "-";
}

function renderAuditDetailsHtml(log) {
  const d = log.details || {};
  const blocks = [];

  if (Array.isArray(d.changes) && d.changes.length) {
    const rows = d.changes
      .map(
        (c) =>
          `<div class="audit-diff-row"><span class="audit-diff-field">${escapeHtml(c.field)}:</span> <span class="audit-diff-from">${escapeHtml(c.from)}</span> <span class="audit-diff-arrow">→</span> <span class="audit-diff-to">${escapeHtml(c.to)}</span></div>`
      )
      .join("");
    blocks.push(`<div class="audit-diff-box">${rows}</div>`);
  }

  const metaBits = [];
  if (d.part_name) {
    metaBits.push(`Part: <strong>${escapeHtml(d.part_name)}${d.qty ? ` x${Number(d.qty)}` : ""}</strong>`);
  }
  if (d.amount !== undefined && d.amount !== null && d.amount !== "") {
    metaBits.push(`<strong>RM ${Number(d.amount).toFixed(2)}</strong>`);
  }
  if (d.totalAmount !== undefined) {
    metaBits.push(`<strong>RM ${Number(d.totalAmount).toFixed(2)}</strong> (${Number(d.count || 0)} saluran)`);
  }
  if (d.customer_name) metaBits.push(`Pelanggan: ${escapeHtml(d.customer_name)}`);
  if (d.merchant || d.supplier_name) metaBits.push(`Supplier: ${escapeHtml(d.merchant || d.supplier_name)}`);
  if (d.category) {
    metaBits.push(`Kategori: ${d.category === "ambilan_peribadi" ? "Ambilan Peribadi" : "Belian Kedai"}`);
  }
  if (d.payment_method) metaBits.push(`Sumber/Kaedah: ${escapeHtml(d.payment_method)}`);
  if (d.tracking_no) metaBits.push(`Tracking: ${escapeHtml(d.tracking_no)}`);
  if (d.staffName || d.staffEmail) {
    metaBits.push(`Akaun Staff: ${escapeHtml(d.staffName || "")} (${escapeHtml(d.staffEmail || "")})`);
  }
  if (d.doc_no) metaBits.push(`No. Dok: ${escapeHtml(d.doc_no)}`);
  if (d.job_no) metaBits.push(`Jobsheet: ${escapeHtml(d.job_no)}`);
  if (d.invoice_no) metaBits.push(`Invois: #${escapeHtml(d.invoice_no)}`);
  if (d.notes) metaBits.push(`Nota: ${escapeHtml(d.notes)}`);
  if (Array.isArray(d.channels) && d.channels.length) {
    metaBits.push(
      d.channels.map((c) => `${escapeHtml(c.paymentMethod)}: RM ${Number(c.amount || 0).toFixed(2)}`).join(", ")
    );
  }

  if (metaBits.length) {
    blocks.push(`<div class="audit-item-details">${metaBits.join(" &bull; ")}</div>`);
  }
  return blocks.join("");
}

async function loadShopStaffList() {
  const wrap = $("staffListWrap");
  if (!wrap || !isOwnerProOrPlus()) return;
  try {
    const { users } = await apiFetch("/api/auth/staff");
    const staffOnly = (users || []).filter((u) => u.role !== "owner");
    if (!staffOnly.length) {
      wrap.innerHTML = `<p style="color:var(--muted);margin:4px 0 0;">Belum ada akaun staff dicipta.</p>`;
      return;
    }
    wrap.innerHTML = `
      <div style="font-weight:600;margin-bottom:4px;color:var(--muted);">Senarai Akaun Staff Aktif (${staffOnly.length}):</div>
      ${staffOnly
        .map(
          (u) =>
            `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;border-bottom:1px solid var(--border);">
              <span><strong>${escapeHtml(u.name)}</strong> <small style="color:var(--muted);">(${escapeHtml(u.email)})</small></span>
              <span class="tag tag-kedai">STAFF</span>
            </div>`
        )
        .join("")}
    `;
  } catch {
    wrap.innerHTML = "";
  }
}

async function openAuditLogModal() {
  if (!isOwnerProOrPlus()) {
    showToast("Fungsi Log Aktiviti hanya tersedia untuk akaun Owner Level 2 (SME) & Level 3 (Plus+).");
    return;
  }
  $("auditLogModal")?.classList.remove("hidden");
  await loadAuditLogs();
}

async function loadAuditLogs() {
  const listEl = $("auditLogList");
  if (!listEl || !isOwnerProOrPlus()) return;
  listEl.innerHTML = `<p class="empty-msg">Memuatkan log aktiviti...</p>`;

  const roleSelectVal = $("auditFilterRole")?.value || "all";
  const category = $("auditFilterCategory")?.value || "all";
  const dateFrom = $("auditDateFrom")?.value || "";
  const dateTo = $("auditDateTo")?.value || "";
  const q = ($("auditSearchInput")?.value || "").trim();

  const qs = new URLSearchParams();
  if (roleSelectVal.startsWith("user:")) {
    qs.set("userId", roleSelectVal.slice(5));
  } else if (roleSelectVal === "staff" || roleSelectVal === "owner") {
    qs.set("role", roleSelectVal);
  }
  if (category && category !== "all") qs.set("category", category);
  if (dateFrom) qs.set("dateFrom", dateFrom);
  if (dateTo) qs.set("dateTo", dateTo);
  if (q) qs.set("q", q);
  qs.set("limit", "300");

  try {
    const data = await apiFetch(`/api/audit-log?${qs.toString()}`);
    const logs = Array.isArray(data.logs) ? data.logs : [];
    const summary = data.summary || { total: logs.length, staffActions: 0, staffEdits: 0 };
    auditLogsCache = logs;

    if ($("auditStatTotal")) $("auditStatTotal").textContent = String(summary.total || 0);
    if ($("auditStatStaff")) $("auditStatStaff").textContent = String(summary.staffActions || 0);
    if ($("auditStatAlerts")) $("auditStatAlerts").textContent = String(summary.staffEdits || 0);

    // Populate individual user options while keeping current selection
    const roleSel = $("auditFilterRole");
    if (roleSel && Array.isArray(data.users)) {
      const prevVal = roleSel.value;
      const baseOpts = [
        `<option value="all">Semua Pengguna</option>`,
        `<option value="staff">Staff Sahaja</option>`,
        `<option value="owner">Owner Sahaja</option>`
      ];
      const userOpts = data.users.map(
        (u) =>
          `<option value="user:${u.id}">${escapeHtml(u.name)} (${u.role === "owner" ? "Owner" : "Staff"})</option>`
      );
      roleSel.innerHTML = [...baseOpts, ...userOpts].join("");
      if (Array.from(roleSel.options).some((o) => o.value === prevVal)) {
        roleSel.value = prevVal;
      }
    }

    if (!logs.length) {
      listEl.innerHTML = `<p class="empty-msg">Tiada rekod aktiviti ditemui untuk penapis yang dipilih.</p>`;
      return;
    }

    listEl.innerHTML = logs
      .map((l) => {
        const meta = AUDIT_ACTION_META[l.action] || { label: l.action, tone: "info" };
        const ts = formatAuditDateTimeMY(l.created_at);
        const isStaffActor = l.user_role !== "owner";
        const isSuspicious = isStaffActor && /^(UPDATE_|SOFT_DELETE_|DELETE_)/.test(String(l.action || ""));
        const recIdTag = l.entity_id ? `<span class="audit-id-chip">#${l.entity_id}</span>` : "";
        return `
          <div class="audit-item audit-tone-${meta.tone} ${isSuspicious ? "audit-item-flag" : ""}">
            <div class="audit-item-top">
              <div class="audit-item-title">
                <span class="audit-badge audit-badge-${meta.tone}">${escapeHtml(meta.label)}</span>
                ${recIdTag}
                ${isSuspicious ? '<span class="audit-badge audit-badge-flag">SEMAK</span>' : ""}
              </div>
              <div class="audit-item-time">
                <strong>${escapeHtml(ts.date)}</strong>
                <span>${escapeHtml(ts.time)}</span>
              </div>
            </div>
            <div class="audit-item-actor">
              <span class="audit-role-chip ${isStaffActor ? "role-staff" : "role-owner"}">${isStaffActor ? "STAFF" : "OWNER"}</span>
              <strong>${escapeHtml(l.user_name || l.user_email)}</strong>
              <span class="audit-actor-email">${escapeHtml(l.user_email)}</span>
            </div>
            ${renderAuditDetailsHtml(l)}
          </div>
        `;
      })
      .join("");
  } catch (err) {
    listEl.innerHTML = `<p class="empty-msg">${escapeHtml(err.message || "Gagal memuatkan log aktiviti.")}</p>`;
  }
}

function exportAuditLogsCsv() {
  if (!auditLogsCache.length) {
    showToast("Tiada rekod log untuk dieksport.");
    return;
  }
  const headers = ["Tarikh & Masa (MYT)", "Nama Pengguna", "Emel", "Peranan", "Tindakan", "Kod", "ID Rekod", "Butiran / Perubahan"];
  const rows = auditLogsCache.map((l) => {
    const ts = formatAuditDateTimeMY(l.created_at);
    const meta = AUDIT_ACTION_META[l.action] || { label: l.action };
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    return [
      esc(ts.full),
      esc(l.user_name || l.user_email),
      esc(l.user_email),
      esc(String(l.user_role || "").toUpperCase()),
      esc(meta.label),
      esc(l.action),
      esc(l.entity_id || ""),
      esc(summarizeAuditDetailsText(l))
    ].join(",");
  });
  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const safeShopSlug = (currentUser?.shopName || "kirakedai").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "kirakedai";
  a.download = `audit-log-${safeShopSlug}-${todayStr()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Fail CSV Log Aktiviti berjaya dimuat turun!");
}

// --- TAB KHAS: BAYARAN PENDING SUPPLIER (HUTANG) & PENGURUSAN SPARE PART (NAK ORDER / DAH ORDER) ---
let sparePartOrdersCache = [];
let supplierActiveSection = "all";
let draftSupplierPayProof = null;

async function loadSparePartOrders() {
  const plan = getCurrentPlan();
  if (!currentUser || plan !== "plus") {
    sparePartOrdersCache = [];
    renderSupplierHub();
    return;
  }
  try {
    const { orders } = await apiFetch("/api/spare-parts");
    sparePartOrdersCache = Array.isArray(orders) ? orders : [];
  } catch (err) {
    console.warn("Gagal memuatkan senarai spare part:", err);
  }
  renderSupplierHub();
}

function formatRelativeDaysLabel(ymdStr) {
  if (!ymdStr || !/^\d{4}-\d{2}-\d{2}$/.test(ymdStr)) return "";
  const [y, m, d] = ymdStr.split("-").map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((todayMidnight - target) / 86400000);
  if (diffDays === 0) return "Hari ini";
  if (diffDays === 1) return "Semalam";
  if (diffDays > 1) return `${diffDays} hari lepas`;
  if (diffDays === -1) return "Esok";
  return `Dalam ${Math.abs(diffDays)} hari`;
}

function populateActiveJobsheetHints() {
  const dl = $("activeJobsheetHints");
  if (!dl) return;
  if (typeof plusJobsheetsCache === "undefined" || !Array.isArray(plusJobsheetsCache)) {
    dl.innerHTML = "";
    return;
  }
  const activeJs = plusJobsheetsCache
    .filter((j) => !["diambil", "case_closed", "cancel_repair", "disposed"].includes(j.status))
    .slice(0, 40);
  dl.innerHTML = activeJs
    .map((j) => {
      const val = `${j.job_no} • ${j.customer_name}${j.device_model ? ` (${j.device_model})` : ""}`;
      return `<option value="${escapeHtml(val)}"></option>`;
    })
    .join("");
}

window.openSupplierHub = function (section = "all", navHint = "") {
  const plan = getCurrentPlan();
  if (!currentUser) {
    showToast("Sila log masuk akaun kedai dahulu.");
    $("authModal")?.classList.remove("hidden");
    return;
  }
  if (plan !== "plus") {
    openUpgradeModal();
    return;
  }
  supplierActiveSection = ["all", "pending_pay", "to_order", "ordered"].includes(section) ? section : "all";
  switchView("supplier", navHint);
  setSupplierSectionFilter(supplierActiveSection);
};

window.jumpBackToPlusSubtab = function (tabKey = "jobsheet") {
  switchView("plus");
  document.querySelectorAll(".plus-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.plustab === tabKey);
  });
  document.querySelectorAll(".plus-subtab").forEach((p) => p.classList.add("hidden"));
  $(`plus-tab-${tabKey}`)?.classList.remove("hidden");
};

window.setSupplierSectionFilter = function (sec = "all", allowToggle = false) {
  if (allowToggle && sec !== "all" && supplierActiveSection === sec) {
    supplierActiveSection = "all";
  } else {
    supplierActiveSection = ["all", "pending_pay", "to_order", "ordered"].includes(sec) ? sec : "all";
  }
  const s = supplierActiveSection;
  document.querySelectorAll(".sup-sec-btn").forEach((btn) => {
    const active = btn.dataset.sec === s;
    btn.classList.toggle("active", active);
    btn.classList.toggle("btn-primary", active);
    btn.classList.toggle("btn-secondary", !active);
  });
  document.querySelectorAll(".supplier-kpi-tile").forEach((tile) => {
    tile.classList.toggle("active", tile.dataset.supfilter === s);
  });
  $("supCardPendingPay")?.classList.toggle("hidden", s !== "all" && s !== "pending_pay");
  $("supCardToOrder")?.classList.toggle("hidden", s !== "all" && s !== "to_order");
  $("supCardOrdered")?.classList.toggle("hidden", s !== "all" && s !== "ordered");
};

function updateSupplierBadges(count) {
  ["plusSupplierBadge", "supHubBadge", "recordsSupplierBadge"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.textContent = String(count);
    el.classList.toggle("hidden", count <= 0);
  });
}

function renderSupplierHub() {
  const unpaidList = transactions.filter(isUnpaidSupplierTx);
  const settledList = transactions.filter(
    (t) => t.type === "belian_kedai" && !isUnpaidSupplierTx(t) && Boolean(t.paidVia)
  );
  const unpaidTotal = unpaidList.reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const toOrderList = sparePartOrdersCache.filter((o) => o.status === "to_order");
  const orderedList = sparePartOrdersCache.filter((o) => o.status === "ordered");
  const receivedList = sparePartOrdersCache.filter((o) => o.status === "received");
  const toOrderEst = toOrderList.reduce((sum, o) => sum + Number(o.estimated_cost || 0), 0);

  // Kemas kini ringkasan pantas di Dashboard & lencana tab
  if ($("dashSupDebtVal")) $("dashSupDebtVal").textContent = `${formatRM(unpaidTotal)} (${unpaidList.length})`;
  if ($("dashSupToOrderVal")) $("dashSupToOrderVal").textContent = `${toOrderList.length} item`;
  if ($("dashSupOrderedVal")) $("dashSupOrderedVal").textContent = `${orderedList.length} item`;
  updateSupplierBadges(unpaidList.length + toOrderList.length + orderedList.length);

  // Kemas kini 3 kad KPI di atas Tab Supplier & Order
  if ($("supKpiDebtAmt")) $("supKpiDebtAmt").textContent = formatRM(unpaidTotal);
  if ($("supKpiDebtCount")) $("supKpiDebtCount").textContent = `${unpaidList.length} resit belum bayar`;
  if ($("supKpiToOrderCount")) $("supKpiToOrderCount").textContent = `${toOrderList.length} item`;
  if ($("supKpiToOrderEst")) {
    $("supKpiToOrderEst").textContent = toOrderEst > 0 ? `Anggaran ${formatRM(toOrderEst)}` : "Menunggu di-order";
  }
  if ($("supKpiOrderedCount")) $("supKpiOrderedCount").textContent = `${orderedList.length} item`;
  if ($("supKpiOrderedSub")) {
    $("supKpiOrderedSub").textContent = receivedList.length
      ? `${orderedList.length} dalam perjalanan • ${receivedList.length} sampai`
      : "Dalam perjalanan";
  }

  populateActiveJobsheetHints();

  // 1. Senarai Bayaran Pending Supplier
  const payListEl = $("pendingSupplierPayList");
  if (payListEl) {
    const payFilter = $("filterSupplierPayState")?.value || "unpaid";
    const targetPayRows = payFilter === "settled" ? settledList : unpaidList;
    if (!targetPayRows.length) {
      payListEl.innerHTML = `<p class="empty-msg">${
        payFilter === "settled"
          ? "Belum ada sejarah hutang supplier yang diselesaikan."
          : "Tiada resit hutang supplier yang belum dibayar."
      }</p>`;
    } else {
      payListEl.innerHTML = targetPayRows
        .map((tx) => {
          const isUnpaid = isUnpaidSupplierTx(tx);
          const relAge = formatRelativeDaysLabel(tx.date);
          const hasDoc = Boolean(tx.hasReceipt || tx.imageData || tx.hasPaidProof);
          const subShort = tx.subCategory && SUBCAT_LABELS[tx.subCategory] ? SUBCAT_LABELS[tx.subCategory].short : "Belian Kedai";
          return `
            <div class="tx-item ${isUnpaid ? "tx-item-unpaid" : ""}">
              <div class="tx-left">
                <div class="tx-title">
                  ${escapeHtml(tx.merchant || "Supplier")}
                  ${tx.invoiceNo ? `<small style="color:var(--muted);font-weight:500;">#${escapeHtml(tx.invoiceNo)}</small>` : ""}
                </div>
                <div class="tx-meta">
                  Tarikh Resit: <strong>${escapeHtml(tx.date)}</strong>${relAge ? ` (${escapeHtml(relAge)})` : ""}
                  ${tx.notes ? ` • ${escapeHtml(tx.notes)}` : ""}
                </div>
                ${
                  !isUnpaid && tx.paidVia
                    ? `<div class="tx-meta" style="color:var(--accent);font-weight:600;">Selesai dibayar pada ${escapeHtml(tx.paidDate || "-")} melalui ${escapeHtml(tx.paidVia)}${tx.paidNotes ? ` (${escapeHtml(tx.paidNotes)})` : ""}</div>`
                    : ""
                }
                <div>
                  <span class="tag ${isUnpaid ? "tag-hutang-pending" : "tag-hutang-settled"}">${isUnpaid ? "Belum Bayar • Hutang Supplier" : "Selesai Dibayar"}</span>
                  <span class="tag tag-belian_kedai">${escapeHtml(subShort)}</span>
                  ${tx.hasReceipt ? '<span class="tag" style="background:rgba(59,130,246,.15);color:#93c5fd;">Ada Invois/Resit</span>' : ""}
                  ${tx.hasPaidProof ? '<span class="tag" style="background:rgba(16,185,129,.15);color:#34d399;">Ada Slip Bayar</span>' : ""}
                </div>
              </div>
              <div class="tx-right">
                <span class="tx-amount amt-belian_kedai">${formatRM(tx.amount)}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                  ${isUnpaid && tx.dbId ? `<button type="button" class="btn btn-primary btn-sm" onclick="openPaySupplierModal(${tx.dbId})">Bayar Sekarang</button>` : ""}
                  ${hasDoc ? `<button type="button" class="btn btn-secondary btn-sm" onclick="viewReceipt('${tx.id}')">Lihat Resit</button>` : ""}
                  ${tx.dbId ? `<button type="button" class="btn btn-secondary btn-sm" onclick="openEditExpense('${tx.id}')">Edit</button>` : ""}
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }

  // 2. Senarai Barang Spare Part Nak Di-Order
  const toOrderEl = $("sparePartsToOrderList");
  if (toOrderEl) {
    const isOwner = currentUser?.role === "owner";
    if (!toOrderList.length) {
      toOrderEl.innerHTML = `<p class="empty-msg">Tiada spare part dalam senarai menunggu order.</p>`;
    } else {
      toOrderEl.innerHTML = toOrderList
        .map((o) => {
          const costNum = Number(o.estimated_cost || 0);
          const createdDate = o.created_at ? String(o.created_at).slice(0, 10) : "";
          const custLabel = o.customer_ref || o.jobsheet_no || "";
          return `
            <div class="tx-item sp-order-item ${o.urgency === "urgent" ? "sp-order-urgent" : ""}">
              <div class="tx-left">
                <div class="tx-title">
                  ${escapeHtml(o.part_name)}
                  <span class="sp-qty-badge">x${Number(o.qty || 1)}</span>
                </div>
                <div class="tx-meta">
                  ${o.supplier_name ? `Supplier: <strong>${escapeHtml(o.supplier_name)}</strong> • ` : ""}
                  Ditambah: ${escapeHtml(createdDate)}
                  ${o.notes ? ` • ${escapeHtml(o.notes)}` : ""}
                </div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;">
                  <span class="tag tag-sp-toorder">NAK DI-ORDER</span>
                  ${o.urgency === "urgent" ? '<span class="tag tag-sp-urgent">SEGERA (URGENT)</span>' : ""}
                  ${custLabel ? `<span class="tag tag-sp-customer">${escapeHtml(custLabel)}</span>` : ""}
                </div>
              </div>
              <div class="tx-right">
                <span class="tx-amount" style="color:var(--text);">${costNum > 0 ? formatRM(costNum) : "<small style='color:var(--muted);font-weight:500;'>Kos belum diisi</small>"}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                  <button type="button" class="btn btn-primary btn-sm" onclick="openMarkOrderedModal(${o.id})">Tandakan Dah Order</button>
                  <button type="button" class="btn btn-secondary btn-sm" onclick="openEditSparePartModal(${o.id})">Edit</button>
                  ${isOwner ? `<button type="button" class="btn btn-secondary btn-sm" onclick="deleteSparePartOrder(${o.id})">Padam</button>` : ""}
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }

  // 3. Paparan Barang Spare Part Dah Di-Order (Dalam Perjalanan & Sudah Sampai)
  const orderedEl = $("sparePartsOrderedList");
  if (orderedEl) {
    const isOwner = currentUser?.role === "owner";
    const stateFilter = $("filterOrderedPartsState")?.value || "ordered";
    const q = ($("searchOrderedParts")?.value || "").trim().toLowerCase();
    const rows = sparePartOrdersCache.filter((o) => {
      if (stateFilter === "ordered" && o.status !== "ordered") return false;
      if (stateFilter === "received" && o.status !== "received") return false;
      if (stateFilter === "all_ordered" && o.status !== "ordered" && o.status !== "received") return false;
      if (q) {
        const hay = `${o.part_name || ""} ${o.supplier_name || ""} ${o.tracking_no || ""} ${o.order_ref || ""} ${o.customer_ref || ""} ${o.jobsheet_no || ""} ${o.notes || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!rows.length) {
      orderedEl.innerHTML = `<p class="empty-msg">${
        stateFilter === "received"
          ? "Tiada rekod spare part yang sudah ditandakan sampai kedai."
          : "Tiada spare part dalam senarai dah di-order buat masa ini."
      }</p>`;
    } else {
      orderedEl.innerHTML = rows
        .map((o) => {
          const isReceived = o.status === "received";
          const costNum = Number(o.estimated_cost || 0);
          const custLabel = o.customer_ref || o.jobsheet_no || "";
          const trackVal = o.tracking_no || o.order_ref || "";
          const relOrdered = o.ordered_date ? formatRelativeDaysLabel(o.ordered_date) : "";
          const receivedDate = o.received_at ? String(o.received_at).slice(0, 10) : "";
          return `
            <div class="tx-item sp-order-item ${isReceived ? "sp-order-received" : "sp-order-transit"}">
              <div class="tx-left">
                <div class="tx-title">
                  ${escapeHtml(o.part_name)}
                  <span class="sp-qty-badge">x${Number(o.qty || 1)}</span>
                </div>
                <div class="tx-meta">
                  Supplier: <strong>${escapeHtml(o.supplier_name || "Tidak dinyatakan")}</strong>
                  • Tarikh Order: <strong>${escapeHtml(o.ordered_date || "-")}</strong>${relOrdered ? ` (${escapeHtml(relOrdered)})` : ""}
                  ${o.expected_date && !isReceived ? ` • Jangka Sampai: <strong>${escapeHtml(o.expected_date)}</strong>` : ""}
                  ${isReceived && receivedDate ? ` • Sampai Kedai: <strong>${escapeHtml(receivedDate)}</strong>` : ""}
                </div>
                ${
                  trackVal
                    ? `<div class="sp-tracking-line">
                         <span>No. Order / Tracking: <code>${escapeHtml(trackVal)}</code></span>
                         <button type="button" class="link-btn" style="font-size:0.74rem;" onclick="copyTrackingNo('${escapeHtml(trackVal).replace(/'/g, "\\'")}')">Salin</button>
                       </div>`
                    : ""
                }
                ${o.notes ? `<div class="tx-meta">Nota: ${escapeHtml(o.notes)}</div>` : ""}
                <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;">
                  <span class="tag ${isReceived ? "tag-sp-received" : "tag-sp-ordered"}">${isReceived ? "SUDAH SAMPAI KEDAI" : "DAH DI-ORDER • DALAM PERJALANAN"}</span>
                  ${o.urgency === "urgent" && !isReceived ? '<span class="tag tag-sp-urgent">URGENT</span>' : ""}
                  ${custLabel ? `<span class="tag tag-sp-customer">${escapeHtml(custLabel)}</span>` : ""}
                </div>
              </div>
              <div class="tx-right">
                <span class="tx-amount" style="color:var(--text);">${costNum > 0 ? formatRM(costNum) : "<small style='color:var(--muted);font-weight:500;'>-</small>"}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                  ${!isReceived ? `<button type="button" class="btn btn-accent btn-sm" onclick="markSparePartReceived(${o.id})">Dah Sampai</button>` : ""}
                  <button type="button" class="btn btn-secondary btn-sm" onclick="recordReceiptFromSparePart(${o.id})" title="Buka borang resit / hutang supplier dengan maklumat part ini">Rekod Resit</button>
                  <button type="button" class="btn btn-secondary btn-sm" onclick="openEditSparePartModal(${o.id})">Edit</button>
                  ${isOwner ? `<button type="button" class="btn btn-secondary btn-sm" onclick="deleteSparePartOrder(${o.id})">Padam</button>` : ""}
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }
}

window.openPaySupplierModal = function (expenseId) {
  if (getCurrentPlan() !== "plus") {
    openUpgradeModal();
    return;
  }
  const tx = transactions.find((t) => t.dbId === Number(expenseId) && t.type === "belian_kedai");
  if (!tx) return;
  draftSupplierPayProof = null;
  $("paySupExpenseId").value = String(tx.dbId);
  $("paySupVia").value = "Akaun Bank Syarikat";
  $("paySupDate").value = todayStr();
  $("paySupNotes").value = "";
  if ($("paySupProofInput")) $("paySupProofInput").value = "";
  if ($("paySupProofPreview")) {
    $("paySupProofPreview").textContent = "";
    $("paySupProofPreview").classList.add("hidden");
  }
  $("paySupplierSummaryBox").innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
      <div>
        <strong style="font-size:0.96rem;display:block;">${escapeHtml(tx.merchant || "Supplier")}</strong>
        <small style="color:var(--muted);">
          ${tx.invoiceNo ? `No. Invois: <strong>#${escapeHtml(tx.invoiceNo)}</strong> • ` : ""}Tarikh Resit: ${escapeHtml(tx.date)}
        </small>
        ${tx.notes ? `<small style="display:block;color:var(--muted);margin-top:2px;">Item: ${escapeHtml(tx.notes)}</small>` : ""}
      </div>
      <div style="text-align:right;">
        <span style="font-size:0.7rem;color:var(--muted);display:block;">JUMLAH HUTANG</span>
        <strong style="font-size:1.18rem;color:#f59e0b;">${formatRM(tx.amount)}</strong>
      </div>
    </div>
  `;
  $("paySupplierModal")?.classList.remove("hidden");
};

window.openMarkOrderedModal = function (orderId) {
  const o = sparePartOrdersCache.find((x) => x.id === Number(orderId));
  if (!o) return;
  populateActiveJobsheetHints();
  $("spModalTitle").textContent = "Tandakan Spare Part Dah Di-Order";
  $("btnSubmitSpModal").textContent = "Sahkan Sudah Di-Order";
  $("spEditId").value = String(o.id);
  $("spEditPartName").value = o.part_name || "";
  $("spEditQty").value = Number(o.qty || 1);
  $("spEditUrgency").value = o.urgency || "normal";
  $("spEditSupplier").value = o.supplier_name || "";
  $("spEditCost").value = Number(o.estimated_cost || 0) > 0 ? Number(o.estimated_cost).toFixed(2) : "";
  $("spEditStatus").value = "ordered";
  $("spEditOrderedDate").value = o.ordered_date || todayStr();
  $("spEditTracking").value = o.tracking_no || o.order_ref || "";
  $("spEditExpected").value = o.expected_date || "";
  $("spEditCustomer").value = o.customer_ref || o.jobsheet_no || "";
  $("spEditNotes").value = o.notes || "";
  $("sparePartActionModal")?.classList.remove("hidden");
  setTimeout(() => {
    if (!$("spEditSupplier").value) $("spEditSupplier").focus();
    else $("spEditTracking").focus();
  }, 50);
};

window.openEditSparePartModal = function (orderId) {
  const o = sparePartOrdersCache.find((x) => x.id === Number(orderId));
  if (!o) return;
  populateActiveJobsheetHints();
  $("spModalTitle").textContent = "Edit Rekod Spare Part";
  $("btnSubmitSpModal").textContent = "Simpan Perubahan";
  $("spEditId").value = String(o.id);
  $("spEditPartName").value = o.part_name || "";
  $("spEditQty").value = Number(o.qty || 1);
  $("spEditUrgency").value = o.urgency || "normal";
  $("spEditSupplier").value = o.supplier_name || "";
  $("spEditCost").value = Number(o.estimated_cost || 0) > 0 ? Number(o.estimated_cost).toFixed(2) : "";
  $("spEditStatus").value = o.status || "to_order";
  $("spEditOrderedDate").value = o.ordered_date || (o.status !== "to_order" ? todayStr() : "");
  $("spEditTracking").value = o.tracking_no || o.order_ref || "";
  $("spEditExpected").value = o.expected_date || "";
  $("spEditCustomer").value = o.customer_ref || o.jobsheet_no || "";
  $("spEditNotes").value = o.notes || "";
  $("sparePartActionModal")?.classList.remove("hidden");
};

window.markSparePartReceived = async function (orderId) {
  const o = sparePartOrdersCache.find((x) => x.id === Number(orderId));
  if (!o) return;
  try {
    await apiFetch(`/api/spare-parts/${o.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "received" })
    });
    await loadSparePartOrders();
    showToast(`"${o.part_name}" ditandakan sudah sampai kedai!`);
  } catch (err) {
    showToast(err.message);
  }
};

window.recordReceiptFromSparePart = function (orderId) {
  const o = sparePartOrdersCache.find((x) => x.id === Number(orderId));
  if (!o) return;
  switchView("receipt");
  openManualNoReceipt();
  setReceiptCategory("belian_kedai", "stok_parts");
  $("recMerchant").value = o.supplier_name || "";
  if (Number(o.estimated_cost || 0) > 0) {
    $("recAmount").value = Number(o.estimated_cost).toFixed(2);
  }
  if (o.tracking_no || o.order_ref) {
    $("recInvoiceNo").value = o.tracking_no || o.order_ref;
  }
  const custBit = o.customer_ref ? ` (${o.customer_ref})` : "";
  $("recNotes").value = `${o.part_name} x${o.qty || 1}${custBit}`;
  showToast("Maklumat spare part diisi. Pilih Sumber Duit (cth: Hutang Supplier / Bank) & simpan.");
};

window.copyTrackingNo = async function (tracking) {
  if (!tracking) return;
  try {
    await navigator.clipboard.writeText(tracking);
    showToast(`No. Tracking "${tracking}" disalin!`);
  } catch {
    showToast(tracking);
  }
};

window.deleteSparePartOrder = async function (orderId) {
  const o = sparePartOrdersCache.find((x) => x.id === Number(orderId));
  if (!o) return;
  const ok = await kkConfirm({
    title: "Padam Rekod Spare Part?",
    message: `Padam "${o.part_name} (x${o.qty || 1})" daripada senarai order spare part kedai anda?`,
    confirmText: "Ya, Padam",
    cancelText: "Batal",
    variant: "danger"
  });
  if (!ok) return;
  try {
    await apiFetch(`/api/spare-parts/${o.id}`, { method: "DELETE" });
    await loadSparePartOrders();
    showToast("Rekod spare part dipadam.");
  } catch (err) {
    showToast(err.message);
  }
};

document.addEventListener("DOMContentLoaded", () => {
  $("filterSupplierPayState")?.addEventListener("change", renderSupplierHub);
  $("filterOrderedPartsState")?.addEventListener("change", renderSupplierHub);
  $("searchOrderedParts")?.addEventListener("input", renderSupplierHub);

  $("btnQuickNewDebtReceipt")?.addEventListener("click", () => {
    switchView("receipt");
    openManualNoReceipt();
    setReceiptCategory("belian_kedai", "stok_parts");
    if ($("recPayment")) $("recPayment").value = "Hutang Supplier";
    showToast("Pilih gambar/PDF invois supplier atau isi manual dengan Sumber Duit: Hutang Supplier.");
  });

  $("btnToggleSparePartForm")?.addEventListener("click", () => {
    const f = $("sparePartForm");
    if (!f) return;
    f.classList.toggle("hidden");
    if (!f.classList.contains("hidden")) $("spPartName")?.focus();
  });

  $("spInitialStatus")?.addEventListener("change", () => {
    const isOrdered = $("spInitialStatus").value === "ordered";
    $("spInitialOrderedFields")?.classList.toggle("hidden", !isOrdered);
  });

  $("sparePartForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) {
      showToast("Sila log masuk akaun kedai dahulu.");
      $("authModal")?.classList.remove("hidden");
      return;
    }
    const partName = $("spPartName").value.trim();
    if (!partName) return showToast("Sila masukkan nama spare part.");
    const initStatus = $("spInitialStatus")?.value || "to_order";
    try {
      await apiFetch("/api/spare-parts", {
        method: "POST",
        body: JSON.stringify({
          partName,
          qty: parseInt($("spQty").value, 10) || 1,
          urgency: $("spUrgency").value || "normal",
          supplierName: $("spSupplier").value.trim(),
          estimatedCost: parseFloat($("spEstCost").value) || 0,
          customerRef: $("spCustomerRef").value.trim(),
          status: initStatus,
          trackingNo: initStatus === "ordered" ? ($("spTrackingNo")?.value.trim() || "") : "",
          orderedDate: initStatus === "ordered" ? todayStr() : null,
          expectedDate: initStatus === "ordered" ? ($("spExpectedDate")?.value || null) : null,
          notes: $("spNotes").value.trim()
        })
      });
      $("sparePartForm").reset();
      $("spQty").value = "1";
      $("spInitialOrderedFields")?.classList.add("hidden");
      await loadSparePartOrders();
      showToast(
        initStatus === "ordered"
          ? `"${partName}" disimpan terus ke Paparan Spare Part Dah Di-Order!`
          : `"${partName}" ditambah ke senarai Spare Part Nak Di-Order!`
      );
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnClosePaySupplier")?.addEventListener("click", () => $("paySupplierModal")?.classList.add("hidden"));
  $("paySupplierModal")?.querySelector(".modal-backdrop")?.addEventListener("click", () => {
    $("paySupplierModal")?.classList.add("hidden");
  });

  $("paySupProofInput")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    const prev = $("paySupProofPreview");
    if (!file) {
      draftSupplierPayProof = null;
      prev?.classList.add("hidden");
      return;
    }
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (isPdf && file.size > 4 * 1024 * 1024) {
      showToast("Fail PDF terlalu besar (maksimum 4MB).");
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      draftSupplierPayProof = isPdf ? reader.result : await compressImage(reader.result, 1500, 0.85);
      if (prev) {
        prev.textContent = `Lampiran dipilih: ${file.name}`;
        prev.classList.remove("hidden");
      }
    };
    reader.readAsDataURL(file);
  });

  $("paySupplierForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const expenseId = Number($("paySupExpenseId").value);
    if (!expenseId) return;
    try {
      await apiFetch(`/api/expenses/${expenseId}/pay`, {
        method: "POST",
        body: JSON.stringify({
          paidVia: $("paySupVia").value,
          paidDate: $("paySupDate").value || todayStr(),
          paidNotes: $("paySupNotes").value.trim(),
          proofImage: draftSupplierPayProof
        })
      });
      draftSupplierPayProof = null;
      $("paySupplierModal")?.classList.add("hidden");
      await refreshTransactions();
      showToast("Bayaran resit hutang supplier berjaya diselesaikan!");
    } catch (err) {
      showToast(err.message);
    }
  });

  $("btnCloseSpModal")?.addEventListener("click", () => $("sparePartActionModal")?.classList.add("hidden"));
  $("sparePartActionModal")?.querySelector(".modal-backdrop")?.addEventListener("click", () => {
    $("sparePartActionModal")?.classList.add("hidden");
  });

  $("sparePartActionForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = Number($("spEditId").value);
    if (!id) return;
    const nextStatus = $("spEditStatus").value;
    try {
      await apiFetch(`/api/spare-parts/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          partName: $("spEditPartName").value.trim(),
          qty: parseInt($("spEditQty").value, 10) || 1,
          urgency: $("spEditUrgency").value,
          supplierName: $("spEditSupplier").value.trim(),
          estimatedCost: parseFloat($("spEditCost").value) || 0,
          status: nextStatus,
          orderedDate: $("spEditOrderedDate").value || (nextStatus !== "to_order" ? todayStr() : null),
          trackingNo: $("spEditTracking").value.trim(),
          expectedDate: $("spEditExpected").value || null,
          customerRef: $("spEditCustomer").value.trim(),
          notes: $("spEditNotes").value.trim()
        })
      });
      $("sparePartActionModal")?.classList.add("hidden");
      await loadSparePartOrders();
      showToast(
        nextStatus === "ordered"
          ? "Spare part ditandakan Dah Di-Order!"
          : nextStatus === "received"
            ? "Spare part ditandakan Sudah Sampai Kedai!"
            : "Rekod spare part dikemas kini!"
      );
    } catch (err) {
      showToast(err.message);
    }
  });
});


