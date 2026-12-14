// Client wrapper for the synchronous first-match endpoint (matchNewcomerNow).
// Returns the booked call directly so FirstMatchReveal never waits for
// users.upcomingCall (syncUpcomingCall trigger).
import { authedFetch } from '../api';
import { FUNCTIONS_BASE } from '../constants';

export async function requestInstantMatch({
  action = 'auto', slotId = null, hostUid = null, clientRequestId = null, timeoutMs = 15000,
} = {}) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller && timeoutMs > 0
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const res = await authedFetch(`${FUNCTIONS_BASE}/matchNewcomerNow`, {
      method: 'POST',
      ...(controller ? { signal: controller.signal } : {}),
      body: JSON.stringify({
        action,
        ...(slotId ? { slotId } : {}),
        ...(hostUid ? { hostUid } : {}),
        ...(clientRequestId ? { clientRequestId } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.error || 'failed' };
    }
    return { ok: true, ...data };
  } catch (e) {
    const timedOut = e && e.name === 'AbortError';
    console.warn('[instantMatch] request failed:', e?.message || e);
    return { ok: false, error: timedOut ? 'timeout' : 'network' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
