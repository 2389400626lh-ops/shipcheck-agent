// 服务端审计函数：启动真实 Luxor Agent Cloud 隔离 Linux 虚拟机执行目标网站上线体检
import { LuxorSandbox, stdoutText } from "@luxorai/sandbox";
import { normalizeAndValidatePublicUrl, scoreAuditProbe } from "../../public/audit-engine.mjs";

function getLuxorKey() {
  if (typeof globalThis.Netlify !== "undefined" && globalThis.Netlify?.env?.get) {
    return globalThis.Netlify.env.get("LUXOR_API_KEY") || "";
  }
  return process.env.LUXOR_API_KEY || "";
}

// 在 Luxor 隔离 Linux 沙盒内部执行的探测脚本（输出标准 JSON）
const SANDBOX_PROBE_PY = `
import json, re, sys, time, urllib.request, urllib.error

url = sys.argv[1]
t0 = time.perf_counter()
status = 0
final_url = url
headers = {}
body = ""
err = None

try:
    req = urllib.request.Request(url, headers={"User-Agent": "ShipCheck-LuxorVM/1.0"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        status = getattr(resp, "status", 200)
        final_url = resp.geturl()
        headers = {k.lower(): v for k, v in resp.headers.items()}
        body = resp.read(65536).decode("utf-8", errors="ignore")
except urllib.error.HTTPError as e:
    status = e.code
    final_url = e.geturl() or url
    headers = {k.lower(): v for k, v in (e.headers.items() if e.headers else [])}
    err = str(e)
except Exception as e:
    err = f"{type(e).__name__}: {e}"

ttfb_ms = int((time.perf_counter() - t0) * 1000)
title_m = re.search(r"<title[^>]*>(.*?)</title>", body, re.I | re.S)
title = re.sub(r"\\s+", " ", title_m.group(1)).strip()[:120] if title_m else ""
has_viewport = bool(re.search(r'<meta[^>]+name=["\\\']viewport["\\\']', body, re.I))
has_desc = bool(re.search(r'<meta[^>]+name=["\\\']description["\\\']', body, re.I))
has_og_title = bool(re.search(r'<meta[^>]+property=["\\\']og:title["\\\']', body, re.I))
has_og_img = bool(re.search(r'<meta[^>]+property=["\\\']og:image["\\\']', body, re.I))
looks_auth = bool(re.search(r"/(login|signin|sign-in|auth)", final_url, re.I))

print(json.dumps({
    "statusCode": status,
    "finalUrl": final_url,
    "ttfbMs": ttfb_ms,
    "headers": {
        "strict-transport-security": headers.get("strict-transport-security", ""),
        "x-content-type-options": headers.get("x-content-type-options", ""),
        "content-security-policy": headers.get("content-security-policy", ""),
        "x-frame-options": headers.get("x-frame-options", ""),
        "server": headers.get("server", ""),
    },
    "title": title,
    "hasViewport": has_viewport,
    "hasDescription": has_desc,
    "hasOgTitle": has_og_title,
    "hasOgImage": has_og_img,
    "looksLikeAuthWall": looks_auth,
    "error": err,
}))
`.trim();

async function runDirectFallbackProbe(targetUrl) {
  const t0 = Date.now();
  let statusCode = 0;
  let finalUrl = targetUrl;
  let headers = {};
  let body = "";
  let error = null;

  try {
    const res = await fetch(targetUrl, {
      redirect: "follow",
      headers: { "User-Agent": "ShipCheck-EdgeFallback/1.0" },
    });
    statusCode = res.status;
    finalUrl = res.url || targetUrl;
    headers = {
      "strict-transport-security": res.headers.get("strict-transport-security") || "",
      "x-content-type-options": res.headers.get("x-content-type-options") || "",
      "content-security-policy": res.headers.get("content-security-policy") || "",
      "x-frame-options": res.headers.get("x-frame-options") || "",
      server: res.headers.get("server") || "",
    };
    body = (await res.text()).slice(0, 65536);
  } catch (e) {
    error = e?.message || "Fetch error";
  }

  const ttfbMs = Date.now() - t0;
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 120) : "";

  return {
    statusCode,
    finalUrl,
    ttfbMs,
    headers,
    title,
    hasViewport: /<meta[^>]+name=["']viewport["']/i.test(body),
    hasDescription: /<meta[^>]+name=["']description["']/i.test(body),
    hasOgTitle: /<meta[^>]+property=["']og:title["']/i.test(body),
    hasOgImage: /<meta[^>]+property=["']og:image["']/i.test(body),
    looksLikeAuthWall: /\/(login|signin|sign-in|auth)/i.test(finalUrl),
    error,
  };
}

export default async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const validated = normalizeAndValidatePublicUrl(body.url);
    if (!validated.ok) {
      return Response.json({ error: validated.error }, { status: 400 });
    }

    const luxorKey = getLuxorKey();
    let probe = null;
    let luxorMeta = {
      usedLuxorSandbox: false,
      mode: "edge-fallback",
      sandboxId: null,
      vmBootMs: 0,
      execMs: 0,
      osInfo: null,
    };

    if (luxorKey) {
      let session = null;
      try {
        const bootStart = Date.now();
        const client = new LuxorSandbox({ authToken: luxorKey });
        session = await client.create({
          cpuCores: 2,
          memoryMb: 2048,
          allowOutbound: true,
        });
        const vmBootMs = Date.now() - bootStart;

        const execStart = Date.now();
        const runRes = await session.run(["python3", "-c", SANDBOX_PROBE_PY, validated.url]);
        const rawOut = (typeof stdoutText === "function" ? stdoutText(runRes) : String(runRes?.stdout || "")).trim();
        const execMs = Date.now() - execStart;

        const lastLine = rawOut.split(/\r?\n/).filter(Boolean).pop() || "";
        if (!lastLine) {
          throw new Error(`Empty Luxor VM output (exit=${runRes?.exitCode})`);
        }
        probe = JSON.parse(lastLine);
        luxorMeta = {
          usedLuxorSandbox: true,
          mode: "luxor-sandbox-vm",
          sandboxId: session.id || "luxor-vm",
          vmBootMs,
          execMs,
          osInfo: "Isolated Luxor Linux MicroVM",
        };
      } catch (luxorErr) {
        luxorMeta.fallbackReason = luxorErr?.message || "Luxor sandbox error";
      } finally {
        if (session) {
          try {
            await session.close();
          } catch {
            // 忽略销毁异常
          }
        }
      }
    }

    if (!probe) {
      probe = await runDirectFallbackProbe(validated.url);
    }

    const scored = scoreAuditProbe(probe);
    return Response.json({
      ok: true,
      url: validated.url,
      auditedAt: new Date().toISOString(),
      ...scored,
      probe,
      luxor: luxorMeta,
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || "Unexpected audit error." },
      { status: 500 }
    );
  }
};

export const config = {
  path: "/api/audit",
  method: ["POST"],
};
