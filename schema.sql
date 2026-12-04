-- Skema Pangkalan Data Multi-Tenant KedaiRepair POS (PostgreSQL)
-- Semua jadual kecuali shops mempunyai shop_id untuk pengasingan data kedai.

CREATE TABLE IF NOT EXISTS shops (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  business_type VARCHAR(40) NOT NULL DEFAULT 'custom',
  menu_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pastikan jadual shops sedia ada turut mendapat kolum business_type, menu_items, langganan & kuota AI tanpa memadam data
ALTER TABLE shops ADD COLUMN IF NOT EXISTS business_type VARCHAR(40) NOT NULL DEFAULT 'custom';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS menu_items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS plan VARCHAR(20) NOT NULL DEFAULT 'pro';
ALTER TABLE shops ALTER COLUMN plan SET DEFAULT 'pro';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days');
ALTER TABLE shops ADD COLUMN IF NOT EXISTS ai_scan_limit INTEGER NOT NULL DEFAULT 300;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS ai_scan_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS ai_scan_month VARCHAR(7) NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS app_migrations (
  name VARCHAR(80) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_migrations WHERE name = 'beta_free_all_v1') THEN
    UPDATE shops SET plan = 'pro' WHERE plan = 'trial';
    INSERT INTO app_migrations (name) VALUES ('beta_free_all_v1');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('owner', 'staff')),
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  customer_name VARCHAR(150) NOT NULL DEFAULT 'Pelanggan Walk-in',
  payment_method VARCHAR(60) NOT NULL DEFAULT 'Tunai',
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  notes TEXT NOT NULL DEFAULT '',
  sale_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category VARCHAR(40) NOT NULL CHECK (category IN ('belian_kedai', 'ambilan_peribadi')),
  sub_category VARCHAR(40) NULL,
  merchant VARCHAR(150) NOT NULL,
  invoice_no VARCHAR(80) NOT NULL DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  payment_method VARCHAR(60) NOT NULL DEFAULT 'Tunai Kedai',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS receipts (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  expense_id INTEGER NULL REFERENCES expenses(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  image_data TEXT NOT NULL,
  mime_type VARCHAR(60) NOT NULL DEFAULT 'image/jpeg',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  user_email VARCHAR(190) NOT NULL,
  user_role VARCHAR(20) NOT NULL,
  action VARCHAR(60) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id INTEGER NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_shop_active ON sales(shop_id, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_shop_active ON expenses(shop_id, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_shop_time ON audit_log(shop_id, created_at DESC);
