/**
 *  /api/tts — Groq Orpheus Arabic text-to-speech proxy.
 *  Gives بركاوي a real Arabic voice for AI-generated answers
 *  (the scripted KB answers already have canned MP3 clips).
 *
 *  Required env var:  GROQ_API_KEY      (same key as /api/chat)
 *  Optional:         GROQ_TTS_MODEL    (default canopylabs/orpheus-arabic-saudi)
 *                    GROQ_TTS_VOICES   (comma list, tried in order)
 *
 *  Valid voices for canopylabs/orpheus-arabic-saudi (confirmed by API error):
 *     fahad  sultan  abdullah   (male)
 *     noura  lulwa   aisha      (female)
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

  // Berkawy is a male Egyptian IT officer, so male voices lead the list.
  const voices = (
    process.env.GROQ_TTS_VOICES || "fahad,sultan,abdullah,noura,lulwa,aisha"
  )
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

  const requested = typeof body.voice === "string" ? body.voice.trim() : "";
  const order = requested ? [requested, ...voices.filter((v) => v !== requested)] : voices;

  let last = { status: 502, detail: "no_voices_configured" };

  for (const voice of order) {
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
        last = { status: upstream.status, detail: detail.slice(0, 600) };

        // A bad voice name is worth retrying with the next one; anything else
        // (auth, quota, terms, oversize text) will fail identically for all.
        if (!/invalid_voice|voice must be one of/i.test(detail)) break;
        continue;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length < 1024) {
        last = { status: 502, detail: "tts_empty_audio" };
        continue;
      }

      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Content-Length", String(buf.length));
      res.setHeader("X-TTS-Voice", voice);
      return res.status(200).send(buf);
    } catch (err) {
      clearTimeout(timer);
      last = { status: 504, detail: String(err) };
      break;
    }
  }

  return res.status(last.status).json({
    error: "tts_upstream_error",
    detail: last.detail,
    tried: order,
  });
}
