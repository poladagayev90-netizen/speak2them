import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, VideoOff, Check, RotateCcw, ChevronRight, Radio } from 'lucide-react';
import Pill from '../ui/Pill';
import InlineStarters from './InlineStarters';
import HowToDescribe from '../HowToDescribe';
import { keywordGlossary } from '../../data/keywordGlossary';
import { ainurText } from '../../data/ainurCopy';
import './ai.css';

const SWIPE_THRESHOLD_PX = 60;

/**
 * One picture or video clip in an AInur describing session (Wave 2).
 * Includes:
 *   - Swipe-left gesture + accessible next button (#7.8)
 *   - Live subtitle bar + audio-level waveform fallback (#7.2)
 *   - Always-visible, scene-aware & speech-reactive inline starters (#7.3, #7.7)
 *   - 100% localized UI chrome in AZ/TR/RU/EN (#7.4)
 */
export default function AiDescribeStage({
  image,
  isVideo = false,
  hits = [],
  justHit = [],
  heard = '',
  liveCaption = '',
  listening = false,
  level = 0,
  lang = 'en',
  canAdvance = false,
  onSwipeNext = null,
}) {
  const [failed, setFailed] = useState(false);
  const [dead, setDead] = useState(false);
  const [loadedUrl, setLoadedUrl] = useState('');
  const [shown, setShown] = useState(() => new Set());
  const [dragX, setDragX] = useState(0);
  const videoRef = useRef(null);
  const touchRef = useRef(null);
  const [ratio, setRatio] = useState(null);
  const at = (key, vars) => ainurText(lang, key, vars);
  const glossaryLang = lang === 'tr' ? 'tr' : 'az';

  useEffect(() => {
    setFailed(false);
    setDead(false);
    setShown(new Set());
    setRatio(null);
    setDragX(0);
  }, [image?.id]);

  if (!image) return null;

  const src = failed && image.fallbackUrl ? image.fallbackUrl : image.url;
  const loading = !dead && loadedUrl !== src;
  const keywords = Array.isArray(image.keywords) ? image.keywords : [];
  const hitSet = new Set(hits.map((h) => String(h).toLowerCase()));
  const freshSet = new Set(justHit.map((h) => String(h).toLowerCase()));

  // Touch & pointer swipe-left handler (#7.8). Never hijacks vertical scroll.
  const onTouchStart = (e) => {
    if (!canAdvance || !onSwipeNext || !e.touches?.[0]) return;
    touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true };
  };
  const onTouchMove = (e) => {
    const t = touchRef.current;
    if (!t || !t.active || !e.touches?.[0]) return;
    const dx = e.touches[0].clientX - t.x;
    const dy = e.touches[0].clientY - t.y;
    if (Math.abs(dy) > Math.abs(dx) * 1.1 && Math.abs(dy) > 14) {
      t.active = false;
      setDragX(0);
      return;
    }
    if (dx < 0) setDragX(Math.max(dx, -110));
  };
  const onTouchEnd = () => {
    const t = touchRef.current;
    touchRef.current = null;
    if (t && t.active && dragX <= -SWIPE_THRESHOLD_PX && canAdvance && onSwipeNext) {
      setDragX(0);
      onSwipeNext();
      return;
    }
    setDragX(0);
  };

  const activeTranscript = liveCaption || heard || '';
  const barScale = (mult) => Math.max(0.22, Math.min(1, 0.22 + level * mult));

  return (
    <>
      <div
        className={`ai-photo${isVideo ? ' ai-photo--video' : ''}`}
        style={{
          ...(isVideo && ratio ? { aspectRatio: String(ratio) } : {}),
          ...(dragX ? { transform: `translateX(${dragX * 0.45}px)`, transition: 'none' } : {}),
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        {isVideo ? (
          dead ? (
            <div className="ai-photo-fallback">
              <VideoOff size={28} strokeWidth={1.5} aria-hidden="true" />
              {at('stage.videoFailed')}
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                key={image.id}
                src={image.src}
                poster={image.poster}
                muted
                loop
                playsInline
                autoPlay
                preload="auto"
                aria-label={image.alt || at('act.title.video')}
                onLoadedMetadata={(e) => {
                  const { videoWidth: w, videoHeight: h } = e.currentTarget;
                  if (w && h) setRatio(w / h);
                }}
                onError={() => setDead(true)}
              />
              <button
                type="button"
                className="ai-photo-replay"
                aria-label={at('stage.replay')}
                onClick={() => {
                  const el = videoRef.current;
                  if (!el) return;
                  el.currentTime = 0;
                  el.play().catch(() => {});
                }}
              >
                <RotateCcw size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            </>
          )
        ) : dead ? (
          <div className="ai-photo-fallback">
            <ImageOff size={28} strokeWidth={1.5} aria-hidden="true" />
            {at('stage.photoFailed')}
          </div>
        ) : (
          <img
            key={src}
            src={src}
            alt={image.alt || at('act.title.photo')}
            style={{ opacity: loading ? 0 : 1 }}
            onLoad={() => setLoadedUrl(src)}
            onError={() => {
              if (src === image.url && image.fallbackUrl) setFailed(true);
              else setDead(true);
            }}
          />
        )}
        {!isVideo && loading && !dead && <div className="ai-photo-fallback">{at('stage.loadingPhoto')}</div>}

        {canAdvance && onSwipeNext && (
          <button
            type="button"
            className="ai-photo-next"
            aria-label={at('act.nextBtn')}
            onClick={onSwipeNext}
          >
            <span>{at('act.nextBtn')}</span>
            <ChevronRight size={15} strokeWidth={2.25} aria-hidden="true" />
          </button>
        )}
      </div>

      {canAdvance && onSwipeNext && (
        <p className="ai-swipe-hint">{at('act.swipeHint')} →</p>
      )}

      {/* Live subtitle bar (#7.2): real-time reassurance while speaking */}
      {(listening || liveCaption) && (
        <div className="ai-live-bar" aria-live="polite">
          <div className="ai-live-head">
            <span className={`ai-live-badge${listening ? ' is-on' : ''}`}>
              <Radio size={12} strokeWidth={2.4} aria-hidden="true" />
              {at('stage.liveLabel')}
            </span>
            {listening && (
              <span className="ai-live-wave" aria-hidden="true">
                <i style={{ transform: `scaleY(${barScale(1.8)})` }} />
                <i style={{ transform: `scaleY(${barScale(2.6)})` }} />
                <i style={{ transform: `scaleY(${barScale(2.1)})` }} />
                <i style={{ transform: `scaleY(${barScale(1.5)})` }} />
              </span>
            )}
          </div>
          <p className={`ai-live-text${liveCaption ? '' : ' is-placeholder'}`}>
            {liveCaption ? `“${liveCaption}”` : at('stage.liveListening')}
          </p>
        </div>
      )}

      {keywords.length > 0 && (
        <div>
          <div className="ai-words-head">
            <p className="ui-section-label" style={{ margin: 0 }}>
              {at('stage.wordsLabel', { hit: hitSet.size, total: keywords.length })}
            </p>
            <span className="ai-words-hint">{at('stage.wordsHint')}</span>
          </div>
          <div className="ai-words">
            {keywords.map((k) => {
              const word = k && k.word ? k.word : k;
              const lower = String(word).toLowerCase();
              const hit = hitSet.has(lower);
              const translation = (keywordGlossary[lower] || {})[glossaryLang]
                || (keywordGlossary[lower] || {}).az || '';
              const showing = shown.has(lower) && translation;
              return (
                <span
                  key={word}
                  className={`ai-word${hit ? ' ai-word--hit' : ''}${freshSet.has(lower) ? ' ai-word--won' : ''}`}
                  role={translation ? 'button' : undefined}
                  tabIndex={translation ? 0 : undefined}
                  aria-label={translation ? `${word} — ${at('stage.wordsHint')}` : undefined}
                  onClick={translation ? () => setShown((prev) => {
                    const next = new Set(prev);
                    if (next.has(lower)) next.delete(lower); else next.add(lower);
                    return next;
                  }) : undefined}
                  style={translation ? { cursor: 'pointer' } : undefined}
                >
                  <Pill tone={hit ? 'default' : 'ai'} hit={hit}>
                    {hit && <span aria-hidden="true">✓</span>}
                    {showing ? translation : word}
                  </Pill>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Always-visible, speech-reactive inline sentence starters (#7.3, #7.7) */}
      <InlineStarters
        image={image}
        isVideo={isVideo}
        transcript={activeTranscript}
        hits={hits}
        lang={lang}
      />

      {!listening && !liveCaption && heard && (
        <div className="ai-heard-block">
          <p className="ai-heard-label">
            <Check size={12} strokeWidth={3} aria-hidden="true" /> {at('stage.heardLabel')}
          </p>
          <p className="ai-heard">“{heard}”</p>
        </div>
      )}

      {isVideo && <HowToDescribe key={image.id} howTo={image.howTo} compact lang={lang} style={{ padding: 0 }} />}
    </>
  );
}
