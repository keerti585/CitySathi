import asyncio
import contextvars
import functools
from contextlib import asynccontextmanager
from collections.abc import AsyncGenerator
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import ParamSpec, TypeVar
from fastapi import HTTPException


GLOBAL_MEMORY_ADMISSION_SLOTS = 3
GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = 10

_global_memory_slots = asyncio.Semaphore(GLOBAL_MEMORY_ADMISSION_SLOTS)


@dataclass
class MemoryAdmissionLease:
    _released: bool = False

    def release(self) -> None:
        if not self._released:
            self._released = True
            _global_memory_slots.release()


_current_lease: contextvars.ContextVar[MemoryAdmissionLease | None] = (
    contextvars.ContextVar("current_memory_admission_lease", default=None)
)


class MemoryAdmissionUnavailable(RuntimeError):
    pass


@asynccontextmanager
async def admit_memory_operation(
    *,
    timeout_seconds: float | None = GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS,
) -> AsyncGenerator[MemoryAdmissionLease, None]:
    if timeout_seconds is None:
        await _global_memory_slots.acquire()
    else:
        try:
            await asyncio.wait_for(
                _global_memory_slots.acquire(),
                timeout=timeout_seconds,
            )
        except TimeoutError as exc:
            raise MemoryAdmissionUnavailable(
                "Memory-intensive processing is temporarily overloaded. Please try again."
            ) from exc

    lease = MemoryAdmissionLease()
    try:
        yield lease
    finally:
        lease.release()


def release_memory_admission() -> None:
    lease = _current_lease.get()
    if lease is None:
        raise RuntimeError("No memory admission lease is active.")
    lease.release()


_P = ParamSpec("_P")
_T = TypeVar("_T")


def require_memory_admission(
    function: Callable[_P, Awaitable[_T]],
) -> Callable[_P, Awaitable[_T]]:
    return _wrap_memory_admission(function, None)


def require_memory_admission_with_timeout_selector(
    timeout_selector: Callable[..., Awaitable[float | None]],
) -> Callable[[Callable[_P, Awaitable[_T]]], Callable[_P, Awaitable[_T]]]:
    def decorate(
        function: Callable[_P, Awaitable[_T]],
    ) -> Callable[_P, Awaitable[_T]]:
        return _wrap_memory_admission(function, timeout_selector)

    return decorate


def _wrap_memory_admission(
    function: Callable[_P, Awaitable[_T]],
    timeout_selector: Callable[..., Awaitable[float | None]] | None,
) -> Callable[_P, Awaitable[_T]]:
    @functools.wraps(function)
    async def guarded(*args: _P.args, **kwargs: _P.kwargs) -> _T:
        async def invoke(timeout_seconds: float | None) -> _T:
            async with admit_memory_operation(
                timeout_seconds=timeout_seconds,
            ) as lease:
                token = _current_lease.set(lease)
                try:
                    return await function(*args, **kwargs)
                finally:
                    _current_lease.reset(token)

        try:
            timeout_seconds = (
                await timeout_selector(*args, **kwargs)
                if timeout_selector is not None
                else GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS
            )
            return await invoke(timeout_seconds)
        except MemoryAdmissionUnavailable as exc:
            if timeout_selector is not None:
                retry_timeout = await timeout_selector(*args, **kwargs)
                if retry_timeout is None:
                    return await invoke(None)
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    return guarded
