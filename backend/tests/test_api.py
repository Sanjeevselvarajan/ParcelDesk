import os
import sys
import tempfile
import unittest

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import create_app


class ParcelApiTestCase(unittest.TestCase):
    def setUp(self):
        self.db_fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.environ["PARCEL_DB_PATH"] = self.db_path
        self.app = create_app({"TESTING": True, "SEED_DEMO_DATA": True})
        self.client = self.app.test_client()

    def tearDown(self):
        os.environ.pop("PARCEL_DB_PATH", None)
        os.close(self.db_fd)
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def _login(self, username, password):
        resp = self.client.post(
            "/api/auth/login",
            json={"username": username, "password": password},
        )
        self.assertEqual(resp.status_code, 200, resp.get_json())
        return resp.get_json()

    def test_health_and_public_tracking(self):
        index = self.client.get("/")
        self.assertEqual(index.status_code, 200)

        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.get_json()["status"], "ok")

        # Seeded parcel should be publicly trackable without authentication
        track = self.client.get("/api/track/PT-849201")
        self.assertEqual(track.status_code, 200)
        parcel = track.get_json()["parcel"]
        self.assertEqual(parcel["tracking_number"], "PT-849201")
        self.assertGreaterEqual(len(parcel["events"]), 4)

        missing = self.client.get("/api/track/PT-000000")
        self.assertEqual(missing.status_code, 404)

    def test_register_login_and_parcel_lifecycle(self):
        reg = self.client.post(
            "/api/auth/register",
            json={
                "username": "newuser",
                "password": "secret123",
                "role": "customer",
                "full_name": "New User",
                "email": "new@example.com",
            },
        )
        self.assertEqual(reg.status_code, 201)
        token = reg.get_json()["token"]
        headers = {"Authorization": f"Bearer {token}"}

        # Create parcel
        created = self.client.post(
            "/api/parcels",
            headers=headers,
            json={
                "description": "Studio Headphones",
                "origin": "Los Angeles, CA",
                "destination": "Miami, FL",
                "weight_kg": 1.5,
                "recipient_name": "Taylor Swift",
                "recipient_phone": "+1 305-555-0101",
            },
        )
        self.assertEqual(created.status_code, 201)
        parcel_data = created.get_json()["parcel"]
        parcel_id = parcel_data["id"]
        tracking_num = parcel_data["tracking_number"]
        self.assertTrue(tracking_num.startswith("PT-"))
        self.assertEqual(parcel_data["status"], "Pending Pickup")

        # Customer cannot update status directly
        forbidden = self.client.patch(
            f"/api/parcels/{parcel_id}/status",
            headers=headers,
            json={"status": "In Transit", "location": "Phoenix Hub"},
        )
        self.assertEqual(forbidden.status_code, 403)

        # Courier updates status
        courier_auth = self._login("courier", "courier123")
        courier_headers = {"Authorization": f"Bearer {courier_auth['token']}"}
        updated = self.client.patch(
            f"/api/parcels/{parcel_id}/status",
            headers=courier_headers,
            json={
                "status": "In Transit",
                "location": "Dallas Sorting Hub",
                "notes": "Departed west coast hub.",
            },
        )
        self.assertEqual(updated.status_code, 200)
        updated_parcel = updated.get_json()["parcel"]
        self.assertEqual(updated_parcel["status"], "In Transit")
        self.assertEqual(updated_parcel["current_location"], "Dallas Sorting Hub")
        self.assertEqual(len(updated_parcel["events"]), 2)

        # Customer cannot delete an In Transit parcel
        cannot_delete = self.client.delete(f"/api/parcels/{parcel_id}", headers=headers)
        self.assertEqual(cannot_delete.status_code, 400)

        # Admin can assign courier and delete parcel
        admin_auth = self._login("admin", "admin123")
        admin_headers = {"Authorization": f"Bearer {admin_auth['token']}"}
        couriers = self.client.get("/api/users/couriers", headers=admin_headers).get_json()["couriers"]
        self.assertGreaterEqual(len(couriers), 2)

        deleted = self.client.delete(f"/api/parcels/{parcel_id}", headers=admin_headers)
        self.assertEqual(deleted.status_code, 200)

    def test_stats_and_filtering(self):
        customer_auth = self._login("customer", "customer123")
        headers = {"Authorization": f"Bearer {customer_auth['token']}"}

        stats = self.client.get("/api/stats", headers=headers)
        self.assertEqual(stats.status_code, 200)
        self.assertEqual(stats.get_json()["total"], 4)

        filtered = self.client.get("/api/parcels?status=Delivered", headers=headers)
        self.assertEqual(filtered.status_code, 200)
        self.assertEqual(len(filtered.get_json()["parcels"]), 1)

        searched = self.client.get("/api/parcels?q=MacBook", headers=headers)
        self.assertEqual(searched.status_code, 200)
        self.assertEqual(len(searched.get_json()["parcels"]), 1)

    def test_courier_assignment_and_permissions(self):
        admin_auth = self._login("admin", "admin123")
        admin_headers = {"Authorization": f"Bearer {admin_auth['token']}"}

        customer_auth = self._login("customer", "customer123")
        customer_headers = {"Authorization": f"Bearer {customer_auth['token']}"}

        # Create parcel as customer
        created = self.client.post(
            "/api/parcels",
            headers=customer_headers,
            json={
                "description": "Server Rack Unit",
                "origin": "Austin, TX",
                "destination": "Atlanta, GA",
            },
        )
        self.assertEqual(created.status_code, 201)
        parcel_id = created.get_json()["id"]

        couriers = self.client.get("/api/users/couriers", headers=admin_headers).get_json()["couriers"]
        courier1 = next(c for c in couriers if c["username"] == "courier")
        courier2 = next(c for c in couriers if c["username"] == "courier2")

        # Customer cannot assign courier
        forbidden_assign = self.client.patch(
            f"/api/parcels/{parcel_id}/assign",
            headers=customer_headers,
            json={"courier_id": courier1["id"]},
        )
        self.assertEqual(forbidden_assign.status_code, 403)

        # Admin assigns courier1
        assigned = self.client.patch(
            f"/api/parcels/{parcel_id}/assign",
            headers=admin_headers,
            json={"courier_id": courier1["id"]},
        )
        self.assertEqual(assigned.status_code, 200)
        self.assertEqual(assigned.get_json()["parcel"]["courier_id"], courier1["id"])

        # Another courier cannot update a parcel assigned to courier1
        courier2_auth = self._login("courier2", "courier123")
        courier2_headers = {"Authorization": f"Bearer {courier2_auth['token']}"}
        blocked_update = self.client.patch(
            f"/api/parcels/{parcel_id}/status",
            headers=courier2_headers,
            json={"status": "Picked Up", "location": "Austin Hub"},
        )
        self.assertEqual(blocked_update.status_code, 403)

        # Unknown API route returns JSON 404 even when frontend/dist exists
        missing_api = self.client.get("/api/does-not-exist")
        self.assertEqual(missing_api.status_code, 404)
        self.assertIn("error", missing_api.get_json())


if __name__ == "__main__":
    unittest.main()
