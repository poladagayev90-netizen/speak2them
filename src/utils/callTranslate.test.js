import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { weeklyContent } from '../data/weeklyContent';
import { debateTopics } from '../data/debateTopics';
import { tabooWords } from '../data/tabooWords';
import { describeFrames } from '../data/describeFrames';
import { topicImages } from '../data/topicImages';
import { describeVideos } from '../data/describeVideos';
import { guessQuestions } from '../data/guessQuestions';
import azPack from '../data/callTranslations/az.json';
import trPack from '../data/callTranslations/tr.json';
import ruPack from '../data/callTranslations/ru.json';
import CallQuestionStage from '../components/CallQuestionStage';
import CallDebateStage from '../components/CallDebateStage';
import CallTabooStage from '../components/CallTabooStage';
import { resolveCallTranslateLang } from './callTranslate';

const PACKS = { az: azPack, tr: trPack, ru: ruPack };

test('resolveCallTranslateLang honors az/tr/ru guideLanguage cleanly', () => {
  expect(resolveCallTranslateLang('az')).toBe('az');
  expect(resolveCallTranslateLang('tr-TR')).toBe('tr');
  expect(resolveCallTranslateLang('ru')).toBe('ru');
});

test('100% missing-key parity across AZ, TR, RU for all 6 Call Room activities', () => {
  const requiredAll = new Set();
  for (const d of weeklyContent) {
    for (const q of [...(d.questions?.easy || []), ...(d.questions?.hard || [])]) requiredAll.add(q.trim());
  }
  for (const t of debateTopics) {
    requiredAll.add(t.topic.trim());
    requiredAll.add(t.sideA.label.trim());
    requiredAll.add(t.sideB.label.trim());
    for (const p of [...t.sideA.points, ...t.sideB.points]) requiredAll.add(p.trim());
  }
  for (const c of tabooWords) {
    requiredAll.add(c.word.trim());
    for (const w of c.forbidden) requiredAll.add(w.trim());
  }
  for (const g of describeFrames) {
    requiredAll.add(g.label.trim());
    for (const f of g.frames) requiredAll.add(f.trim());
  }
  for (const arr of Object.values(topicImages)) {
    for (const img of arr) for (const p of (img.prompts || [])) requiredAll.add(p.trim());
  }
  for (const v of describeVideos) {
    for (const p of (v.prompts || [])) requiredAll.add(p.trim());
    for (const st of (v.howTo?.steps || [])) requiredAll.add(st.trim());
    for (const u of (v.howTo?.useful || [])) requiredAll.add(u.trim());
  }

  for (const lang of ['az', 'tr', 'ru']) {
    const dict = PACKS[lang];
    const missing = [...requiredAll].filter((k) => !dict[k] || !String(dict[k]).trim());
    expect({ lang, missingCount: missing.length, sample: missing.slice(0, 5) })
      .toEqual({ lang, missingCount: 0, sample: [] });
  }

  // Guess questions must also have complete RU coverage (AZ & TR live on each card).
  const missingRuGuess = guessQuestions.filter((q) => !q.ru && !ruPack[q.q.trim()]);
  expect(missingRuGuess).toHaveLength(0);
});

test('CallQuestionStage toggles local translation without calling any Firestore callback', async () => {
  const sample = weeklyContent[0];
  const q0 = sample.questions.easy[0];
  const onGo = jest.fn();
  const onClose = jest.fn();

  render(
    <CallQuestionStage
      content={sample}
      difficulty="easy"
      cardIndex={0}
      lang="az"
      onPickDifficulty={jest.fn()}
      onGo={onGo}
      onBackToDifficulty={jest.fn()}
      onClose={onClose}
    />,
  );

  expect(screen.getByText(q0)).toBeTruthy();
  const btn = screen.getByRole('button', { name: /Translate to Azərbaycan/i });
  fireEvent.click(btn);

  await waitFor(() => {
    expect(screen.getByText(azPack[q0.trim()])).toBeTruthy();
  });
  expect(onGo).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test('CallDebateStage & CallTabooStage toggle local translations cleanly', async () => {
  const t0 = debateTopics[0];
  const { unmount } = render(
    <CallDebateStage topicIndex={0} side="A" lang="tr" onNextTopic={jest.fn()} onClose={jest.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Translate to Türkçe/i }));
  await waitFor(() => {
    expect(screen.getByText(trPack[t0.topic.trim()])).toBeTruthy();
  });
  unmount();

  const card0 = tabooWords[0];
  render(
    <CallTabooStage cardIndex={0} score={0} isExplainer lang="ru" onCorrect={jest.fn()} onPass={jest.fn()} onClose={jest.fn()} />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Translate to Русский/i }));
  await waitFor(() => {
    expect(screen.getByText(ruPack[card0.word.trim()])).toBeTruthy();
  });
});
