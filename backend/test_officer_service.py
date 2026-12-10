import copy
import jwt
import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from pymongo.errors import DuplicateKeyError
from fastapi.testclient import TestClient

from app.services import officer_service
from app.services.officer_security_services import reset_officer_security_services_for_tests


class FakeResult:
    def __init__(self, matched_count, modified_count):
        self.matched_count = matched_count
        self.modified_count = modified_count


class FakeCursor:
    def __init__(self, records):
        self.records = records

    def sort(self, key, direction):
        self.records.sort(key=lambda item: item[key], reverse=direction < 0)
        return self

    def __iter__(self):
        return iter(self.records)


class FakeCollection:
    def __init__(self):
        self.records = []

    def create_index(self, *_args, **_kwargs):
        return None

    @staticmethod
    def _matches(record, query):
        for key, expected in query.items():
            actual = record.get(key)
            if isinstance(expected, dict):
                if "$gt" in expected and (
                    actual is None or actual <= expected["$gt"]
                ):
                    return False
                if "$exists" in expected and (key in record) != expected["$exists"]:
                    return False
            elif actual != expected:
                return False
        return True

    def insert_one(self, record):
        if any(
            item.get("officer_id") == record["officer_id"]
            or item.get("activation_code_hash") == record["activation_code_hash"]
            for item in self.records
        ):
            raise DuplicateKeyError("duplicate key")
        stored = copy.deepcopy(record)
        stored["_id"] = len(self.records) + 1
        self.records.append(stored)

    def find_one(self, query, _projection=None):
        return next(
            (copy.deepcopy(item) for item in self.records if self._matches(item, query)),
            None,
        )

    def update_one(self, query, update):
        for item in self.records:
            if self._matches(item, query):
                item.update(copy.deepcopy(update.get("$set", {})))
                for key in update.get("$unset", {}):
                    item.pop(key, None)
                return FakeResult(1, 1)
        return FakeResult(0, 0)

    def find_one_and_update(self, query, update, return_document=None):
        del return_document
        for item in self.records:
            if self._matches(item, query):
                item.update(copy.deepcopy(update.get("$set", {})))
                for key in update.get("$unset", {}):
                    item.pop(key, None)
                return copy.deepcopy(item)
        return None

    def find(self):
        return FakeCursor([copy.deepcopy(item) for item in self.records])


