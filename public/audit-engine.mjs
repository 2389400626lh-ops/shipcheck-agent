// ShipCheck Agent 核心审计评分引擎（纯函数，支持 Node/Netlify 与浏览器端复用）

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /\.local$/i,
  /\.internal$/i,
];

export function normalizeAndValidatePublicUrl(rawInput) {
  let candidate = String(rawInput || "").trim();
  if (!candidate) return { ok: false, error: "URL is required." };
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Invalid URL format." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only http:// and https:// URLs are supported." };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes(".") || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, error: "Private, loopback, or non-public hostnames are blocked." };
  }
  return { ok: true, url: parsed.toString(), origin: parsed.origin, hostname: host };
}

export function scoreAuditProbe(probe) {
  const checks = [];
  const fixes = [];
  let score = 0;

  // 1. 可访问性 & HTTP 200 (25 分)
  const isOk = probe.statusCode >= 200 && probe.statusCode < 300;
  if (isOk) {
    score += 25;
    checks.push({ id: "http", label: "Public HTTP 200 Reachable", pass: true, detail: `HTTP ${probe.statusCode}` });
  } else {
    checks.push({ id: "http", label: "Public HTTP 200 Reachable", pass: false, detail: `HTTP ${probe.statusCode || 0}` });
    fixes.push("Ensure your root URL returns HTTP 200 without a login wall or redirect error.");
  }

  // 2. HTTPS 加密传输 (15 分)
  const isHttps = String(probe.finalUrl || "").startsWith("https://");
  if (isHttps) {
    score += 15;
    checks.push({ id: "https", label: "HTTPS Transport", pass: true, detail: "TLS active" });
  } else {
    checks.push({ id: "https", label: "HTTPS Transport", pass: false, detail: "Plain HTTP" });
    fixes.push("Enable HTTPS with automatic HTTP->HTTPS redirect (required by hackathon judges).");
  }

  // 3. TTFB 响应速度 (15 分)
  const ttfb = Number(probe.ttfbMs || 0);
  if (ttfb > 0 && ttfb <= 800) {
    score += 15;
    checks.push({ id: "ttfb", label: "Fast TTFB (< 800 ms)", pass: true, detail: `${ttfb} ms` });
  } else if (ttfb > 0 && ttfb <= 1800) {
    score += 9;
    checks.push({ id: "ttfb", label: "Moderate TTFB (< 1.8 s)", pass: true, detail: `${ttfb} ms` });
    fixes.push(`Reduce server TTFB (${ttfb} ms) using CDN edge caching or static asset compression.`);
  } else {
    checks.push({ id: "ttfb", label: "Fast TTFB (< 800 ms)", pass: false, detail: `${ttfb || "?"} ms` });
    fixes.push("Optimize initial server response time under 800 ms so judges don't see a blank screen.");
  }

  // 4. 安全响应头 (15 分) — 精确列出已配置与缺失的响应头名称（响应 @will 反馈）
  const hdrs = probe.headers || {};
  const headerChecks = [
    { name: "Strict-Transport-Security", present: Boolean(hdrs["strict-transport-security"]), value: 'max-age=31536000; includeSubDomains; preload' },
    { name: "X-Content-Type-Options", present: Boolean(hdrs["x-content-type-options"]), value: "nosniff" },
    { name: "CSP / X-Frame-Options", present: Boolean(hdrs["content-security-policy"] || hdrs["x-frame-options"]), key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  ];
  const presentHeaders = headerChecks.filter((h) => h.present).map((h) => h.name);
  const missingHeaders = headerChecks.filter((h) => !h.present);
  const secCount = presentHeaders.length;
  score += secCount * 5;
  const secDetail = missingHeaders.length === 0
    ? `3/3 present (${presentHeaders.join(", ")})`
    : `${secCount}/3 present · Missing: ${missingHeaders.map((h) => h.name).join(", ")}`;
  checks.push({
    id: "security",
    label: "Security Headers (HSTS / Nosniff / Frame)",
    pass: secCount >= 2,
    detail: secDetail,
    presentHeaders,
    missingHeaders: missingHeaders.map((h) => h.name),
  });

  const fixSnippets = [];
  if (missingHeaders.length > 0) {
    fixes.push(`Add missing security header(s): ${missingHeaders.map((h) => h.name).join(", ")}.`);
    const tomlLines = [
      "[[headers]]",
      '  for = "/*"',
      "  [headers.values]",
      ...missingHeaders.map((h) => `    ${h.key || h.name} = "${h.value}"`),
    ];
    fixSnippets.push({
      title: `netlify.toml — Add Missing Security Header${missingHeaders.length > 1 ? "s" : ""}`,
      lang: "toml",
      code: tomlLines.join("\n"),
    });
  }

  // 5. 页面标题与移动端 Viewport (15 分)
  const hasTitle = Boolean(probe.title && probe.title.trim().length >= 3);
  const hasViewport = Boolean(probe.hasViewport);
  if (hasTitle) score += 8;
  if (hasViewport) score += 7;
  checks.push({
    id: "meta",
    label: "Title & Mobile Viewport",
    pass: hasTitle && hasViewport,
    detail: hasTitle && hasViewport ? "Both set" : `title=${hasTitle ? "ok" : "missing"}, viewport=${hasViewport ? "ok" : "missing"}`,
  });
  if (!hasViewport) {
    fixes.push('Add <meta name="viewport" content="width=device-width, initial-scale=1.0" /> for mobile judges.');
  }

  // 6. SEO / OpenGraph 分享卡片 (10 分) — 缺失时附带可直接复制的 <head> 片段
  const hasDesc = Boolean(probe.hasDescription);
  const hasOg = Boolean(probe.hasOgTitle || probe.hasOgImage);
  if (hasDesc) score += 5;
  if (hasOg) score += 5;
  const missingMeta = [];
  if (!hasDesc) missingMeta.push("description");
  if (!probe.hasOgTitle) missingMeta.push("og:title");
  if (!probe.hasOgImage) missingMeta.push("og:image");
  checks.push({
    id: "og",
    label: "Description & OpenGraph Preview",
    pass: hasDesc && hasOg,
    detail: missingMeta.length === 0 ? "All set (description, og:title, og:image)" : `Missing: ${missingMeta.join(", ")}`,
  });
  if (missingMeta.length > 0 || !hasViewport) {
    if (!hasOg) {
      fixes.push("Add og:title and og:image meta tags so your launch link renders a rich preview card on social & feedback boards.");
    }
    const safeTitle = (probe.title || "Your App Name").replace(/"/g, "&quot;");
    const metaLines = [];
    if (!hasViewport) metaLines.push('<meta name="viewport" content="width=device-width, initial-scale=1.0" />');
    if (!hasDesc) metaLines.push(`<meta name="description" content="${safeTitle} — live public demo." />`);
    if (!probe.hasOgTitle) metaLines.push(`<meta property="og:title" content="${safeTitle}" />`);
    if (!probe.hasOgImage) metaLines.push('<meta property="og:image" content="https://your-domain.com/og-preview.png" />');
    fixSnippets.push({
      title: "index.html — Copy-Paste <head> Meta & OpenGraph Tags",
      lang: "html",
      code: metaLines.join("\n"),
    });
  }

  // 7. 无登录墙检测 (5 分)
  const noAuthWall = !probe.looksLikeAuthWall;
  if (noAuthWall) {
    score += 5;
    checks.push({ id: "public", label: "Zero Login Wall", pass: true, detail: "Publicly accessible" });
  } else {
    checks.push({ id: "public", label: "Zero Login Wall", pass: false, detail: "Redirected to sign-in" });
    fixes.push("Remove mandatory sign-in from the landing page so judges and peer testers can try the app immediately.");
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const grade =
    score >= 90 ? "A · Launch Ready" :
    score >= 75 ? "B · Ship with Minor Polish" :
    score >= 55 ? "C · Needs Pre-Launch Fixes" :
    "D · Launch Blocker";

  if (fixes.length === 0) {
    fixes.push("Ship it! Consider adding a /api/health JSON endpoint and automated uptime monitoring.");
  }

  return {
    score,
    grade,
    checks,
    topFixes: fixes.slice(0, 3),
    fixSnippets,
  };
}
