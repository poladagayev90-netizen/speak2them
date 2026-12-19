import { useCallback, useEffect, useState } from 'react';
import { getFeedbackLanguage, getReportLanguage, LANG_STORAGE_KEY } from '../../utils/feedbackLanguage';
import { FIRST_RUN_LANG_KEY } from '../../utils/firstRunLang';

// Which language a tapped word translates into — Azerbaijani, Turkish, Russian
// or English-only. The learner switches it once and every word card follows; it
// starts from the language of their analysis report (or first-run language).
const KEY = 'sl.meaningLang';
const EVENT = 'sl-meaning-lang';

function read() {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'az' || v === 'tr' || v === 'ru' || v === 'en') return v;
    const firstRun = localStorage.getItem(FIRST_RUN_LANG_KEY);
    if ((firstRun === 'en' || firstRun === 'ru') && !localStorage.getItem(LANG_STORAGE_KEY)) return firstRun;
  } catch (_) { /* private mode */ }
  const rep = getReportLanguage();
  if (rep === 'ru' || rep === 'tr' || rep === 'az') return rep;
  return getFeedbackLanguage() === 'tr' ? 'tr' : 'az';
}

export default function useMeaningLang() {
  const [lang, setLangState] = useState(read);
  useEffect(() => {
    const on = () => setLangState(read());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const setLang = useCallback((v) => {
    try { localStorage.setItem(KEY, v); } catch (_) { /* private mode */ }
    setLangState(v);
    window.dispatchEvent(new Event(EVENT)); // every open word card switches at once
  }, []);
  return [lang, setLang];
}
