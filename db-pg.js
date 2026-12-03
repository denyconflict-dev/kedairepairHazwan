const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const connectionString = process.env.DATABASE_URL;

const pool = new Pool(
  connectionString
    ? {
        connectionString,
        ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false }
      }
    : undefined
);

async function initDatabase() {
  if (!connectionString) {
    console.warn("AMARAN: DATABASE_URL tiada. Sila tambah PostgreSQL di Railway.");
    return;
  }
  const schemaPath = path.join(__dirname, "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  await pool.query(sql);
  console.log("Jadual PostgreSQL berjaya disahkan/dicipta.");
}

async function writeAuditLog(clientOrPool, { shopId, userId, userEmail, userRole, action, entityType, entityId = null, details = {} }) {
  await clientOrPool.query(
    `INSERT INTO audit_log (shop_id, user_id, user_email, user_role, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [shopId, userId, userEmail, userRole, action, entityType, entityId, JSON.stringify(details)]
  );
}

module.exports = { pool, initDatabase, writeAuditLog };
