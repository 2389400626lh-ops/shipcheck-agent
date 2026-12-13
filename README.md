# ShipCheck Agent — Live Launch & Security Auditor

Built for **Merry Shipmas** (**Fetch.ai Main Challenge** + **Luxor Agent Cloud** + **Shelled AI**).

## What It Does
Give **ShipCheck Agent** any public HTTPS URL — either by hiring `shipcheck-agent` inside **Fetch.ai ASI:One** or on the zero-login web dashboard — and it spins up a **real isolated Luxor Agent Cloud Linux MicroVM** (`@luxorai/sandbox`) to audit:
- Public HTTP 200 reachability & zero-login-wall verification
- HTTPS / TLS transport & TTFB latency (ms)
- Security headers (`Strict-Transport-Security`, `X-Content-Type-Options`, `CSP` / `X-Frame-Options`)
- Page `<title>`, mobile `viewport`, meta description, and OpenGraph social preview tags
- Returns a **0–100 Launch Readiness Scorecard** + **Top 3 Copy-Paste Fixes** + real Luxor Sandbox ID & boot/exec timings in ~5 seconds.

## Architecture
- `netlify/functions/audit.mjs` — Serverless endpoint using `@luxorai/sandbox` (`new LuxorSandbox().create(...)`, `session.run(["python3", ...])`, `session.close()`) with strict SSRF host validation.
- `fetch-agent/agent.py` — Fetch.ai `uAgents` Chat Protocol specialist agent with immediate `ChatAcknowledgement`, `<15s` SLA guard, pinned `AGENT_SEED`, and official Merry Shipmas HMAC-SHA256 telemetry (`fetch_users_ping.py`).
- `public/` — Zero-login companion dashboard (`index.html`, `styles.css`, `app.mjs`, `audit-engine.mjs`).
- `tests/audit-engine.test.mjs` — Automated Node test suite (`node --test "tests/*.test.mjs"`).

## Local Testing
```bash
npm install
node --test "tests/*.test.mjs"
```

## License
MIT
