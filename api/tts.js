/**
 *  /api/tts — Groq Orpheus Arabic text-to-speech proxy.
 *  Gives بركاوي a real Arabic voice for AI-generated answers
 *  (the scripted KB answers already have canned MP3 clips).
 *
 *  Required env var:  GROQ_API_KEY      (same key as /api/chat)
 *  Optional:         GROQ_TTS_MODEL    (default canopylabs/orpheus-arabic-saudi)
 *                    GROQ_TTS_VOICE    (default Solale)
 *
 *  Response: audio/mpeg on success, JSON error with a readable detail otherwise.
 */

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "missing_api_key" });

  const body = req.body || {};
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 2000) {
    return res.status(400).json({ error: "invalid_text" });
  }

  const model = process.env.GROQ_TTS_MODEL || "canopylabs/orpheus-arabic-saudi";
  const voice = body.voice || process.env.GROQ_TTS_VOICE || "Solale";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const upstream = await fetch(
      "https://api.groq.com/openai/v1/audio/speech",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          voice,
          input: text,
          response_format: "mp3",
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => "");
      return res.status(upstream.status).json({
        error: "tts_upstream_error",
        detail: detail.slice(0, 600),
      });
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length < 1024) {
      return res.status(502).json({ error: "tts_empty_audio", bytes: buf.length });
    }

    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", String(buf.length));
    return res.status(200).send(buf);
  } catch (err) {
    clearTimeout(timer);
    return res.status(504).json({ error: "tts_timeout_or_network", detail: String(err) });
  }
}
