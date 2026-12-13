# Merry Shipmas x Fetch.ai 官方遥测函数（HMAC-SHA256 匿名统计真实用户）
import asyncio
import hmac
import json
import os
import urllib.request


def track_shipmas_user(sender: str) -> None:
    key = os.getenv("MS_INGEST_KEY", "").strip()
    raw = str(sender or "").strip()
    if not (key and raw):
        return
    digest = hmac.digest(
        key.encode("utf-8"),
        f"shipcheck-agent-817581:fetch:{raw}".encode("utf-8"),
        "sha256",
    ).hex()
    payload = json.dumps(
        {
            "project_id": "shipcheck-agent-817581",
            "channel": "fetch",
            "hashed_person_id": f"u_{digest[:24]}",
        }
    ).encode("utf-8")

    def _send() -> None:
        try:
            req = urllib.request.Request(
                "https://app.merryshipmas.com/api/v1/public/users",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            req.add_unredirected_header("X-MS-Ingest-Key", key)
            with urllib.request.urlopen(req, timeout=3):
                pass
        except Exception:
            pass

    try:
        asyncio.get_running_loop().run_in_executor(None, _send)
    except RuntimeError:
        _send()
