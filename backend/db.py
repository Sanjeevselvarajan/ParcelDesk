import os
import sqlite3
import tempfile
import uuid
from datetime import datetime, timedelta, timezone
from werkzeug.security import generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_DB_PATH = os.path.join(BASE_DIR, "parcel_service.db")


def get_db_path() -> str:
    if os.environ.get("PARCEL_DB_PATH"):
        return os.environ["PARCEL_DB_PATH"]
    if os.environ.get("VERCEL") or not os.access(BASE_DIR, os.W_OK):
        return os.path.join(tempfile.gettempdir(), "parcel_service.db")
    return DEFAULT_DB_PATH


def get_connection() -> sqlite3.Connection:
    db_path = get_db_path()
    db_dir = os.path.dirname(db_path)
    if db_dir:
        os.makedirs(db_dir, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def init_db() -> None:
    conn = get_connection()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'customer',
                full_name TEXT DEFAULT '',
                email TEXT DEFAULT '',
                created_at TEXT DEFAULT ''
            )
            """
        )
        _ensure_column(conn, "users", "full_name", "TEXT DEFAULT ''")
        _ensure_column(conn, "users", "email", "TEXT DEFAULT ''")
        _ensure_column(conn, "users", "created_at", "TEXT DEFAULT ''")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS parcels (
                id TEXT PRIMARY KEY,
                tracking_number TEXT UNIQUE,
                description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Pending Pickup',
                origin TEXT DEFAULT '',
                destination TEXT DEFAULT '',
                current_location TEXT DEFAULT '',
                weight_kg REAL DEFAULT 1.0,
                estimated_delivery TEXT DEFAULT '',
                recipient_name TEXT DEFAULT '',
                recipient_phone TEXT DEFAULT '',
                user_id TEXT NOT NULL,
                courier_id TEXT DEFAULT NULL,
                created_at TEXT DEFAULT '',
                updated_at TEXT DEFAULT '',
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY(courier_id) REFERENCES users(id) ON DELETE SET NULL
            )
            """
        )
        _ensure_column(conn, "parcels", "tracking_number", "TEXT")
        _ensure_column(conn, "parcels", "origin", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "destination", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "current_location", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "weight_kg", "REAL DEFAULT 1.0")
        _ensure_column(conn, "parcels", "estimated_delivery", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "recipient_name", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "recipient_phone", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "courier_id", "TEXT DEFAULT NULL")
        _ensure_column(conn, "parcels", "created_at", "TEXT DEFAULT ''")
        _ensure_column(conn, "parcels", "updated_at", "TEXT DEFAULT ''")

        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_parcels_tracking_number
            ON parcels(tracking_number)
            WHERE tracking_number IS NOT NULL
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tracking_events (
                id TEXT PRIMARY KEY,
                parcel_id TEXT NOT NULL,
                status TEXT NOT NULL,
                location TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                updated_by TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY(parcel_id) REFERENCES parcels(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_parcels_user_id ON parcels(user_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_parcels_courier_id ON parcels(courier_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_parcels_status_updated ON parcels(status, updated_at DESC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tracking_events_parcel_id ON tracking_events(parcel_id, created_at ASC)")
        conn.commit()
    finally:
        conn.close()


def seed_demo_data() -> None:
    """Seed initial demo accounts and sample parcels if the database is empty."""
    conn = get_connection()
    try:
        user_count = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()["cnt"]
        if user_count > 0:
            return

        now = datetime.now(timezone.utc)

        def ts(hours_ago: int = 0, days_ahead: int = 0) -> str:
            dt = now - timedelta(hours=hours_ago) + timedelta(days=days_ahead)
            return dt.strftime("%Y-%m-%dT%H:%M:%SZ")

        def date_str(days_ahead: int) -> str:
            return (now + timedelta(days=days_ahead)).strftime("%Y-%m-%d")

        admin_id = str(uuid.uuid4())
        courier_id = str(uuid.uuid4())
        courier2_id = str(uuid.uuid4())
        customer_id = str(uuid.uuid4())

        demo_users = [
            (
                admin_id,
                "admin",
                generate_password_hash("admin123"),
                "admin",
                "Operations Lead",
                "ops@parceldesk.io",
                ts(120),
            ),
            (
                courier_id,
                "courier",
                generate_password_hash("courier123"),
                "courier",
                "Maya Lin",
                "maya.lin@parceldesk.io",
                ts(100),
            ),
            (
                courier2_id,
                "courier2",
                generate_password_hash("courier123"),
                "courier",
                "Devon Brooks",
                "devon.brooks@parceldesk.io",
                ts(95),
            ),
            (
                customer_id,
                "customer",
                generate_password_hash("customer123"),
                "customer",
                "Alex Rivera",
                "alex.rivera@example.com",
                ts(90),
            ),
        ]

        conn.executemany(
            """
            INSERT INTO users (id, username, password, role, full_name, email, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            demo_users,
        )

        parcels = [
            {
                "id": str(uuid.uuid4()),
                "tracking_number": "PT-849201",
                "description": "MacBook Pro 16\" Workstation Kit",
                "status": "Out for Delivery",
                "origin": "San Francisco, CA",
                "destination": "Seattle, WA",
                "current_location": "Seattle North Distribution Hub",
                "weight_kg": 3.4,
                "estimated_delivery": date_str(0),
                "recipient_name": "Jordan Patel",
                "recipient_phone": "+1 (206) 555-0148",
                "user_id": customer_id,
                "courier_id": courier_id,
                "created_at": ts(48),
                "updated_at": ts(2),
                "events": [
                    ("Pending Pickup", "San Francisco, CA", "Shipment label created and scheduled for pickup.", "Alex Rivera", ts(48)),
                    ("Picked Up", "San Francisco, CA", "Collected by courier from sender facility.", "Maya Lin", ts(42)),
                    ("In Transit", "Portland, OR", "Departed regional sorting facility heading north.", "Operations Lead", ts(18)),
                    ("Out for Delivery", "Seattle North Distribution Hub", "Loaded onto delivery vehicle for final drop-off.", "Maya Lin", ts(2)),
                ],
            },
            {
                "id": str(uuid.uuid4()),
                "tracking_number": "PT-512094",
                "description": "Precision Camera Lens & Tripod Case",
                "status": "In Transit",
                "origin": "Austin, TX",
                "destination": "Chicago, IL",
                "current_location": "Kansas City Transit Center",
                "weight_kg": 4.8,
                "estimated_delivery": date_str(2),
                "recipient_name": "Elena Rostova",
                "recipient_phone": "+1 (312) 555-0192",
                "user_id": customer_id,
                "courier_id": courier2_id,
                "created_at": ts(30),
                "updated_at": ts(6),
                "events": [
                    ("Pending Pickup", "Austin, TX", "Order packed and awaiting carrier scan.", "Alex Rivera", ts(30)),
                    ("Picked Up", "Austin, TX", "Parcel scanned at Austin pickup locker.", "Devon Brooks", ts(24)),
                    ("In Transit", "Kansas City Transit Center", "Arrived at Midwest sorting hub; on schedule.", "Operations Lead", ts(6)),
                ],
            },
            {
                "id": str(uuid.uuid4()),
                "tracking_number": "PT-330715",
                "description": "Ergonomic Mechanical Keyboard & Desk Mat",
                "status": "Delivered",
                "origin": "New York, NY",
                "destination": "Boston, MA",
                "current_location": "Boston Back Bay Reception",
                "weight_kg": 1.9,
                "estimated_delivery": date_str(-1),
                "recipient_name": "Samira Chen",
                "recipient_phone": "+1 (617) 555-0115",
                "user_id": customer_id,
                "courier_id": courier_id,
                "created_at": ts(72),
                "updated_at": ts(12),
                "events": [
                    ("Pending Pickup", "New York, NY", "Shipping manifest registered.", "Alex Rivera", ts(72)),
                    ("Picked Up", "New York, NY", "Courier picked up parcel in Midtown.", "Maya Lin", ts(64)),
                    ("In Transit", "Hartford, CT", "Cleared interstate transfer hub.", "Operations Lead", ts(36)),
                    ("Out for Delivery", "Boston, MA", "With local courier on route #14.", "Maya Lin", ts(16)),
                    ("Delivered", "Boston Back Bay Reception", "Signed by front desk recipient S. Chen.", "Maya Lin", ts(12)),
                ],
            },
            {
                "id": str(uuid.uuid4()),
                "tracking_number": "PT-907442",
                "description": "Medical Lab Calibration Sensors (Fragile)",
                "status": "Pending Pickup",
                "origin": "Denver, CO",
                "destination": "Phoenix, AZ",
                "current_location": "Denver Warehouse Bay 4",
                "weight_kg": 2.2,
                "estimated_delivery": date_str(4),
                "recipient_name": "Dr. Marcus Vance",
                "recipient_phone": "+1 (602) 555-0184",
                "user_id": customer_id,
                "courier_id": None,
                "created_at": ts(3),
                "updated_at": ts(3),
                "events": [
                    ("Pending Pickup", "Denver Warehouse Bay 4", "Fragile handling requested; awaiting courier assignment.", "Alex Rivera", ts(3)),
                ],
            },
        ]

        for parcel in parcels:
            conn.execute(
                """
                INSERT INTO parcels (
                    id, tracking_number, description, status, origin, destination,
                    current_location, weight_kg, estimated_delivery, recipient_name,
                    recipient_phone, user_id, courier_id, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    parcel["id"],
                    parcel["tracking_number"],
                    parcel["description"],
                    parcel["status"],
                    parcel["origin"],
                    parcel["destination"],
                    parcel["current_location"],
                    parcel["weight_kg"],
                    parcel["estimated_delivery"],
                    parcel["recipient_name"],
                    parcel["recipient_phone"],
                    parcel["user_id"],
                    parcel["courier_id"],
                    parcel["created_at"],
                    parcel["updated_at"],
                ),
            )
            for status, location, notes, updated_by, created_at in parcel["events"]:
                conn.execute(
                    """
                    INSERT INTO tracking_events (id, parcel_id, status, location, notes, updated_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid.uuid4()), parcel["id"], status, location, notes, updated_by, created_at),
                )

        conn.commit()
    finally:
        conn.close()
