/**
 * A link from stored data, only when it is safe to open: http(s), or a path of this app.
 * "javascript:", "data:" and other schemes give undefined, so they are never put in an
 * href, an iframe or a new tab (where they would run inside the app).
 */
export function safeUrl(raw: unknown): string | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  if (text.startsWith('/') && !text.startsWith('//')) return text;
  try {
    const parsed = new URL(text);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}
