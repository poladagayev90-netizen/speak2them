import React, { useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Image as ImageIcon, Video as VideoIcon, ChevronRight, Lock, Mic,
  Sparkles, Repeat, Radio,
} from 'lucide-react';
import { getTodayContent } from '../data/weeklyContent';
import { plainTopic } from '../utils/topicLabel';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import KolbiAvatar from '../components/KolbiAvatar';
import LessonHint from '../components/LessonHint';
import XpProgressCard from '../components/gamification/XpProgressCard';
import useWarmupOffer from '../hooks/useWarmupOffer';
import useFirstRunCopy from '../hooks/useFirstRunCopy';
import { ainurText } from '../data/ainurCopy';
import { gamText } from '../data/gamificationCopy';
import { getFeatureFlags } from '../utils/featureFlags';
import { GuestContext, isGuestUser } from '../utils/guest';
import '../components/ai/ai.css';
import './WarmupCall.css';
import { VIDEOS_ENABLED } from '../utils/fetchTopicVideos';

const ACTIVITIES = [
  {
    id: 'describe',
    icon: ImageIcon,
    titleKey: 'hub.photo.title',
    blurbKey: 'hub.photo.blurb',
    minutes: 5,
    to: '/practice',
  },
  {
    id: 'describe-video',
    icon: VideoIcon,
    titleKey: 'hub.video.title',
    blurbKey: 'hub.video.blurb',
    minutes: 5,
    to: '/practice?mode=video',
  },
];

const WAVE5_ACTIVITIES = [
  {
    id: 'say-it-better',
    icon: Sparkles,
    titleKey: 'hub.sayBetter.title',
    blurbKey: 'hub.sayBetter.blurb',
    minutes: 2,
    to: '/say-it-better',
  },
  {
    id: 'echo-sprint',
    icon: Repeat,
    titleKey: 'hub.echo.title',
    blurbKey: 'hub.echo.blurb',
    minutes: 1,
    to: '/echo-sprint',
  },
  {
    id: 'voice-board',
    icon: Radio,
    titleKey: 'hub.voice.title',
    blurbKey: 'hub.voice.blurb',
    minutes: 1,
    to: '/voice-board',
  },
];

const SOON = [
  { id: 'debate', titleKey: 'hub.debate.title', blurbKey: 'hub.debate.blurb' },
  { id: 'roleplay', titleKey: 'hub.roleplay.title', blurbKey: 'hub.roleplay.blurb' },
];

