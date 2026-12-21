const DEFAULT_ORDER = ["groq", "cloudflare", "openrouter", "ollama"];

function getProviderOrder() {
  const raw = process.env.LLM_PROVIDER_ORDER || DEFAULT_ORDER.join(",");
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function postJson(url, headers, body, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const rawText = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}: ${rawText.slice(0, 240)}`);
      err.status = res.status;
      throw err;
    }
    const data = JSON.parse(rawText);
    const msg = data?.choices?.[0]?.message || {};
    const content = (msg.content || msg.reasoning || "").trim();
    return {
      content,
      model: data?.model || body.model,
      latencyMs: Date.now() - t0,
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildProviderRequest(
  provider,
  { messages, mode = "dsa", temperature = 0.25, maxTokens = 800 },
) {
  // Sanitize messages for Groq compatibility (strip `name` field)
  const cleanMessages = messages.map(({ role, content }) => ({
    role,
    content,
  }));

  if (provider === "groq") {
    const key = (process.env.GROQ_API_KEY || "").trim();
    if (!key) return null;
    const base = (
      process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1"
    ).replace(/\/+$/, "");
    const model =
      mode === "voice"
        ? process.env.GROQ_MODEL_VOICE || "qwen/qwen3.8-27b"
        : process.env.GROQ_MODEL_DSA || "openai/gpt-oss-120b";
    const body = {
      model,
      messages: cleanMessages,
      temperature,
      max_completion_tokens: maxTokens,
    };
    if (mode === "voice" && /qwen|gpt-oss|deepseek/i.test(model)) {
      body.reasoning_effort = "none";
      body.reasoning_format = "hidden";
    }
    return {
      url: `${base}/chat/completions`,
      headers: { Authorization: `Bearer ${key}` },
      body,
      timeoutMs: 20000,
    };
  }

  if (provider === "cloudflare") {
    const acc = (process.env.CF_ACCOUNT_ID || "").trim();
    const token = (process.env.CF_API_TOKEN || "").trim();
    if (!acc || !token) return null;
    const model = process.env.CF_MODEL || "@cf/meta/llama-3.1-8b-instruct-fast";
    return {
      url: `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/v1/chat/completions`,
      headers: { Authorization: `Bearer ${token}` },
      body: {
        model,
        messages: cleanMessages,
        temperature,
        max_tokens: maxTokens,
      },
      timeoutMs: 25000,
    };
  }

  if (provider === "openrouter") {
    const key = (process.env.OPENROUTER_API_KEY || "").trim();
    if (!key) return null;
    const base = (
      process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1"
    ).replace(/\/+$/, "");
    const model = process.env.OPENROUTER_MODEL || "openrouter/free";
    return {
      url: `${base}/chat/completions`,
      headers: {
        Authorization: `Bearer ${key}`,
        "X-Title": "PrepOS-IIT-Patna",
      },
      body: {
        model,
        messages: cleanMessages,
        temperature,
        max_tokens: maxTokens,
      },
      timeoutMs: 30000,
    };
  }

  if (provider === "ollama") {
    const base = (
      process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434/v1"
    ).replace(/\/+$/, "");
    const model =
      mode === "voice"
        ? process.env.OLLAMA_MODEL_VOICE || "llama3.1:8b"
        : process.env.OLLAMA_MODEL_DSA || "qwen2.5-coder:3b";
    return {
      url: `${base}/chat/completions`,
      headers: { Authorization: "Bearer ollama" },
      body: {
        model,
        messages: cleanMessages,
        temperature,
        max_tokens: maxTokens,
      },
      timeoutMs: 60000,
    };
  }

  return null;
}

export async function generateWithFallback(opts) {
  const order = getProviderOrder();
  const failures = [];

  for (const provider of order) {
    const reqCfg = buildProviderRequest(provider, opts);
    if (!reqCfg) continue;

    try {
      const out = await postJson(
        reqCfg.url,
        reqCfg.headers,
        reqCfg.body,
        reqCfg.timeoutMs,
      );
      if (!out.content) throw new Error("Empty model response");
      return { provider, ...out, failures };
    } catch (err) {
      failures.push({ provider, error: err.message });
      // Continue to next tier on 429 / 5xx / timeout / empty response
    }
  }

  throw new Error(`All LLM providers failed: ${JSON.stringify(failures)}`);
}
