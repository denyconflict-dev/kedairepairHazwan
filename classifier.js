/**
 * classifier.js — Pengesan & Pengkelasan Resit Pintar
 * Mengesan sama ada resit ialah:
 *   1. "belian_kedai" (stok spare parts komputer, alat repair, bil utiliti/sewa kedai)
 *   2. "ambilan_peribadi" (makan minum, barang dapur, minyak/belanja peribadi pemilik)
 */

const SHOP_KEYWORDS = [
  "ssd", "nvme", "ram", "ddr", "hdd", "hard disk", "laptop", "notebook", "desktop",
  "pc", "cpu", "gpu", "motherboard", "psu", "power supply", "casing", "fan", "cooler",
  "thermal paste", "lcd", "screen", "skrin", "keyboard", "mouse", "charger", "adapter",
  "battery", "bateri", "cable", "hdmi", "vga", "lan", "rj45", "usb", "pendrive",
  "solder", "flux", "multimeter", "screwdriver", "toolkit", "isopropyl", "cleaner",
  "toner", "ink", "printer", "kertas a4", "resit", "lowyat", "digital mall", "all it",
  "jayacom", "czone", "viewnet", "brightstar", "ideal tech", "thunder match", "tmt",
  "shopee", "lazada", "mr diy", "mr.diy", "hardware", "elektronik", "tnb", "tenaga",
  "unifi", "time", "maxis", "celcom", "sewa", "rent", "air", "syabas", "indah water",
  "poslaju", "j&t", "dhl", "courier", "packaging", "bubble wrap"
];

const PERSONAL_KEYWORDS = [
  "kfc", "mcd", "mcdonald", "burger king", "pizza", "starbucks", "zus", "coffee",
  "kopi", "teh", "mixue", "tealive", "boba", "nasi", "ayam", "mee", "roti", "mamak",
  "restoran", "restaurant", "cafe", "warung", "kedai makan", "grabfood", "foodpanda",
  "shopeefood", "99 speedmart", "speedmart", "kk mart", "7-eleven", "7 eleven",
  "familymart", "mydin", "lotus", "tesco", "aeon", "giant", "econsave", "jaya grocer",
  "village grocer", "pasar", "sayur", "ikan", "daging", "telur", "beras", "minyak masak",
  "susu", "pampers", "lampin", "farmasi", "watsons", "guardian", "caring", "klinik",
  "clinic", "hospital", "ubat", "petronas", "shell", "caltex", "bhp", "petron",
  "ron95", "ron97", "tng", "touch n go", "tol", "baju", "seluar", "kasut", "uniqlo",
  "cinema", "gsc", "tgv", "netflix", "spotify", "barber", "gunting rambut"
];

const POSTAGE_KEYWORDS = [
  "poslaju", "pos laju", "j&t", "jnt", "ninjavan", "ninja van", "dhl", "flash express",
  "spx", "shopee express", "lalamove", "grabexpress", "gdex", "gd express", "gdexpress",
  "city-link", "citylink", "skynet", "abx", "nationwide", "best express",
  "postage", "kurier", "courier", "shipping", "waybill", "tracking", "parcel", "bungkusan", "penghantaran"
];

const SUB_REPAIR_KEYWORDS = [
  "sub repair", "sub-repair", "motherboard", "logic board", "reball", "bga",
  "chipset", "ic power", "shorting", "backlight", "bios", "schematic"
];

const UTILITY_KEYWORDS = [
  "tnb", "tenaga", "unifi", "time", "maxis", "celcom", "sewa", "rent",
  "syabas", "air selangor", "indah water", "bil elektrik", "bil air"
];

function hasKeyword(lowerText, kw) {
  if (kw.length <= 4 && /^[a-z0-9]+$/i.test(kw)) {
    return new RegExp(`\\b${kw}\\b`, "i").test(lowerText);
  }
  return lowerText.includes(kw);
}

