// 健康检查接口：绝不暴露任何服务端密钥明文
function getLuxorKey() {
  if (typeof globalThis.Netlify !== "undefined" && globalThis.Netlify?.env?.get) {
    return globalThis.Netlify.env.get("LUXOR_API_KEY") || "";
  }
  return process.env.LUXOR_API_KEY || "";
}

export default async () => {
  return Response.json({
    ok: true,
    service: "ShipCheck Agent · Merry Shipmas",
    luxorSandboxConfigured: Boolean(getLuxorKey()),
    fetchAgentProject: "shipcheck-agent-817581",
  });
};

export const config = {
  path: "/api/health",
  method: ["GET"],
};
