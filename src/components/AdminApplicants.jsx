import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { AtSign, Bell, ChevronDown, ChevronUp, Clock, Users, CalendarClock, X, MessageCircle, Send } from 'lucide-react';
import { db } from '../firebase';
import {
  WEEK_DAYS, toBakuIntervals, overlapAll, intervalsByDay, formatMinutes,
  formatLocalNow, formatOffsetVsBaku, offsetVsBaku, cityOf, totalHours,
} from '../utils/timezone';
import { AGE_BANDS, GOALS, LEVELS, labelOf, contactInfo } from '../utils/onboarding';
import { ProposePanel } from './AdminOffers';
import { stableOrder } from '../utils/stableOrder';
import WarmupInsight from './WarmupInsight';
import './AdminApplicants.css';

// Admin "Applicants": every learner's onboarding answers in one place, with
// their clock next to Baku's.
//
// It exists because pairing people by hand used to mean asking one person when
// they are free, promising them a partner, then asking the other and hearing
// "no" — the first one was left waiting on a promise. Here the admin sees both
// people's availability BEFORE saying anything to anyone, on one common clock.
//
// The list never moves under the admin's finger (Polad, 2026-10-02: "you tap
// a learner and suddenly they jump somewhere else"). Opening a new learner
// marks them seen, which used to drop them out of the "new first" order at
// once; now each row keeps its place until the filters change (stableOrder),
// and the common-time panel opens in a bar pinned to the bottom instead of
// being inserted above the list. Proposals in flight live on the Week tab.

const HEAT_HOURS = Array.from({ length: 17 }, (_, i) => i + 7); // 07–24 Baku
const toMs = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);
const levelShort = (lv) => LEVELS.find((l) => l.value === lv)?.short || (lv || '').slice(0, 2) || '—';

function daysOf(ranges) {
  return WEEK_DAYS
    .map((d) => ({ ...d, rs: ranges.filter((r) => r.day === d.day) }))
    .filter((d) => d.rs.length);
}
const fmtRange = (r) => `${formatMinutes(r.startMin)}–${r.endMin === 1440 ? '24:00' : formatMinutes(r.endMin)}`;

