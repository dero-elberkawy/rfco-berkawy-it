/**
 *  /api/chat — Vercel serverless proxy to OpenAI.
 *  Keeps OPENAI_API_KEY server-side, adds the Berkawy persona, and
 *  injects the curated IT knowledge so answers stay accurate and on-brand.
 *
 *  Required env var:  OPENAI_API_KEY
 *  Optional env vars: OPENAI_MODEL   (default gpt-4o-mini)
 *                     OPENAI_MAX_TOKENS (default 700)
 */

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

const OFFLINE_KB_HINT = `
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
  if (lang === "ar") return "The user is writing in Formal Arabic. Reply in Formal Arabic (fusha).";
  return "The user is writing in Egyptian Arabic. Reply in Egyptian Arabic (Ammiya).";
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    // Not configured -> tell the client to use its offline knowledge base.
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
    { role: "system", content: SYSTEM_PROMPT + "\n" + OFFLINE_KB_HINT + "\n" + langHint(lang) },
    ...safeHistory,
    { role: "user", content: message },
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        messages,
        temperature: 0.45,
        top_p: 0.9,
        max_tokens: Number(process.env.OPENAI_MAX_TOKENS || 700),
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      return res.status(upstream.status).json({
        error: "upstream_error",
        detail: detail.slice(0, 400),
      });
    }

    const data = await upstream.json();
    const reply = data?.choices?.[0]?.message?.content?.trim();

    if (!reply) return res.status(502).json({ error: "empty_response" });

    return res.status(200).json({
      reply,
      source: "ai",
      usage: data.usage
        ? { prompt: data.usage.prompt_tokens, completion: data.usage.completion_tokens }
        : null,
    });
  } catch (err) {
    clearTimeout(timeout);
    return res.status(504).json({ error: "timeout_or_network", detail: String(err) });
  }
}
