import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientAiError, safeParseJsonResponse } from './clientDocxParser.ts';

test('safeParseJsonResponse parses valid JSON response cleanly', async () => {
  const resp = new Response(JSON.stringify({ ok: true, count: 15 }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const data = await safeParseJsonResponse<{ ok: boolean; count: number }>(resp);
  assert.equal(data.ok, true);
  assert.equal(data.count, 15);
});

test('safeParseJsonResponse turns HTML 413/504/200 error pages into readable Spanish messages instead of SyntaxError', async () => {
  const html413 = new Response('<html> <head><title>413 Request Entity Too Large</title></head></html>', {
    status: 413,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(() => safeParseJsonResponse(html413), /HTTP 413/);

  const html504 = new Response('<html> <head><title>504 Gateway Timeout</title></head></html>', {
    status: 504,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(() => safeParseJsonResponse(html504), /HTTP 504/);

  const htmlFallback = new Response('<html> <head><title>App</title></head></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(() => safeParseJsonResponse(htmlFallback), /HTML inesperada/);
});
test('isTransientAiError identifies 502/503/504/429 and timeout errors without retrying 400 validation errors', () => {
  assert.equal(isTransientAiError(new Error('Error'), 504), true);
  assert.equal(isTransientAiError(new Error('Error'), 503), true);
  assert.equal(isTransientAiError(new Error('Error'), 429), true);
  assert.equal(
    isTransientAiError(
      new Error('El análisis tardó demasiado o el servidor se reinició (HTTP 504).')
    ),
    true
  );
  assert.equal(isTransientAiError(new Error('Failed to fetch')), true);
  assert.equal(isTransientAiError(new Error('Formato inválido'), 400), false);
  assert.equal(isTransientAiError(new Error('Debes adjuntar una imagen.')), false);
});
