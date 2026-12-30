import asyncio
import json
import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId

os.environ.setdefault("JWT_SECRET", "officer-test-secret-at-least-32-chars")
os.environ.setdefault("OTP_HASH_SECRET", "officer-test-hmac-secret-at-least-32")

import jwt

from app.main import app
from app.routes.admin_auth_routes import JWT_ALGORITHM, JWT_SECRET
from app.routes import officer_setup_routes
from app.routes.officer_setup_routes import OFFICER_SETUP_AUTH_PURPOSE
from app.services import admin_officer_service, officer_service
from app.services.otp_service import hash_otp


class FakeCollection:
    def __init__(self):
        self.documents = []
        self.lock = threading.Lock()

    def find_one(self, query, _projection=None):
        with self.lock:
            for document in self.documents:
                if self._matches(document, query):
                    return deepcopy(document)
        return None

    def find_one_and_update(self, query, update, return_document=None):
        del return_document
        with self.lock:
            for document in self.documents:
                if not self._matches(document, query):
                    continue
                document.update(deepcopy(update.get("$set", {})))
                for key in update.get("$unset", {}):
                    document.pop(key, None)
                return deepcopy(document)
        return None

    def update_one(self, query, update):
        with self.lock:
            for document in self.documents:
                if not self._matches(document, query):
                    continue
                for key, value in update.get("$inc", {}).items():
                    document[key] = document.get(key, 0) + value
                document.update(deepcopy(update.get("$set", {})))
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    @staticmethod
    def _matches(document, query):
        for key, expected in query.items():
            actual = document.get(key)
            if isinstance(expected, dict):
                for operator, value in expected.items():
                    if operator == "$gt" and not actual > value:
                        return False
                    if operator == "$lt" and not actual < value:
                        return False
            elif actual != expected:
                return False
        return True


async def asgi_request(method, path, body=None):
    body_bytes = b"" if body is None else json.dumps(body).encode("utf-8")
    headers = [(b"content-type", b"application/json")] if body is not None else []
    messages = []
    request_sent = False

    async def receive():
        nonlocal request_sent
        if not request_sent:
            request_sent = True
            return {
                "type": "http.request",
                "body": body_bytes,
                "more_body": False,
            }
        return {"type": "http.disconnect"}

    async def send(message):
        messages.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers,
        "client": ("testclient", 12345),
        "server": ("testserver", 80),
        "root_path": "",
    }
    await app(scope, receive, send)

    response_start = next(
        message for message in messages if message["type"] == "http.response.start"
    )
    response_body = b"".join(
        message.get("body", b"")
        for message in messages
        if message["type"] == "http.response.body"
    )
    return (
        response_start["status"],
        json.loads(response_body) if response_body else None,
    )


def request(method, path, body=None):
    return asyncio.run(asgi_request(method, path, body))


