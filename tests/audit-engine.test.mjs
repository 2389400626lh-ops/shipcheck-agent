import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAndValidatePublicUrl, scoreAuditProbe } from "../public/audit-engine.mjs";

test("normalizeAndValidatePublicUrl accepts public HTTPS domains and blocks loopback/private IPs", () => {
  const ok = normalizeAndValidatePublicUrl("fitlens-ai-studio.netlify.app");
  assert.equal(ok.ok, true);
  assert.equal(ok.url, "https://fitlens-ai-studio.netlify.app/");

  assert.equal(normalizeAndValidatePublicUrl("http://127.0.0.1:8080").ok, false);
  assert.equal(normalizeAndValidatePublicUrl("http://localhost/admin").ok, false);
  assert.equal(normalizeAndValidatePublicUrl("http://192.168.1.1").ok, false);
});

test("scoreAuditProbe awards A grade to fast, secure, public apps", () => {
  const res = scoreAuditProbe({
    statusCode: 200,
    finalUrl: "https://fitlens-ai-studio.netlify.app/",
    ttfbMs: 320,
    headers: {
      "strict-transport-security": "max-age=31536000",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
    },
    title: "FitLens AI — Try-On Commerce",
    hasViewport: true,
    hasDescription: true,
    hasOgTitle: true,
    hasOgImage: true,
    looksLikeAuthWall: false,
  });
  assert.equal(res.score, 100);
  assert.match(res.grade, /^A/);
});

test("scoreAuditProbe flags login walls and missing security headers", () => {
  const res = scoreAuditProbe({
    statusCode: 200,
    finalUrl: "http://example.com/login",
    ttfbMs: 2400,
    headers: {},
    title: "",
    hasViewport: false,
    hasDescription: false,
    hasOgTitle: false,
    hasOgImage: false,
    looksLikeAuthWall: true,
  });
  assert.ok(res.score < 40);
  assert.equal(res.topFixes.length, 3);
  const sec = res.checks.find((c) => c.id === "security");
  assert.ok(sec.detail.includes("Missing:"));
  assert.ok(res.fixSnippets.some((s) => s.lang === "toml" && s.code.includes("Strict-Transport-Security")));
  assert.ok(res.fixSnippets.some((s) => s.lang === "html" && s.code.includes("og:title")));
});
