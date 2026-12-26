const env = process.env;
const clean = (u) => (u || '').trim().replace(/\/+$/, '');
export const cfg = {
  port: Number(env.PORT) || 4000,
  databaseUrl: env.DATABASE_URL,
  // Public address used in emails, quotes and pay links. The API also serves the site itself, so its own URL always works.
  appUrl: clean(env.APP_URL) || clean(env.RENDER_EXTERNAL_URL) || `http://localhost:${Number(env.PORT) || 4000}`,
  adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || '',
  nexgenUrl: clean(env.NEXGEN_BASE_URL), nexgenKey: (env.NEXGEN_API_KEY || '').trim(), nexgenModel: env.NEXGEN_MODEL || 'nexgen-pro-v1',
  anthropicKey: (env.ANTHROPIC_API_KEY || '').trim(), anthropicModel: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
  braveKey: (env.BRAVE_SEARCH_API_KEY || '').trim(),
  runwayKey: (env.RUNWAY_API_KEY || '').trim(), runwayModel: (env.RUNWAY_VIDEO_MODEL || 'gemini_omni_flash_1.1').trim(), dailyVideoClips: Number(env.DAILY_VIDEO_CLIPS) || 5,
  runwayVoiceModel: (env.RUNWAY_VOICE_MODEL || 'eleven_v4_turbo').trim(), dailyVoiceovers: Number(env.DAILY_VOICEOVERS) || 30,
  resendKey: (env.RESEND_API_KEY || '').trim(), emailFrom: (env.EMAIL_FROM || '').trim(), replyTo: (env.EMAIL_REPLY_TO || '').trim(),
  stripeKey: (env.STRIPE_SECRET_KEY || '').trim(), stripeWebhookSecret: (env.STRIPE_WEBHOOK_SECRET || '').trim(),
  webhookKey: (env.WEBHOOK_KEY || '').trim(),
  runScheduler: env.RUN_AGENTS !== 'false',
  allowPrivateFetch: env.ALLOW_PRIVATE_FETCH === 'true' && env.NODE_ENV !== 'production', // tests only
  dailyWebSearches: Number(env.DAILY_WEB_SEARCHES) || 500,
  dailyAiCalls: Number(env.DAILY_AI_CALLS) || 1000,
};
export const status = () => ({
  ai: cfg.nexgenUrl && cfg.nexgenKey ? 'NexGen' : cfg.anthropicKey ? 'Claude' : null,
  web: !!cfg.braveKey, footage: !!cfg.runwayKey, email: !!(cfg.resendKey && cfg.emailFrom),
  stripe: !!cfg.stripeKey, stripeWebhook: !!cfg.stripeWebhookSecret, appUrl: !!(env.APP_URL || '').trim(),
});
