import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Compass, Image, Sparkles, Users, Video } from 'lucide-react';
import { Button } from '../ui';
import Logo from '../Logo';
import KolbiAvatar from '../KolbiAvatar';
import useFirstRunCopy from '../../hooks/useFirstRunCopy';
import { getFeatureFlags } from '../../utils/featureFlags';
import { recordFunnelMilestone } from '../../utils/funnelEvents';
import { VIDEOS_ENABLED } from '../../utils/fetchTopicVideos';
import './EntryGateway.css';

/**
 * Wave 3 (#6, #8): Open Entry Gateway right after onboarding.
 * Instead of pushing every newcomer straight into an unasked live call, we ask
 * openly: warm up first with a 2-minute Picture/Video Describing session (instant
 * 90s first win → real partner CTA), go directly to a real partner (P1/P2), or
 * explore the app first. Kill-switchable via config/flags.entryGatewayEnabled.
 */
export default function EntryGateway({ user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { lang, t } = useFirstRunCopy(user?.guideLanguage);
  const timeZone = location.state?.timeZone || '';
  const [checkedFlags, setCheckedFlags] = useState(false);

  useEffect(() => {
    let alive = true;
    // SpeakLab team hosts skip the learner entry gateway.
    if (user?.teamMember) {
      navigate('/', { replace: true });
      return undefined;
    }
    getFeatureFlags().then((flags) => {
      if (!alive) return;
      if (flags.entryGatewayEnabled === false) {
        navigate('/first-match', { replace: true, state: { timeZone } });
        return;
      }
      setCheckedFlags(true);
    });
    return () => { alive = false; };
  }, [navigate, timeZone, user?.teamMember]);

  const choose = (choice, to, state = {}) => {
    if (user?.uid) {
      recordFunnelMilestone(user.uid, 'gateway_choice', { choice, lang }).catch(() => {});
    }
    navigate(to, { replace: true, state: { timeZone, ...state } });
  };

  if (!checkedFlags) {
    return (
      <div className="gw-page" lang={lang}>
        <div className="gw-shell">
          <div className="gw-logo"><Logo width={136} /></div>
        </div>
      </div>
    );
  }

  return (
    <div className="gw-page" lang={lang}>
      <div className="gw-shell">
        <div className="gw-logo"><Logo width={136} /></div>

        <header className="gw-head">
          <span className="gw-kicker">
            <Sparkles size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>{t('gw.kicker')}</span>
          </span>
          <h1 className="gw-title">{t('gw.title')}</h1>
          <p className="gw-sub">{t('gw.sub')}</p>
        </header>

        {/* Option 1: 90s Kolbi mixed warm-up (1 photo + 1 funny/easy video → real partner) */}
        <section className="gw-card gw-card--ai" aria-labelledby="gw-opt-practice">
          <div className="gw-card-top" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="gw-badge gw-badge--ai">{t('gw.practice.badge')}</span>
            <KolbiAvatar size={36} animated />
          </div>
          <h2 id="gw-opt-practice" className="gw-card-title">{t('gw.practice.title')}</h2>
          <p className="gw-card-body">{t('gw.practice.body')}</p>
          <div className="gw-card-actions">
            <Button
              full
              variant="ai"
              size="lg"
              icon={<Image size={18} strokeWidth={2} aria-hidden="true" />}
              onClick={() => choose('practice_photo', '/practice?gateway=1')}
            >
              {t('gw.practice.photoBtn')}
            </Button>
            {VIDEOS_ENABLED && (
              <Button
                full
                variant="secondary"
                size="md"
                icon={<Video size={17} strokeWidth={2} aria-hidden="true" />}
                onClick={() => choose('practice_video', '/practice?mode=video&gateway=1')}
              >
                {t('gw.practice.videoBtn')}
              </Button>
            )}
          </div>
        </section>

        {/* Option 2: Direct real speaking partner (P1 active now → P2 Polad) */}
        <section className="gw-card" aria-labelledby="gw-opt-partner">
          <div className="gw-card-top">
            <span className="gw-badge">{t('gw.partner.badge')}</span>
          </div>
          <h2 id="gw-opt-partner" className="gw-card-title">{t('gw.partner.title')}</h2>
          <p className="gw-card-body">{t('gw.partner.body')}</p>
          <div className="gw-card-actions">
            <Button
              full
              variant="primary"
              size="lg"
              icon={<Users size={18} strokeWidth={2} aria-hidden="true" />}
              onClick={() => choose('partner_first', '/first-match')}
            >
              {t('gw.partner.btn')}
            </Button>
          </div>
        </section>

        {/* Low-pressure escape: explore the app first */}
        <div className="gw-foot">
          <Button
            full
            variant="ghost"
            size="sm"
            icon={<Compass size={16} strokeWidth={2} aria-hidden="true" />}
            onClick={() => choose('explore_first', '/')}
          >
            {t('gw.exploreBtn')}
          </Button>
        </div>
      </div>
    </div>
  );
}
