/**
 * app.js — Logik utama KedaiRepair POS & Pengurus Resit Pintar
 */
const PRESET_SERVICES = [
  { name: "Format + Install Windows & Driver", price: 60 },
  { name: "Cuci Kipas + Tukar Thermal Paste", price: 50 },
  { name: "Upah Pasang SSD / RAM", price: 35 },
  { name: "SSD 256GB + Pasang + OS", price: 165 },
  { name: "SSD 512GB + Pasang + OS", price: 235 },
  { name: "Tukar Skrin Laptop (Standard)", price: 320 },
  { name: "Tukar Keyboard Laptop", price: 150 },
  { name: "Servis Checking / Diagnosa", price: 25 }
];

let transactions = [];
let cart = [];
let cameraStream = null;
let currentReceiptImage = null;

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
  const shopName = localStorage.getItem("kr_shop_name") || "KedaiRepair POS";
  const geminiKey = localStorage.getItem("kr_gemini_key") || "";
  $("shopTitle").textContent = shopName;
  $("settingShopName").value = shopName;
  $("settingGeminiKey").value = geminiKey;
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

  const recentEl = $("recentList");
  const recent = transactions.slice(0, 6);
  recentEl.innerHTML = recent.length
    ? recent.map(renderTxRow).join("")
    : '<p class="empty-msg">Belum ada transaksi. Mula rekod jualan atau imbas resit!</p>';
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
  const hasImg = Boolean(tx.imageData);
  const subLabel = tx.type === "belian_kedai" && tx.subCategory && SUBCAT_LABELS[tx.subCategory]
    ? `<span class="tag" style="background:rgba(245,158,11,.12);color:#fcd34d;">${SUBCAT_LABELS[tx.subCategory].short}</span>`
    : "";
  return `
    <div class="tx-item" data-id="${tx.id}">
      <div class="tx-left">
        <div class="tx-title">${escapeHtml(title)}</div>
        <div class="tx-meta">${tx.date} • ${escapeHtml(tx.notes || tx.paymentMethod || "")}</div>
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
          <button class="btn btn-secondary btn-sm" onclick="removeTx('${tx.id}')" title="Padam">🗑️</button>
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

// --- POS ---
function renderPresets() {
  $("presetGrid").innerHTML = PRESET_SERVICES.map(
    (s, idx) => `
      <button type="button" class="preset-btn" onclick="addToCartPreset(${idx})">
        <strong>${escapeHtml(s.name)}</strong>
        <span>${formatRM(s.price)}</span>
      </button>
    `
  ).join("");
}

window.addToCartPreset = function (idx) {
  const item = PRESET_SERVICES[idx];
  addToCart(item.name, item.price);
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

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast("Kamera langsung tidak disokong pelayar ini. Guna 'Pilih Dari Galeri'.");
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });
    updatePermissionLabel("granted");
    const video = $("cameraVideo");
    video.srcObject = cameraStream;
    $("cameraBox").classList.remove("hidden");
  } catch (err) {
    updatePermissionLabel("denied");
    showToast("Akses kamera ditolak atau tiada kamera. Anda boleh pilih gambar dari galeri.");
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }
  $("cameraBox").classList.add("hidden");
}

function captureFromCamera() {
  const video = $("cameraVideo");
  const canvas = $("captureCanvas");
  canvas.width = video.videoWidth || 1080;
  canvas.height = video.videoHeight || 1440;
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  stopCamera();
  handleReceiptImageSelected(dataUrl);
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

  const apiKey = localStorage.getItem("kr_gemini_key") || "";
  try {
    const res = await analyzeReceiptImage(compressed, apiKey);
    applyScanResult(res);
  } catch (err) {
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

  const apiKey = localStorage.getItem("kr_gemini_key") || "";
  try {
    const buffer = await file.arrayBuffer();
    const res = await analyzeReceiptPDF(buffer, apiKey);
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
    $("scanBadge").textContent = "Isian Manual";
    showToast("Gagal membaca fail PDF. Sila isi butiran secara manual.");
  }
}

function applyScanResult(res) {
  $("scanBadge").textContent = `Siap (${res.source})`;
  $("recMerchant").value = res.merchant || "";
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
      const hay = `${tx.merchant || ""} ${tx.customer || ""} ${tx.notes || ""} ${tx.date}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  $("allRecordsList").innerHTML = filtered.length
    ? filtered.map(renderTxRow).join("")
    : '<p class="empty-msg">Tiada rekod ditemui.</p>';
}