class OfficerSetupAPITests(unittest.TestCase):
    officer_id = "OFF1001"
    email = "officer@example.com"
    setup_code = "583921"

    def setUp(self):
        self.original_officers = officer_service.officers_collection
        self.original_admin_officers = admin_officer_service.officers_collection
        self.original_departments = officer_service.departments_collection
        self.original_regions = officer_service.regions_collection
        officer_service.officers_collection = FakeCollection()
        admin_officer_service.officers_collection = officer_service.officers_collection
        officer_service.departments_collection = FakeCollection()
        officer_service.regions_collection = FakeCollection()
        officer_service.departments_collection.documents.append({
            "department_id": "DEP1001",
            "department_name": "Roads",
        })
        officer_service.regions_collection.documents.append({
            "region_id": "REG1001",
            "region_name": "North",
        })
        self.addCleanup(self.restore_officers)

    def restore_officers(self):
        officer_service.officers_collection = self.original_officers
        admin_officer_service.officers_collection = self.original_admin_officers
        officer_service.departments_collection = self.original_departments
        officer_service.regions_collection = self.original_regions

    def add_officer(
        self,
        *,
        expires_at=None,
        used=False,
        attempts=0,
        status="pending_setup",
    ):
        now = datetime.now(timezone.utc)
        officer = {
            "_id": ObjectId(),
            "officer_id": self.officer_id,
            "name": "Test Officer",
            "email": self.email,
            "phone_number": "9876543210",
            "department_id": "DEP1001",
            "region_id": "REG1001",
            "setup_code_hash": hash_otp(
                self.email,
                self.setup_code,
                admin_officer_service.OFFICER_SETUP_CODE_PURPOSE,
            ),
            "setup_code_expires_at": expires_at
            or now + timedelta(hours=24),
            "setup_code_used": used,
            "setup_code_used_at": now - timedelta(minutes=1) if used else None,
            "setup_code_attempts": attempts,
            "password_hash": None,
            "password_set_at": None,
            "status": status,
            "updated_at": now,
        }
        officer_service.officers_collection.documents.append(officer)
        return officer

    def verify(self, officer_id=None, setup_code=None):
        return request(
            "POST",
            "/officer/setup/verify",
            {
                "officer_id": officer_id or self.officer_id,
                "setup_code": setup_code or self.setup_code,
            },
        )

    def complete(self, setup_token, new_password="secure-password"):
        return request(
            "POST",
            "/officer/setup/complete",
            {
                "setup_token": setup_token,
                "new_password": new_password,
            },
        )

    def test_successful_verification_consumes_code_without_setting_password(self):
        officer = self.add_officer()

        status_code, response = self.verify()

        self.assertEqual(status_code, 200)
        self.assertEqual(response["token_type"], "bearer")
        self.assertEqual(response["expires_in"], 600)
        self.assertNotIn("setup_code_hash", response)
        self.assertNotIn("password_hash", response)
        self.assertNotIn(self.setup_code, json.dumps(response))
        stored = officer_service.officers_collection.find_one(
            {"_id": officer["_id"]}
        )
        self.assertTrue(stored["setup_code_used"])
        self.assertIsNotNone(stored["setup_code_used_at"])
        self.assertEqual(stored["status"], "pending_setup")
        self.assertIsNone(stored["password_hash"])
        self.assertIsNone(stored["password_set_at"])

    def test_setup_code_database_service_runs_off_event_loop(self):
        self.add_officer()
        service_threads = []
        event_loop_thread = threading.get_ident()
        verify_setup_code = officer_setup_routes.verify_officer_setup_code

        def verify_off_event_loop(*args):
            service_threads.append(threading.get_ident())
            return verify_setup_code(*args)

        with patch.object(
            officer_setup_routes,
            "verify_officer_setup_code",
            side_effect=verify_off_event_loop,
        ):
            status_code, response = self.verify()

        self.assertEqual(status_code, 200)
        self.assertEqual(response["token_type"], "bearer")
        self.assertEqual(len(service_threads), 1)
        self.assertNotEqual(service_threads[0], event_loop_thread)

    def test_setup_token_has_officer_identity_and_purpose(self):
        self.add_officer()

        status_code, response = self.verify()

        self.assertEqual(status_code, 200)
        claims = jwt.decode(
            response["setup_token"],
            JWT_SECRET,
            algorithms=[JWT_ALGORITHM],
        )
        self.assertEqual(claims["sub"], self.officer_id)
        self.assertEqual(claims["officer_id"], self.officer_id)
        self.assertEqual(claims["purpose"], OFFICER_SETUP_AUTH_PURPOSE)
        self.assertNotIn("role", claims)
        self.assertEqual(claims["exp"] - claims["iat"], 600)

    def test_incorrect_code_increments_attempts_and_has_generic_error(self):
        self.add_officer()

        status_code, response = self.verify(setup_code="000000")
        missing_status, missing_response = self.verify(
            officer_id="OFF9999",
            setup_code="000000",
        )

        self.assertEqual(status_code, 401)
        self.assertEqual(missing_status, 401)
        self.assertEqual(response, missing_response)
        self.assertEqual(
            officer_service.officers_collection.documents[0][
                "setup_code_attempts"
            ],
            1,
        )

    def test_expired_code_is_rejected(self):
        self.add_officer(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))

        status_code, response = self.verify()

        self.assertEqual(status_code, 410)
        self.assertEqual(response["detail"], "Setup code has expired.")

    def test_used_code_is_rejected(self):
        self.add_officer(used=True)

        status_code, response = self.verify()

        self.assertEqual(status_code, 409)
        self.assertEqual(response["detail"], "Setup code has already been used.")

    def test_maximum_failed_attempts_are_enforced(self):
        self.add_officer(attempts=4)

        status_code, response = self.verify(setup_code="000000")

        self.assertEqual(status_code, 429)
        self.assertEqual(
            response["detail"],
            "Maximum setup-code attempts exceeded.",
        )
        self.assertEqual(
            officer_service.officers_collection.documents[0][
                "setup_code_attempts"
            ],
            5,
        )

        status_code, _ = self.verify()
        self.assertEqual(status_code, 429)

    def test_invalid_officer_id_and_code_formats_are_rejected_without_echo(self):
        self.add_officer()

        status_code, response = self.verify(
            officer_id="not-an-officer",
            setup_code="not-a-code",
        )

        self.assertEqual(status_code, 400)
        self.assertEqual(
            response["detail"],
            "Invalid Officer ID or setup code.",
        )
        self.assertNotIn("not-a-code", json.dumps(response))

    def test_non_pending_officer_cannot_verify_setup(self):
        self.add_officer(status="active")

        status_code, response = self.verify()

        self.assertEqual(status_code, 409)
        self.assertEqual(response["detail"], "Officer is not eligible for setup.")

    def test_concurrent_verification_consumes_code_only_once(self):
        self.add_officer()
        with ThreadPoolExecutor(max_workers=2) as executor:
            responses = list(
                executor.map(
                    lambda _: self.verify(),
                    range(2),
                )
            )

        self.assertEqual(sorted(status for status, _ in responses), [200, 409])
        self.assertTrue(
            officer_service.officers_collection.documents[0]["setup_code_used"]
        )
        self.assertIsNone(
            officer_service.officers_collection.documents[0]["password_hash"]
        )

    def test_completion_activates_account_once_and_clears_setup_fields(self):
        stored = self.add_officer()
        _, verification = self.verify()

        with ThreadPoolExecutor(max_workers=2) as executor:
            responses = list(
                executor.map(
                    lambda _: self.complete(verification["setup_token"]),
                    range(2),
                )
            )
        statuses = [status_code for status_code, _ in responses]
        self.assertCountEqual(statuses, [200, 409])
        response = next(
            body for status_code, body in responses if status_code == 200
        )
        self.assertEqual(
            response["message"],
            "Officer account activated successfully.",
        )
        self.assertTrue(stored["activated"])
        self.assertEqual(stored["status"], "active")
        self.assertTrue(
            officer_service.password_hash.verify(
                "secure-password",
                stored["password_hash"],
            )
        )
        self.assertIsNotNone(stored["password_set_at"])
        for field in (
            "setup_code_hash",
            "setup_code_created_at",
            "setup_code_expires_at",
            "setup_code_used",
            "setup_code_used_at",
            "setup_code_attempts",
        ):
            self.assertNotIn(field, stored)

    def test_completion_rejects_expired_or_wrong_purpose_tokens(self):
        now = datetime.now(timezone.utc)
        expired_token = jwt.encode(
            {
                "sub": self.officer_id,
                "officer_id": self.officer_id,
                "purpose": OFFICER_SETUP_AUTH_PURPOSE,
                "iat": now - timedelta(minutes=20),
                "exp": now - timedelta(minutes=10),
            },
            JWT_SECRET,
            algorithm=JWT_ALGORITHM,
        )
        wrong_purpose_token = jwt.encode(
            {
                "sub": self.officer_id,
                "officer_id": self.officer_id,
                "purpose": "password_reset",
                "iat": now,
                "exp": now + timedelta(minutes=10),
            },
            JWT_SECRET,
            algorithm=JWT_ALGORITHM,
        )

        expired_status, _ = self.complete(expired_token)
        wrong_purpose_status, _ = self.complete(wrong_purpose_token)

        self.assertEqual(expired_status, 401)
        self.assertEqual(wrong_purpose_status, 401)


if __name__ == "__main__":
    unittest.main()
