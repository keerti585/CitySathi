import logging
import os
from typing import Any


logger = logging.getLogger(__name__)


def process_memory_snapshot() -> dict[str, Any]:
    snapshot: dict[str, Any] = {}
    try:
        with open("/proc/self/status", "r", encoding="utf-8") as status_file:
            fields = {}
            for line in status_file:
                key, separator, value = line.partition(":")
                if separator:
                    fields[key] = value.strip()
            vm_rss_kb = fields.get("VmRSS")
            vm_hwm_kb = fields.get("VmHWM")
            if vm_rss_kb:
                snapshot["rss_mb"] = round(int(vm_rss_kb.split()[0]) / 1024, 1)
            if vm_hwm_kb:
                snapshot["peak_rss_mb"] = round(int(vm_hwm_kb.split()[0]) / 1024, 1)
    except (OSError, ValueError):
        pass
    try:
        import psutil

        process = psutil.Process(os.getpid())
        snapshot["rss_mb"] = round(process.memory_info().rss / 1024 / 1024, 1)
    except (ImportError, OSError):
        pass
    return snapshot


def log_process_memory(stage: str) -> None:
    snapshot = process_memory_snapshot()
    if snapshot:
        logger.warning(
            "CitySathi process memory stage=%s rss_mb=%s peak_rss_mb=%s",
            stage,
            snapshot.get("rss_mb"),
            snapshot.get("peak_rss_mb"),
        )
