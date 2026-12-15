import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import EntryGateway from './EntryGateway';
import { getFeatureFlags } from '../../utils/featureFlags';
import { recordFunnelMilestone } from '../../utils/funnelEvents';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ state: { timeZone: 'Asia/Baku' } }),
}), { virtual: true });
jest.mock('../../utils/featureFlags', () => ({
  getFeatureFlags: jest.fn(),
}));
jest.mock('../../utils/funnelEvents', () => ({
  recordFunnelMilestone: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../utils/fetchTopicVideos', () => ({
  VIDEOS_ENABLED: true,
}));

beforeEach(() => {
  mockNavigate.mockReset();
  getFeatureFlags.mockReset();
  recordFunnelMilestone.mockReset();
  recordFunnelMilestone.mockResolvedValue(true);
});

test('shows open practice-first and partner-first choices in AZ and records gateway_choice', async () => {
  getFeatureFlags.mockResolvedValue({ entryGatewayEnabled: true });
  render(<EntryGateway user={{ uid: 'u1', guideLanguage: 'az' }} />);

  expect(await screen.findByText('Necə başlamaq istəyirsən?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /1 foto \+ 1 video ilə başla/i }));

  expect(recordFunnelMilestone).toHaveBeenCalledWith('u1', 'gateway_choice', {
    choice: 'practice_photo',
    lang: 'az',
  });
  expect(mockNavigate).toHaveBeenCalledWith('/practice?gateway=1', {
    replace: true,
    state: { timeZone: 'Asia/Baku' },
  });
});

test('routes direct real-partner choice to /first-match', async () => {
  getFeatureFlags.mockResolvedValue({ entryGatewayEnabled: true });
  render(<EntryGateway user={{ uid: 'u2', guideLanguage: 'tr' }} />);

  expect(await screen.findByText('Nasıl başlamak istersin?')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Gerçek partner bul' }));

  expect(recordFunnelMilestone).toHaveBeenCalledWith('u2', 'gateway_choice', {
    choice: 'partner_first',
    lang: 'tr',
  });
  expect(mockNavigate).toHaveBeenCalledWith('/first-match', {
    replace: true,
    state: { timeZone: 'Asia/Baku' },
  });
});

test('redirects straight to /first-match when entryGatewayEnabled kill switch is false', async () => {
  getFeatureFlags.mockResolvedValue({ entryGatewayEnabled: false });
  render(<EntryGateway user={{ uid: 'u3', guideLanguage: 'en' }} />);

  await waitFor(() => {
    expect(mockNavigate).toHaveBeenCalledWith('/first-match', {
      replace: true,
      state: { timeZone: 'Asia/Baku' },
    });
  });
});
