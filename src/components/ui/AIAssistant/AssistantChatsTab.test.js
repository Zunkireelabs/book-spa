import { describe, it, expect } from 'vitest';
import { chatGroup, chatAge } from './AssistantChatsTab';

const now = new Date(2026, 11, 8, 12, 0).getTime(); // Tue 8 Dec, noon (local time)
const ago = (ms) => new Date(now - ms).toISOString();
const MIN = 60000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;

describe('chatGroup', () => {
  it('puts a chat from earlier today under Today', () => expect(chatGroup(ago(11 * HOUR), now)).toBe('Today'));
  it('puts last night under This week, not Today', () => expect(chatGroup(ago(13 * HOUR), now)).toBe('This week'));
  it('keeps the last 7 days in This week, older in Earlier', () => {
    expect(chatGroup(ago(6 * DAY), now)).toBe('This week');
    expect(chatGroup(ago(8 * DAY), now)).toBe('Earlier');
  });
});

describe('chatAge', () => {
  it('reads like the mockup: now, minutes, hours, days', () => {
    expect(chatAge(ago(20000), now)).toBe('now');
    expect(chatAge(ago(34 * MIN), now)).toBe('34m');
    expect(chatAge(ago(2 * HOUR), now)).toBe('2h');
    expect(chatAge(ago(3 * DAY), now)).toBe('3d');
  });
});
