import os
import unittest
from unittest.mock import patch

from app.services.officer_security_services import (
    InMemoryOfficerSecurityStore,
    OfficerSecurityDependencyUnavailable,
    RedisOfficerSecurityStore,
    get_officer_security_store,
    reset_officer_security_services_for_tests,
)


class FakeRedis:
    def __init__(self):
        self.values = {}

    def get(self, key):
        return self.values.get(key)

    def set(self, key, value, nx=False):
        if nx and key in self.values:
            return False
        self.values[key] = value
        return True

    def eval(self, _script, _key_count, key, _expiry):
        self.values[key] = int(self.values.get(key, 0)) + 1
        return self.values[key]

    def ping(self):
        return True

    def lock(self, *_args, **_kwargs):
        class FakeLock:
            def acquire(self, blocking=True):
                return True

            def release(self):
                return None

        return FakeLock()


class OfficerSecurityServiceTests(unittest.TestCase):
    def tearDown(self):
        reset_officer_security_services_for_tests()

    def test_session_generation_change_revokes_existing_token_generation(self):
        store = InMemoryOfficerSecurityStore()
        original = store.current_generation("OFF-1001")
        store.revoke_all("OFF-1001")
        self.assertNotEqual(store.current_generation("OFF-1001"), original)

    def test_redis_store_rotates_sessions_and_limits_requests(self):
        store = RedisOfficerSecurityStore(FakeRedis())
        original = store.current_generation("OFF-1001")
        store.revoke_all("OFF-1001")
        self.assertNotEqual(store.current_generation("OFF-1001"), original)

        self.assertTrue(store.allow_request("login:client", 1, 60, 120.0)[0])
        allowed, _ = store.allow_request("login:client", 1, 60, 121.0)
        self.assertFalse(allowed)
        store.health_check()
        with store.officer_lock("OFF-1001"):
            pass

    def test_configured_rate_limit_blocks_requests_after_limit(self):
        store = InMemoryOfficerSecurityStore()
        allowed, _ = store.allow_request("login:client", 2, 60, now=120.0)
        self.assertTrue(allowed)
        allowed, _ = store.allow_request("login:client", 2, 60, now=121.0)
        self.assertTrue(allowed)
        allowed, retry_after = store.allow_request(
            "login:client",
            2,
            60,
            now=122.0,
        )
        self.assertFalse(allowed)
        self.assertGreater(retry_after, 0)

    def test_production_requires_configured_redis_security_store(self):
        reset_officer_security_services_for_tests()
        with patch.dict(
            os.environ,
            {"APP_ENV": "production", "REDIS_URL": ""},
            clear=False,
        ):
            with self.assertRaises(OfficerSecurityDependencyUnavailable):
                get_officer_security_store()


if __name__ == "__main__":
    unittest.main()