function classifyTextHeuristically(rawText) {
  const lower = (rawText || "").toLowerCase();
  const shopHits = SHOP_KEYWORDS.filter((kw) => hasKeyword(lower, kw));
  const personalHits = PERSONAL_KEYWORDS.filter((kw) => hasKeyword(lower, kw));
  const postageHits = POSTAGE_KEYWORDS.filter((kw) => hasKeyword(lower, kw));
  const subRepairHits = SUB_REPAIR_KEYWORDS.filter((kw) => hasKeyword(lower, kw));
  const utilityHits = UTILITY_KEYWORDS.filter((kw) => hasKeyword(lower, kw));

  let category = "belian_kedai";
  let subCategory = "stok_parts";
  let reason = "Tiada kata kunci jelas ditemui — ditetapkan sebagai Belian Kedai secara lalai. Sila semak.";

  if (personalHits.length > shopHits.length + postageHits.length + subRepairHits.length) {
    category = "ambilan_peribadi";
    reason = `Dikesan sebagai Ambilan Peribadi berdasarkan kata kunci: ${personalHits.slice(0, 4).join(", ")}.`;
  } else if (postageHits.length > 0) {
    category = "belian_kedai";
    subCategory = "pos_sub_repair";
    reason = `Dikesan sebagai Belian Kedai → Pos / Kurier Sub-Repair (${postageHits.slice(0, 3).join(", ")}). Dalam Niagawan, ini masuk kategori Kos Jualan / Pos & Kurier.`;
  } else if (subRepairHits.length > 0) {
    category = "belian_kedai";
    subCategory = "upah_sub_repair";
    reason = `Dikesan sebagai Belian Kedai → Upah Sub-Repair Supplier (${subRepairHits.slice(0, 3).join(", ")}). Dalam Niagawan, ini masuk Kos Sub-Kontrak / Kos Jualan.`;
  } else if (utilityHits.length > 0) {
    category = "belian_kedai";
    subCategory = "operasi_kedai";
    reason = `Dikesan sebagai Belian Kedai → Operasi & Bil Kedai (${utilityHits.slice(0, 3).join(", ")}).`;
  } else if (shopHits.length > 0) {
    category = "belian_kedai";
    subCategory = "stok_parts";
    reason = `Dikesan sebagai Belian Kedai berdasarkan kata kunci: ${shopHits.slice(0, 4).join(", ")}.`;
  }

  return { category, subCategory, reason, shopHits, personalHits };
}