export default function AdminApplicants({ users }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [selected, setSelected] = useState([]);
  const [levelFilter, setLevelFilter] = useState('All');
  const [ageFilter, setAgeFilter] = useState('All');
  const [panelOpen, setPanelOpen] = useState(true);
  const rankRef = useRef({ key: '', rank: new Map() });
  // Re-render every minute so "their time now" stays true while the tab is open.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => onSnapshot(
    collection(db, 'onboarding'),
    (snap) => { setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); setError(''); },
    (e) => setError(e.code === 'permission-denied' ? 'No access to onboarding answers (rules not deployed?)' : e.message),
  ), []);

  const byUid = useMemo(() => {
    const m = new Map();
    for (const u of users || []) m.set(u.uid || u.id, u);
    return m;
  }, [users]);

  const all = useMemo(() => rows
    .map((r) => {
      const u = byUid.get(r.id) || {};
      const availability = Array.isArray(r.availability) ? r.availability : [];
      return {
        ...r,
        name: u.name || u.email || r.id.slice(0, 6),
        email: u.email || '',
        availability,
        baku: toBakuIntervals(availability, r.timeZone),
        isNew: !r.adminSeenAt,
        isUpdated: !!r.adminSeenAt && toMs(r.updatedAt) > toMs(r.adminSeenAt) + 5000,
      };
    })
    .filter((p) => levelFilter === 'All' || levelShort(p.level) === levelFilter)
    .filter((p) => ageFilter === 'All' || p.ageBand === ageFilter), [rows, byUid, levelFilter, ageFilter]);
  // New first, then newest — decided when a row first appears, kept after.
  const orderKey = `${levelFilter}|${ageFilter}`;
  if (rankRef.current.key !== orderKey) rankRef.current = { key: orderKey, rank: new Map() };
  const people = stableOrder(all, (a, b) => (b.isNew - a.isNew) || (toMs(b.submittedAt) - toMs(a.submittedAt)), rankRef.current.rank);

  const chosen = people.filter((p) => selected.includes(p.id));
  const overlapWeek = useMemo(
    () => (chosen.length >= 2 ? overlapAll(chosen.map((p) => p.baku)) : []),
    [chosen],
  );
  const overlap = useMemo(() => intervalsByDay(overlapWeek), [overlapWeek]);

  // How many (filtered) people are free in each Baku hour — the evidence for
  // choosing fixed practice hours, instead of guessing 15:00 or 21:00.
  const heat = useMemo(() => {
    const counts = new Map();
    let max = 0;
    for (const p of people) {
      for (const d of WEEK_DAYS) {
        for (const h of HEAT_HOURS) {
          const a = d.day * 1440 + h * 60;
          const b = a + 60;
          if (p.baku.some(([x, y]) => x < b && y > a)) {
            const k = `${d.day}-${h}`;
            const n = (counts.get(k) || 0) + 1;
            counts.set(k, n);
            if (n > max) max = n;
          }
        }
      }
    }
    return { counts, max };
  }, [people]);

  const toggleOpen = async (p) => {
    const next = open === p.id ? null : p.id;
    setOpen(next);
    if (next && (p.isNew || p.isUpdated)) {
      try {
        await updateDoc(doc(db, 'onboarding', p.id), { adminSeenAt: serverTimestamp() });
      } catch (e) {
        console.warn('[AdminApplicants] mark seen failed', e.message);
      }
    }
  };

  const toggleSelect = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const newCount = people.filter((p) => p.isNew).length;

  return (
    <div className="aa">
      {error && <p className="aa-error">{error}</p>}

      <div className="aa-filters">
        {['All', ...LEVELS.map((l) => l.short)].map((l) => (
          <button key={l} type="button" className={`aa-chip ${levelFilter === l ? 'is-on' : ''}`} onClick={() => setLevelFilter(l)}>{l}</button>
        ))}
        <select className="aa-select" value={ageFilter} onChange={(e) => setAgeFilter(e.target.value)} aria-label="Age filter">
          <option value="All">All ages</option>
          {AGE_BANDS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      </div>

      <p className="aa-meta">
        {people.length} {people.length === 1 ? 'learner' : 'learners'}
        {newCount > 0 && <> · <b>{newCount} new</b></>}
        {' '}· tick two people to see their common time and propose a practice
      </p>

      <details className="aa-panel aa-fold">
        <summary className="aa-h"><CalendarClock size={16} /> Who is free when (Baku time) <ChevronDown size={18} className="aa-chev" aria-hidden="true" /></summary>
        <div className="aa-heat" role="table" aria-label="Free learners per hour">
          <div className="aa-heat-row aa-heat-head" role="row">
            <span />
            {WEEK_DAYS.map((d) => <span key={d.day}>{d.short}</span>)}
          </div>
          {HEAT_HOURS.map((h) => (
            <div key={h} className="aa-heat-row" role="row">
              <span className="aa-heat-hour">{String(h).padStart(2, '0')}</span>
              {WEEK_DAYS.map((d) => {
                const n = heat.counts.get(`${d.day}-${h}`) || 0;
                const alpha = n && heat.max ? 0.15 + 0.85 * (n / heat.max) : 0;
                return (
                  <span
                    key={d.day}
                    className="aa-heat-cell"
                    style={{ background: n ? `rgb(var(--accent-rgb) / ${alpha.toFixed(2)})` : undefined, color: alpha > 0.55 ? 'var(--text-on-accent)' : undefined }}
                    title={`${d.short} ${String(h).padStart(2, '0')}:00 — ${n} free`}
                  >
                    {n || ''}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </details>

      <ul className="aa-list">
        {people.map((p) => {
          const expanded = open === p.id;
          return (
            <li key={p.id} className={`aa-card ${expanded ? 'is-open' : ''}`}>
              <div className="aa-card-top">
                <input
                  type="checkbox"
                  className="aa-check"
                  checked={selected.includes(p.id)}
                  onChange={() => toggleSelect(p.id)}
                  aria-label={`Select ${p.name} for common time`}
                />
                <button type="button" className="aa-card-main" onClick={() => toggleOpen(p)} aria-expanded={expanded}>
                  <span className="aa-name">
                    {p.name}
                    {p.isNew && <span className="aa-badge">New</span>}
                    {p.isUpdated && <span className="aa-badge aa-badge--soft">Updated</span>}
                  </span>
                  <span className="aa-line">
                    <b className="aa-level">{levelShort(p.level)}</b>
                    {labelOf(AGE_BANDS, p.ageBand)} · {p.country || '—'} · {p.weeklyTarget || '?'}/week
                  </span>
                  <span className="aa-line aa-muted">
                    <Clock size={13} /> {formatLocalNow(p.timeZone)} in {cityOf(p.timeZone)} · {formatOffsetVsBaku(p.timeZone)}
                  </span>
                </button>
                <ChevronDown size={18} className="aa-chev" aria-hidden="true" />
              </div>

              {expanded && <ApplicantDetail p={p} />}
            </li>
          );
        })}
        {people.length === 0 && !error && <li className="aa-empty">No onboarding answers yet.</li>}
      </ul>

      {chosen.length > 0 && (
        <div className="aa-sticky-bar aa-pick-bar">
          <div className="aa-pick-head">
            <span className="aa-sticky-count">
              {chosen.length} selected: {chosen.map((p) => p.name.split(' ')[0]).join(' + ')}
            </span>
            {chosen.length >= 2 && (
              <button type="button" className="aa-icon-btn" aria-label={panelOpen ? 'Hide common time' : 'Show common time'} onClick={() => setPanelOpen(!panelOpen)}>
                {panelOpen ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
              </button>
            )}
            <button type="button" className="aa-icon-btn" aria-label="Clear selection" onClick={() => setSelected([])}><X size={18} /></button>
          </div>
          {chosen.length === 1 && <p className="aa-empty">Tick one more person to see their common free time.</p>}
          {chosen.length >= 2 && panelOpen && (
            <div className="aa-pick-body">
              <h3 className="aa-h"><Users size={16} /> Common free time — {chosen.map((p) => p.name.split(' ')[0]).join(' + ')}</h3>
          {overlap.length === 0 ? (
            <p className="aa-empty">No shared hour this week. Pick someone else, or ask one of them to widen their hours.</p>
          ) : (
            <ul className="aa-overlap">
              {overlap.map((r) => (
                <li key={`${r.day}-${r.startMin}`}>
                  <span className="aa-day">{WEEK_DAYS.find((d) => d.day === r.day)?.short}</span>
                  <b>{fmtRange(r)}</b> <span className="aa-muted">Baku</span>
                  <span className="aa-locals">
                    {chosen.filter((p) => offsetVsBaku(p.timeZone) !== 0).map((p) => (
                      <span key={p.id}>{p.name.split(' ')[0]} {formatMinutes(r.startMin + offsetVsBaku(p.timeZone))}</span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {chosen.length === 2
            ? <ProposePanel a={chosen[0]} b={chosen[1]} overlapWeek={overlapWeek} />
            : <p className="aa-empty">Keep exactly two people ticked to send them a proposal.</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// One learner's onboarding answers — also opened from Admin → Matching rows.
// `p`: the onboarding doc + name, email, availability, baku (Baku intervals).
export function ApplicantDetail({ p }) {
  const contact = contactInfo(p, p.name);
  return (
    <div className="aa-detail">
      <p className="aa-line"><span className="aa-muted">Goal</span> {labelOf(GOALS, p.goal)}</p>
      <p className="aa-line"><span className="aa-muted">Topics</span> {(p.topics || []).join(', ') || '—'}</p>
      {p.email && <p className="aa-line"><span className="aa-muted">Email</span> {p.email}</p>}
      <p className="aa-line">
        <span className="aa-muted">{contact.label || 'Contact'}</span>{' '}
        {contact.href ? (
          <a className="adm-btn adm-btn--soft adm-btn--link" href={contact.href} target="_blank" rel="noopener noreferrer">
            {contact.channel === 'instagram'
              ? <AtSign size={14} aria-hidden="true" />
              : contact.channel === 'telegram'
                ? <Send size={14} aria-hidden="true" />
                : <MessageCircle size={14} aria-hidden="true" />}
            {' '}{contact.display}
          </a>
        ) : contact.channel === 'app' ? (
          <span className="aa-badge aa-badge--soft" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Bell size={12} aria-hidden="true" /> App notifications only
          </span>
        ) : 'not added yet'}
      </p>
      <p className="aa-line">
        <span className="aa-muted">Free</span> {totalHours(p.availability)} h/week, wants {p.weeklyTarget || '?'} practices
      </p>
      <div className="aa-cols">
        <div>
          <h4 className="aa-sub">Their time ({cityOf(p.timeZone)})</h4>
          {daysOf(p.availability).map((d) => (
            <p key={d.day} className="aa-range"><span className="aa-day">{d.short}</span> {d.rs.map(fmtRange).join(', ')}</p>
          ))}
          {/* The general week profile: maybe = only if nothing else works, never = never planned. */}
          {[['Maybe', p.maybeAvailability], ['Never', p.busyAvailability]].map(([label, list]) => (Array.isArray(list) && list.length > 0 ? (
            <React.Fragment key={label}>
              <h4 className="aa-sub">{label}</h4>
              {daysOf(list).map((d) => (
                <p key={d.day} className="aa-range"><span className="aa-day">{d.short}</span> {d.rs.map(fmtRange).join(', ')}</p>
              ))}
            </React.Fragment>
          ) : null))}
        </div>
        {offsetVsBaku(p.timeZone) !== 0 && (
          <div>
            <h4 className="aa-sub">Baku time</h4>
            {daysOf(intervalsByDay(p.baku)).map((d) => (
              <p key={d.day} className="aa-range"><span className="aa-day">{d.short}</span> {d.rs.map(fmtRange).join(', ')}</p>
            ))}
          </div>
        )}
      </div>
      {/* The People console passes the warm-up reading (warmupInsights). */}
      {p.warmup && <WarmupInsight warmup={p.warmup} />}
    </div>
  );
}
