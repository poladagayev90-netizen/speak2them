// The admin's WhatsApp links (adminMessages.waHref, onboarding.whatsAppLink).

// A WhatsApp number in international form, digits only. Most numbers are
// stored as E.164 already (onboarding.normalizeWhatsApp), but older ones were
// typed the local way, so «050 111 22 33» / «50 111 22 33» / «00994…» all
// become 994501112233. Anything else is kept as typed (it already carries its
// country code).
export function waNumber(number) {
  let d = String(number || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = `994${d.slice(1)}`;
  else if (d.length === 9) d = `994${d}`;
  return d;
}

// Polad writes from WhatsApp BUSINESS (2026-12-01), and on an Android phone a
// plain wa.me link can open the personal WhatsApp instead — so in an Android
// browser the link is an intent aimed at com.whatsapp.w4b, falling back to
// wa.me when Business is not installed. iPhone, desktop and the native app
// (whose WebView does not resolve intent: links) keep wa.me.
export function waHref(number, text, env = (typeof window !== 'undefined' ? window : {})) {
  const digits = waNumber(number);
  if (!digits) return null;
  const plain = `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
  const ua = String(env.navigator?.userAgent || '');
  const native = !!env.Capacitor?.isNativePlatform?.();
  if (!/Android/i.test(ua) || native) return plain;
  return `intent://send/?phone=${digits}${text ? `&text=${encodeURIComponent(text)}` : ''}`
    + `#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${encodeURIComponent(plain)};end`;
}