function extractFieldsFromOCRText(text) {
  const lines = (text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    // Abaikan baris sampah simbol seperti "= | Pa | |" yang tiada perkataan jelas
    .filter((l) => (l.match(/[a-zA-Z0-9]/g) || []).length >= 3);

  const lowerAll = (text || "").toLowerCase();
  let merchant = lines.find((l) => (l.match(/[a-zA-Z]{3,}/g) || []).length >= 1) || "";
  merchant = merchant
    .replace(/^[^a-zA-Z0-9]+/, "")
    .replace(/\s*\([0-9A-Za-z-]{5,}.*$/, "")
    .trim()
    .slice(0, 45);
  if (lowerAll.includes("gdex") || lowerAll.includes("gd express")) merchant = "GDEX Express";
  else if (lowerAll.includes("poslaju") || lowerAll.includes("pos laju")) merchant = "PosLaju";
  else if (lowerAll.includes("j&t")) merchant = "J&T Express";
  else if (lowerAll.includes("ninjavan") || lowerAll.includes("ninja van")) merchant = "NinjaVan";

  // Cari nombor invois / resit / waybill
  let invoiceNo = "";
  const invMatch = text.match(/(?:invoice|inv|receipt|resit|bill|doc|ref|cn|awb|waybill|tracking)\s*(?:no\.?|number|#|:)?\s*[:#\-]?\s*([A-Z0-9][A-Z0-9\-\/]{2,22})/i);
  if (invMatch && /\d/.test(invMatch[1])) {
    invoiceNo = invMatch[1].trim();
  }

  // Cari tarikh dalam format DD/MM/YYYY, YYYY-MM-DD, DD-MM-YYYY
  let date = new Date().toISOString().slice(0, 10);
  const dateMatch = text.match(/(\d{2})[\/\-](\d{2})[\/\-](20\d{2})/);
  if (dateMatch) {
    const [, dd, mm, yyyy] = dateMatch;
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      date = `${yyyy}-${mm}-${dd}`;
    }
  } else {
    const isoMatch = text.match(/(20\d{2})[\/\-](\d{2})[\/\-](\d{2})/);
    if (isoMatch) {
      date = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
  }

  // Cari jumlah keseluruhan (buang tarikh/masa dahulu supaya tahun seperti 2026 tidak terbaca sebagai RM 2026.03)
  const stripDates = (s) =>
    s
      .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, " ")
      .replace(/\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/g, " ")
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b/gi, " ");

  const normalized = stripDates(text)
    .replace(/\bR[MN]\b/gi, "RM")
    .replace(/(\d)\s*[.,]\s*([0-9oO]{2})\b/g, (_, a, b) => `${a}.${b.replace(/[oO]/g, "0")}`)
    .replace(/(\d),(\d{3}\b)/g, "$1$2");

  let amount = "";
  const keywordRegex = /\b(total charges|total amount|nett total|grand total|total|jumlah|nett|net|grand|amount|charges|bayar|paid|cash|rm|myr)\b/i;
  const ignoreLineRegex = /\b(weight|berat|kg|gram|postcode|poskod|tracking|awb|waybill|cn\s*no|qty|pcs|account\s*number|beneficiary\s*account|reference|ref\s*no|co\.\s*reg|ssm)\b/i;
  const rmDecimalCandidates = [];
  const decimalCandidates = [];
  const intCandidates = [];

  const pushCandidate = (rawNum, hasRmPrefix) => {
    const val = parseFloat(rawNum);
    if (!(val > 0 && val < 50000)) return;
    if (/\.\d{1,2}$/.test(rawNum)) {
      if (hasRmPrefix) rmDecimalCandidates.push(val);
      decimalCandidates.push(val);
    } else {
      intCandidates.push(val);
    }
  };

  const normLines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < normLines.length; i++) {
    const line = normLines[i];
    if (ignoreLineRegex.test(line) && !keywordRegex.test(line)) continue;
    if (keywordRegex.test(line)) {
      const rmMatches = [...line.matchAll(/\b(?:RM|MYR)\s*(\d{1,5}(?:\.\d{1,2})?)/gi)];
      if (rmMatches.length) {
        rmMatches.forEach((m) => pushCandidate(m[1], true));
      } else {
        const nums = line.match(/\b\d{1,5}(?:\.\d{1,2})?\b/g);
        if (nums) {
          nums.forEach((n) => pushCandidate(n, false));
        } else if (normLines[i + 1] && !ignoreLineRegex.test(normLines[i + 1])) {
          const nextLine = normLines[i + 1];
          const nextRm = [...nextLine.matchAll(/\b(?:RM|MYR)\s*(\d{1,5}(?:\.\d{1,2})?)/gi)];
          if (nextRm.length) {
            nextRm.forEach((m) => pushCandidate(m[1], true));
          } else {
            const nextNums = nextLine.match(/\b\d{1,5}\.\d{2}\b/g);
            if (nextNums) nextNums.forEach((n) => pushCandidate(n, false));
          }
        }
      }
    }
  }

  // Utamakan angka bertanda RM + perpuluhan (termasuk .00), kemudian angka perpuluhan lain
  if (rmDecimalCandidates.length > 0) {
    amount = Math.max(...rmDecimalCandidates).toFixed(2);
  } else if (decimalCandidates.length > 0) {
    amount = Math.max(...decimalCandidates).toFixed(2);
  } else if (intCandidates.length > 0) {
    amount = Math.max(...intCandidates).toFixed(2);
  } else {
    const fallbackLines = normLines.filter((l) => !ignoreLineRegex.test(l)).join(" ");
    const allRm = [...fallbackLines.matchAll(/\b(?:RM|MYR)\s*(\d{1,5}\.\d{2})\b/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 50000);
    if (allRm.length > 0) {
      amount = Math.max(...allRm).toFixed(2);
    } else {
      const allNums = fallbackLines.match(/\b\d{1,5}\.\d{2}\b/g);
      if (allNums && allNums.length > 0) {
        const parsed = allNums.map(Number).filter((n) => n > 0 && n < 50000);
        if (parsed.length > 0) {
          amount = Math.max(...parsed).toFixed(2);
        }
      }
    }
  }

  const classification = classifyTextHeuristically(text);
  return {
    merchant,
    invoiceNo,
    date,
    amount,
    notes: "",
    category: classification.category,
    subCategory: classification.subCategory,
    reason: classification.reason
  };
}

async function analyzeWithGemini(base64DataUrl, apiKey) {
  const base64 = base64DataUrl.split(",")[1];
  const mimeType = base64DataUrl.split(";")[0].split(":")[1] || "image/jpeg";

  const prompt = `Anda ialah pembantu akaun untuk sebuah kedai repair komputer kecil di Malaysia yang menggunakan Niagawan.
Analisis gambar resit ini dan pulangkan JSON SAHAJA (tanpa markdown) dengan medan berikut:
{
  "merchant": "Nama kedai, syarikat kurier, atau pembekal (tanpa nombor SSM/alamat)",
  "invoiceNo": "Nombor invois / resit / waybill (kosong jika tiada)",
  "date": "YYYY-MM-DD (tarikh resit, atau hari ini jika tiada)",
  "amount": 0.00,
  "notes": "Ringkasan pendek item (cth: Bateri Laptop / Postage)",
  "category": "belian_kedai" atau "ambilan_peribadi",
  "subCategory": "stok_parts" | "pos_sub_repair" | "upah_sub_repair" | "operasi_kedai",
  "reason": "Sebab ringkas dalam Bahasa Melayu kenapa ia dikelaskan begitu"
}
Panduan pengkelasan:
- "belian_kedai" + "pos_sub_repair": resit kurier/postage (GDEX, J&T, PosLaju, NinjaVan, DHL, Lalamove, Flash) seperti hantar motherboard/laptop ke supplier.
- "belian_kedai" + "upah_sub_repair": invois/resit upah sub-repair motherboard/IC dari supplier.
- "belian_kedai" + "stok_parts": alat ganti komputer (SSD, RAM, skrin, bateri, charger, thermal paste) & peralatan repair.
- "belian_kedai" + "operasi_kedai": bil utiliti, internet, sewa kedai, alat tulis.
- "ambilan_peribadi": makanan/minuman, barang dapur/pasar raya, petrol/tol peribadi, ubat/farmasi, atau perbelanjaan peribadi pemilik.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
    })
  });

  if (!res.ok) {
    throw new Error(`Gemini API ralat (${res.status})`);
  }

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(raw);

  const cleanAmt = parseFloat(String(parsed.amount ?? "").replace(/[^0-9.]/g, ""));
  return {
    merchant: parsed.merchant || "",
    invoiceNo: parsed.invoiceNo || "",
    date: parsed.date || new Date().toISOString().slice(0, 10),
    amount: !isNaN(cleanAmt) && cleanAmt > 0 ? cleanAmt.toFixed(2) : "",
    notes: parsed.notes || "",
    category: parsed.category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai",
    subCategory: parsed.subCategory || "stok_parts",
    reason: parsed.reason || "Dianalisis oleh Gemini AI."
  };
}

function preprocessImageForOCR(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = img.width < 1200 ? 1200 / img.width : 1;
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      // Tukar ke grayscale & tingkatkan kontras supaya tulisan resit terma lebih tajam
      const contrast = 1.45;
      const intercept = 128 * (1 - contrast);
      for (let i = 0; i < d.length; i += 4) {
        const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const boosted = Math.min(255, Math.max(0, gray * contrast + intercept));
        d[i] = d[i + 1] = d[i + 2] = boosted;
      }
      ctx.putImageData(imgData, 0, 0);
      resolve(canvas.toDataURL("image/jpeg", 0.9));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function scanWithServerAI(base64DataUrl) {
  const res = await fetch("/api/scan-receipt", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageDataUrl: base64DataUrl })
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 402 && data.subscriptionExpired) {
    const err = new Error(data.error || "Tempoh trial tamat.");
    err.subscriptionExpired = true;
    throw err;
  }
  if (!res.ok) {
    return { fallbackToOcr: true, reason: data.error || "Ralat pelayan AI." };
  }
  return data;
}

const _lazyScriptCache = {};
function loadExternalScriptOnce(src) {
  if (_lazyScriptCache[src]) return _lazyScriptCache[src];
  _lazyScriptCache[src] = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && existing.dataset.loaded === "1") {
      resolve();
      return;
    }
    const s = existing || document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => {
      s.dataset.loaded = "1";
      resolve();
    };
    s.onerror = () => {
      delete _lazyScriptCache[src];
      reject(new Error(`Gagal memuatkan pustaka: ${src}`));
    };
    if (!existing) document.head.appendChild(s);
  });
  return _lazyScriptCache[src];
}

function ensureTesseractLoaded() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return loadExternalScriptOnce("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js").then(() => window.Tesseract);
}

function ensurePdfJsLoaded() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return loadExternalScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js").then(() => window.pdfjsLib);
}

window.preloadReceiptScanners = function () {
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 350));
  idle(() => {
    ensurePdfJsLoaded().catch(() => {});
  });
};

async function analyzeReceiptImage(base64DataUrl, isLoggedIn = false) {
  if (isLoggedIn) {
    const aiResp = await scanWithServerAI(base64DataUrl);
    if (aiResp && aiResp.ok && aiResp.result) {
      return { source: "Imbasan Pintar", ...aiResp.result };
    }
  }

  await ensureTesseractLoaded().catch(() => null);
  if (window.Tesseract) {
    const ocrReadyImg = await preprocessImageForOCR(base64DataUrl);
    const result = await window.Tesseract.recognize(ocrReadyImg, "eng");
    const text = result?.data?.text || "";
    const parsed = extractFieldsFromOCRText(text);
    return {
      source: "OCR Automatik",
      ...parsed
    };
  }

  return {
    source: "Manual",
    merchant: "",
    date: new Date().toISOString().slice(0, 10),
    amount: "",
    notes: "",
    category: "belian_kedai",
    reason: "Sila isi atau sahkan butiran resit di bawah."
  };
}

async function analyzeReceiptPDF(arrayBuffer, isLoggedIn = false) {
  await ensurePdfJsLoaded().catch(() => null);
  if (!window.pdfjsLib) {
    throw new Error("Pustaka PDF.js gagal dimuatkan. Sila semak sambungan internet anda.");
  }
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

  const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = "";
  const maxPages = Math.min(pdf.numPages, 3);

  for (let p = 1; p <= maxPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    // Kumpulkan item mengikut baris Y supaya teks PDF kekal tersusun baris demi baris
    const rows = new Map();
    for (const it of content.items) {
      const str = (it.str || "").trim();
      if (!str) continue;
      const y = Math.round((it.transform?.[5] || 0) / 3) * 3;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x: it.transform?.[4] || 0, str });
    }
    const pageLines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, items]) => items.sort((a, b) => a.x - b.x).map((x) => x.str).join(" "));
    fullText += pageLines.join("\n") + "\n";
  }

  // Render halaman pertama PDF sebagai gambar pratonton
  const firstPage = await pdf.getPage(1);
  const viewport = firstPage.getViewport({ scale: 1.8 });
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await firstPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  const previewDataUrl = canvas.toDataURL("image/jpeg", 0.82);

  if (isLoggedIn) {
    const aiResp = await scanWithServerAI(previewDataUrl);
    if (aiResp && aiResp.ok && aiResp.result) {
      return { source: "PDF Pintar", previewDataUrl, ...aiResp.result };
    }
  }

  if (fullText.trim().length > 15) {
    return {
      source: "PDF Automatik",
      previewDataUrl,
      ...extractFieldsFromOCRText(fullText)
    };
  }

  // Jika PDF ialah gambar imbasan tanpa lapisan teks, jalankan OCR / AI pada halaman 1
  const ocrRes = await analyzeReceiptImage(previewDataUrl, isLoggedIn);
  return { ...ocrRes, source: "PDF (OCR)", previewDataUrl };
}
