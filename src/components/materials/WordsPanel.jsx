import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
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

function renderGroupLabel(label, count) {
  return (
    <div className="mt-vocab-group-head">
      <span className="mt-chip">{label}</span>
      <span className="mt-vocab-count">{count}</span>
    </div>
  );
}

export default function WordsPanel({ content, userLevel }) {
  const [meaningLang] = useMeaningLang();
  const [levelData, setLevelData] = useState(null);
  const [level, setLevel] = useState(() => readLevelPick() || podcastLevelFor(userLevel));
  const [expandedKey, setExpandedKey] = useState(null);
  const [showExtended, setShowExtended] = useState(false);

  const l1 = (item) => (meaningLang === 'en' ? '' : localMeaning(item, meaningLang));

  useEffect(() => {
    let alive = true;
    setLevelData(null);
    setExpandedKey(null);
    setShowExtended(false);
    if (content?.day && hasLevelVocab(content.day)) {
      loadLevelVocab(content.day).then((d) => { if (alive) setLevelData(d); }).catch(() => {});
    }
    return () => { alive = false; };
  }, [content?.day]);

  const chooseLevel = (lv) => {
    setLevel(lv);
    saveLevelPick(lv);
    setExpandedKey(null);
  };

  const active = levelData && (levelData[level] || levelData.B1 || levelData.A2 || levelData.A1);
  const availableLevels = levelData ? PODCAST_LEVELS.filter((lv) => levelData[lv]) : [];

  if (!active) {
    return (
      <div className="dt-section dt-section--list">
        <div style={{ display: 'flex', justifyContent: 'flex-end', gridColumn: '1 / -1' }}>
          <LangSwitch compact />
        </div>
        {(content?.vocabulary || []).map((v, i) => {
          const key = `legacy-${i}`;
          const isOpen = expandedKey === key;
          return (
            <div
              key={key}
              className={`dt-vocab-card ${isOpen ? 'expanded' : ''}`}
              onClick={() => setExpandedKey(isOpen ? null : key)}
            >
              <div className="dt-vocab-row">
                <span className="say-row">
                  <SayButton text={v.word} />
                  <span className="dt-vocab-word">{v.word}</span>
                </span>
                {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </div>
              <p className="dt-vocab-meaning">{v.meaning}</p>
              {l1(v) && <p className="dt-vocab-meaning dt-meaning-l1">{l1(v)}</p>}
              {isOpen && v.example && (
                <p className="dt-vocab-example">"{v.example}"</p>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const sections = [
    ['core', 'Core words', active.core || []],
    ['phrasal', 'Phrasal verbs', active.phrasal || []],
    ['idioms', 'Useful phrases', active.idioms || []],
  ].filter(([, , list]) => list.length > 0);
  const extended = active.extended || [];

  return (
    <div className="dt-section dt-section--list">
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

      {sections.map(([sectionKey, label, items]) => (
        <React.Fragment key={sectionKey}>
          {renderGroupLabel(label, items.length)}
          {items.map((v, i) => {
            const key = `${level}-${sectionKey}-${i}`;
            const isOpen = expandedKey === key;
            const text = v.word || v.phrase;
            const enDef = v.en || v.meaning || '';
            const l1Def = l1(v);
            return (
              <div
                key={key}
                className={`dt-vocab-card ${isOpen ? 'expanded' : ''}`}
                onClick={() => setExpandedKey(isOpen ? null : key)}
              >
                <div className="dt-vocab-row">
                  <span className="say-row">
                    <SayButton text={text} />
                    <span className="dt-vocab-word">{text}</span>
                  </span>
                  {v.example ? (isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />) : null}
                </div>
                {enDef && <p className="dt-vocab-meaning">{enDef}</p>}
                {l1Def && <p className="dt-vocab-meaning dt-meaning-l1">{l1Def}</p>}
                {isOpen && v.example && (
                  <p className="dt-vocab-example">"{v.example}"</p>
                )}
              </div>
            );
          })}
        </React.Fragment>
      ))}

      {extended.length > 0 && (
        <div className="mt-ext-wrap">
          <button
            type="button"
            className="mt-ext-toggle"
            aria-expanded={showExtended}
            onClick={() => setShowExtended((v) => !v)}
          >
            <span>Extended vocabulary ({extended.length})</span>
            {showExtended ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
          {showExtended && (
            <div className="mt-ext-grid">
              {extended.map((v, i) => {
                const text = v.word || v.phrase;
                const l1Def = l1(v);
                return (
                  <div key={`${level}-ext-${i}`} className="mt-ext-item">
                    <div className="mt-ext-word-row">
                      <SayButton text={text} />
                      <span className="mt-ext-word">{text}</span>
                    </div>
                    {l1Def && <span className="mt-ext-meaning">{l1Def}</span>}
                    {!l1Def && v.en && <span className="mt-ext-meaning">{v.en}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
