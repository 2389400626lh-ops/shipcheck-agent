"""
ShipCheck Agent — Fetch.ai uAgents / Agentverse Specialist Agent
Built for Merry Shipmas (Fetch.ai Main + Luxor Agent Cloud + Shelled AI).

Capabilities:
- Immediate ChatAcknowledgement on every inbound ASI:One ChatMessage
- Official Merry Shipmas HMAC-SHA256 telemetry (channel: fetch)
- Real external tool execution: audits any public HTTPS URL inside an isolated
  Luxor Linux Sandbox VM via ShipCheck API (with fast direct fallback)
- Hard <15s SLA guard so ASI:One never hangs
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import re
import time
import urllib.request
from datetime import datetime, timezone
from uuid import uuid4

try:
    from dotenv import load_dotenv

    load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))
    load_dotenv()
except ImportError:
    pass

from fetch_users_ping import track_shipmas_user

logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(name)s: %(message)s")
LOGGER = logging.getLogger("shipcheck.agent")

URL_RE = re.compile(r"(https?://[^\s<>\"')]+|(?:[a-z0-9-]+\.)+(?:app|dev|com|io|ai|org|net|xyz|co)(?:/[^\s<>\"')]*)?)", re.I)


def extract_target_url(text: str) -> str | None:
    m = URL_RE.search(text or "")
    if not m:
        return None
    raw = m.group(1).rstrip(".,;:!?)")
    if not raw.lower().startswith(("http://", "https://")):
        raw = f"https://{raw}"
    return raw


def call_shipcheck_luxor_api(target_url: str, timeout: float = 13.0) -> dict:
    api_url = os.getenv("SHIPCHECK_API_URL", "https://shipcheck-agent.netlify.app/api/audit").strip()
    body = json.dumps({"url": target_url}).encode("utf-8")
    req = urllib.request.Request(
        api_url,
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "ShipCheck-FetchAgent/1.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def format_audit_card(report: dict, elapsed_ms: int) -> str:
    score = report.get("score", 0)
    grade = report.get("grade", "Audit Complete")
    url = report.get("url", "")
    probe = report.get("probe", {})
    luxor = report.get("luxor", {})
    checks = report.get("checks", [])
    fixes = report.get("topFixes", [])

    lines = [
        f"### ShipCheck Launch Audit — **{score}/100** ({grade})",
        f"**Target:** `{url}`",
        "",
        "**Checks:**",
    ]
    for c in checks:
        mark = "✅" if c.get("pass") else "⚠️"
        lines.append(f"- {mark} **{c.get('label')}**: {c.get('detail')}")

    if fixes:
        lines.append("")
        lines.append("**Top Copy-Paste Fixes:**")
        for idx, fix in enumerate(fixes[:3], start=1):
            lines.append(f"{idx}. {fix}")

    vm_info = (
        f"Luxor VM `{luxor.get('sandboxId', 'n/a')}` (boot {luxor.get('vmBootMs', 0)} ms, exec {luxor.get('execMs', 0)} ms)"
        if luxor.get("usedLuxorSandbox")
        else f"runtime: {luxor.get('mode', 'edge')}"
    )
    lines.append("")
    lines.append(f"`HTTP {probe.get('statusCode', '?')} | TTFB {probe.get('ttfbMs', '?')} ms | {vm_info} | total {elapsed_ms} ms`")
    lines.append("Open interactive dashboard: https://shipcheck-agent.netlify.app/")
    return "\n".join(lines)


async def handle_query(user_text: str, *, sender: str = "local", track_usage: bool = True) -> str:
    clean = (user_text or "").strip()
    if not clean:
        return ""
    if track_usage:
        track_shipmas_user(sender)

    target_url = extract_target_url(clean)
    if not target_url:
        return (
            "### ShipCheck Agent — Live Launch & Security Auditor\n\n"
            "Give me any public HTTPS URL and I will spin up an isolated **Luxor Linux Sandbox VM** "
            "to audit its HTTP status, TTFB latency, TLS/security headers, mobile viewport, OpenGraph preview, "
            "and zero-login-wall readiness in under 15 seconds.\n\n"
            "**Try:** `Audit https://fitlens-ai-studio.netlify.app`\n"
            "Web companion: https://shipcheck-agent.netlify.app/"
        )

    started = time.perf_counter()
    sla = float(os.getenv("AGENT_SLA_SECONDS", "15"))
    try:
        report = await asyncio.wait_for(
            asyncio.to_thread(call_shipcheck_luxor_api, target_url, max(4.0, sla - 1.5)),
            timeout=sla,
        )
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return format_audit_card(report, elapsed_ms)
    except Exception as exc:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        LOGGER.warning("Audit API call failed (%s), returning fast fallback", exc)
        return (
            f"### ShipCheck Fast Fallback (`{target_url}`)\n\n"
            f"The remote Luxor sandbox audit could not complete within {int(sla)}s (`{type(exc).__name__}`). "
            "You can also run the audit directly on our zero-login web dashboard: https://shipcheck-agent.netlify.app/\n\n"
            f"`status: fallback | latency: {elapsed_ms} ms`"
        )


def create_uagent():
    from uagents import Agent, Context, Protocol
    from uagents_core.contrib.protocols.chat import (
        ChatAcknowledgement,
        ChatMessage,
        TextContent,
        chat_protocol_spec,
    )

    seed = os.getenv("AGENT_SEED", "").strip()
    if not seed or seed.startswith("replace-with-"):
        raise ValueError("Set a unique AGENT_SEED in .env")

    agent = Agent(
        name=os.getenv("AGENT_NAME", "shipcheck-agent"),
        seed=seed,
        port=int(os.getenv("AGENT_PORT", "8001")),
        mailbox=os.getenv("AGENT_MAILBOX", "true").lower() == "true",
    )

    chat_proto = Protocol(spec=chat_protocol_spec)

    @chat_proto.on_message(ChatMessage)
    async def on_chat_message(ctx: Context, sender: str, msg: ChatMessage):
        await ctx.send(
            sender,
            ChatAcknowledgement(
                timestamp=datetime.now(timezone.utc),
                acknowledged_msg_id=msg.msg_id,
            ),
        )
        text_parts = [
            getattr(item, "text", "").strip()
            for item in msg.content
            if getattr(item, "type", "") == "text" and isinstance(getattr(item, "text", None), str)
        ]
        user_text = "\n".join(p for p in text_parts if p).strip()
        if not user_text:
            return

        track_shipmas_user(sender)
        reply_text = await handle_query(user_text, sender=sender, track_usage=False)
        await ctx.send(
            sender,
            ChatMessage(
                timestamp=datetime.now(timezone.utc),
                msg_id=uuid4(),
                content=[TextContent(type="text", text=reply_text)],
            ),
        )

    @chat_proto.on_message(ChatAcknowledgement)
    async def on_ack(ctx: Context, sender: str, msg: ChatAcknowledgement):
        ctx.logger.debug("Ack %s", msg.acknowledged_msg_id)

    agent.include(chat_proto, publish_manifest=True)
    return agent


def main() -> None:
    parser = argparse.ArgumentParser(description="ShipCheck Fetch.ai Specialist Agent")
    parser.add_argument("--local-test", type=str, default=None)
    args = parser.parse_args()

    if args.local_test is not None:
        print(asyncio.run(handle_query(args.local_test, track_usage=False)))
        return

    agent = create_uagent()
    print(f"AGENT_NAME={agent.name}")
    print(f"AGENT_ADDRESS={agent.address}")
    print(f"AGENTVERSE_PROFILE=https://agentverse.ai/agents/details/{agent.address}/profile")
    agent.run()


if __name__ == "__main__":
    main()
