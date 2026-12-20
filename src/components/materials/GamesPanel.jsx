import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Check, ChevronRight, Shuffle, Link2, PenLine } from 'lucide-react';
import { PODCAST_LEVELS, podcastLevelFor } from '../../utils/topicMaterials';
import { hasLevelVocab, loadLevelVocab } from '../../utils/topicMaterialsLoader';
import { localMeaning } from '../../utils/feedbackLanguage';
import useMeaningLang from './useMeaningLang';
import { LangSwitch } from './TermText';
import SayButton from '../ui/SayButton';

const LEVEL_KEY = 'sl.podcastLevel';
const readLevelPick = () => {
  try {
    const v = localStorage.getItem(LEVEL_KEY);
    return PODCAST_LEVELS.includes(v) ? v : null;
  } catch (_) { return null; }
};
const saveLevelPick = (v) => {
  try { localStorage.setItem(LEVEL_KEY, v); } catch (_) { /* private mode */ }
};

function shuffle(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function tokenizeSentence(sentence) {
  return String(sentence || '')
    .replace(/[.!?…]+$/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function buildItemPool(content, activeLevelData) {
  if (activeLevelData) {
    return [
      ...(activeLevelData.core || []),
      ...(activeLevelData.phrasal || []),
      ...(activeLevelData.idioms || []),
    ].map((item) => ({
      word: item.word || item.phrase || '',
      en: item.en || item.meaning || '',
      az: item.az || item.meaningAZ || '',
      tr: item.tr || item.meaningTR || '',
      ru: item.ru || item.meaningRU || '',
      example: item.example || '',
    })).filter((x) => x.word);
  }
  return [
    ...(content?.vocabulary || []).map((v) => ({
      word: v.word,
      en: v.meaning || '',
      az: v.meaningAZ || '',
      tr: v.meaningTR || '',
      ru: v.meaningRU || '',
      example: v.example || '',
    })),
    ...(content?.idioms || []).map((v) => ({
      word: v.phrase,
      en: v.meaning || '',
      az: v.meaningAZ || '',
      tr: v.meaningTR || '',
      ru: v.meaningRU || '',
      example: v.example || '',
    })),
  ].filter((x) => x.word);
}

function JumbleGame({ pool, meaningLang, onResetKey }) {
  const sentences = useMemo(
    () => shuffle(pool.filter((x) => tokenizeSentence(x.example).length >= 3)).slice(0, 6),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, onResetKey],
  );
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState([]);
  const [result, setResult] = useState(null); // 'ok' | 'bad' | null
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);

  const current = sentences[idx];
  const targetTokens = useMemo(() => (current ? tokenizeSentence(current.example) : []), [current]);
  const bankTokens = useMemo(() => {
    if (!targetTokens.length) return [];
    const indexed = targetTokens.map((t, i) => ({ id: `${idx}-${i}`, text: t }));
    let mixed = shuffle(indexed);
    if (mixed.length > 2 && mixed.every((x, i) => x.text === targetTokens[i])) {
      mixed = [...mixed.slice(1), mixed[0]];
    }
    return mixed;
  }, [idx, targetTokens]);

  useEffect(() => {
    setIdx(0); setPicked([]); setResult(null); setScore(0); setDone(false);
  }, [pool, onResetKey]);

  if (!sentences.length) {
    return <p className="mt-game-empty">No sentences available for this topic yet.</p>;
  }

  if (done) {
    return (
      <div className="mt-game-done">
        <p className="mt-game-score">{score} / {sentences.length}</p>
        <p className="mt-game-sub">Jumble complete</p>
        <button type="button" className="mt-ghost" onClick={() => { setIdx(0); setPicked([]); setResult(null); setScore(0); setDone(false); }}>
          <RotateCcw size={16} /> Play again
        </button>
      </div>
    );
  }

  const hint = meaningLang === 'en' ? current.en : (localMeaning(current, meaningLang) || current.en);
  const remaining = bankTokens.filter((tok) => !picked.some((p) => p.id === tok.id));

  const addToken = (tok) => {
    if (result === 'ok') return;
    setResult(null);
    setPicked((prev) => [...prev, tok]);
  };
  const removeToken = (tok) => {
    if (result === 'ok') return;
    setResult(null);
    setPicked((prev) => prev.filter((p) => p.id !== tok.id));
  };
  const check = () => {
    const built = picked.map((p) => p.text).join(' ').toLowerCase();
    const target = targetTokens.join(' ').toLowerCase();
    if (built === target) {
      setResult('ok');
      setScore((s) => s + 1);
    } else {
      setResult('bad');
    }
  };
  const next = () => {
    if (idx + 1 >= sentences.length) setDone(true);
    else { setIdx((i) => i + 1); setPicked([]); setResult(null); }
  };

  return (
    <div className="mt-game-card">
      <div className="mt-game-head">
        <span className="mt-chip">Build the sentence</span>
        <span className="mt-vocab-count">{idx + 1} / {sentences.length}</span>
      </div>
      <div className="mt-game-hint">
        <span className="mt-game-target">{current.word}</span>
        {hint && <span className="mt-game-meaning">{hint}</span>}
      </div>

      <div className={`mt-jumble-slot${result === 'ok' ? ' is-ok' : ''}${result === 'bad' ? ' is-bad' : ''}`}>
        {picked.length === 0 ? (
          <span className="mt-jumble-placeholder">Tap words below in order</span>
        ) : (
          picked.map((tok) => (
            <button key={tok.id} type="button" className="mt-token is-picked" onClick={() => removeToken(tok)}>
              {tok.text}
            </button>
          ))
        )}
      </div>

      <div className="mt-jumble-bank">
        {remaining.map((tok) => (
          <button key={tok.id} type="button" className="mt-token" onClick={() => addToken(tok)}>
            {tok.text}
          </button>
        ))}
      </div>

      {result === 'bad' && (
        <p className="mt-game-feedback is-bad">Not quite — try moving a word and check again.</p>
      )}
      {result === 'ok' && (
        <div className="mt-game-feedback is-ok">
          <SayButton text={current.example} />
          <span>{current.example}</span>
        </div>
      )}

      <div className="mt-game-actions">
        <button type="button" className="mt-ghost" onClick={() => { setPicked([]); setResult(null); }} disabled={!picked.length || result === 'ok'}>
          <RotateCcw size={15} /> Clear
        </button>
        {result === 'ok' ? (
          <button type="button" className="mt-game-primary" onClick={next}>
            {idx + 1 >= sentences.length ? 'Finish' : 'Next'} <ChevronRight size={16} />
          </button>
        ) : (
          <button type="button" className="mt-game-primary" onClick={check} disabled={picked.length !== targetTokens.length}>
            <Check size={16} /> Check
          </button>
        )}
      </div>
    </div>
  );
}

function MatchGame({ pool, meaningLang, onResetKey }) {
  const [roundSeed, setRoundSeed] = useState(0);
  const pairs = useMemo(
    () => shuffle(pool.filter((x) => x.word && (x.en || localMeaning(x, meaningLang)))).slice(0, 4),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, meaningLang, onResetKey, roundSeed],
  );
  const rightOrder = useMemo(() => shuffle(pairs), [pairs]);
  const [selLeft, setSelLeft] = useState(null);
  const [matched, setMatched] = useState([]);
  const [wrongPair, setWrongPair] = useState(null);

  useEffect(() => {
    setSelLeft(null); setMatched([]); setWrongPair(null);
  }, [pairs]);

  if (pairs.length < 2) {
    return <p className="mt-game-empty">Not enough words for matching yet.</p>;
  }

  const labelFor = (item) => (meaningLang === 'en' ? (item.en || localMeaning(item, 'az')) : (localMeaning(item, meaningLang) || item.en));
  const done = matched.length === pairs.length;

  const pickRight = (item) => {
    if (!selLeft || matched.includes(item.word)) return;
    if (selLeft === item.word) {
      setMatched((m) => [...m, item.word]);
      setSelLeft(null);
      setWrongPair(null);
    } else {
      setWrongPair(item.word);
      setTimeout(() => setWrongPair(null), 500);
    }
  };

  if (done) {
    return (
      <div className="mt-game-done">
        <p className="mt-game-score">{pairs.length} / {pairs.length}</p>
        <p className="mt-game-sub">All pairs matched</p>
        <button type="button" className="mt-ghost" onClick={() => setRoundSeed((s) => s + 1)}>
          <RotateCcw size={16} /> New round
        </button>
      </div>
    );
  }

  return (
    <div className="mt-game-card">
      <div className="mt-game-head">
        <span className="mt-chip">Tap word, then meaning</span>
        <span className="mt-vocab-count">{matched.length} / {pairs.length}</span>
      </div>
      <div className="mt-match-grid">
        <div className="mt-match-col">
          {pairs.map((item) => {
            const isMatched = matched.includes(item.word);
            const isSel = selLeft === item.word;
            return (
              <button
                key={`l-${item.word}`}
                type="button"
                disabled={isMatched}
                className={`mt-match-btn${isSel ? ' is-on' : ''}${isMatched ? ' is-done' : ''}`}
                onClick={() => setSelLeft(isSel ? null : item.word)}
              >
                {item.word}
              </button>
            );
          })}
        </div>
        <div className="mt-match-col">
          {rightOrder.map((item) => {
            const isMatched = matched.includes(item.word);
            const isBad = wrongPair === item.word;
            return (
              <button
                key={`r-${item.word}`}
                type="button"
                disabled={isMatched}
                className={`mt-match-btn mt-match-btn--def${isMatched ? ' is-done' : ''}${isBad ? ' is-bad' : ''}`}
                onClick={() => pickRight(item)}
              >
                {labelFor(item)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function FillBlankGame({ pool, meaningLang, onResetKey }) {
  const questions = useMemo(() => {
    const withMatch = pool.filter((item) => {
      if (!item.example || !item.word) return false;
      const re = new RegExp(`\\b${item.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      return re.test(item.example);
    });
    return shuffle(withMatch).slice(0, 6).map((target) => {
      const re = new RegExp(`\\b${target.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      const prompt = target.example.replace(re, '______');
      const distractors = shuffle(pool.filter((x) => x.word.toLowerCase() !== target.word.toLowerCase())).slice(0, 3);
      return {
        target,
        prompt,
        options: shuffle([target.word, ...distractors.map((d) => d.word)]),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, onResetKey]);

  const [idx, setIdx] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setIdx(0); setChosen(null); setScore(0); setDone(false);
  }, [pool, onResetKey]);

  if (!questions.length) {
    return <p className="mt-game-empty">Try Jumble or Match for this topic.</p>;
  }

  if (done) {
    return (
      <div className="mt-game-done">
        <p className="mt-game-score">{score} / {questions.length}</p>
        <p className="mt-game-sub">Fill-in-the-blank complete</p>
        <button type="button" className="mt-ghost" onClick={() => { setIdx(0); setChosen(null); setScore(0); setDone(false); }}>
          <RotateCcw size={16} /> Play again
        </button>
      </div>
    );
  }

  const q = questions[idx];
  const hint = meaningLang === 'en' ? q.target.en : (localMeaning(q.target, meaningLang) || q.target.en);
  const pick = (opt) => {
    if (chosen) return;
    setChosen(opt);
    if (opt.toLowerCase() === q.target.word.toLowerCase()) setScore((s) => s + 1);
  };
  const next = () => {
    if (idx + 1 >= questions.length) setDone(true);
    else { setIdx((i) => i + 1); setChosen(null); }
  };

  return (
    <div className="mt-game-card">
      <div className="mt-game-head">
        <span className="mt-chip">Choose the missing word</span>
        <span className="mt-vocab-count">{idx + 1} / {questions.length}</span>
      </div>
      <p className="mt-fill-prompt">“{q.prompt}”</p>
      {hint && <p className="mt-game-meaning">{hint}</p>}
      <div className="mt-fill-opts">
        {q.options.map((opt) => {
          const isRight = opt.toLowerCase() === q.target.word.toLowerCase();
          const cls = chosen
            ? (isRight ? 'is-ok' : (chosen === opt ? 'is-bad' : ''))
            : '';
          return (
            <button key={opt} type="button" className={`mt-fill-btn ${cls}`} onClick={() => pick(opt)}>
              {opt}
            </button>
          );
        })}
      </div>
      {chosen && (
        <div className="mt-game-actions">
          <SayButton text={q.target.example} />
          <button type="button" className="mt-game-primary" onClick={next}>
            {idx + 1 >= questions.length ? 'Finish' : 'Next'} <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

const MODES = [
  ['jumble', 'Jumble', Shuffle],
  ['match', 'Match', Link2],
  ['fill', 'Fill blank', PenLine],
];

export default function GamesPanel({ content, userLevel }) {
  const [meaningLang] = useMeaningLang();
  const [levelData, setLevelData] = useState(null);
  const [level, setLevel] = useState(() => readLevelPick() || podcastLevelFor(userLevel));
  const [mode, setMode] = useState('jumble');
  const [resetKey, setResetKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLevelData(null);
    setResetKey((k) => k + 1);
    if (content?.day && hasLevelVocab(content.day)) {
      loadLevelVocab(content.day).then((d) => { if (alive) setLevelData(d); }).catch(() => {});
    }
    return () => { alive = false; };
  }, [content?.day]);

  const active = levelData && (levelData[level] || levelData.B1 || levelData.A2 || levelData.A1);
  const availableLevels = levelData ? PODCAST_LEVELS.filter((lv) => levelData[lv]) : [];
  const pool = useMemo(() => buildItemPool(content, active), [content, active]);

  const chooseLevel = (lv) => {
    setLevel(lv);
    saveLevelPick(lv);
    setResetKey((k) => k + 1);
  };

  return (
    <div className="dt-section dt-section--narrow mt-games">
      <div className="mt-vocab-toolbar">
        {availableLevels.length > 1 ? (
          <div className="mt-levels" role="tablist" aria-label="Level">
            {availableLevels.map((lv) => (
              <button
                key={lv}
                type="button"
                role="tab"
                aria-selected={lv === level}
                className={`mt-level${lv === level ? ' is-on' : ''}`}
                onClick={() => chooseLevel(lv)}
              >
                {lv}
              </button>
            ))}
          </div>
        ) : <span />}
        <LangSwitch compact />
      </div>

      <div className="mt-game-modes" role="tablist" aria-label="Game type">
        {MODES.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            className={`mt-game-mode${mode === id ? ' is-on' : ''}`}
            onClick={() => { setMode(id); setResetKey((k) => k + 1); }}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {mode === 'jumble' && <JumbleGame pool={pool} meaningLang={meaningLang} onResetKey={resetKey} />}
      {mode === 'match' && <MatchGame pool={pool} meaningLang={meaningLang} onResetKey={resetKey} />}
      {mode === 'fill' && <FillBlankGame pool={pool} meaningLang={meaningLang} onResetKey={resetKey} />}
    </div>
  );
}
