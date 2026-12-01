/**
 * db.js — Simpanan tempatan IndexedDB untuk transaksi POS & gambar resit digital
 * Supaya pengguna tidak perlu simpan resit kertas dan data kekal walaupun offline.
 */
const DB_NAME = "kedai_repair_pos_db";
const DB_VERSION = 1;
const STORE_TX = "transactions";

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_TX)) {
        const store = db.createObjectStore(STORE_TX, { keyPath: "id" });
        store.createIndex("date", "date", { unique: false });
        store.createIndex("type", "type", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function addTransaction(tx) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const txn = db.transaction(STORE_TX, "readwrite");
    txn.objectStore(STORE_TX).put(tx);
    txn.oncomplete = () => resolve(tx);
    txn.onerror = () => reject(txn.error);
  });
}

async function getAllTransactions() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const txn = db.transaction(STORE_TX, "readonly");
    const req = txn.objectStore(STORE_TX).getAll();
    req.onsuccess = () => {
      const items = req.result || [];
      items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

async function deleteTransaction(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const txn = db.transaction(STORE_TX, "readwrite");
    txn.objectStore(STORE_TX).delete(id);
    txn.oncomplete = () => resolve();
    txn.onerror = () => reject(txn.error);
  });
}

/**
 * Mampatkan gambar resit sebelum disimpan supaya storan telefon kekal ringan.
 */
function compressImage(dataUrl, maxWidth = 1400, quality = 0.85) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
