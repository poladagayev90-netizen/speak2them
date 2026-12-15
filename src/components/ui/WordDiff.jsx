import React, { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { diffWords } from '../../utils/wordDiff';

/**
 * Renders a word-level correction pair:
 *  - Original line: unchanged words stay normal; ONLY removed/wrong words get subtle red strikethrough.
 *  - Better line: unchanged words stay normal; ONLY inserted/upgraded words highlight in bold Plum.
 */
export default function WordDiff({
  original = '',
  better = '',
  why = '',
  size = 'md',
  showBetter = true,
  className = '',
}) {
  const { originalTokens, betterTokens } = useMemo(
    () => diffWords(original, better),
    [original, better],
  );

  return (
    <div className={`wd-diff wd-diff--${size}${className ? ` ${className}` : ''}`}>
      {originalTokens.length > 0 && (
        <p className="wd-line wd-line--orig">
          {originalTokens.map((tok, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 ? ' ' : ''}
              {tok.kind === 'del' ? (
                <del className="wd-del">{tok.text}</del>
              ) : (
                <span className="wd-same">{tok.text}</span>
              )}
            </React.Fragment>
          ))}
        </p>
      )}
      {showBetter && betterTokens.length > 0 && (
        <p className="wd-line wd-line--better">
          <ArrowRight size={size === 'lg' ? 16 : 14} strokeWidth={2.5} className="wd-arrow" aria-hidden="true" />
          <span>
            {betterTokens.map((tok, idx) => (
              <React.Fragment key={idx}>
                {idx > 0 ? ' ' : ''}
                {tok.kind === 'ins' ? (
                  <ins className="wd-ins">{tok.text}</ins>
                ) : (
                  <span className="wd-same">{tok.text}</span>
                )}
              </React.Fragment>
            ))}
          </span>
        </p>
      )}
      {why && <p className="wd-why">{why}</p>}
    </div>
  );
}