window.viewReceipt = function (id) {
  const tx = transactions.find((t) => t.id === id);
  if (!tx) return;
  $("modalTitle").textContent = `${tx.merchant || "Resit"} (${formatRM(tx.amount)})`;
  $("modalBody").innerHTML = `
    ${tx.imageData ? `<img src="${tx.imageData}" alt="Gambar Resit" />` : ""}
    <p><strong>Kategori:</strong> ${getTypeLabel(tx.type)}</p>
    <p><strong>Tarikh:</strong> ${tx.date}</p>
    <p><strong>Sumber Duit:</strong> ${escapeHtml(tx.paymentMethod || "-")}</p>
    <p><strong>Nota:</strong> ${escapeHtml(tx.notes || "-")}</p>
  `;
  $("receiptModal").classList.remove("hidden");
};

window.removeTx = async function (id) {
  if (!confirm("Padam rekod ini?")) return;
  await deleteTransaction(id);
  transactions = await getAllTransactions();
  renderAll();
  showToast("Rekod dipadam.");
};

function exportCSV() {
  if (!transactions.length) {
    showToast("Tiada data untuk dieksport.");
    return;
  }
  const headers = ["Tarikh", "Jenis", "Kategori Niagawan", "Nama/Pembekal", "Jumlah (RM)", "Kaedah Bayaran", "Butiran", "Ada Resit Digital"];
  const rows = transactions.map((t) => [
    t.date,
    getTypeLabel(t.type),
    `"${getNiagawanCategory(t)}"`,
    `"${String(t.type === "jualan" ? t.customer || "Walk-in" : t.merchant || "").replace(/"/g, '""')}"`,
    Number(t.amount || 0).toFixed(2),
    `"${String(t.paymentMethod || "").replace(/"/g, '""')}"`,
    `"${String(t.notes || "").replace(/"/g, '""')}"`,
    t.imageData ? "Ya" : "Tidak"
  ]);
  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rekod-kedai-repair-${todayStr()}.csv`;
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

  transactions = await getAllTransactions();
  renderAll();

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
    const total = cart.reduce((sum, c) => sum + c.price * c.qty, 0);
    const notes = cart.map((c) => `${c.name} x${c.qty}`).join(", ");
    const tx = {
      id: `tx_${Date.now()}`,
      type: "jualan",
      date: todayStr(),
      customer: $("customerName").value.trim() || "Pelanggan Walk-in",
      paymentMethod: $("paymentMethod").value,
      amount: total,
      notes,
      createdAt: new Date().toISOString()
    };
    await addTransaction(tx);
    transactions = await getAllTransactions();
    cart = [];
    $("customerName").value = "";
    renderCart();
    renderAll();
    showToast(`Jualan ${formatRM(total)} berjaya direkod!`);
    switchView("dashboard");
  });

  // Receipt / Camera events
  $("btnRequestCamera").addEventListener("click", startCamera);
  $("btnCloseCamera").addEventListener("click", stopCamera);
  $("btnCapturePhoto").addEventListener("click", captureFromCamera);
  $("btnPickFile").addEventListener("click", () => $("fileReceiptInput").click());
  $("btnManualNoReceipt").addEventListener("click", openManualNoReceipt);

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
    const amount = parseFloat($("recAmount").value);
    if (isNaN(amount) || amount <= 0) {
      showToast("Sila masukkan jumlah RM yang sah.");
      return;
    }
    const cat = $("recCategory").value;
    const tx = {
      id: `tx_${Date.now()}`,
      type: cat,
      subCategory: cat === "belian_kedai" ? $("recSubCategory").value : null,
      date: $("recDate").value || todayStr(),
      merchant: $("recMerchant").value.trim(),
      amount,
      paymentMethod: $("recPayment").value,
      notes: $("recNotes").value.trim(),
      imageData: currentReceiptImage,
      createdAt: new Date().toISOString()
    };
    await addTransaction(tx);
    transactions = await getAllTransactions();
    currentReceiptImage = null;
    $("receiptForm").reset();
    $("receiptAnalyzerCard").classList.add("hidden");
    renderAll();
    showToast(`${getTypeLabel(tx.type)} (${formatRM(amount)}) berjaya disimpan!`);
    switchView("dashboard");
  });

  // Export & Modals
  $("btnExportCSV").addEventListener("click", exportCSV);
  $("btnCloseModal").addEventListener("click", () => $("receiptModal").classList.add("hidden"));
  $("btnSettings").addEventListener("click", () => $("settingsModal").classList.remove("hidden"));
  $("btnCloseSettings").addEventListener("click", () => $("settingsModal").classList.add("hidden"));
  $("btnSaveSettings").addEventListener("click", () => {
    localStorage.setItem("kr_shop_name", $("settingShopName").value.trim() || "KedaiRepair POS");
    localStorage.setItem("kr_gemini_key", $("settingGeminiKey").value.trim());
    loadSettings();
    $("settingsModal").classList.add("hidden");
    showToast("Tetapan disimpan!");
  });
});
