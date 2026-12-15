import React, { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Activity, Home, LayoutDashboard, MessageCircle, FlaskConical, CalendarDays, Shield, GraduationCap } from 'lucide-react';
import { KolbiNavIcon } from './KolbiAvatar';
import { subscribeToUnreadTotal } from '../utils/chat';
import { subscribeToMyOffers } from '../utils/matchOffers';
import { openOffers } from '../utils/planState';
import { isAdminUser } from '../constants';
import { adminGroupOf } from '../utils/adminNav';
import { isGuestUser } from '../utils/guest';
import useFirstRunCopy from '../hooks/useFirstRunCopy';
import { practiceText } from '../data/practiceCopy';

export default function BottomNav({ user }) {
  const { lang } = useFirstRunCopy(user?.guideLanguage);
  const pt = (k) => practiceText(lang, k);
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname;
  const isGuest = isGuestUser(user);

  // Müəllim üçün AInur tabı Dashboard ilə əvəzlənir: müəllimin əsas işi
  // şagirdləri izləməkdir, AI məşqi yox. `role` LIVE_USER_FIELDS-dədir,
  // ona görə rol dəyişəndə nav reload olmadan yenilənir.
  const isTeacher = !isGuest && user?.role === 'teacher';
  // Oxunmamış mesaj nişanı — bildiriş gəlməsə belə (icazə verilməyib, telefon
  // susdurulub) istifadəçi tətbiqi açanda yeni mesajı DƏRHAL görməlidir.
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!user?.uid || isGuest) { setUnread(0); return undefined; }
    return subscribeToUnreadTotal(user.uid, setUnread);
  }, [user?.uid, isGuest]);
  // Proposals waiting for this learner's yes. The Live tab and its "people
  // searching right now" badge are gone: practice is planned now, and the
  // most time-critical thing the app has to say is "a practice needs your
  // answer", visible from every screen.
  const [offers, setOffers] = useState([]);
  useEffect(() => {
    if (!user?.uid || isGuest) { setOffers([]); return undefined; }
    return subscribeToMyOffers(user.uid, setOffers);
  }, [user?.uid, isGuest]);
  const toAnswer = openOffers(offers, user?.uid).length;
  // Today (what now) · Plan (the week) · Partners (the people you talk to,
  // chats included) · Lab (am I getting better) · AInur. Profile is the avatar
  // at the top of Today, as in most tutoring apps: it is visited, not lived
  // in, and its tab slot was worth more to the progress room that nobody found
  // under Profile → My progress. Tabs are one list here, so the order can
  // change cheaply.
  // The admin runs the platform from the phone (Polad 2026-10-07): their nav
  // is the admin's work — who is in the app and in calls, the week's pairs,
  // the students they teach, the rest of the panel. Partners and Lab open from
  // Today's header instead.
  const admin = isAdminUser(user);
  const adminGroup = path === '/admin' ? adminGroupOf(new URLSearchParams(location.search).get('tab')) : null;
  const tabs = admin ? [
    { icon: Home,           label: 'Today',    route: '/' },
    { icon: Activity,       label: 'Activity', route: '/admin?tab=activity', active: adminGroup === 'activity' },
    { icon: CalendarDays,   label: 'Week',     route: '/admin?tab=matching', active: adminGroup === 'week' },
    { icon: GraduationCap,  label: 'Students', route: '/teacher', active: path === '/teacher' || path.startsWith('/teacher/student/') },
    { icon: Shield,         label: 'Admin',    route: '/admin?tab=premium', active: adminGroup === 'admin' },
  ] : [
    { icon: Home,          label: pt('nav.today'),    route: '/' },
    { icon: CalendarDays,  label: pt('nav.plan'),     route: '/plan', badge: toAnswer, invite: true, tourId: 'tour-plan-tab' },
    { icon: MessageCircle, label: pt('nav.partners'), route: '/chats', badge: unread, tourId: 'tour-partners-tab' },
    { icon: FlaskConical,  label: 'Lab',      route: '/lab', tourId: 'tour-lab-tab' },
    isTeacher
      ? { icon: LayoutDashboard, label: pt('nav.dashboard'), route: '/teacher' }
      // The lighter purple, not the deep one: colour says who you are talking
      // to, and this tab is the AI mascot (Kolbi). Every other tab leads to people.
      : { icon: KolbiNavIcon, label: 'Kolbi', route: '/ai-chat', tourId: 'tour-ai-chat', accent: 'var(--ai)', soft: 'var(--ai-soft)' },
  ];

  // Joining is a full-screen layer: the wizard, then instant first-match (or legacy /intro).
  // A conversation takes the whole screen (WhatsApp-style, chat.css).
  // The warm-up call is a call: full screen too.
  // Academy player is full-screen on mobile so portrait guides stay large and unobstructed.
  if (
    path === '/onboarding'
    || path === '/intro'
    || path === '/gateway'
    || path === '/first-match'
    || path === '/say-it-better'
    || path === '/echo-sprint'
    || path === '/voice-board'
    || path === '/warmup'
    || path.startsWith('/chat/')
    || /^\/academy\/[^/]+\/[^/]+/.test(path)
  ) return null;

  return (
    // No safe-area padding here any more. The bar floats now — .bottom-nav sits
    // at `bottom: calc(14px + safe-area)`, so padding it as well would count the
    // inset twice and leave a dead strip inside the bar.
    <div className="bottom-nav">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = tab.active ?? path === tab.route;
        return (
          <button
            key={tab.route}
            id={tab.tourId}
            className={`bottom-nav-btn ${isActive ? 'active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => navigate(tab.route)}
            // The pool behind the active icon has to be the tab's own step of
            // the purple, or the AI tab pools in the peer colour under an
            // AInur-coloured icon.
            style={isActive && tab.soft ? { '--nav-pool': tab.soft } : undefined}
          >
            <span style={{ position: 'relative', display: 'inline-flex' }}>
              <Icon
                size={22}
                color={isActive ? (tab.accent || 'var(--accent)') : 'var(--text-muted)'}
                strokeWidth={isActive ? 2.5 : 1.8}
              />
              {tab.badge > 0 && (
                <span
                  // Unread messages are red because they are a backlog; a
                  // proposal waiting for your yes is the accent, because it is
                  // an invitation, not a debt.
                  style={{
                    position: 'absolute', top: '-5px', left: '13px',
                    minWidth: '16px', height: '16px', padding: '0 4px',
                    borderRadius: '20px',
                    background: tab.invite ? 'var(--accent)' : 'var(--danger-solid)',
                    color: tab.invite ? 'var(--text-on-accent)' : 'var(--ink-on-danger)',
                    fontSize: '10px', fontWeight: 800, lineHeight: '16px',
                    textAlign: 'center',
                  }}
                >
                  {tab.badge > 9 ? '9+' : tab.badge}
                </span>
              )}
            </span>
            <span className="bottom-nav-label" style={isActive && tab.accent ? { color: tab.accent } : undefined}>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
