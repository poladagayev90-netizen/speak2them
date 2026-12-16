import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import DescribeResultView from './DescribeResultView';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }), { virtual: true });
jest.mock('../../utils/sfx', () => ({
  sfxXpBurst: jest.fn(),
  sfxCombo: jest.fn(),
  sfxNextCard: jest.fn(),
}));

const sampleAnalysis = {
  overallScore: 76,
  realWords: 48,
  positiveFirst: 'Clear description with strong present continuous flow.',
  bestSentence: 'She is wearing a warm scarf.',
  pronunciationNote: 'Natural pacing with steady pauses.',
  tips: ['Use a few more linking words like "because".'],
  rubric: { vocabulary: 19, accuracy: 18, fluency: 20, delivery: 19 },
  upgrades: [
    {
      original: 'He is looking at the portrait very bad',
      better: 'He is looking at the portrait closely',
      why: 'Use an adverb of manner here.',
    },
  ],
};

const sampleBenchmark = {
  cefr: 'B1',
  eligible: true,
  mode: 'founding',
  sampleNumber: 3,
  targetScore: 78,
  peers: [],
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('navigates all 5 morph slide-show slides with word-level diff and full-report toggle', () => {
  const onFindPartner = jest.fn();
  render(
    <DescribeResultView
      analysis={sampleAnalysis}
      benchmark={sampleBenchmark}
      lang="az"
      onFindPartner={onFindPartner}
      onPracticeAgain={jest.fn()}
      onBackToday={jest.fn()}
    />,
  );

  // Slide 1: Hero Score
  expect(screen.getByText('Kolbi Nitq Analizi')).toBeTruthy();
  expect(screen.getByText('Ümumi nəticə')).toBeTruthy();
  expect(screen.getByText('Clear description with strong present continuous flow.')).toBeTruthy();

  // Slide 2: Live 4x25 skill charts
  fireEvent.click(screen.getByRole('button', { name: /Davam et/i }));
  expect(screen.getByText('4 əsas göstərici')).toBeTruthy();
  expect(screen.getByText('Lüğət seçimi')).toBeTruthy();

  // Slide 3: Strongest sentence spotlight
  fireEvent.click(screen.getByRole('button', { name: /Davam et/i }));
  expect(screen.getByText('Ən güclü cümlən')).toBeTruthy();
  expect(screen.getByText(/She is wearing a warm scarf\./)).toBeTruthy();

  // Slide 4: Word-level diff (only wrong words in <del>, unchanged words NOT struck through!)
  fireEvent.click(screen.getByRole('button', { name: /Davam et/i }));
  expect(screen.getByText('Söz-söz düzəlişlər')).toBeTruthy();
  const dels = document.querySelectorAll('del.wd-del');
  const delText = Array.from(dels).map((el) => el.textContent).join(' ');
  expect(delText).toBe('very bad');
  const ins = document.querySelectorAll('ins.wd-ins');
  expect(Array.from(ins).map((el) => el.textContent).join(' ')).toBe('closely');

  // Slide 5: Benchmark & "Real bir praktikaya hazırsan?" decision
  fireEvent.click(screen.getByRole('button', { name: /Davam et/i }));
  expect(screen.getByText('Səviyyə müqayisəsi')).toBeTruthy();
  expect(screen.getByText('Real bir praktikaya hazırsan?')).toBeTruthy();
  const partnerBtns = screen.getAllByRole('button', { name: /Hə, real partnyor tap/i });
  fireEvent.click(partnerBtns[0]);
  expect(onFindPartner).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Tətbiqdə praktikaya davam et/i })).toBeTruthy();

  // 1-tap Full Report toggle shows full overview
  fireEvent.click(screen.getByRole('button', { name: /Tam hesabat/i }));
  expect(screen.getByRole('button', { name: /Slayd görünüşü/i })).toBeTruthy();
});
