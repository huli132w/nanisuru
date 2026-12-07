import { constantTimeEqual, handleCorsPreflight, jsonResponse } from '../_shared/cors.ts';

/**
 * Reserved Discord Bot Gateway skeleton (Phase 3 placeholder).
 * Validates incoming requests against BOT_API_KEY via `x-bot-api-key` header.
 */
Deno.serve((req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST' && req.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedApiKey = Deno.env.get('BOT_API_KEY')?.trim();
  const providedApiKey = req.headers.get('x-bot-api-key')?.trim() ?? '';

  if (!expectedApiKey) {
    console.error('[bot-gateway] BOT_API_KEY is not configured');
    return jsonResponse({ error: 'BOT_API_KEY not configured' }, 500);
  }

  if (!providedApiKey || !constantTimeEqual(providedApiKey, expectedApiKey)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  return jsonResponse(
    {
      ok: true,
      service: 'nanisuru-bot-gateway',
      status: 'reserved',
      message: 'Discord bot gateway is active and ready for future command integration.',
      server_time: new Date().toISOString(),
    },
    200,
  );
});
