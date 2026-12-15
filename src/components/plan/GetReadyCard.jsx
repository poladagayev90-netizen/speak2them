import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Radio } from 'lucide-react';
import KolbiAvatar from '../KolbiAvatar';
import useFirstRunCopy from '../../hooks/useFirstRunCopy';
import { practiceText } from '../../data/practiceCopy';
import './plan.css';

// Wave 6: Clean 2-column square tile row matching Leaderboard | Academy above.
// - Removed the redundant "Start with what is there" static reading row.
// - Kolbi tile always opens the Kolbi Hub (/ai-chat) so the learner picks
//   Photo / Video / Echo / Say It Better themselves (never auto-launches Photo).
export default function GetReadyCard({ user, lang: propLang = null }) {
  const { lang: hookLang } = useFirstRunCopy(user?.guideLanguage);
  const lang = propLang || hookLang;
  const pt = (k) => practiceText(lang, k);
  const navigate = useNavigate();

  return (
    <div id="tour-get-ready" className="pl-quick-row" aria-label={pt('ready.title')}>
      <button
        type="button"
        className="pl-quick-tile"
        onClick={() => navigate('/ai-chat')}
      >
        <span className="pl-quick-top">
          <KolbiAvatar size={44} animated />
          <ChevronRight size={16} className="pl-row-end" aria-hidden="true" />
        </span>
        <span className="pl-quick-main">
          <p className="pl-row-title">{pt('ready.ainurTitle')}</p>
          <p className="pl-row-sub">{pt('ready.ainurSub')}</p>
        </span>
      </button>

      <button
        type="button"
        className="pl-quick-tile"
        onClick={() => navigate(user?.isGuest ? '/ai-chat' : '/voice-board')}
      >
        <span className="pl-quick-top">
          <span className="pl-row-icon pl-row-icon--ai" aria-hidden="true">
            <Radio size={18} />
          </span>
          <ChevronRight size={16} className="pl-row-end" aria-hidden="true" />
        </span>
        <span className="pl-quick-main">
          <p className="pl-row-title">{pt('ready.voiceTitle')}</p>
          <p className="pl-row-sub">{pt('ready.voiceSub')}</p>
        </span>
      </button>
    </div>
  );
}
