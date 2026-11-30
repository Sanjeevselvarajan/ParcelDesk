import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from functools import wraps
from typing import Optional

import jwt
from dotenv import load_dotenv
from flask import Flask, g, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash

from db import get_connection, init_db, seed_demo_data, utc_now_iso

load_dotenv()

VALID_ROLES = {"customer", "courier", "admin"}
VALID_STATUSES = [
    "Pending Pickup",
    "Picked Up",
    "In Transit",
    "Out for Delivery",
    "Delivered",
    "Exception",
    "Cancelled",
]

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIST_DIR = os.path.abspath(os.path.join(BASE_DIR, "..", "frontend", "dist"))


def create_app(test_config: Optional[dict] = None) -> Flask:
    app = Flask(__name__, static_folder=None)
    app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "parceldesk-dev-secret-key-change-me")
    app.config["JWT_EXPIRES_HOURS"] = int(os.environ.get("JWT_EXPIRES_HOURS", "24"))

    if test_config:
        app.config.update(test_config)

    cors_raw = os.environ.get("CORS_ORIGINS", "*").strip()
    cors_origins = "*" if cors_raw == "*" else [o.strip() for o in cors_raw.split(",") if o.strip()]
    CORS(app, resources={r"/*": {"origins": cors_origins}})

    init_db()
    if app.config.get("SEED_DEMO_DATA", True):
        seed_demo_data()

    def _generate_token(user_row: sqlite3.Row) -> str:
        payload = {
            "sub": user_row["id"],
            "username": user_row["username"],
            "role": user_row["role"],
            "exp": datetime.now(timezone.utc) + timedelta(hours=app.config["JWT_EXPIRES_HOURS"]),
        }
        return jwt.encode(payload, app.config["SECRET_KEY"], algorithm="HS256")

    def _serialize_user(user_row: sqlite3.Row) -> dict:
        return {
            "id": user_row["id"],
            "username": user_row["username"],
            "role": user_row["role"],
            "full_name": user_row["full_name"] or user_row["username"],
            "email": user_row["email"] or "",
            "created_at": user_row["created_at"] or "",
        }

    def _serialize_event(ev_row: sqlite3.Row) -> dict:
        return {
            "id": ev_row["id"],
            "parcel_id": ev_row["parcel_id"],
            "status": ev_row["status"],
            "location": ev_row["location"] or "",
            "notes": ev_row["notes"] or "",
            "updated_by": ev_row["updated_by"] or "",
            "created_at": ev_row["created_at"],
        }

    PARCEL_SELECT_SQL = """
        SELECT p.*,
               COALESCE(NULLIF(o.full_name, ''), o.username, '') AS joined_sender_name,
               CASE
                   WHEN c.id IS NOT NULL THEN COALESCE(NULLIF(c.full_name, ''), c.username)
                   ELSE NULL
               END AS joined_courier_name
        FROM parcels p
        LEFT JOIN users o ON p.user_id = o.id
        LEFT JOIN users c ON p.courier_id = c.id
    """

    def _serialize_parcel(conn: sqlite3.Connection, row: sqlite3.Row, include_events: bool = False) -> dict:
        row_keys = row.keys()
        if "joined_sender_name" in row_keys:
            sender_name = row["joined_sender_name"] or ""
            courier_name = row["joined_courier_name"]
        else:
            owner = conn.execute(
                "SELECT username, full_name FROM users WHERE id = ?",
                (row["user_id"],),
            ).fetchone()
            courier = None
            if row["courier_id"]:
                courier = conn.execute(
                    "SELECT id, username, full_name FROM users WHERE id = ?",
                    (row["courier_id"],),
                ).fetchone()
            sender_name = (owner["full_name"] or owner["username"]) if owner else ""
            courier_name = (courier["full_name"] or courier["username"]) if courier else None

        parcel = {
            "id": row["id"],
            "tracking_number": row["tracking_number"] or row["id"][:8].upper(),
            "description": row["description"],
            "status": row["status"],
            "origin": row["origin"] or "",
            "destination": row["destination"] or "",
            "current_location": row["current_location"] or "",
            "weight_kg": row["weight_kg"] if row["weight_kg"] is not None else 1.0,
            "estimated_delivery": row["estimated_delivery"] or "",
            "recipient_name": row["recipient_name"] or "",
            "recipient_phone": row["recipient_phone"] or "",
            "user_id": row["user_id"],
            "sender_name": sender_name,
            "courier_id": row["courier_id"],
            "courier_name": courier_name,
            "created_at": row["created_at"] or "",
            "updated_at": row["updated_at"] or "",
        }

        if include_events:
            events = conn.execute(
                """
                SELECT * FROM tracking_events
                WHERE parcel_id = ?
                ORDER BY created_at ASC, rowid ASC
                """,
                (row["id"],),
            ).fetchall()
            parcel["events"] = [_serialize_event(e) for e in events]

        return parcel

    def _generate_tracking_number(conn: sqlite3.Connection) -> str:
        for _ in range(10):
            candidate = f"PT-{secrets.randbelow(900000) + 100000}"
            exists = conn.execute(
                "SELECT 1 FROM parcels WHERE tracking_number = ?", (candidate,)
            ).fetchone()
            if not exists:
                return candidate
        return f"PT-{uuid.uuid4().hex[:6].upper()}"

    def _verify_password(stored_password: str, provided_password: str) -> bool:
        if stored_password.startswith(("pbkdf2:", "scrypt:")):
            return check_password_hash(stored_password, provided_password)
        return secrets.compare_digest(stored_password, provided_password)

    def auth_required(roles: Optional[set] = None):
        def decorator(fn):
            @wraps(fn)
            def wrapper(*args, **kwargs):
                auth_header = request.headers.get("Authorization", "")
                if not auth_header.startswith("Bearer "):
                    return jsonify({"error": "Authentication token required"}), 401
                token = auth_header.split(" ", 1)[1].strip()
                try:
                    payload = jwt.decode(token, app.config["SECRET_KEY"], algorithms=["HS256"])
                except jwt.ExpiredSignatureError:
                    return jsonify({"error": "Session expired. Please log in again."}), 401
                except jwt.InvalidTokenError:
                    return jsonify({"error": "Invalid authentication token"}), 401

                conn = get_connection()
                try:
                    user = conn.execute(
                        "SELECT * FROM users WHERE id = ?", (payload["sub"],)
                    ).fetchone()
                finally:
                    conn.close()

                if not user:
                    return jsonify({"error": "User account not found"}), 401
                if roles and user["role"] not in roles:
                    return jsonify({"error": "Insufficient permissions"}), 403

                g.current_user = user
                return fn(*args, **kwargs)

            return wrapper

        return decorator

    @app.route("/api/health", methods=["GET"])
    def health():
        return jsonify({"status": "ok", "service": "parcel-tracking-api", "statuses": VALID_STATUSES})

    def _handle_register():
        data = request.get_json(silent=True) or {}
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        role = (data.get("role") or "customer").strip().lower()
        full_name = (data.get("full_name") or "").strip() or username
        email = (data.get("email") or "").strip()

        if not username or len(username) < 3:
            return jsonify({"error": "Username must be at least 3 characters"}), 400
        if not password or len(password) < 4:
            return jsonify({"error": "Password must be at least 4 characters"}), 400
        if role not in {"customer", "courier"}:
            return jsonify({"error": "Role must be 'customer' or 'courier'"}), 400

        user_id = str(uuid.uuid4())
        created_at = utc_now_iso()
        password_hash = generate_password_hash(password)

        conn = get_connection()
        try:
            conn.execute(
                """
                INSERT INTO users (id, username, password, role, full_name, email, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (user_id, username, password_hash, role, full_name, email, created_at),
            )
            conn.commit()
            user = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        except sqlite3.IntegrityError:
            return jsonify({"error": "Username already exists"}), 400
        finally:
            conn.close()

        token = _generate_token(user)
        return (
            jsonify(
                {
                    "message": "User registered successfully",
                    "id": user_id,
                    "token": token,
                    "user": _serialize_user(user),
                }
            ),
            201,
        )

    @app.route("/api/auth/register", methods=["POST"])
    @app.route("/register", methods=["POST"])
    def register():
        return _handle_register()

    def _handle_login():
        data = request.get_json(silent=True) or {}
        username = (data.get("username") or "").strip()
        password = data.get("password") or ""
        requested_role = (data.get("role") or "").strip().lower()

        if not username or not password:
            return jsonify({"error": "Username and password are required"}), 400

        conn = get_connection()
        try:
            user = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            if not user or not _verify_password(user["password"], password):
                return jsonify({"error": "Invalid username or password"}), 401
            if requested_role and user["role"] != requested_role:
                return jsonify({"error": f"Account is registered as '{user['role']}', not '{requested_role}'"}), 401

            # Automatically upgrade legacy plaintext passwords on successful login.
            if not user["password"].startswith(("pbkdf2:", "scrypt:")):
                conn.execute(
                    "UPDATE users SET password = ? WHERE id = ?",
                    (generate_password_hash(password), user["id"]),
                )
                conn.commit()
                user = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()

            token = _generate_token(user)
            return jsonify(
                {
                    "message": "Login successful",
                    "id": user["id"],
                    "token": token,
                    "user": _serialize_user(user),
                }
            )
        finally:
            conn.close()

    @app.route("/api/auth/login", methods=["POST"])
    @app.route("/login", methods=["POST"])
    def login():
        return _handle_login()

    @app.route("/api/auth/me", methods=["GET"])
    @auth_required()
    def get_me():
        return jsonify({"user": _serialize_user(g.current_user)})

    @app.route("/api/users/couriers", methods=["GET"])
    @auth_required({"admin"})
    def list_couriers():
        conn = get_connection()
        try:
            rows = conn.execute(
                "SELECT * FROM users WHERE role = 'courier' ORDER BY full_name ASC, username ASC"
            ).fetchall()
            return jsonify({"couriers": [_serialize_user(r) for r in rows]})
        finally:
            conn.close()

    @app.route("/api/track/<tracking_code>", methods=["GET"])
    def track_parcel_public(tracking_code: str):
        code = tracking_code.strip()
        conn = get_connection()
        try:
            row = conn.execute(
                f"""
                {PARCEL_SELECT_SQL}
                WHERE UPPER(p.tracking_number) = UPPER(?) OR p.id = ?
                """,
                (code, code),
            ).fetchone()
            if not row:
                return jsonify({"error": f"No parcel found for tracking code '{code}'"}), 404
            return jsonify({"parcel": _serialize_parcel(conn, row, include_events=True)})
        finally:
            conn.close()

    @app.route("/api/stats", methods=["GET"])
    @auth_required()
    def get_stats():
        user = g.current_user
        conn = get_connection()
        try:
            if user["role"] == "admin":
                rows = conn.execute("SELECT status, COUNT(*) AS cnt FROM parcels GROUP BY status").fetchall()
            elif user["role"] == "courier":
                rows = conn.execute(
                    "SELECT status, COUNT(*) AS cnt FROM parcels WHERE courier_id = ? OR courier_id IS NULL GROUP BY status",
                    (user["id"],),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT status, COUNT(*) AS cnt FROM parcels WHERE user_id = ? GROUP BY status",
                    (user["id"],),
                ).fetchall()

            counts = {status: 0 for status in VALID_STATUSES}
            total = 0
            for r in rows:
                cnt = r["cnt"]
                counts[r["status"]] = counts.get(r["status"], 0) + cnt
                total += cnt

            return jsonify(
                {
                    "total": total,
                    "pending_pickup": counts["Pending Pickup"],
                    "in_transit": counts["Picked Up"] + counts["In Transit"],
                    "out_for_delivery": counts["Out for Delivery"],
                    "delivered": counts["Delivered"],
                    "exception": counts["Exception"],
                    "cancelled": counts["Cancelled"],
                    "by_status": counts,
                }
            )
        finally:
            conn.close()

    @app.route("/api/parcels", methods=["GET"])
    @auth_required()
    def list_parcels():
        user = g.current_user
        status_filter = (request.args.get("status") or "").strip()
        query_text = (request.args.get("q") or "").strip().lower()

        conn = get_connection()
        try:
            sql = f"{PARCEL_SELECT_SQL} WHERE 1=1"
            params = []

            if user["role"] == "customer":
                sql += " AND p.user_id = ?"
                params.append(user["id"])
            elif user["role"] == "courier":
                sql += " AND (p.courier_id = ? OR p.courier_id IS NULL)"
                params.append(user["id"])

            if status_filter and status_filter != "All":
                sql += " AND p.status = ?"
                params.append(status_filter)

            if query_text:
                sql += (
                    " AND (LOWER(COALESCE(p.tracking_number, '')) LIKE ? "
                    "OR LOWER(p.description) LIKE ? "
                    "OR LOWER(COALESCE(p.destination, '')) LIKE ? "
                    "OR LOWER(COALESCE(p.origin, '')) LIKE ? "
                    "OR LOWER(COALESCE(p.recipient_name, '')) LIKE ?)"
                )
                like_val = f"%{query_text}%"
                params.extend([like_val] * 5)

            sql += " ORDER BY p.updated_at DESC, p.rowid DESC"
            rows = conn.execute(sql, params).fetchall()
            return jsonify({"parcels": [_serialize_parcel(conn, r, include_events=False) for r in rows]})
        finally:
            conn.close()

    @app.route("/api/parcels/<parcel_id>", methods=["GET"])
    @auth_required()
    def get_parcel_detail(parcel_id: str):
        user = g.current_user
        conn = get_connection()
        try:
            row = conn.execute(f"{PARCEL_SELECT_SQL} WHERE p.id = ?", (parcel_id,)).fetchone()
            if not row:
                return jsonify({"error": "Parcel not found"}), 404
            if user["role"] == "customer" and row["user_id"] != user["id"]:
                return jsonify({"error": "Access denied"}), 403
            if user["role"] == "courier" and row["courier_id"] not in (None, user["id"]):
                return jsonify({"error": "Access denied"}), 403
            return jsonify({"parcel": _serialize_parcel(conn, row, include_events=True)})
        finally:
            conn.close()

    def _create_parcel(user_id: str, actor_name: str, data: dict):
        description = (data.get("description") or "").strip()
        if not description:
            return jsonify({"error": "Parcel description is required"}), 400

        origin = (data.get("origin") or "Origin Hub").strip()
        destination = (data.get("destination") or "Destination Hub").strip()
        current_location = (data.get("current_location") or origin).strip()
        recipient_name = (data.get("recipient_name") or "").strip()
        recipient_phone = (data.get("recipient_phone") or "").strip()
        estimated_delivery = (data.get("estimated_delivery") or "").strip()
        courier_id = data.get("courier_id") or None

        try:
            weight_kg = float(data.get("weight_kg", 1.0))
            if weight_kg <= 0:
                return jsonify({"error": "Weight must be greater than 0"}), 400
        except (TypeError, ValueError):
            return jsonify({"error": "Invalid weight value"}), 400

        if not estimated_delivery:
            estimated_delivery = (datetime.now(timezone.utc) + timedelta(days=3)).strftime("%Y-%m-%d")

        parcel_id = str(uuid.uuid4())
        now = utc_now_iso()
        initial_status = (data.get("status") or "Pending Pickup").strip()
        if initial_status not in VALID_STATUSES:
            initial_status = "Pending Pickup"

        conn = get_connection()
        try:
            owner = conn.execute("SELECT id FROM users WHERE id = ?", (user_id,)).fetchone()
            if not owner:
                return jsonify({"error": "User not found"}), 404

            tracking_number = _generate_tracking_number(conn)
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
                    parcel_id,
                    tracking_number,
                    description,
                    initial_status,
                    origin,
                    destination,
                    current_location,
                    weight_kg,
                    estimated_delivery,
                    recipient_name,
                    recipient_phone,
                    user_id,
                    courier_id,
                    now,
                    now,
                ),
            )
            conn.execute(
                """
                INSERT INTO tracking_events (id, parcel_id, status, location, notes, updated_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    parcel_id,
                    initial_status,
                    current_location,
                    (data.get("notes") or "Shipment created and awaiting courier pickup.").strip(),
                    actor_name,
                    now,
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM parcels WHERE id = ?", (parcel_id,)).fetchone()
            return (
                jsonify(
                    {
                        "message": "Parcel created successfully",
                        "id": parcel_id,
                        "tracking_number": tracking_number,
                        "parcel": _serialize_parcel(conn, row, include_events=True),
                    }
                ),
                201,
            )
        finally:
            conn.close()

    @app.route("/api/parcels", methods=["POST"])
    @auth_required()
    def create_parcel_api():
        data = request.get_json(silent=True) or {}
        user = g.current_user
        target_user_id = user["id"]
        if user["role"] == "admin" and data.get("user_id"):
            target_user_id = data["user_id"]
        actor_name = user["full_name"] or user["username"]
        return _create_parcel(target_user_id, actor_name, data)

    @app.route("/api/parcels/<parcel_id>/status", methods=["PATCH"])
    @auth_required({"courier", "admin"})
    def update_parcel_status(parcel_id: str):
        data = request.get_json(silent=True) or {}
        new_status = (data.get("status") or "").strip()
        location = (data.get("location") or data.get("current_location") or "").strip()
        notes = (data.get("notes") or "").strip()

        if new_status not in VALID_STATUSES:
            return jsonify({"error": f"Invalid status. Must be one of: {', '.join(VALID_STATUSES)}"}), 400

        user = g.current_user
        conn = get_connection()
        try:
            row = conn.execute("SELECT * FROM parcels WHERE id = ?", (parcel_id,)).fetchone()
            if not row:
                return jsonify({"error": "Parcel not found"}), 404

            if user["role"] == "courier" and row["courier_id"] not in (None, user["id"]):
                return jsonify({"error": "This parcel is assigned to another courier"}), 403

            updated_location = location or row["current_location"] or row["origin"]
            assigned_courier_id = row["courier_id"]
            if user["role"] == "courier" and not assigned_courier_id:
                assigned_courier_id = user["id"]

            now = utc_now_iso()
            conn.execute(
                """
                UPDATE parcels
                SET status = ?, current_location = ?, courier_id = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_status, updated_location, assigned_courier_id, now, parcel_id),
            )
            conn.execute(
                """
                INSERT INTO tracking_events (id, parcel_id, status, location, notes, updated_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    parcel_id,
                    new_status,
                    updated_location,
                    notes or f"Status updated to {new_status}.",
                    user["full_name"] or user["username"],
                    now,
                ),
            )
            conn.commit()
            updated_row = conn.execute("SELECT * FROM parcels WHERE id = ?", (parcel_id,)).fetchone()
            return jsonify(
                {
                    "message": "Parcel status updated",
                    "parcel": _serialize_parcel(conn, updated_row, include_events=True),
                }
            )
        finally:
            conn.close()

    @app.route("/api/parcels/<parcel_id>/assign", methods=["PATCH"])
    @auth_required({"admin"})
    def assign_courier(parcel_id: str):
        data = request.get_json(silent=True) or {}
        courier_id = data.get("courier_id") or None
        conn = get_connection()
        try:
            row = conn.execute("SELECT * FROM parcels WHERE id = ?", (parcel_id,)).fetchone()
            if not row:
                return jsonify({"error": "Parcel not found"}), 404

            courier_name = "Unassigned"
            if courier_id:
                courier = conn.execute(
                    "SELECT id, username, full_name FROM users WHERE id = ? AND role = 'courier'",
                    (courier_id,),
                ).fetchone()
                if not courier:
                    return jsonify({"error": "Courier not found"}), 404
                courier_name = courier["full_name"] or courier["username"]

            now = utc_now_iso()
            conn.execute(
                "UPDATE parcels SET courier_id = ?, updated_at = ? WHERE id = ?",
                (courier_id, now, parcel_id),
            )
            conn.execute(
                """
                INSERT INTO tracking_events (id, parcel_id, status, location, notes, updated_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    parcel_id,
                    row["status"],
                    row["current_location"] or row["origin"],
                    f"Assigned to courier {courier_name}." if courier_id else "Courier assignment cleared.",
                    g.current_user["full_name"] or g.current_user["username"],
                    now,
                ),
            )
            conn.commit()
            updated = conn.execute("SELECT * FROM parcels WHERE id = ?", (parcel_id,)).fetchone()
            return jsonify(
                {
                    "message": "Courier updated",
                    "parcel": _serialize_parcel(conn, updated, include_events=True),
                }
            )
        finally:
            conn.close()

    @app.route("/api/parcels/<parcel_id>", methods=["DELETE"])
    @auth_required()
    def delete_parcel(parcel_id: str):
        user = g.current_user
        conn = get_connection()
        try:
            row = conn.execute("SELECT * FROM parcels WHERE id = ?", (parcel_id,)).fetchone()
            if not row:
                return jsonify({"error": "Parcel not found"}), 404

            if user["role"] != "admin":
                if row["user_id"] != user["id"]:
                    return jsonify({"error": "Access denied"}), 403
                if row["status"] not in ("Pending Pickup", "Cancelled"):
                    return jsonify({"error": "Only Pending Pickup or Cancelled parcels can be deleted by customer"}), 400

            conn.execute("DELETE FROM parcels WHERE id = ?", (parcel_id,))
            conn.commit()
            return jsonify({"message": "Parcel deleted successfully"})
        finally:
            conn.close()

    # Legacy endpoints preserved for backward compatibility
    @app.route("/parcels", methods=["POST"])
    def legacy_add_parcel():
        data = request.get_json(silent=True) or {}
        user_id = data.get("user_id")
        if not user_id:
            return jsonify({"error": "user_id is required"}), 400
        return _create_parcel(user_id, "System", {**data, "status": data.get("status", "In Transit")})

    @app.route("/parcels/<user_id>", methods=["GET"])
    def legacy_get_parcels(user_id: str):
        conn = get_connection()
        try:
            rows = conn.execute("SELECT * FROM parcels WHERE user_id = ?", (user_id,)).fetchall()
            return jsonify([_serialize_parcel(conn, r, include_events=False) for r in rows])
        finally:
            conn.close()

    PROJECT_ROOT_DIR = os.path.abspath(os.path.join(BASE_DIR, ".."))

    @app.route("/ParcelDesk_Project_Guide.pdf", methods=["GET"])
    def download_project_guide():
        guide_path = os.path.join(PROJECT_ROOT_DIR, "ParcelDesk_Project_Guide.pdf")
        if not os.path.isfile(guide_path):
            return jsonify({"error": "Project guide PDF not found"}), 404
        return send_from_directory(
            PROJECT_ROOT_DIR,
            "ParcelDesk_Project_Guide.pdf",
            as_attachment=True,
            download_name="ParcelDesk_Project_Guide.pdf",
        )

    # Serve built frontend SPA when available, otherwise provide helpful API landing info
    if os.path.isdir(FRONTEND_DIST_DIR):
        @app.route("/", defaults={"path": ""})
        @app.route("/<path:path>")
        def serve_spa(path: str):
            if path == "api" or path.startswith("api/"):
                return jsonify({"error": "API endpoint not found"}), 404
            candidate = os.path.join(FRONTEND_DIST_DIR, path)
            if path and os.path.isfile(candidate):
                return send_from_directory(FRONTEND_DIST_DIR, path)
            return send_from_directory(FRONTEND_DIST_DIR, "index.html")
    else:
        @app.route("/", methods=["GET"])
        def api_index():
            return jsonify(
                {
                    "service": "ParcelDesk API",
                    "status": "running",
                    "health": "/api/health",
                    "public_track_example": "/api/track/PT-849201",
                    "note": "Frontend build not found in frontend/dist. Run 'npm install && npm run dev' (or 'npm run build') inside frontend/.",
                }
            )

    @app.errorhandler(404)
    def handle_not_found(err):
        if request.path.startswith("/api/"):
            return jsonify({"error": "API endpoint not found"}), 404
        return err

    return app


app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    default_host = "0.0.0.0" if os.environ.get("PORT") else "127.0.0.1"
    host = os.environ.get("HOST", default_host)
    default_debug = "0" if os.environ.get("PORT") else "1"
    debug_mode = os.environ.get("FLASK_DEBUG", default_debug).lower() in {"1", "true", "yes"}
    app.run(host=host, port=port, debug=debug_mode)
