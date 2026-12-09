const crypto = require("crypto");

// Konfigurasi R2 boleh datang daripada Environment Variables Railway ATAU tetapan Super Admin (system_settings)
let dbR2Config = null;

function setDbR2Config(cfg) {
  if (cfg && typeof cfg === "object") {
    dbR2Config = {
      accountId: String(cfg.accountId || "").trim(),
      accessKeyId: String(cfg.accessKeyId || "").trim(),
      secretAccessKey: String(cfg.secretAccessKey || "").trim(),
      bucketName: String(cfg.bucketName || "").trim(),
      endpoint: String(cfg.endpoint || "").trim()
    };
  } else {
    dbR2Config = null;
  }
}

function getActiveConfig() {
  const envAccountId = String(process.env.R2_ACCOUNT_ID || "").trim();
  const envAccessKeyId = String(process.env.R2_ACCESS_KEY_ID || "").trim();
  const envSecretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const envBucketName = String(process.env.R2_BUCKET_NAME || "").trim();
  const envEndpoint = String(process.env.R2_ENDPOINT || "").trim();

  if (envAccountId && envAccessKeyId && envSecretAccessKey && envBucketName) {
    return {
      source: "env",
      accountId: envAccountId,
      accessKeyId: envAccessKeyId,
      secretAccessKey: envSecretAccessKey,
      bucketName: envBucketName,
      endpoint: envEndpoint
    };
  }

  if (
    dbR2Config &&
    dbR2Config.accountId &&
    dbR2Config.accessKeyId &&
    dbR2Config.secretAccessKey &&
    dbR2Config.bucketName
  ) {
    return {
      source: "db",
      ...dbR2Config
    };
  }

  return null;
}

function isConfigured() {
  return Boolean(getActiveConfig());
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function buildBaseEndpoint(cfg) {
  if (cfg.endpoint) {
    return cfg.endpoint.replace(/\/+$/, "");
  }
  return `https://${cfg.accountId}.r2.cloudflarestorage.com`;
}

async function signedR2Request(method, objectKey = "", { body = Buffer.alloc(0), contentType = "", query = "" } = {}) {
  const cfg = getActiveConfig();
  if (!cfg) {
    throw new Error("Cloudflare R2 belum dikonfigurasi.");
  }

  const baseEndpoint = buildBaseEndpoint(cfg);
  const parsedUrl = new URL(baseEndpoint);
  const host = parsedUrl.host;

  const cleanKey = String(objectKey || "").replace(/^\/+/, "");
  const encodedBucket = encodeRfc3986(cfg.bucketName);
  const encodedKey = cleanKey
    ? "/" + cleanKey.split("/").map(encodeRfc3986).join("/")
    : "";
  const canonicalUri = `/${encodedBucket}${encodedKey}`;

  // Susun query string mengikut abjad untuk AWS SigV4
  let canonicalQueryString = "";
  if (query) {
    const params = new URLSearchParams(query);
    const sorted = Array.from(params.entries()).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    canonicalQueryString = sorted.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join("&");
  }

  const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(body || "");
  const payloadHash = sha256Hex(bodyBuf);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const headersToSign = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate
  };
  if (contentType) {
    headersToSign["content-type"] = contentType;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headersToSign[k].trim()}\n`).join("");
  const signedHeaders = sortedHeaderKeys.join(";");

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n");

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(Buffer.from(canonicalRequest, "utf8"))
  ].join("\n");

  const kDate = hmac("AWS4" + cfg.secretAccessKey, dateStamp);
  const kRegion = hmac(kDate, "auto");
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders = {
    Authorization: authorization,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate
  };
  if (contentType) {
    fetchHeaders["Content-Type"] = contentType;
  }

  const fullUrl = `${parsedUrl.origin}${canonicalUri}${canonicalQueryString ? "?" + canonicalQueryString : ""}`;
  const fetchOpts = {
    method: method.toUpperCase(),
    headers: fetchHeaders
  };
  if (method.toUpperCase() === "PUT" || method.toUpperCase() === "POST") {
    fetchHeaders["Content-Length"] = String(bodyBuf.length);
    fetchOpts.body = bodyBuf;
  }

  return fetch(fullUrl, fetchOpts);
}

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:([a-zA-Z0-9.+/-]+);base64,([\s\S]+)$/);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length) return null;

  let ext = "bin";
  if (mimeType === "application/pdf") ext = "pdf";
  else if (mimeType === "image/jpeg" || mimeType === "image/jpg") ext = "jpg";
  else if (mimeType === "image/png") ext = "png";
  else if (mimeType === "image/webp") ext = "webp";
  else if (mimeType === "image/gif") ext = "gif";

  return { mimeType, buffer, ext };
}

function guessMimeFromKey(key) {
  const lower = String(key || "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

async function putObject(objectKey, buffer, contentType = "application/octet-stream") {
  const res = await signedR2Request("PUT", objectKey, { body: buffer, contentType });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`R2 PUT gagal (${res.status}): ${errText.slice(0, 200)}`);
  }
  return true;
}

async function headObject(objectKey) {
  const res = await signedR2Request("HEAD", objectKey);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`R2 HEAD gagal (${res.status})`);
  }
  return {
    contentLength: Number(res.headers.get("content-length") || 0),
    contentType: res.headers.get("content-type") || guessMimeFromKey(objectKey)
  };
}

async function getObject(objectKey) {
  const res = await signedR2Request("GET", objectKey);
  if (res.status === 404) return null;
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`R2 GET gagal (${res.status}): ${errText.slice(0, 200)}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    contentType: res.headers.get("content-type") || guessMimeFromKey(objectKey)
  };
}

async function deleteObject(objectKey) {
  const res = await signedR2Request("DELETE", objectKey);
  if (!res.ok && res.status !== 404 && res.status !== 204) {
    const errText = await res.text().catch(() => "");
    throw new Error(`R2 DELETE gagal (${res.status}): ${errText.slice(0, 200)}`);
  }
  return true;
}

async function testConnection() {
  const res = await signedR2Request("GET", "", { query: "list-type=2&max-keys=1" });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Sambungan R2 gagal (${res.status}): ${errText.slice(0, 220)}`);
  }
  return true;
}

async function uploadDataUrl(dataUrl, { shopId = 0, folder = "files", prefix = "item" } = {}) {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return null;
  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const rand = crypto.randomBytes(6).toString("hex");
  const key = `kirakedai/shop_${Number(shopId) || 0}/${folder}/${ym}/${prefix}_${Date.now()}_${rand}.${parsed.ext}`;

  await putObject(key, parsed.buffer, parsed.mimeType);
  return {
    key,
    ref: `r2:${key}`,
    size: parsed.buffer.length,
    mimeType: parsed.mimeType
  };
}

module.exports = {
  setDbR2Config,
  getActiveConfig,
  isConfigured,
  parseDataUrl,
  guessMimeFromKey,
  putObject,
  headObject,
  getObject,
  deleteObject,
  testConnection,
  uploadDataUrl
};
