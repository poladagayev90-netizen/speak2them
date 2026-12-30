import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { doc, getDoc } from 'firebase/firestore';
import { ArrowLeft, CalendarCheck, RotateCcw, PhoneCall, Check, MessageCircle, Lock } from 'lucide-react';
import { db } from '../firebase';
import usePackages from '../hooks/usePackages';
import HeroParade, { heroClockStyle } from '../components/plan/HeroFx';
import { FishSvg, OctopusSvg, MantaSvg, WhaleSvg } from '../components/plan/SeaCreatures';
import { isAdminUser } from '../utils/courseProgress';
import {
  fitsWeek, formatPrice, packageMessage, perPractice, perWeekOf,
} from '../utils/packages';
import { whatsappLink } from '../constants';
import useFirstRunCopy from '../hooks/useFirstRunCopy';
import { packagesText } from '../data/packagesCopy';
import '../components/plan/plan.css';
import './Packages.css';

// /packages — what a learner's planned practice runs on (functions/packages.js).
// Never opened by the app on its own: Profile shows the way in once the free
// practices are used or a package is held (utils/packages.js showPlanEntry).
// Google Play anti-steering: inside the Android native app, NO package prices,
// NO package cards, and NO external buy/checkout links are shown — only the
// neutral account status ("Your plan · N practices left") and rules. Sales stay
// on speaklab.me and web.

// One creature per size, growing with the package.
const CREATURES = [
  { Svg: FishSvg, width: 64, name: 'Fish' },
  { Svg: OctopusSvg, width: 44, name: 'Octopus' },
  { Svg: MantaSvg, width: 92, name: 'Manta' },
  { Svg: WhaleSvg, width: 128, name: 'Whale' },
];

const dateLabel = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Baku' });

// The admin sees every state of the page with ?preview=trial|none|package.
const PREVIEWS = {
  trial: { kind: 'package', size: 1, carriedIn: 0, total: 1, used: 0, reserved: 0, returned: 0, remaining: 1, periodStartMs: Date.now(), periodEndMs: Date.now() + 30 * 864e5 },
  none: { kind: 'none', remaining: 0 },
  package: {
    kind: 'package', size: 8, carriedIn: 0, total: 8, used: 3, reserved: 1, returned: 0, remaining: 4,
    periodStartMs: Date.now() - 12 * 864e5, periodEndMs: Date.now() + 18 * 864e5,
  },
};

function UseRing({ used, reserved, total }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const part = (n) => (total > 0 ? Math.min(1, n / total) : 0) * c;
  return (
    <svg className="pk-ring" viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">
      <circle cx="42" cy="42" r={r} className="pk-ring-track" />
      <circle cx="42" cy="42" r={r} className="pk-ring-booked"
        strokeDasharray={`${part(used + reserved)} ${c}`} transform="rotate(-90 42 42)" />
      <circle cx="42" cy="42" r={r} className="pk-ring-used"
        strokeDasharray={`${part(used)} ${c}`} transform="rotate(-90 42 42)" />
      <text x="42" y="39" className="pk-ring-num">{used + reserved}</text>
      <text x="42" y="56" className="pk-ring-of">of {total}</text>
    </svg>
  );
}