class OfficerActivationTests(unittest.TestCase):
    def setUp(self):
        self.original_collection = officer_service.officers_collection
        self.original_indexes_ready = officer_service._indexes_ready
        self.original_departments = officer_service.departments_collection
        self.original_regions = officer_service.regions_collection
        self.collection = FakeCollection()
        officer_service.officers_collection = self.collection
        officer_service.departments_collection = FakeCollection()
        officer_service.regions_collection = FakeCollection()
        officer_service._indexes_ready = False
        self.environment = patch.dict(os.environ, {
            "APP_ENV": "testing",
            "OFFICER_ACTIVATION_SECRET": "activation-test-secret-with-32-chars",
            "OFFICER_ACTIVATION_CODE_EXPIRY_HOURS": "24",
        })
        self.environment.start()
        self.addCleanup(self.environment.stop)
        reset_officer_security_services_for_tests()

    def tearDown(self):
        officer_service.officers_collection = self.original_collection
        officer_service.departments_collection = self.original_departments
        officer_service.regions_collection = self.original_regions
        officer_service._indexes_ready = self.original_indexes_ready
        reset_officer_security_services_for_tests()

    def create_account(self, code="a" * 64):
        return officer_service.create_officer(
            officer_id="OFF-2001",
            name="Test Officer",
            email="officer@example.com",
            phone="+91 90000 00001",
            department="Roads",
            region="North",
            status="Active",
            activation_code=code,
        )

    def test_activation_code_is_hashed_single_use_and_password_is_hashed(self):
        result = self.create_account()
        stored = self.collection.records[0]
        self.assertNotIn("activation_code_hash", result)
        self.assertNotIn("password_hash", result)
        self.assertNotEqual(stored["activation_code_hash"], "a" * 64)
        self.assertFalse(stored["activated"])

        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.verify_officer_activation("OFF-2001", "b" * 64)

        first_token = officer_service.verify_officer_activation("off-2001", "a" * 64)
        second_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.activate_officer(first_token, "secure-password")

        activated = officer_service.activate_officer(second_token, "secure-password")
        stored = self.collection.records[0]
        self.assertEqual(activated["activation_status"], "Activated")
        self.assertTrue(stored["activated"])
        self.assertNotIn("activation_code_hash", stored)
        self.assertNotIn("setup_token_hash", stored)
        self.assertNotEqual(stored["password_hash"], "secure-password")
        self.assertEqual(
            officer_service.authenticate_officer("OFF-2001", "secure-password")["id"],
            "OFF-2001",
        )
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.verify_officer_activation("OFF-2001", "a" * 64)

    def test_expired_code_and_already_activated_account_are_rejected(self):
        self.create_account()
        self.collection.records[0]["activation_code_expires_at"] = datetime(
            2000, 1, 1, tzinfo=timezone.utc
        )
        with self.assertRaisesRegex(officer_service.OfficerServiceError, "incorrect or expired"):
            officer_service.verify_officer_activation("OFF-2001", "a" * 64)

        self.collection.records[0]["activation_code_expires_at"] = datetime.max.replace(
            tzinfo=timezone.utc
        )
        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.activate_officer(setup_token, "secure-password")
        with self.assertRaisesRegex(officer_service.OfficerServiceError, "incorrect or expired"):
            officer_service.verify_officer_activation("OFF-2001", "a" * 64)

    def test_password_length_is_enforced_by_service(self):
        self.create_account()
        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        with self.assertRaisesRegex(officer_service.OfficerServiceError, "at least 8"):
            officer_service.activate_officer(setup_token, "short")

    def test_admin_can_replace_an_unactivated_code_and_invalidate_setup(self):
        self.create_account()
        old_setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.reset_officer_activation_code("OFF-2001", "b" * 64)

        with self.assertRaisesRegex(officer_service.OfficerServiceError, "invalid or expired"):
            officer_service.activate_officer(old_setup_token, "secure-password")
        with self.assertRaisesRegex(officer_service.OfficerServiceError, "incorrect or expired"):
            officer_service.verify_officer_activation("OFF-2001", "a" * 64)

        new_setup_token = officer_service.verify_officer_activation("OFF-2001", "b" * 64)
        self.assertEqual(
            officer_service.activate_officer(new_setup_token, "secure-password")["activation_status"],
            "Activated",
        )

    def test_officer_profile_update_cannot_change_department_or_region(self):
        self.create_account()
        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.activate_officer(setup_token, "secure-password")

        updated = officer_service.update_officer_profile(
            "OFF-2001",
            {
                "name": " Updated Officer ",
                "email": "UPDATED@example.com",
                "phone": "+91 90000 00002",
                "department": "Unauthorized",
                "region": "Unauthorized",
            },
        )

        self.assertEqual(updated["name"], "Updated Officer")
        self.assertEqual(updated["email"], "updated@example.com")
        self.assertEqual(updated["phone"], "+91 90000 00002")
        self.assertEqual(updated["department"], "Roads")
        self.assertEqual(updated["region"], "North")

    def test_officer_password_change_requires_current_password(self):
        self.create_account()
        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.activate_officer(setup_token, "secure-password")

        with self.assertRaisesRegex(officer_service.OfficerServiceError, "Current password is incorrect"):
            officer_service.change_officer_password(
                "OFF-2001",
                "wrong-password",
                "new-secure-password",
            )

        officer_service.change_officer_password(
            "OFF-2001",
            "secure-password",
            "new-secure-password",
        )
        with self.assertRaisesRegex(officer_service.OfficerServiceError, "Invalid Officer ID or password"):
            officer_service.authenticate_officer("OFF-2001", "secure-password")
        self.assertEqual(
            officer_service.authenticate_officer("OFF-2001", "new-secure-password")["id"],
            "OFF-2001",
        )

    def test_setup_completion_activates_pending_account_without_overwriting_hashes(self):
        now = datetime.now(timezone.utc)
        self.collection.records.append({
            "_id": 20,
            "officer_id": "OFF-2001",
            "name": "Test Officer",
            "email": "officer@example.com",
            "phone_number": "9876543210",
            "department_id": "DEP1001",
            "region_id": "REG1001",
            "status": "pending_setup",
            "setup_code_used": True,
            "setup_code_hash": "obsolete",
            "setup_code_created_at": now,
            "setup_code_expires_at": now + timedelta(hours=1),
            "setup_code_used_at": now,
            "setup_code_attempts": 1,
            "password_hash": None,
        })
        officer_service.departments_collection.records.append({
            "_id": 1,
            "department_id": "DEP1001",
            "department_name": "Roads",
        })
        officer_service.regions_collection.records.append({
            "_id": 1,
            "region_id": "REG1001",
            "region_name": "North",
        })

        result = officer_service.complete_officer_setup(
            "OFF-2001",
            "secure-password",
        )
        stored = self.collection.records[0]

        self.assertEqual(result["department"], "Roads")
        self.assertEqual(result["region"], "North")
        self.assertEqual(result["phone"], "9876543210")
        self.assertTrue(stored["activated"])
        self.assertEqual(stored["status"], "active")
        self.assertTrue(
            officer_service.password_hash.verify(
                "secure-password",
                stored["password_hash"],
            )
        )
        self.assertNotEqual(stored["password_hash"], "secure-password")
        for field in (
            "setup_code_hash",
            "setup_code_created_at",
            "setup_code_expires_at",
            "setup_code_used",
            "setup_code_used_at",
            "setup_code_attempts",
        ):
            self.assertNotIn(field, stored)
        self.assertEqual(
            officer_service.authenticate_officer(
                "OFF-2001",
                "secure-password",
            )["id"],
            "OFF-2001",
        )
        self.assertEqual(
            officer_service.get_active_officer("OFF-2001")["department"],
            "Roads",
        )
        officer_service.update_officer_profile(
            "OFF-2001",
            {"phone": "9123456789"},
        )
        self.assertEqual(stored["phone_number"], "9123456789")
        self.assertNotIn("phone", stored)

        with self.assertRaisesRegex(
            officer_service.OfficerServiceError,
            "already been completed",
        ):
            officer_service.complete_officer_setup(
                "OFF-2001",
                "different-password",
            )
        self.assertTrue(
            officer_service.password_hash.verify(
                "secure-password",
                stored["password_hash"],
            )
        )

    def test_setup_completion_rejects_unused_code_and_existing_password_hash(self):
        for used, existing_hash in ((False, None), (True, "already-hashed")):
            with self.subTest(used=used, existing_hash=existing_hash):
                self.collection.records[:] = [{
                    "_id": 21,
                    "officer_id": "OFF-2001",
                    "status": "pending_setup",
                    "setup_code_used": used,
                    "password_hash": existing_hash,
                }]
                with self.assertRaises(officer_service.OfficerServiceError):
                    officer_service.complete_officer_setup(
                        "OFF-2001",
                        "secure-password",
                    )
                self.assertEqual(
                    self.collection.records[0]["password_hash"],
                    existing_hash,
                )

    def test_legacy_lowercase_active_account_works_across_officer_operations(self):
        self.create_account()
        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.activate_officer(setup_token, "secure-password")
        stored = self.collection.records[0]
        stored["status"] = "active"
        stored.pop("activated")

        authenticated = officer_service.authenticate_officer(
            "OFF-2001",
            "secure-password",
        )
        self.assertTrue(authenticated["activated"])
        self.assertEqual(
            officer_service.get_active_officer("OFF-2001")["id"],
            "OFF-2001",
        )
        officer_service.update_officer_profile(
            "OFF-2001",
            {"name": "Updated Officer"},
        )
        officer_service.change_officer_password(
            "OFF-2001",
            "secure-password",
            "new-secure-password",
        )
        self.assertEqual(
            officer_service.authenticate_officer(
                "OFF-2001",
                "new-secure-password",
            )["id"],
            "OFF-2001",
        )

    def test_pending_and_inactive_accounts_are_rejected_by_all_active_checks(self):
        self.create_account()

        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.authenticate_officer("OFF-2001", "secure-password")
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.get_active_officer("OFF-2001")
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.update_officer_profile(
                "OFF-2001",
                {"name": "Updated Officer"},
            )
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.change_officer_password(
                "OFF-2001",
                "secure-password",
                "new-secure-password",
            )

        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.activate_officer(setup_token, "secure-password")
        self.collection.records[0]["status"] = "inactive"

        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.authenticate_officer("OFF-2001", "secure-password")
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.get_active_officer("OFF-2001")
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.update_officer_profile(
                "OFF-2001",
                {"name": "Updated Officer"},
            )
        with self.assertRaises(officer_service.OfficerServiceError):
            officer_service.change_officer_password(
                "OFF-2001",
                "secure-password",
                "new-secure-password",
            )

    def test_officer_api_protects_profile_and_forbids_assignment_edits(self):
        from fastapi.testclient import TestClient

        from app.main import app
        from app.services.security import create_access_token

        self.create_account()
        setup_token = officer_service.verify_officer_activation("OFF-2001", "a" * 64)
        officer_service.activate_officer(setup_token, "secure-password")

        with patch.dict(os.environ, {"JWT_SECRET": "test-jwt-secret-with-at-least-32-characters"}):
            client = TestClient(app)
            self.assertEqual(client.get("/officers/me").status_code, 401)

            login = client.post(
                "/officers/login",
                json={"officer_id": "OFF-2001", "password": "secure-password"},
            )
            self.assertEqual(login.status_code, 200)
            token = login.json()["access_token"]
            token_payload = jwt.decode(
                token,
                "test-jwt-secret-with-at-least-32-characters",
                algorithms=["HS256"],
            )
            self.assertTrue(token_payload["jti"])
            self.assertTrue(token_payload["session_generation"])
            headers = {"Authorization": f"Bearer {token}"}

            response = client.get("/officers/me", headers=headers)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["user"]["department"], "Roads")

            response = client.get("/officers/me", headers={
                "Authorization": f"Bearer {create_access_token('admin', 'admin')}"
            })
            self.assertEqual(response.status_code, 403)

            response = client.patch(
                "/officers/me",
                headers=headers,
                json={"name": "New Name", "department": "Unauthorized"},
            )
            self.assertEqual(response.status_code, 422)

            response = client.patch(
                "/officers/me",
                headers=headers,
                json={"name": "New Name"},
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["officer"]["name"], "New Name")
            self.assertEqual(response.json()["officer"]["department"], "Roads")

            response = client.post(
                "/officers/me/password",
                headers=headers,
                json={
                    "current_password": "secure-password",
                    "new_password": "new-secure-password",
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(client.get("/officers/me", headers=headers).status_code, 401)

            response = client.post(
                "/officers/OFF-2001/reset-password",
                headers=headers,
                json={"new_password": "different-secure-password"},
            )
            self.assertEqual(response.status_code, 403)

            old_password_login = client.post(
                "/officers/login",
                json={"officer_id": "OFF-2001", "password": "secure-password"},
            )
            self.assertEqual(old_password_login.status_code, 401)
            new_password_login = client.post(
                "/officers/login",
                json={"officer_id": "OFF-2001", "password": "new-secure-password"},
            )
            self.assertEqual(new_password_login.status_code, 200)

            self.collection.records[0]["status"] = "Inactive"
            self.assertEqual(
                client.get(
                    "/officers/me",
                    headers={
                        "Authorization": f"Bearer {new_password_login.json()['access_token']}"
                    },
                ).status_code,
                401,
            )

    def test_login_and_activation_routes_are_rate_limited(self):
        from app.main import app

        with patch.dict(os.environ, {
            "OFFICER_LOGIN_RATE_LIMIT": "1",
            "OFFICER_LOGIN_RATE_WINDOW_SECONDS": "60",
            "OFFICER_ACTIVATION_RATE_LIMIT": "1",
            "OFFICER_ACTIVATION_RATE_WINDOW_SECONDS": "60",
        }):
            reset_officer_security_services_for_tests()
            client = TestClient(app)
            bad_login = {"officer_id": "OFF-2001", "password": "wrong-password"}
            self.assertEqual(client.post("/officers/login", json=bad_login).status_code, 401)
            limited_login = client.post("/officers/login", json=bad_login)
            self.assertEqual(limited_login.status_code, 429)
            self.assertIn("Retry-After", limited_login.headers)

            bad_activation = {
                "officer_id": "OFF-2001",
                "activation_code": "a" * 64,
            }
            self.assertEqual(
                client.post("/officers/verify-activation", json=bad_activation).status_code,
                400,
            )
            self.assertEqual(
                client.post("/officers/verify-activation", json=bad_activation).status_code,
                429,
            )


if __name__ == "__main__":
    unittest.main()
