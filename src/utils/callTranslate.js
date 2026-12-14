// Wave 4 (#2, #3): 0ms offline, strictly-local Call Room translation engine.
// Each language dictionary (az, tr, ru) is dynamically chunk-loaded on first tap
// (0 KB on initial bundle) and cached in memory for the remainder of the session.
// NEVER writes to Firestore — toggling translation affects only the local phone.

import { useCallback, useEffect, useState } from 'react';
import { FEEDBACK_LANGUAGES, getReportLanguage } from './feedbackLanguage';

const SUPPORTED = ['az', 'tr', 'ru'];
const DICT_CACHE = {};
const IN_FLIGHT = {};

export function resolveCallTranslateLang(guideLanguage) {
  const g = String(guideLanguage || '').toLowerCase().split('-')[0];
  if (SUPPORTED.includes(g)) return g;
  const rep = getReportLanguage();
  return SUPPORTED.includes(rep) ? rep : 'az';
}

export function callTranslateLangLabel(code) {
  return FEEDBACK_LANGUAGES.find((l) => l.code === code)?.label || 'Azərbaycan';
}

export async function loadCallTranslations(lang) {
  const code = SUPPORTED.includes(lang) ? lang : 'az';
  if (DICT_CACHE[code]) return DICT_CACHE[code];
  if (IN_FLIGHT[code]) return IN_FLIGHT[code];

  const loader = code === 'tr'
    ? () => import(/* webpackChunkName: "call-tr-tr" */ '../data/callTranslations/tr.json')
    : code === 'ru'
      ? () => import(/* webpackChunkName: "call-tr-ru" */ '../data/callTranslations/ru.json')
      : () => import(/* webpackChunkName: "call-tr-az" */ '../data/callTranslations/az.json');

  IN_FLIGHT[code] = loader()
    .then((mod) => {
      const dict = (mod && (mod.default || mod)) || {};
      DICT_CACHE[code] = dict;
      return dict;
    })
    .catch(() => ({}))
    .finally(() => {
      delete IN_FLIGHT[code];
    });
  return IN_FLIGHT[code];
}

export function getCachedCallTranslations(lang) {
  const code = SUPPORTED.includes(lang) ? lang : 'az';
  return DICT_CACHE[code] || null;
}

/**
 * Strictly-local translation state for any Call Room stage or card.
 * Resets `open` whenever `resetKey` changes (e.g. moving to next card/topic).
 */
export default function useCallTranslation(guideLanguage, resetKey) {
  const lang = resolveCallTranslateLang(guideLanguage);
  const langLabel = callTranslateLangLabel(lang);
  const [open, setOpen] = useState(false);
  const [dict, setDict] = useState(() => getCachedCallTranslations(lang));
  const [loading, setLoading] = useState(false);

  // Reset local toggle whenever the card/topic/clip changes.
  useEffect(() => {
    setOpen(false);
  }, [resetKey]);

  // Keep dict synced if language changes or was already cached.
  useEffect(() => {
    const cached = getCachedCallTranslations(lang);
    if (cached) {
      setDict(cached);
      return undefined;
    }
    if (!open) return undefined;
    let alive = true;
    setLoading(true);
    loadCallTranslations(lang).then((loaded) => {
      if (!alive) return;
      setDict(loaded);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [lang, open]);

  const toggle = useCallback(() => {
    setOpen((prev) => {
      const next = !prev;
      if (next && !getCachedCallTranslations(lang)) {
        setLoading(true);
        loadCallTranslations(lang).then((loaded) => {
          setDict(loaded);
          setLoading(false);
        });
      }
      return next;
    });
  }, [lang]);

  const tr = useCallback((text) => {
    if (!open || !dict || typeof text !== 'string') return '';
    const key = text.trim();
    if (!key) return '';
    return dict[key] || '';
  }, [open, dict]);

  return { lang, langLabel, open, loading, toggle, tr };
}