function Hero({ view, isNative, lang }) {
  const p = (k, v) => packagesText(lang, k, v);
  const clock = useMemo(heroClockStyle, []);
  let kicker; let big; let unit; let line;
  if (view.kind === 'package') {
    kicker = view.size === 1
      ? p('heroKickerTrial')
      : p('heroKickerPkg', { size: view.size, carriedIn: view.carriedIn });
    big = view.remaining;
    unit = view.remaining === 1 ? p('heroUnitOne') : p('heroUnitMany');
    line = p('heroLinePkg', { date: dateLabel(view.periodEndMs) });
  } else if (view.kind === 'trial') {
    kicker = p('heroKickerActive');
    big = view.remaining;
    unit = view.remaining === 1 ? p('heroUnitOne') : p('heroUnitMany');
    line = p('heroLineActive');
  } else if (view.kind === 'unlimited') {
    kicker = p('heroKickerUnlimited');
    big = '∞';
    unit = p('heroUnitUnlimited');
    line = p('heroLineUnlimited');
  } else {
    kicker = p('heroKickerNone');
    big = null;
    unit = null;
    line = isNative ? p('heroLineNoneNative') : p('heroLineNone');
  }
  const share = view.kind === 'package' && view.total
    ? Math.min(100, Math.round(((view.used + view.reserved) / view.total) * 100)) : null;
  return (
    <section className="pl-card pl-card--hero pk-hero" style={clock}>
      <HeroParade />
      <p className="pk-hero-kicker">{kicker}</p>
      {big !== null ? (
        <p className="pk-hero-big"><span className="pk-hero-num">{big}</span> <span className="pk-hero-unit">{unit}</span></p>
      ) : (
        <h1 className="pk-hero-title">{p('heroTitleNone')}</h1>
      )}
      <p className="pk-hero-line">{line}</p>
      {share !== null && (
        <div className="pk-hero-bar" role="img" aria-label={`${share}%`}>
          <span style={{ width: `${share}%` }} />
        </div>
      )}
    </section>
  );
}

function ThisPeriod({ view, lang }) {
  const p = (k, v) => packagesText(lang, k, v);
  return (
    <section className="pk-card pk-period">
      <UseRing used={view.used} reserved={view.reserved} total={view.total} />
      <dl className="pk-period-stats">
        <div><dt>{p('statHeld')}</dt><dd>{view.used}</dd></div>
        <div><dt>{p('statBooked')}</dt><dd>{view.reserved}</dd></div>
        <div className="pk-period-back">
          <dt>{p('statReturned')}</dt><dd>{view.returned}</dd>
        </div>
      </dl>
      {view.returned > 0 && (
        <p className="pk-period-note">
          <RotateCcw size={14} aria-hidden="true" />
          {p('returnedNote', { n: view.returned })}
        </p>
      )}
    </section>
  );
}

