// ==== config.js ====
// كل المتغيرات والتعدادات هنا.
// 1. API Keys
// 2. Base URLs
// 3. Feature flags

// === ENV - MUST be set in Vercel dashboard ===
window.CONFIG = {
  OPENAI_API_KEY:           process.env.OPENAI_API_KEY,           // ← أضفه من Vercel Settings → Environment Variables
  KB_BASE_URL:              process.env.KB_BASE_URL || './knowledge-base.json',
  VOICE_SDK_URL:            'https://elevenlabs.io/api/v1',      // Optional — استخدم ElevenLabs لو عايز
  ENABLE_CLAUDE_INTEGRATION: process.env.ENABLE_CLAUDE_INTEGRATION === 'true',
  ENABLE_TEAMS_INTEGRATION:  true,  // مُفعل افتراضي
  SUPPORT_EMAIL:            'support@yourcompany.com',
  // .. المزيد من المتغيرات كما تحتاج...
};