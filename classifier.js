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
  "spx", "shopee express", "lalamove", "grabexpress", "postage", "kurier", "courier",
  "shipping", "waybill", "tracking", "parcel", "bungkusan", "penghantaran"
];

const SUB_REPAIR_KEYWORDS = [
  "sub repair", "sub-repair", "motherboard", "logic board", "reball", "bga",
  "chipset", "ic power", "shorting", "backlight", "bios", "schematic"
];

const UTILITY_KEYWORDS = [
  "tnb", "tenaga", "unifi", "time", "maxis", "celcom", "sewa", "rent",
  "syabas", "air selangor", "indah water", "bil elektrik", "bil air"
];

function classifyTextHeuristically(rawText) {
  const lower = (rawText || "").toLowerCase();
  const shopHits = SHOP_KEYWORDS.filter((kw) => lower.includes(kw));
  const personalHits = PERSONAL_KEYWORDS.filter((kw) => lower.includes(kw));
  const postageHits = POSTAGE_KEYWORDS.filter((kw) => lower.includes(kw));
  const subRepairHits = SUB_REPAIR_KEYWORDS.filter((kw) => lower.includes(kw));
  const utilityHits = UTILITY_KEYWORDS.filter((kw) => lower.includes(kw));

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
    .filter(Boolean);

  const merchant = lines[0] ? lines[0].slice(0, 45) : "";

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

  // Cari jumlah keseluruhan (tahan ralat OCR seperti ruang sebelum titik, koma ribuan, atau tiada sen)
  const normalized = text
    .replace(/(\d)\s*[.,]\s*(\d{2})\b/g, "$1.$2")
    .replace(/(\d),(\d{3}\b)/g, "$1$2");

  let amount = "";
  const keywordRegex = /\b(total|jumlah|nett|net|grand|amount|bayar|paid|rm|myr)\b/i;
  const totalCandidates = [];

  const normLines = normalized.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < normLines.length; i++) {
    const line = normLines[i];
    if (keywordRegex.test(line)) {
      const nums = line.match(/\d{1,5}(?:\.\d{1,2})?/g);
      if (nums) {
        nums.forEach((n) => {
          const val = parseFloat(n);
          if (val > 0 && val < 50000) totalCandidates.push(val);
        });
      } else if (normLines[i + 1]) {
        const nextNums = normLines[i + 1].match(/\d{1,5}\.\d{2}/g);
        if (nextNums) {
          nextNums.forEach((n) => {
            const val = parseFloat(n);
            if (val > 0 && val < 50000) totalCandidates.push(val);
          });
        }
      }
    }
  }

  // Utamakan nombor yang mempunyai titik perpuluhan (sen) jika ada
  const decimalCandidates = totalCandidates.filter((n) => !Number.isInteger(n));
  if (decimalCandidates.length > 0) {
    amount = Math.max(...decimalCandidates).toFixed(2);
  } else if (totalCandidates.length > 0) {
    amount = Math.max(...totalCandidates).toFixed(2);
  } else {
    const allNums = normalized.match(/\b\d{1,5}\.\d{2}\b/g);
    if (allNums && allNums.length > 0) {
      const parsed = allNums.map(Number).filter((n) => n > 0 && n < 50000);
      if (parsed.length > 0) {
        amount = Math.max(...parsed).toFixed(2);
      }
    }
  }

  const classification = classifyTextHeuristically(text);
  return {
    merchant,
    date,
    amount,
    notes: lines.slice(0, 5).join(" | ").slice(0, 180),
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
  "merchant": "Nama kedai, syarikat kurier, atau pembekal",
  "date": "YYYY-MM-DD (tarikh resit, atau hari ini jika tiada)",
  "amount": 0.00,
  "notes": "Ringkasan item atau kos penghantaran yang dibeli",
  "category": "belian_kedai" atau "ambilan_peribadi",
  "subCategory": "stok_parts" | "pos_sub_repair" | "upah_sub_repair" | "operasi_kedai",
  "reason": "Sebab ringkas dalam Bahasa Melayu kenapa ia dikelaskan begitu"
}
Panduan pengkelasan:
- "belian_kedai" + "pos_sub_repair": resit kurier/postage (J&T, PosLaju, NinjaVan, DHL, Lalamove, Flash) seperti hantar motherboard/laptop ke supplier.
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
    date: parsed.date || new Date().toISOString().slice(0, 10),
    amount: !isNaN(cleanAmt) && cleanAmt > 0 ? cleanAmt.toFixed(2) : "",
    notes: parsed.notes || "",
    category: parsed.category === "ambilan_peribadi" ? "ambilan_peribadi" : "belian_kedai",
    subCategory: parsed.subCategory || "stok_parts",
    reason: parsed.reason || "Dianalisis oleh Gemini AI."
  };
}

async function analyzeReceiptImage(base64DataUrl, apiKey) {
  if (apiKey && apiKey.trim().length > 10) {
    try {
      return { source: "Gemini AI", ...(await analyzeWithGemini(base64DataUrl, apiKey.trim())) };
    } catch (err) {
      console.warn("Gemini gagal, beralih ke OCR tempatan:", err);
    }
  }

  if (window.Tesseract) {
    const result = await window.Tesseract.recognize(base64DataUrl, "eng");
    const text = result?.data?.text || "";
    return { source: "OCR Tempatan", ...extractFieldsFromOCRText(text) };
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