export default function AinurHub({ user }) {
  const navigate = useNavigate();
  const isGuest = isGuestUser(user);
  const { exitGuest } = useContext(GuestContext);
  const content = useMemo(() => getTodayContent(), []);
  const warmupOffer = useWarmupOffer(user);
  const { lang, t } = useFirstRunCopy(user?.guideLanguage);
  const at = (key, vars) => ainurText(lang, key, vars);
  const gt = (key, vars) => gamText(lang, key, vars);
  const [wave5On, setWave5On] = useState(true);

  useEffect(() => {
    let alive = true;
    getFeatureFlags().then((f) => { if (alive) setWave5On(f.wave5GamificationEnabled !== false); });
    return () => { alive = false; };
  }, []);

  const openActivity = (to) => {
    if (isGuest) {
      exitGuest();
      navigate('/register');
      return;
    }
    navigate(to);
  };

  return (
    <div style={{ padding: 'var(--s-4)', paddingBottom: '120px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)', marginBottom: 'var(--s-5)' }}>
        <KolbiAvatar size={62} animated />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{
            margin: 0, fontSize: 'var(--fs-h1)', fontWeight: 800,
            color: 'var(--text-primary)', lineHeight: 'var(--lh-tight)',
          }}>
            Kolbi
          </h1>
          <p style={{
            margin: '3px 0 0', fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)',
            lineHeight: 1.4,
          }}>
            {at('hub.sub')}
          </p>
        </div>
      </div>

      {isGuest && (
        <Card tone="ai" style={{ marginBottom: 'var(--s-5)' }}>
          <p className="ui-section-label" style={{ marginTop: 0 }}>{t('guest.badge')}</p>
          <p style={{ margin: 0, fontSize: 'var(--fs-h2)', fontWeight: 700, color: 'var(--text-primary)' }}>
            {t('guest.ainurTitle')}
          </p>
          <p style={{ margin: '6px 0 var(--s-4)', fontSize: 14, fontWeight: 600, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            {t('guest.ainurSub')}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s-2)' }}>
            <Button variant="ai" onClick={() => { exitGuest(); navigate('/register'); }}>{t('guest.signup')}</Button>
            <Button variant="secondary" onClick={() => { exitGuest(); navigate('/login'); }}>{t('guest.signin')}</Button>
          </div>
        </Card>
      )}

      {!isGuest && wave5On && <XpProgressCard user={user} />}

      {warmupOffer && (
        <Card tone="ai" className="wu-card" style={{ marginBottom: 'var(--s-5)' }}>
          <div className="wu-card-head">
            <KolbiAvatar size={46} />
            <div>
              <h2 className="wu-card-title">{t('warm.card.title')}</h2>
              <p className="wu-card-sub">{t('warm.card.sub')}</p>
            </div>
          </div>
          <Button variant="ai" full icon={<Mic size={18} aria-hidden="true" />} onClick={() => navigate('/warmup')}>
            {t('warm.card.start')}
          </Button>
        </Card>
      )}

      <p className="ui-section-label">{at('hub.section', { topic: plainTopic(content.topic) })}</p>

      {ACTIVITIES.filter((a) => VIDEOS_ENABLED || a.id !== 'describe-video').map((a) => {
        const Icon = a.icon;
        return (
          <Card
            key={a.id}
            tone="ai"
            padding="none"
            onClick={() => openActivity(a.to)}
            style={{ marginBottom: 'var(--s-3)', display: 'flex', alignItems: 'stretch', overflow: 'hidden' }}
          >
            <div style={{
              width: 72, flexShrink: 0, display: 'grid', placeItems: 'center',
              background: 'var(--ai-soft)', color: 'var(--ai)',
            }}>
              <Icon size={26} strokeWidth={1.85} aria-hidden="true" />
            </div>
            <div style={{ flex: 1, minWidth: 0, padding: '14px var(--s-4)' }}>
              <p style={{
                margin: 0, fontSize: 17, fontWeight: 700,
                color: 'var(--text-primary)', lineHeight: 1.25,
              }}>
                {at(a.titleKey)}
              </p>
              <p style={{
                margin: '4px 0 0', fontSize: 14, fontWeight: 500, color: 'var(--text-secondary)',
                lineHeight: 1.4,
              }}>
                {at(a.blurbKey)}
              </p>
            </div>
            <div style={{ display: 'grid', placeItems: 'center', paddingRight: 'var(--s-3)' }}>
              <ChevronRight size={20} strokeWidth={1.75} style={{ color: 'var(--text-muted)' }} />
            </div>
          </Card>
        );
      })}

      <LessonHint user={user} moduleId="describe" text={at('hub.hint')} />

      {wave5On && (
        <>
          <p className="ui-section-label" style={{ marginTop: 'var(--s-5)' }}>{gt('hub.wave5Section')}</p>
          {WAVE5_ACTIVITIES.map((a) => {
            const Icon = a.icon;
            return (
              <Card
                key={a.id}
                tone="ai"
                padding="none"
                onClick={() => openActivity(a.to)}
                style={{ marginBottom: 'var(--s-3)', display: 'flex', alignItems: 'stretch', overflow: 'hidden' }}
              >
                <div style={{
                  width: 72, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--accent-soft)', color: 'var(--accent)',
                }}>
                  <Icon size={24} strokeWidth={1.85} aria-hidden="true" />
                </div>
                <div style={{ flex: 1, minWidth: 0, padding: '14px var(--s-4)' }}>
                  <p style={{
                    margin: 0, fontSize: 17, fontWeight: 700,
                    color: 'var(--text-primary)', lineHeight: 1.25,
                  }}>
                    {gt(a.titleKey)}
                  </p>
                  <p style={{
                    margin: '4px 0 0', fontSize: 14, fontWeight: 500, color: 'var(--text-secondary)',
                    lineHeight: 1.4,
                  }}>
                    {gt(a.blurbKey)}
                  </p>
                </div>
                <div style={{ display: 'grid', placeItems: 'center', paddingRight: 'var(--s-3)' }}>
                  <ChevronRight size={20} strokeWidth={1.75} style={{ color: 'var(--text-muted)' }} />
                </div>
              </Card>
            );
          })}
        </>
      )}

      <p className="ui-section-label" style={{ marginTop: 'var(--s-6)' }}>{at('hub.soon')}</p>
      {SOON.map((a) => (
        <Card key={a.id} padding="md" style={{ marginBottom: 'var(--s-3)', opacity: 0.65 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)' }}>
            <Lock size={16} strokeWidth={1.75} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                {at(a.titleKey)}
              </p>
              <p style={{ margin: '2px 0 0', fontSize: 14, fontWeight: 500, color: 'var(--text-secondary)' }}>
                {at(a.blurbKey)}
              </p>
            </div>
          </div>
        </Card>
      ))}

      {user?.teacherId && (
        <p style={{
          marginTop: 'var(--s-5)', fontSize: 14, fontWeight: 600, color: 'var(--text-muted)',
          lineHeight: 1.45,
        }}>
          {at('hub.teacherNote')}
        </p>
      )}
    </div>
  );
}
