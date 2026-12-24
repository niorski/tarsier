import { describe, expect, it } from 'vitest';
import {
  ACTIVITIES,
  rankActivityDay,
  searchActivities,
  SUGGESTED_ACTIVITY_IDS,
  type HourHeat,
} from '../../src/thermal/activities';

const LNG = 121;
const HOUR = 3_600_000;
/** Manila local time on 10 March 2026 (day 0) as UTC milliseconds */
const manila = (day: number, hour: number, minute = 0) => Date.UTC(2026, 2, 10 + day, hour - 8, minute);
/** 48 hours from 8 AM local on day 0, like a two-day forecast; coolest at 6 AM, hottest at 1 PM */
const heat = (h: number) => 28 + 12 * Math.max(0, 1 - Math.abs(h - 13) / 7);
const forecast: HourHeat[] = Array.from({ length: 48 }, (_, i) => {
  const utcMs = manila(0, 8) + i * HOUR;
  return { utcMs, heatIndexC: heat((8 + i) % 24) };
});
const activity = (id: string) => ACTIVITIES.find((a) => a.id === id)!;
const hoursOf = (hours: HourHeat[]) => hours.map((h) => new Date(h.utcMs + 8 * HOUR).getUTCHours());

describe('finding an activity', () => {
  it.each([
    ['jogging', 'run'],
    ['  JOG ', 'run'],
    ['best time for jogging', 'run'],
    ['when is the best time to dry clothes?', 'laundry'],
    ['laundry today', 'laundry'],
    ['takbo', 'run'],
    ['lakad', 'walk'],
    ['sampay', 'laundry'],
    ['kailan maganda mag jogging', 'run'],
    ['palengke', 'market'],
    ['walking the dog', 'dog'],
    ['basket', 'basketball'],
  ])('%s finds %s first', (text, id) => {
    expect(searchActivities(text)[0]?.id).toBe(id);
  });

  it.each(['', 'j', 'best time to', 'Manila', 'Pasig', 'Quezon City', 'Makati', 'Marikina', 'Rizal Park', 'Taguig', 'Pasay', 'Las Piñas', '14.6, 121'])(
    'leaves "%s" to the place search',
    (text) => expect(searchActivities(text)).toEqual([])
  );

  it('has unique ids, sensible hours and valid suggestions', () => {
    expect(new Set(ACTIVITIES.map((a) => a.id)).size).toBe(ACTIVITIES.length);
    for (const a of ACTIVITIES) {
      expect(a.fromHour, a.id).toBeGreaterThanOrEqual(5);
      expect(a.toHour, a.id).toBeLessThanOrEqual(21);
      expect(a.toHour - a.fromHour, a.id).toBeGreaterThanOrEqual(8);
    }
    for (const id of SUGGESTED_ACTIVITY_IDS) expect(activity(id)).toBeDefined();
  });
});

describe('ranking the hours', () => {
  it('puts the coolest hour first and stays inside the activity hours', () => {
    const r = rankActivityDay(forecast, LNG, activity('laundry'), 1, manila(0, 10));
    expect(r.status).toBe('ready');
    expect(hoursOf(r.hours)).toHaveLength(11);
    expect(hoursOf(r.hours)[0]).toBe(7);
    expect(Math.min(...hoursOf(r.hours))).toBe(7);
    expect(Math.max(...hoursOf(r.hours))).toBe(17);
    for (let i = 1; i < r.hours.length; i++) {
      expect(r.hours[i]!.heatIndexC).toBeGreaterThanOrEqual(r.hours[i - 1]!.heatIndexC);
    }
    expect(hoursOf([r.hottest!])).toEqual([13]);
  });

  it('keeps equal hours in time order, for the coolest and the hottest', () => {
    const flat = forecast.map((h) => ({ ...h, heatIndexC: 30 }));
    const r = rankActivityDay(flat, LNG, activity('picnic'), 1, manila(0, 10));
    expect(hoursOf(r.hours)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(hoursOf([r.hottest!])).toEqual([7]);
  });

  it('leaves out hours that have ended but keeps the one in progress', () => {
    const r = rankActivityDay(forecast, LNG, activity('run'), 0, manila(0, 15, 30));
    expect([...hoursOf(r.hours)].sort((a, b) => a - b)).toEqual([15, 16, 17, 18, 19, 20, 21]);
    expect(hoursOf(rankActivityDay(forecast, LNG, activity('run'), 0, manila(0, 21, 59)).hours)).toEqual([21]);
  });

  it('says when the hours are over for today, and still ranks tomorrow', () => {
    const now = manila(0, 22);
    expect(rankActivityDay(forecast, LNG, activity('run'), 0, now)).toEqual({ status: 'over', hours: [], hottest: null });
    expect(rankActivityDay(forecast, LNG, activity('run'), 1, now).status).toBe('ready');
  });

  it('does not rank a day the forecast covers only in part', () => {
    // Before 8 AM local the two-day forecast began yesterday, so tomorrow stops at 7 AM
    const early = forecast.map((h) => ({ ...h, utcMs: h.utcMs - 24 * HOUR }));
    expect(rankActivityDay(early, LNG, activity('run'), 0, manila(0, 6)).status).toBe('ready');
    expect(rankActivityDay(early, LNG, activity('run'), 1, manila(0, 6)).status).toBe('missing');
  });

  it('does not rank around a gap or without a forecast', () => {
    const gap = forecast.map((h) => (h.utcMs === manila(1, 9) ? { ...h, heatIndexC: NaN } : h));
    expect(rankActivityDay(gap, LNG, activity('laundry'), 1, manila(0, 10)).status).toBe('missing');
    expect(rankActivityDay([], LNG, activity('laundry'), 0, manila(0, 10)).status).toBe('missing');
  });
});
