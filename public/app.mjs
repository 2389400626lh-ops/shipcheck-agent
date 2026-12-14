const els = {
  healthBadge: document.getElementById("healthBadge"),
  auditForm: document.getElementById("auditForm"),
  urlInput: document.getElementById("urlInput"),
  auditBtn: document.getElementById("auditBtn"),
  statusMsg: document.getElementById("statusMsg"),
  resultSection: document.getElementById("resultSection"),
  scoreBig: document.getElementById("scoreBig"),
  gradeBadge: document.getElementById("gradeBadge"),
  auditedUrlText: document.getElementById("auditedUrlText"),
  vmMode: document.getElementById("vmMode"),
  vmId: document.getElementById("vmId"),
  vmBoot: document.getElementById("vmBoot"),
  vmExec: document.getElementById("vmExec"),
  vmTtfb: document.getElementById("vmTtfb"),
  checksList: document.getElementById("checksList"),
  fixesList: document.getElementById("fixesList"),
  snippetsWrap: document.getElementById("snippetsWrap"),
  copyMarkdownBtn: document.getElementById("copyMarkdownBtn"),
};

let lastReport = null;

function renderReport(data) {
  lastReport = data;
  els.resultSection.hidden = false;
  els.scoreBig.textContent = String(data.score ?? "--");
  els.gradeBadge.textContent = data.grade || "Audit Complete";
  els.auditedUrlText.textContent = data.url || "";

  const luxor = data.luxor || {};
  els.vmMode.textContent = luxor.usedLuxorSandbox ? "Luxor Linux MicroVM" : luxor.mode || "Edge";
  els.vmId.textContent = luxor.sandboxId ? `${String(luxor.sandboxId).slice(0, 18)}…` : "n/a";
  els.vmBoot.textContent = luxor.vmBootMs ? `${luxor.vmBootMs} ms` : "--";
  els.vmExec.textContent = luxor.execMs ? `${luxor.execMs} ms` : "--";
  els.vmTtfb.textContent = data.probe?.ttfbMs ? `${data.probe.ttfbMs} ms` : "--";

  els.checksList.innerHTML = "";
  for (const c of data.checks || []) {
    const li = document.createElement("li");
    li.innerHTML = `
      <span>${c.pass ? "✅" : "⚠️"} <strong>${c.label}</strong></span>
      <span class="${c.pass ? "check-pass" : "check-fail"}">${c.detail}</span>
    `;
    els.checksList.appendChild(li);
  }

  els.fixesList.innerHTML = "";
  for (const fix of data.topFixes || []) {
    const li = document.createElement("li");
    li.textContent = fix;
    els.fixesList.appendChild(li);
  }

  // 渲染一键复制的精准修复代码片段（响应 @will 反馈）
  const snippets = data.fixSnippets || [];
  els.snippetsWrap.innerHTML = "";
  if (snippets.length === 0) {
    els.snippetsWrap.hidden = true;
  } else {
    els.snippetsWrap.hidden = false;
    for (const sn of snippets) {
      const box = document.createElement("div");
      box.className = "snippet-card";
      const head = document.createElement("div");
      head.className = "snippet-head";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = sn.title;
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn btn-ghost";
      copyBtn.textContent = "Copy Snippet";
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(sn.code);
          copyBtn.textContent = "Copied!";
          setTimeout(() => (copyBtn.textContent = "Copy Snippet"), 1600);
        } catch {
          copyBtn.textContent = "Select & Copy";
        }
      });
      head.append(titleSpan, copyBtn);
      const pre = document.createElement("pre");
      pre.className = "snippet-code";
      pre.textContent = sn.code;
      box.append(head, pre);
      els.snippetsWrap.appendChild(box);
    }
  }
}

async function runAudit(url) {
  const target = String(url || "").trim();
  if (!target) return;
  els.auditBtn.disabled = true;
  els.statusMsg.textContent = `Booting isolated Luxor Linux MicroVM to audit ${target} (~5s)...`;

  try {
    const res = await fetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: target }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Audit failed (${res.status})`);
    renderReport(data);
    const vmNote = data.luxor?.usedLuxorSandbox
      ? `Executed in Luxor MicroVM ${String(data.luxor.sandboxId).slice(0, 12)}… (boot ${data.luxor.vmBootMs} ms, exec ${data.luxor.execMs} ms).`
      : "Completed via edge probe.";
    els.statusMsg.textContent = `Done! Score ${data.score}/100 (${data.grade}). ${vmNote}`;
  } catch (err) {
    els.statusMsg.textContent = `Error: ${err.message}`;
  } finally {
    els.auditBtn.disabled = false;
  }
}

async function init() {
  try {
    const r = await fetch("/api/health");
    const h = await r.json();
    els.healthBadge.innerHTML = h.luxorSandboxConfigured
      ? `<span class="dot"></span> Luxor MicroVM Live`
      : `<span class="dot"></span> API Online`;
  } catch {
    els.healthBadge.innerHTML = `<span class="dot"></span> Offline`;
  }

  els.auditForm.addEventListener("submit", (e) => {
    e.preventDefault();
    runAudit(els.urlInput.value);
  });

  document.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const u = btn.getAttribute("data-url");
      els.urlInput.value = u;
      runAudit(u);
    });
  });

  els.copyMarkdownBtn.addEventListener("click", async () => {
    if (!lastReport) return;
    const md = [
      `## ShipCheck Launch Audit: ${lastReport.score}/100 (${lastReport.grade})`,
      `Target: ${lastReport.url}`,
      `Luxor Sandbox ID: ${lastReport.luxor?.sandboxId || "n/a"} (boot ${lastReport.luxor?.vmBootMs || 0} ms, exec ${lastReport.luxor?.execMs || 0} ms)`,
      "",
      ...(lastReport.checks || []).map((c) => `- ${c.pass ? "✅" : "⚠️"} ${c.label}: ${c.detail}`),
      "",
      "### Top Fixes",
      ...(lastReport.topFixes || []).map((f, i) => `${i + 1}. ${f}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(md);
      els.copyMarkdownBtn.textContent = "Copied!";
      setTimeout(() => (els.copyMarkdownBtn.textContent = "Copy Markdown Report"), 1800);
    } catch {
      els.statusMsg.textContent = "Copy failed — select text manually.";
    }
  });
}

init();
