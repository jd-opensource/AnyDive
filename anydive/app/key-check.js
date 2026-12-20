const { normalizeBaseUrl } = require("./gateway-url");

const endpoints = {
  api: "https://api.openai.com/v1/models",
  deepseek: "https://api.deepseek.com/models",
  gemini: "https://generativelanguage.googleapis.com/v1beta/models",
  openrouter: "https://openrouter.ai/api/v1/key",
  routerlive: "https://openrouter.ai/api/v1/key",
  vercel: "https://ai-gateway.vercel.sh/v1/credits",
};

async function body(response) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 512 * 1024) return null;
      parts.push(Buffer.from(value));
    }
    try {
      return JSON.parse(Buffer.concat(parts).toString("utf8"));
    } catch {
      return null;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Only read-only authentication/catalog requests. No prompts, audio or paid
// generation; redirect following is disabled so credentials stay at the endpoint.
async function checkKey(
  { provider, key, baseUrl },
  { fetch: request = globalThis.fetch, timeout = 12000 } = {},
) {
  const checkedAt = new Date().toISOString();
  const result = (state, httpStatus) => ({
    state,
    checkedAt,
    ...(httpStatus ? { httpStatus } : {}),
  });
  if (!key) return result("missing");
  const url =
    provider === "custom"
      ? normalizeBaseUrl(baseUrl) + "/models"
      : endpoints[provider];
  if (!url) return result("unsupported");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const get = (headers) =>
    request(url, {
      method: "GET",
      headers: { Accept: "application/json", ...headers },
      redirect: "manual",
      signal: controller.signal,
    });
  try {
    const response = await get(
      provider === "gemini"
        ? { "x-goog-api-key": key }
        : { Authorization: "Bearer " + key },
    );
    const status = response.status;
    const data =
      response.ok || (provider === "gemini" && status === 400)
        ? await body(response)
        : (await response.body?.cancel(), null);
    if (
      status === 401 ||
      (provider === "gemini" &&
        status === 400 &&
        data?.error?.details?.some((d) => d.reason === "API_KEY_INVALID"))
    )
      return result("invalid", status);
    if (status === 403) return result("forbidden", status);
    if (status === 402) return result("quota", status);
    if (status === 429) return result("limited", status);
    if (status >= 300 && status < 400) return result("redirect", status);
    if ([404, 405, 501].includes(status)) return result("unsupported", status);
    if (status >= 500) return result("unavailable", status);
    if (!response.ok) return result("unverified", status);
    const validBody = ["openrouter", "routerlive"].includes(provider)
      ? data?.data && typeof data.data === "object"
      : provider === "vercel"
        ? data &&
          Object.hasOwn(data, "balance") &&
          Object.hasOwn(data, "total_used")
        : Array.isArray(provider === "gemini" ? data?.models : data?.data);
    if (!validBody) return result("unverified", status);
    if (provider === "custom") {
      // Many compatible gateways expose /models publicly. A public catalog
      // cannot prove a key works, even when its authenticated request succeeds.
      const probe = await get({});
      await probe.body?.cancel();
      if (![401, 403].includes(probe.status))
        return result("unverified", status);
    }
    return result("valid", status);
  } catch (error) {
    const code = error.cause?.code || error.code;
    return {
      ...result(controller.signal.aborted ? "timeout" : "network"),
      ...([
        "ENOTFOUND",
        "ECONNREFUSED",
        "ECONNRESET",
        "ETIMEDOUT",
        "CERT_HAS_EXPIRED",
        "DEPTH_ZERO_SELF_SIGNED_CERT",
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        "UND_ERR_CONNECT_TIMEOUT",
      ].includes(code)
        ? { networkCode: code }
        : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { checkKey };
