import { describe, expect, it } from 'vitest';
import {
  CALENDAR_DAYS,
  calendarDays,
  dayGuide,
  dayOffsetOf,
  FORECAST_MARGIN_C,
  localMidnightUtcMs,
} from '../../src/thermal/calendar';
import { formatMargin } from '../../src/utils/format';
import { marginAt } from '../../src/utils/margin';

const MANILA = 120.98;
const HOUR = 3_600_000;
const START = Date.UTC(2026, 4, 1); // 8 AM in Manila
/** Two weeks from 8 AM Manila: hottest at 2 PM, coolest at 2 AM, one degree warmer every day */
const heat = (utcMs: number) => {
  const local = (utcMs - START) / HOUR + 8;
  return 30 + Math.floor(local / 24) + 5 * Math.cos(((local - 14) / 12) * Math.PI);
};
const timeline = Array.from({ length: 336 }, (_, h) => ({ utcMs: START + h * HOUR, feelsC: heat(START + h * HOUR) }));

describe('planning calendar', () => {
  it('gives each local day its hottest and coolest hour', () => {
    const days = calendarDays(timeline, MANILA, START + 2 * HOUR);
    expect(days).toHaveLength(CALENDAR_DAYS);
    days.forEach((d, i) => {
      expect(d.dayOffset).toBe(i);
      expect(d.startUtcMs).toBe(START + (24 * i - 8) * HOUR);
      expect((d.hottest!.utcMs - d.startUtcMs) / HOUR).toBe(14);
      expect(d.hottest!.feelsC).toBeCloseTo(35 + i);
      if (i > 0) expect((d.coolest!.utcMs - d.startUtcMs) / HOUR).toBe(2);
    });
  });

  it('counts only the hours of today that are still to come', () => {
    const evening = START + 12.5 * HOUR; // 8:30 PM
    const today = calendarDays(timeline, MANILA, evening)[0]!;
    expect(today.hottest!.utcMs).toBe(START + 12 * HOUR);
  });

  it('leaves out the last day while the forecast stops short of it, after midnight', () => {
    const night = START + 18 * HOUR; // 2 AM the next day, before a new forecast day starts
    const days = calendarDays(timeline, MANILA, night);
    expect(days).toHaveLength(CALENDAR_DAYS - 1);
    expect(days.every((d) => d.hottest)).toBe(true);
  });

  it('shows no numbers for a day with a gap, and nothing without a forecast', () => {
    const gap = timeline.map((h, i) => (i === 40 ? { ...h, feelsC: NaN } : h));
    const days = calendarDays(gap, MANILA, START);
    expect(days.map((d) => d.hottest === null)).toEqual(days.map((d) => d.dayOffset === 2));
    expect(calendarDays([], MANILA, START).every((d) => d.hottest === null)).toBe(true);
  });

  it('knows which day an hour belongs to', () => {
    const now = START + 3 * HOUR;
    expect(localMidnightUtcMs(MANILA, 0, now)).toBe(START - 8 * HOUR);
    expect(dayOffsetOf(START + 15 * HOUR, MANILA, now)).toBe(0); // 11 PM
    expect(dayOffsetOf(START + 16 * HOUR, MANILA, now)).toBe(1); // midnight
    expect(dayOffsetOf(START - 9 * HOUR, MANILA, now)).toBe(-1);
  });
});

describe('margin of error', () => {
  it('has one value per calendar day and never shrinks further ahead', () => {
    expect(FORECAST_MARGIN_C).toHaveLength(CALENDAR_DAYS);
    for (let i = 1; i < CALENDAR_DAYS; i++) expect(FORECAST_MARGIN_C[i]).toBeGreaterThanOrEqual(FORECAST_MARGIN_C[i - 1]!);
  });

  it('is printed in half degrees, never smaller than measured', () => {
    expect([1.7, 2, 2.1, 2.5].map((c) => formatMargin(c, 'C'))).toEqual(['±2°C', '±2°C', '±2.5°C', '±2.5°C']);
    expect(formatMargin(1.7, 'F')).toBe('±3.5°F');
  });

  it('trusts days less the further ahead they are', () => {
    expect(Array.from({ length: 14 }, (_, i) => dayGuide(i)!.trust)).toEqual([
      ...Array(2).fill('forecast'),
      ...Array(4).fill('rough'),
      ...Array(8).fill('season'),
    ]);
    expect(dayGuide(14)).toBeNull();
  });

  it('is given only for Metro Manila, where it was measured', () => {
    const now = START + 3 * HOUR;
    expect(marginAt([120.98, 14.6], now + 24 * HOUR, now)).toEqual(dayGuide(1));
    expect(marginAt([120.98, 14.6], now - 24 * HOUR, now)).toEqual(dayGuide(0));
    expect(marginAt([123.9, 10.3], now, now)).toBeNull(); // Cebu
  });
});
