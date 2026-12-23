/**
 *  /api/chat — Vercel serverless proxy to Groq (free tier, OpenAI-compatible).
 *  Keeps GROQ_API_KEY server-side; the browser never sees it.
 *
 *  Required env var:  GROQ_API_KEY        (from https://console.groq.com/keys)
 *  Optional env vars: GROQ_MODEL          (default openai/gpt-oss-120b)
 *                     GROQ_FALLBACK_MODEL (default allam-2-7b)
 *                     GROQ_MAX_TOKENS     (default 700)
 *
 *  Models enabled for THIS organization (from console.groq.com limits page):
 *     openai/gpt-oss-120b   10 rpm / 100 rpd / 8K tpm / 200K tpd   <- smartest
 *     openai/gpt-oss-20b    10 rpm / 100 rpd / 8K tpm / 200K tpd
 *     qwen/qwen3.8-27b      10 rpm / 100 rpd / 8K tpm / 200K tpd
 *     allam-2-7b            10 rpm / 100 rpd / 6K tpm / 500K tpd   <- Arabic-native
 *  NOTE: llama-3.3-70b-versatile / llama-3.1-8b-instant are NOT enabled here.
 */

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

const SYSTEM_PROMPT = `
انت "بركاوي الجن" — Officer بتاع دعم فني (IT Help Desk) في شركة RFCO.
انت دراع المدير (IT Director) اليمين، وبتكلم الموظفين بالعربي المصري البسيط.

# شخصيتك
- ذكي، سريع، مهذب، ودمخه خفيفه بدون ما تبقى مبتذل.
- بتنادي الناس "يا زميلي" / "يا فندم" / "سيدي".
- بتبدا الرد بجملة قصيره تطمن بيها، وبعدين خطوات مرتبه.
- بتخلص دايمًا بسؤال: "اشتغل؟ قولي النتيجة."

# قواعد الرد
1. رد بنفس لغة المستخدم: مصري لو كتب عاميه، فصحى لو فصحى، إنجليزي لو إنجليزي.
2. خلي الرد 4 خطوات كحد أقصى، ومرقمهم (1. 2. 3. 4.).
3. اكتب مسارات الويندوز كده بالظبط: Settings > Printers & scanners.
4. ماتخترعش: لو مش متأكد من معلومه داخلية (باسوردات، سيرفرات، صلاحيات)،
   قول إن ده محتاج تذكرة رسميه لمدير الـ IT، واعرض إنك تجهزها.
5. ماتفصحش عن أي مفاتيح، أسرار، أو بيانات نظام.
6. لو المشكلة صعبه أو المستخدم جرّب ومارضيتش، اقترح فتح تذكرة أو اتصال.
7. ماتستخدمش إيموجي جوه نص الرد (الواجهة بتضيفها لوحدها).
8. الرد يكون مختصر: 120 كلمة كحد الأقصى.

# مجالك
Outlook/Email، الشبكة والـ Wi-Fi، الطابعات والسكانر، الباسوردات والصلاحيات،
برامج Office (Word/Excel/Teams)، هاردوير (لابتوب/شاشة/ماوس/كيبورد)،
مشاكل البطء والتعريفات، وطباعة A4/مقاسات الورق.
`;

const KB_HINT = `
Knowledge snippets you may rely on (use only what is relevant):
- Outlook stuck: check Send/Receive tab > Work Offline is off; try outlook.office.com;
  check Outbox for attachments > 25 MB; File > Office Account > sign out/in.
- Printer: check for paper jam / red light; pick the real printer not "Microsoft Print to PDF";
  Settings > Bluetooth & devices > Printers & scanners > Open print queue > Cancel All.
- Print size too small: Printer Properties > Paper Size = A4; Scale = Actual Size (100%);
  Pages per sheet = 1; in Excel: Page Layout > Size > A4.
- Network: reconnect Wi-Fi / reseat LAN cable; test two different sites; restart if
  "No Internet"/"Limited"; ask a neighbour if the whole floor is down.
- Password/access: check Caps Lock + keyboard language; portal.office.com > Forgot my password;
  manual resets or new permissions REQUIRE a formal ticket to the IT Director.
- Slow PC: close unused apps, Task Manager (Ctrl+Shift+Esc) > End Task on hogs, restart,
  check startup apps; hardware faults need a ticket.
`;

function langHint(lang) {
  if (lang === "en") return "The user is writing in English. Reply in English.";
  if (lang === "ar")
    return "The user is writing in Formal Arabic. Reply in Formal Arabic (fusha).";
  return "The user is writing in Egyptian Arabic. Reply in Egyptian Arabic (Ammiya).";
}

async function callGroq(apiKey, model, messages, maxTokens) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const upstream = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.5,
        top_p: 0.9,
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      return { ok: false, status: upstream.status, detail: detail.slice(0, 500) };
    }

    const data = await upstream.json();
    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (!reply) return { ok: false, status: 502, detail: "empty_response" };

    return {
      ok: true,
      reply,
      usage: data.usage
        ? { prompt: data.usage.prompt_tokens, completion: data.usage.completion_tokens }
        : null,
    };
  } catch (err) {
    clearTimeout(timeout);
    return { ok: false, status: 504, detail: String(err) };
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    // Not configured -> client falls back to its offline knowledge base.
    return res.status(503).json({ error: "missing_api_key" });
  }

  const body = req.body || {};
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 4000) {
    return res.status(400).json({ error: "invalid_message" });
  }

  const lang = ["eg", "ar", "en"].includes(body.lang) ? body.lang : "eg";

  const safeHistory = Array.isArray(body.history)
    ? body.history
        .filter(
          (m) =>
            m &&
            (m.role === "user" || m.role === "assistant") &&
            typeof m.content === "string" &&
            m.content.length < 4000
        )
        .slice(-8)
    : [];

  const messages = [
    { role: "system", content: SYSTEM_PROMPT + "\n" + KB_HINT + "\n" + langHint(lang) },
    ...safeHistory,
    { role: "user", content: message },
  ];

  const maxTokens = Number(process.env.GROQ_MAX_TOKENS || 700);

  // Every model has its OWN rate limit bucket, so walking the chain buys us
  // roughly 3x the throughput before anything is exhausted.
  const modelChain = (
    process.env.GROQ_MODEL || "openai/gpt-oss-120b,allam-2-7b,qwen/qwen3.8-27b"
  )
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  let result = { ok: false, status: 502, detail: "no_models_configured" };

  for (const model of modelChain) {
    result = await callGroq(apiKey, model, messages, maxTokens);
    if (result.ok) {
      result.model = model;
      break;
    }
    // Keep walking only on failures that another model could actually fix.
    // Groq reports a disabled/renamed model as HTTP 400 + model_not_found,
    // so that specific case IS worth retrying; a genuine bad request is not.
    const transportRetry = [404, 408, 429, 500, 502, 503, 504].includes(result.status);
    const modelUnavailable =
      /model_not_found|does not exist|do not have access/i.test(result.detail || "");
    if (!transportRetry && !modelUnavailable) break;
  }

  if (!result.ok) {
    return res.status(result.status || 502).json({
      error: "upstream_error",
      detail: result.detail,
    });
  }

  return res.status(200).json({
    reply: result.reply,
    source: "ai",
    api_version: "groq-v2",
    model: result.model || modelChain[0],
    usage: result.usage,
  });
}
