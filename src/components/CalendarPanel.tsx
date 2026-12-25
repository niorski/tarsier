import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Clock, MapPin, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { ACTIVITIES } from '../thermal/activities';
import { calendarDays, dayGuide, type CalendarDay } from '../thermal/calendar';
import { heatLevelColors } from '../thermal/colormaps';
import { classifyHeatIndex } from '../thermal/constants';
import { hasMarginAt } from '../utils/margin';
import { formatDay, formatHeatIndex, formatHour, formatMargin } from '../utils/format';
import { COPY } from './copy';

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600';

/** Two weeks at a glance: the hottest hour of each day and how far off it may be. */
export const CalendarPanel: React.FC = () => {
  const open = useMapStore((s) => s.calendarOpen);
  return open ? <Panel /> : null;
};

const Panel: React.FC = () => {
  const place = useMapStore((s) => s.bestTimePlace);
  const planDay = useMapStore((s) => s.planDay);
  const activityId = useMapStore((s) => s.activityId);
  const setCalendarOpen = useMapStore((s) => s.setCalendarOpen);
  const setPlanDay = useMapStore((s) => s.setPlanDay);
  const setHourIndex = useMapStore((s) => s.setHourIndex);
  const setActiveMetric = useMapStore((s) => s.setActiveMetric);
  const setIsPlaying = useMapStore((s) => s.setIsPlaying);
  const timestamps = useMapStore((s) => s.timestampsUtcMs);
  const isFetching = useMapStore((s) => s.isFetchingWeather || s.isComputingWorker);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const [now, setNow] = useState(() => Date.now());
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const lng = place?.lngLat[0] ?? 0;
  const days = calendarDays(place?.timeline ?? [], lng, now);
  const measured = place ? hasMarginAt(place.lngLat) : false;
  const chosen = days[planDay ?? 0] ?? days[0]!;
  const guide = measured ? dayGuide(chosen.dayOffset) : null;
  const activity = ACTIVITIES.find((a) => a.id === activityId);
  const complete = days.every((d) => d.hottest);
  const none = days.every((d) => !d.hottest);
  // The calendar keeps its weekday columns: blank cells before today
  const lead = new Date(days[0]!.startUtcMs + Math.round(lng / 15) * 3_600_000).getUTCDay();

  const choose = (day: CalendarDay) => {
    setPlanDay(day.dayOffset);
    const index = day.hottest ? Array.from(timestamps).indexOf(day.hottest.utcMs) : -1;
    if (index < 0) return;
    setIsPlaying(false);
    setActiveMetric('heat_index'); // the numbers listed here, whatever layer was on
    setHourIndex(index);
  };

  const swatch = (day: CalendarDay) => {
    const level = day.hottest && classifyHeatIndex(day.hottest.heatIndexC);
    return level
      ? `linear-gradient(to right, ${heatLevelColors(level, colorMode, colorblindSafe).join(', ')})`
      : undefined;
  };

  return (
    <aside
      id="hc-calendar"
      aria-labelledby="hc-calendar-title"
      className="hc-panel-elevated pointer-events-auto flex max-h-[62vh] min-h-0 w-full shrink flex-col overflow-hidden rounded-2xl md:max-h-none"
    >
      <div className="hc-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pt-2 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 pt-1.5">
            <h2
              id="hc-calendar-title"
              ref={headingRef}
              tabIndex={-1}
              className="font-display m-0 flex items-start gap-1.5 text-base leading-tight font-bold outline-none"
            >
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-orange-700 dark:text-orange-400" aria-hidden="true" />
              {COPY.calendar.title}
            </h2>
            {place && (
              <p className="m-0 mt-0.5 flex items-center gap-1 pl-5.5 text-xs text-[var(--hc-text-muted)]">
                {place.pinned && <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />}
                <span className="truncate">{place.pinned ? place.name : COPY.bestTime.near(place.name)}</span>
              </p>
            )}
          </div>
          <button
            id="hc-calendar-close"
            type="button"
            aria-label={COPY.calendar.close}
            onClick={() => setCalendarOpen(false)}
            className={`-mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div aria-hidden="true" className="mt-1 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[var(--hc-text-muted)]">
          {COPY.calendar.weekdays.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div id="hc-calendar-days" role="group" aria-label={COPY.calendar.daysLabel} className="grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => (
            <span key={`blank-${i}`} />
          ))}
          {days.map((day) => {
            const g = measured ? dayGuide(day.dayOffset) : null;
            const { weekday, date, dateNumber } = formatDay(day.startUtcMs, lng);
            const heat = day.hottest ? formatHeatIndex(day.hottest.heatIndexC, tempUnit) : null;
            const margin = g ? formatMargin(g.marginC, tempUnit) : null;
            const selected = day.dayOffset === chosen.dayOffset;
            return (
              <button
                key={day.dayOffset}
                type="button"
                data-day={day.dayOffset}
                data-trust={g?.trust}
                aria-pressed={selected}
                aria-label={COPY.calendar.dayLabel(`${weekday} ${date}`, heat, margin)}
                disabled={!day.hottest}
                onClick={() => choose(day)}
                className={`flex min-h-14 flex-col items-center justify-start rounded-lg border pt-0.5 pb-1 leading-tight disabled:opacity-55 ${focusRing} ${
                  selected
                    ? 'border-slate-900 bg-black/5 ring-1 ring-slate-900 dark:border-white dark:bg-white/10 dark:ring-white'
                    : `border-[var(--hc-border-strong)] enabled:hover:bg-black/5 dark:enabled:hover:bg-white/10 ${
                        g?.trust === 'season' ? 'border-dashed' : ''
                      }`
                }`}
              >
                <span className={`text-[11px] ${day.dayOffset === 0 ? 'font-extrabold underline underline-offset-2' : 'font-semibold'}`}>
                  {dateNumber}
                </span>
                <span className="mt-0.5 h-1.5 w-[80%] rounded-sm border border-black/20" style={{ background: swatch(day) }} />
                <span className="font-mono-num mt-0.5 text-sm font-bold">{heat ? heat.replace(/[CF]$/, '') : '–'}</span>
                {margin && heat && (
                  <span className="font-mono-num text-[11px] text-[var(--hc-text-muted)]">{margin.replace(/°[CF]$/, '')}</span>
                )}
              </button>
            );
          })}
        </div>

        {none || !complete ? (
          <p id="hc-calendar-message" role="status" className="m-0 mt-2 text-xs font-semibold">
            {isFetching ? COPY.calendar.loading : none ? COPY.bestTime.noData : COPY.calendar.partial}
          </p>
        ) : null}

        {chosen.hottest && chosen.coolest && (
          <section id="hc-calendar-day" aria-live="polite" className="hc-subtle-box mt-2 space-y-0.5 rounded-xl px-2.5 py-2 text-xs leading-snug">
            <h3 className="m-0 text-sm font-bold">
              {chosen.dayOffset === 0 ? COPY.bestTime.days[0] : chosen.dayOffset === 1 ? COPY.bestTime.days[1] : `${formatDay(chosen.startUtcMs, lng).weekday}, ${formatDay(chosen.startUtcMs, lng).date}`}
            </h3>
            <p className="m-0">
              {COPY.calendar.hottest}: <strong>{formatHeatIndex(chosen.hottest.heatIndexC, tempUnit)}</strong>
              {guide && <strong id="hc-calendar-margin"> {formatMargin(guide.marginC, tempUnit)}</strong>},{' '}
              {COPY.calendar.around(formatHour(chosen.hottest.utcMs, lng))}
            </p>
            <p className="m-0">
              {COPY.calendar.coolest}: <strong>{formatHeatIndex(chosen.coolest.heatIndexC, tempUnit)}</strong>,{' '}
              {COPY.calendar.around(formatHour(chosen.coolest.utcMs, lng))}
            </p>
            {guide && <p id="hc-calendar-trust" className="m-0 font-semibold">{COPY.calendar.trust[guide.trust]}</p>}
            {activity && (
              <button
                id="hc-calendar-best-time"
                type="button"
                onClick={() => {
                  setPlanDay(chosen.dayOffset);
                  setCalendarOpen(false);
                }}
                className={`mt-1 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-sm font-bold text-white dark:bg-slate-100 dark:text-slate-900 ${focusRing}`}
              >
                <Clock className="h-4 w-4" aria-hidden="true" />
                {COPY.bestTime.title(activity.phrase)}
              </button>
            )}
          </section>
        )}
        <p id="hc-calendar-note" className="m-0 mt-1.5 text-xs leading-snug text-[var(--hc-text-muted)]">
          {measured ? COPY.calendar.marginNote : COPY.calendar.noMargin}
        </p>
      </div>
    </aside>
  );
};
