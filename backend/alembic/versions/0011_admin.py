"""admin panel: notifications to shops, crash reports, Dofida's own sales and expenses

Revision ID: 0011
Revises: 0010
"""

from alembic import op

from app.rls import ROLE, SHOP, USER

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

PLATFORM = f"{ROLE} IN ('admin','system','support')"
ADMIN = f"{ROLE} IN ('admin','system')"


def _rls(table: str, using: str, check: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(f"CREATE POLICY {table}_isolation ON {table} USING ({using}) WITH CHECK ({check})")
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO anylo_app")


def upgrade() -> None:
    x = op.execute
    x("""
    CREATE TABLE notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      title text NOT NULL CHECK (length(trim(title)) > 0),
      body text NOT NULL DEFAULT '',
      action_url text,
      target text NOT NULL CHECK (target IN ('all','shops')),
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz
    )""")
    x("""
    CREATE TABLE notification_targets (
      notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      PRIMARY KEY (notification_id, shop_id)
    )""")
    x("CREATE INDEX notification_targets_shop ON notification_targets (shop_id)")
    x("""
    CREATE TABLE notification_reads (
      notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      shop_id uuid REFERENCES shops(id) ON DELETE CASCADE,
      read_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (notification_id, user_id)
    )""")
    # A shop sees messages sent to everyone or to it; only the platform writes them.
    _rls(
        "notifications",
        f"{PLATFORM} OR target = 'all' OR EXISTS (SELECT 1 FROM notification_targets t"
        f" WHERE t.notification_id = notifications.id AND t.shop_id = {SHOP})",
        PLATFORM,
    )
    _rls("notification_targets", f"{PLATFORM} OR shop_id = {SHOP}", PLATFORM)
    _rls("notification_reads", f"{PLATFORM} OR user_id = {USER}", f"{PLATFORM} OR user_id = {USER}")

    x("""
    CREATE TABLE crash_reports (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      platform text NOT NULL DEFAULT 'android',
      app_version text, os_version text, device text, installation_id text,
      shop_id uuid REFERENCES shops(id) ON DELETE SET NULL,
      message text, stack_trace text,
      report jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    )""")
    x("CREATE INDEX crash_reports_at ON crash_reports (created_at DESC)")
    _rls("crash_reports", PLATFORM, PLATFORM)

    # Dofida's own books (selling Anylo, printers, setup; running costs). Not tenant data: no shop_id.
    x("""
    CREATE TABLE admin_sales (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      title text NOT NULL,
      amount numeric(12,2) NOT NULL CHECK (amount > 0),
      cash_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
      upi_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (upi_amount >= 0),
      due_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (due_amount >= 0),
      shop_id uuid REFERENCES shops(id) ON DELETE SET NULL,
      customer_name text, customer_phone text, note text,
      occurred_on date NOT NULL,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      deleted_by uuid REFERENCES users(id) ON DELETE SET NULL,
      CHECK (cash_amount + upi_amount + due_amount = amount)
    )""")
    x("""
    CREATE TABLE admin_expenses (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      reason text NOT NULL,
      amount numeric(12,2) NOT NULL CHECK (amount > 0),
      payment_method text NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','upi','bank','card')),
      note text,
      occurred_on date NOT NULL,
      created_by uuid REFERENCES users(id) ON DELETE SET NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      deleted_by uuid REFERENCES users(id) ON DELETE SET NULL
    )""")
    _rls("admin_sales", ADMIN, ADMIN)
    _rls("admin_expenses", ADMIN, ADMIN)


def downgrade() -> None:
    op.execute(
        "DROP TABLE IF EXISTS admin_expenses, admin_sales, crash_reports, notification_reads,"
        " notification_targets, notifications CASCADE"
    )
