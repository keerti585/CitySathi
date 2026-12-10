import logging
import hashlib
import os
import secrets
import threading
import time
from collections import defaultdict
from contextlib import contextmanager
from typing import Protocol

logger = logging.getLogger(__name__)


class OfficerSecurityDependencyUnavailable(Exception):
    pass


class OfficerSessionStore(Protocol):
    def current_generation(self, officer_id: str) -> str:
        ...

    def revoke_all(self, officer_id: str) -> None:
        ...

    def health_check(self) -> None:
        ...

    def allow_request(
        self,
        key: str,
        limit: int,
        window_seconds: int,
        now: float,
    ) -> tuple[bool, int]:
        ...

    def officer_lock(self, officer_id: str):
        ...


class InMemoryOfficerSecurityStore:
    """Development/test-only implementation; never selected in production."""

    def __init__(self):
        self._generations = {}
        self._rate_windows = defaultdict(int)
        self._officer_locks = {}
        self._lock = threading.Lock()

    def current_generation(self, officer_id: str) -> str:
        with self._lock:
            if officer_id not in self._generations:
                self._generations[officer_id] = secrets.token_urlsafe(24)
            return self._generations[officer_id]

    def revoke_all(self, officer_id: str) -> None:
        with self._lock:
            self._generations[officer_id] = secrets.token_urlsafe(24)

    def health_check(self) -> None:
        return None

    @contextmanager
    def officer_lock(self, officer_id: str):
        with self._lock:
            lock = self._officer_locks.setdefault(officer_id, threading.Lock())
        lock.acquire()
        try:
            yield
        finally:
            lock.release()

    def allow_request(
        self,
        key: str,
        limit: int,
        window_seconds: int,
        now: float,
    ) -> tuple[bool, int]:
        window = int(now // window_seconds)
        window_key = f"{key}:{window}"
        with self._lock:
            self._rate_windows[window_key] += 1
            count = self._rate_windows[window_key]
        retry_after = max(1, (window + 1) * window_seconds - int(now))
        return count <= limit, retry_after


class RedisOfficerSecurityStore:
    def __init__(self, client):
        self.client = client

    def current_generation(self, officer_id: str) -> str:
        key = f"citysathi:officer:session-generation:{officer_id}"
        try:
            generation = self.client.get(key)
            if generation is None:
                candidate = secrets.token_urlsafe(24)
                self.client.set(key, candidate, nx=True)
                generation = self.client.get(key)
            if generation is None:
                raise OfficerSecurityDependencyUnavailable(
                    "Officer session store is unavailable."
                )
            return generation
        except OfficerSecurityDependencyUnavailable:
            raise
        except Exception as exc:
            logger.exception("Officer session revocation store is unavailable.")
            raise OfficerSecurityDependencyUnavailable(
                "Officer session store is unavailable."
            ) from exc

    def revoke_all(self, officer_id: str) -> None:
        key = f"citysathi:officer:session-generation:{officer_id}"
        try:
            self.client.set(key, secrets.token_urlsafe(24))
        except Exception as exc:
            logger.exception("Unable to revoke Officer sessions.")
            raise OfficerSecurityDependencyUnavailable(
                "Officer session store is unavailable."
            ) from exc

    def health_check(self) -> None:
        try:
            self.client.ping()
        except Exception as exc:
            logger.exception("Officer session revocation store is unavailable.")
            raise OfficerSecurityDependencyUnavailable(
                "Officer session store is unavailable."
            ) from exc

    @contextmanager
    def officer_lock(self, officer_id: str):
        try:
            lock = self.client.lock(
                f"citysathi:officer:password-lock:{officer_id}",
                timeout=60,
                blocking_timeout=10,
            )
            acquired = lock.acquire(blocking=True)
        except Exception as exc:
            logger.exception("Unable to acquire Officer session lock.")
            raise OfficerSecurityDependencyUnavailable(
                "Officer security service is unavailable."
            ) from exc
        if not acquired:
            raise OfficerSecurityDependencyUnavailable(
                "Officer security service is busy; try again."
            )
        try:
            yield
        finally:
            try:
                lock.release()
            except Exception as exc:
                logger.exception("Unable to release Officer session lock.")
                raise OfficerSecurityDependencyUnavailable(
                    "Officer security service is unavailable."
                ) from exc

    def allow_request(
        self,
        key: str,
        limit: int,
        window_seconds: int,
        now: float,
    ) -> tuple[bool, int]:
        bucket = int(now // window_seconds)
        redis_key = f"citysathi:officer:rate:{key}:{bucket}"
        retry_after = max(1, (bucket + 1) * window_seconds - int(now))
        script = (
            "local count = redis.call('INCR', KEYS[1]); "
            "if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; "
            "return count"
        )
        try:
            count = int(self.client.eval(script, 1, redis_key, window_seconds + 1))
        except Exception as exc:
            logger.exception("Officer rate-limit store is unavailable.")
            raise OfficerSecurityDependencyUnavailable(
                "Officer security service is unavailable."
            ) from exc
        return count <= limit, retry_after


_store = None
_store_lock = threading.Lock()
_redis_client = None


def is_production_environment() -> bool:
    environment = os.getenv("APP_ENV", "development").strip().lower()
    return environment not in {"development", "dev", "test", "testing"}


def _production_mode() -> bool:
    return is_production_environment()


def _get_redis_client():
    global _redis_client
    if _redis_client is not None:
        return _redis_client
    redis_url = os.getenv("REDIS_URL", "").strip()
    if not redis_url:
        raise OfficerSecurityDependencyUnavailable(
            "REDIS_URL is required for Officer security services."
        )
    try:
        from redis import Redis

        _redis_client = Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
            health_check_interval=30,
        )
        _redis_client.ping()
        return _redis_client
    except OfficerSecurityDependencyUnavailable:
        raise
    except Exception as exc:
        logger.exception("Unable to connect to the Officer Redis security store.")
        raise OfficerSecurityDependencyUnavailable(
            "Officer security service is unavailable."
        ) from exc


def get_officer_security_store() -> OfficerSessionStore:
    global _store
    if _store is not None:
        return _store
    with _store_lock:
        if _store is None:
            if _production_mode():
                _store = RedisOfficerSecurityStore(_get_redis_client())
            else:
                _store = InMemoryOfficerSecurityStore()
    return _store


def check_officer_rate_limit(
    scope: str,
    client_key: str,
    limit_env: str,
    window_env: str,
) -> tuple[bool, int]:
    check_production_security_store()
    try:
        limit = int(os.getenv(limit_env, "5"))
        window_seconds = int(os.getenv(window_env, "60"))
    except ValueError as exc:
        raise OfficerSecurityDependencyUnavailable(
            "Officer rate-limit configuration is invalid."
        ) from exc
    if limit < 1 or window_seconds < 1:
        raise OfficerSecurityDependencyUnavailable(
            "Officer rate-limit configuration is invalid."
        )

    store = get_officer_security_store()
    safe_client_key = hashlib.sha256(client_key.encode("utf-8")).hexdigest()
    return store.allow_request(
        key=f"{scope}:{safe_client_key}",
        limit=limit,
        window_seconds=window_seconds,
        now=time.time(),
    )


def check_production_security_store() -> None:
    if _production_mode():
        for secret_name in ("JWT_SECRET", "OFFICER_ACTIVATION_SECRET"):
            if len(os.getenv(secret_name, "").strip()) < 32:
                raise OfficerSecurityDependencyUnavailable(
                    f"{secret_name} must contain at least 32 characters in production."
                )
        for limit_name, window_name in (
            ("OFFICER_LOGIN_RATE_LIMIT", "OFFICER_LOGIN_RATE_WINDOW_SECONDS"),
            (
                "OFFICER_ACTIVATION_RATE_LIMIT",
                "OFFICER_ACTIVATION_RATE_WINDOW_SECONDS",
            ),
        ):
            try:
                limit = int(os.getenv(limit_name, "5"))
                window = int(os.getenv(window_name, "60"))
            except ValueError as exc:
                raise OfficerSecurityDependencyUnavailable(
                    "Officer rate-limit configuration is invalid."
                ) from exc
            if limit < 1 or window < 1:
                raise OfficerSecurityDependencyUnavailable(
                    "Officer rate-limit configuration is invalid."
                )
        get_officer_security_store().health_check()


def reset_officer_security_services_for_tests() -> None:
    global _store, _redis_client
    with _store_lock:
        _store = None
        _redis_client = None
