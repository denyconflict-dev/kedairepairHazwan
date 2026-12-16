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
ALTER TABLE shops ADD COLUMN IF NOT EXISTS plan VARCHAR(20) NOT NULL DEFAULT 'free';
ALTER TABLE shops ALTER COLUMN plan SET DEFAULT 'free';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS requested_plan VARCHAR(20) NULL;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS upgrade_requested_at TIMESTAMPTZ NULL;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days');
ALTER TABLE shops ADD COLUMN IF NOT EXISTS ai_scan_limit INTEGER NOT NULL DEFAULT 300;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS ai_scan_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS ai_scan_month VARCHAR(7) NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS logo_data TEXT NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_address TEXT NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_phone VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS shop_email VARCHAR(190) NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS jobsheet_terms TEXT NOT NULL DEFAULT '';
ALTER TABLE shops ADD COLUMN IF NOT EXISTS jobsheet_seq INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS app_migrations (
  name VARCHAR(80) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key VARCHAR(80) PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO system_settings (key, value)
VALUES ('maintenance', '{"enabled": false, "message": "Sistem KiraKedai sedang diselenggara buat sementara waktu. Kami akan kembali sebentar lagi."}'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_migrations WHERE name = 'beta_free_all_v1') THEN
    UPDATE shops SET plan = 'pro' WHERE plan = 'trial';
    INSERT INTO app_migrations (name) VALUES ('beta_free_all_v1');
  END IF;
  -- Kekalkan semua pengguna sedia ada di Level 2 (pro), pengguna baharu bermula di Level 1 (free)
  IF NOT EXISTS (SELECT 1 FROM app_migrations WHERE name = 'three_tier_v1') THEN
    UPDATE shops SET plan = 'pro' WHERE plan IN ('pro', 'trial');
    INSERT INTO app_migrations (name) VALUES ('three_tier_v1');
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
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(120) NULL;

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

-- LEVEL 3 (KiraKedai Plus+): Inventori, Jobsheet, Invois/Resit/Quotation
CREATE TABLE IF NOT EXISTS inventory_items (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  sku VARCHAR(60) NOT NULL DEFAULT '',
  name VARCHAR(160) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'Umum',
  stock_qty INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 2,
  cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  sell_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS jobsheets (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  job_no VARCHAR(40) NOT NULL,
  customer_name VARCHAR(150) NOT NULL,
  customer_phone VARCHAR(40) NOT NULL DEFAULT '',
  customer_email VARCHAR(190) NOT NULL DEFAULT '',
  equipment_type VARCHAR(80) NOT NULL DEFAULT '',
  brand VARCHAR(80) NOT NULL DEFAULT '',
  device_model VARCHAR(150) NOT NULL,
  serial_no VARCHAR(100) NOT NULL DEFAULT '',
  accessories JSONB NOT NULL DEFAULT '{}'::jsonb,
  problem_desc TEXT NOT NULL DEFAULT '',
  diagnosis TEXT NOT NULL DEFAULT '',
  received_by VARCHAR(100) NOT NULL DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'diterima',
  estimated_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deposit_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  final_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS customer_email VARCHAR(190) NOT NULL DEFAULT '';
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS equipment_type VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS brand VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS accessories JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS received_by VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS deposit_paid NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS discount NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE jobsheets ADD COLUMN IF NOT EXISTS share_token VARCHAR(64) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_jobsheets_share_token ON jobsheets(share_token) WHERE share_token IS NOT NULL;
ALTER TABLE jobsheets DROP CONSTRAINT IF EXISTS jobsheets_status_check;
ALTER TABLE jobsheets ADD CONSTRAINT jobsheets_status_check CHECK (status IN ('diterima', 'dalam_proses', 'diagnose', 'proceed_repair', 'waiting_stock', 'waiting_customer', 'cannot_repair', 'testing_qc', 'siap', 'ready_pickup', 'diambil', 'disposed', 'case_closed', 'cancel_repair'));

CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  doc_type VARCHAR(20) NOT NULL CHECK (doc_type IN ('quotation', 'invoice', 'receipt')),
  doc_no VARCHAR(40) NOT NULL,
  customer_name VARCHAR(150) NOT NULL,
  customer_phone VARCHAR(40) NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deposit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  doc_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

ALTER TABLE shops ADD COLUMN IF NOT EXISTS bank_details TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS deposit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS share_token VARCHAR(48) NULL;
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
ALTER TABLE documents ADD CONSTRAINT documents_status_check CHECK (status IN ('draft', 'sent', 'unpaid', 'partial', 'paid'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_share_token ON documents(share_token) WHERE share_token IS NOT NULL;
UPDATE documents SET share_token = substr(md5(id::text || '-' || random()::text || '-' || clock_timestamp()::text), 1, 24) WHERE share_token IS NULL;

CREATE TABLE IF NOT EXISTS document_payments (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  receipt_no VARCHAR(40) NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method VARCHAR(60) NOT NULL DEFAULT 'Tunai',
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT NOT NULL DEFAULT '',
  proof_image TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS proof_image TEXT NULL;
ALTER TABLE document_payments ADD COLUMN IF NOT EXISTS share_token VARCHAR(48) NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_payments_share_token ON document_payments(share_token) WHERE share_token IS NOT NULL;
UPDATE document_payments SET share_token = substr(md5(id::text || '-' || random()::text || '-' || clock_timestamp()::text), 1, 24) WHERE share_token IS NULL;

CREATE INDEX IF NOT EXISTS idx_doc_payments_doc ON document_payments(shop_id, document_id, deleted_at);

CREATE INDEX IF NOT EXISTS idx_sales_shop_active ON sales(shop_id, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_shop_active ON expenses(shop_id, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_shop_time ON audit_log(shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_shop_active ON inventory_items(shop_id, deleted_at, name);
CREATE INDEX IF NOT EXISTS idx_jobsheets_shop_active ON jobsheets(shop_id, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_shop_active ON documents(shop_id, deleted_at, created_at DESC);

-- Segerakkan rekod deposit/bayaran invois lama yang belum dimasukkan ke jadual sales (elak duplikasi)
UPDATE document_payments dp
SET notes = 'Bayaran penuh'
FROM documents d
WHERE dp.document_id = d.id
  AND dp.deleted_at IS NULL
  AND dp.notes = 'Deposit awal'
  AND dp.amount >= d.total_amount
  AND d.total_amount > 0;

INSERT INTO sales (shop_id, user_id, customer_name, payment_method, amount, notes, sale_date)
SELECT dp.shop_id, dp.user_id, d.customer_name, dp.payment_method, dp.amount,
       'Bayaran ' || d.doc_no || ' (' || dp.receipt_no || ')' || CASE WHEN dp.notes <> '' THEN ' — ' || dp.notes ELSE '' END,
       dp.payment_date
FROM document_payments dp
JOIN documents d ON d.id = dp.document_id
WHERE dp.deleted_at IS NULL
  AND d.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM sales s
    WHERE s.shop_id = dp.shop_id
      AND s.deleted_at IS NULL
      AND (
        s.notes LIKE '%' || dp.receipt_no || '%'
        OR (dp.receipt_no NOT LIKE 'RC-%' AND s.amount = dp.amount AND s.sale_date = dp.payment_date AND LOWER(TRIM(s.customer_name)) = LOWER(TRIM(d.customer_name)))
      )
  );

-- HUTANG SUPPLIER (BELUM BAYAR -> LUNAS) PADA JADUAL EXPENSES
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) NOT NULL DEFAULT 'paid';
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_date DATE NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_via VARCHAR(60) NULL;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_notes TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_proof TEXT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_shop_paystatus ON expenses(shop_id, deleted_at, payment_status, created_at DESC);

-- PENGURUSAN SPARE PART (NAK DI-ORDER & DAH DI-ORDER)
CREATE TABLE IF NOT EXISTS spare_part_orders (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  part_name VARCHAR(200) NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  supplier_name VARCHAR(150) NOT NULL DEFAULT '',
  estimated_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  customer_ref VARCHAR(160) NOT NULL DEFAULT '',
  jobsheet_no VARCHAR(40) NOT NULL DEFAULT '',
  urgency VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal', 'urgent')),
  status VARCHAR(20) NOT NULL DEFAULT 'to_order' CHECK (status IN ('to_order', 'ordered', 'received', 'cancelled')),
  order_ref VARCHAR(120) NOT NULL DEFAULT '',
  tracking_no VARCHAR(120) NOT NULL DEFAULT '',
  ordered_date DATE NULL,
  ordered_at TIMESTAMPTZ NULL,
  expected_date DATE NULL,
  received_at TIMESTAMPTZ NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by INTEGER NULL REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_spare_part_orders_shop ON spare_part_orders(shop_id, deleted_at, status, created_at DESC);

-- INDEX PRESTASI TAMBAHAN (ELAK SEQUENTIAL SCAN BILA REKOD RESIT & PENGGUNA BERTAMBAH)
CREATE INDEX IF NOT EXISTS idx_receipts_shop_expense_active ON receipts(shop_id, expense_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_shop_id ON users(shop_id);
CREATE INDEX IF NOT EXISTS idx_documents_shop_docdate ON documents(shop_id, deleted_at, doc_date DESC, id DESC);
UPDATE jobsheets SET share_token = substr(md5(id::text || '-' || random()::text || '-' || clock_timestamp()::text), 1, 24) WHERE share_token IS NULL;