export default function Packages({ user }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { lang } = useFirstRunCopy(user?.guideLanguage);
  const pt = (k, v) => packagesText(lang, k, v);
  const { config, view: liveView, loading } = usePackages(user);
  const isAdmin = isAdminUser(user);
  const isNative = Capacitor.isNativePlatform();
  const view = (isAdmin && PREVIEWS[params.get('preview')]) || liveView;
  const [weeklyTarget, setWeeklyTarget] = useState(null);
  const [picked, setPicked] = useState(null);

  useEffect(() => {
    if (!user?.uid) return;
    getDoc(doc(db, 'onboarding', user.uid))
      .then((s) => setWeeklyTarget(s.exists() ? s.get('weeklyTarget') || null : null))
      .catch(() => {});
  }, [user?.uid]);

  const packages = config.packages;
  const openPackages = packages.filter((p) => !p.locked);
  const isRenewal = view.kind === 'package';
  const fits = fitsWeek(packages, weeklyTarget || 2);
  const defaultSize = isRenewal ? fits : (openPackages.some((p) => p.size === 1) ? 1 : fits);
  const chosen = openPackages.find((p) => p.size === (picked || defaultSize)) || openPackages[0] || null;

  return (
    <div className="pk-page" lang={lang}>
      <header className="pk-top">
        <button type="button" className="pk-back" onClick={() => navigate(-1)} aria-label={pt('back')}>
          <ArrowLeft size={22} />
        </button>
        <h2 className="pk-top-title">{pt('topTitle')}</h2>
      </header>

      {loading && !params.get('preview') ? <div className="pk-skeleton" aria-hidden="true" /> : <Hero view={view} isNative={isNative} lang={lang} />}

      {view.kind === 'package' && <ThisPeriod view={view} lang={lang} />}

      {!isNative && view.kind !== 'unlimited' && (
        <>
          <div className="pk-section-head">
            <h3>{isRenewal ? pt('secTitleRenew') : pt('secTitleNew')}</h3>
            <p>{pt('secSub', { isRenewal })}</p>
          </div>

          <div className="pk-grid" role="radiogroup" aria-label={pt('topTitle')}>
            {packages.map((p, i) => {
              const { Svg, width, name } = CREATURES[Math.min(i, CREATURES.length - 1)];
              const locked = p.locked === true;
              const on = !locked && chosen && p.size === chosen.size;
              const isTrial = !locked && p.size === 1;
              const unitCost = perPractice(p);
              const badge = locked ? null : (isTrial ? pt('badgeFirst') : (p.size === 8 ? pt('badgeBest') : (p.size === fits ? pt('badgeFits') : null)));
              return (
                <button
                  key={p.size}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={locked}
                  aria-disabled={locked || undefined}
                  className={`pk-pack${on ? ' is-on' : ''}${locked ? ' is-locked' : ''}`}
                  onClick={() => { if (!locked) setPicked(p.size); }}
                >
                  {badge && <span className="pk-fits">{badge}</span>}
                  {locked && (
                    <span className="pk-locked-tag">
                      <Lock size={11} strokeWidth={2.5} aria-hidden="true" /> {pt('badgeSoon')}
                    </span>
                  )}
                  <span className={`pk-creature pk-creature--${name.toLowerCase()}`} aria-hidden="true">
                    <span className="pk-creature-bob"><Svg width={width} eye="var(--pk-sea)" /></span>
                  </span>
                  <span className="pk-pack-size">{p.size}</span>
                  <span className="pk-pack-unit">
                    {isTrial ? pt('unitTrial') : pt('unitPkg', { perWeek: perWeekOf(p.size) })}
                  </span>
                  {locked ? (
                    <>
                      <span className="pk-pack-price pk-pack-price--locked">{pt('lockedPrice')}</span>
                      <span className="pk-pack-per">{pt('soonSub')}</span>
                    </>
                  ) : (
                    <>
                      <span className="pk-pack-price">
                        {formatPrice(p.price)} <small>{config.currency}</small>
                      </span>
                      <span className="pk-pack-per">
                        {isTrial ? pt('perTrial') : pt('perPkg', { price: formatPrice(unitCost), currency: config.currency })}
                      </span>
                      <span className="pk-pack-check" aria-hidden="true"><Check size={14} strokeWidth={3} /></span>
                    </>
                  )}
                </button>
              );
            })}
          </div>

          {chosen && (
            <>
              <a
                className="pk-cta"
                href={whatsappLink(packageMessage({ name: user?.name, size: chosen.size, price: chosen.price, currency: config.currency }))}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={18} aria-hidden="true" />
                {chosen.size === 1
                  ? pt('ctaTrial', { price: formatPrice(chosen.price), currency: config.currency })
                  : pt('ctaPkg', { size: chosen.size, price: formatPrice(chosen.price), currency: config.currency })}
              </a>
              <p className="pk-cta-note">{pt('ctaNote')}</p>
            </>
          )}
        </>
      )}

      <section className="pk-card pk-rules">
        <h3>{pt('rulesTitle')}</h3>
        <ul>
          <li>
            <span className="pk-rule-icon"><CalendarCheck size={18} aria-hidden="true" /></span>
            <span><b>{pt('rule1Bold')}</b> {pt('rule1Text')}</span>
          </li>
          <li>
            <span className="pk-rule-icon"><RotateCcw size={18} aria-hidden="true" /></span>
            <span><b>{pt('rule2Bold')}</b> {pt('rule2Text', { carryMax: config.carryMax ?? 4 })}</span>
          </li>
          <li>
            <span className="pk-rule-icon"><PhoneCall size={18} aria-hidden="true" /></span>
            <span><b>{pt('rule3Bold')}</b> {isNative ? pt('rule3TextNative') : pt('rule3Text')}</span>
          </li>
        </ul>
      </section>
    </div>
  );
}
