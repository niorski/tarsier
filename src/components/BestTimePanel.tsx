import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarDays, Clock, MapPin, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { ACTIVITIES, rankActivityDay, type HourHeat } from '../thermal/activities';
import { dayGuide, localMidnightUtcMs } from '../thermal/calendar';
import { heatLevelColors } from '../thermal/colormaps';
import { isDangerousLevel, levelAt } from '../thermal/levels';
import { formatDay, formatFeels, formatHour, formatMargin } from '../utils/format';
import { hasMarginAt } from '../utils/margin';
import { COPY } from './copy';

const TOP_HOURS = 3;
const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600';

/** The coolest hours of a day for one activity, at the pinned place or the middle of the map. */
export const BestTimePanel: React.FC = () => {
  const activityId = useMapStore((s) => s.activityId);
  // A new activity starts afresh: today, short list
  return activityId ? <Panel key={activityId} activityId={activityId} /> : null;
};

const Panel: React.FC<{ activityId: string }> = ({ activityId }) => {
  const place = useMapStore((s) => s.bestTimePlace);
  const setActivityId = useMapStore((s) => s.setActivityId);
  const calendarOpen = useMapStore((s) => s.calendarOpen);
  const setCalendarOpen = useMapStore((s) => s.setCalendarOpen);
  const pickedDay = useMapStore((s) => s.planDay);
  const setPickedDay = useMapStore((s) => s.setPlanDay);
  const setHourIndex = useMapStore((s) => s.setHourIndex);
  const setActiveMetric = useMapStore((s) => s.setActiveMetric);
  const setIsPlaying = useMapStore((s) => s.setIsPlaying);
  const timestamps = useMapStore((s) => s.timestampsUtcMs);
  const hourIndex = useMapStore((s) => s.hourIndex);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const colorMode = useMapStore((s) => s.colorMode);
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
  const exposureMode = useMapStore((s) => s.exposureMode);

  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);
  // An hour that ends while the panel is open leaves the list
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const activity = ACTIVITIES.find((a) => a.id === activityId);
  if (!activity || calendarOpen) return null;

  const lng = place?.lngLat[0] ?? 0;
  const timeline = place?.timeline ?? [];
  const hasForecast = timeline.some((h) => Number.isFinite(h.feelsC));
  const days = ([0, 1] as const).map((d) => rankActivityDay(timeline, lng, activity, d, now));
  const day = pickedDay ?? (days[0]!.status !== 'ready' && days[1]!.status === 'ready' ? 1 : 0);
  const ranking = day < 2 ? days[day]! : rankActivityDay(timeline, lng, activity, day, now);
  const guide = place && hasMarginAt(place.lngLat) ? dayGuide(day) : null;
  const shown = showAll ? ranking.hours : ranking.hours.slice(0, TOP_HOURS);
  const coolestLevel = ranking.hours[0] ? levelAt('utci', ranking.hours[0].feelsC) : null;
  const dangerous = coolestLevel !== null && isDangerousLevel('utci', coolestLevel);
  const mapUtcMs = timestamps[hourIndex];

  const showOnMap = (hour: HourHeat) => {
    const index = Array.from(timestamps).indexOf(hour.utcMs);
    if (index < 0) return;
    setIsPlaying(false);
    setActiveMetric('utci'); // the numbers listed here, whatever layer was on
    setHourIndex(index);
  };

  const message = !hasForecast
    ? COPY.bestTime.noData
    : ranking.status === 'over'
    ? COPY.bestTime.over
    : ranking.status === 'missing'
    ? COPY.bestTime.missing
    : null;

  return (
    <aside
      id="hc-best-time"
      aria-labelledby="hc-best-time-title"
      className="hc-panel-elevated pointer-events-auto flex max-h-[62vh] min-h-0 w-full shrink flex-col overflow-hidden rounded-2xl md:max-h-none"
    >
      <div className="hc-scrollbar min-h-0 flex-1 overflow-y-auto px-3.5 pt-2 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 pt-1.5">
            <h2
              id="hc-best-time-title"
              ref={headingRef}
              tabIndex={-1}
              className="font-display m-0 flex items-start gap-1.5 text-base leading-tight font-bold outline-none"
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-orange-700 dark:text-orange-400" aria-hidden="true" />
              {COPY.bestTime.title(activity.phrase)}
            </h2>
            {place && (
              <p id="hc-best-time-place" className="m-0 mt-0.5 flex items-center gap-1 pl-5.5 text-xs text-[var(--hc-text-muted)]">
                {place.pinned && <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />}
                <span className="truncate">{place.pinned ? place.name : COPY.bestTime.near(place.name)}</span>
              </p>
            )}
          </div>
          <button
            id="hc-best-time-close"
            type="button"
            aria-label={COPY.bestTime.close}
            onClick={() => setActivityId(null)}
            className={`-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div
          role="group"
          aria-label={COPY.bestTime.dayLabel}
          className="mt-1.5 grid grid-cols-[1fr_1fr_1.2fr] gap-1 rounded-xl bg-black/5 p-0.5 dark:bg-white/5"
        >
          {([0, 1] as const).map((d) => (
            <button
              key={d}
              type="button"
              data-day={d}
              aria-pressed={day === d}
              disabled={days[d]!.status !== 'ready'}
              onClick={() => setPickedDay(d)}
              className={`min-h-11 rounded-lg text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${focusRing} ${
                day === d
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'enabled:hover:bg-black/5 dark:enabled:hover:bg-white/10'
              }`}
            >
              {COPY.bestTime.days[d]}
            </button>
          ))}
          <button
            id="hc-best-time-other-day"
            type="button"
            aria-pressed={day > 1}
            onClick={() => setCalendarOpen(true)}
            className={`flex min-h-11 items-center justify-center gap-1 rounded-lg px-1 text-sm font-bold transition ${focusRing} ${
              day > 1
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            <CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />
            {day > 1 ? formatDay(localMidnightUtcMs(lng, day, now), lng).date : COPY.bestTime.otherDay}
          </button>
        </div>

        {message ? (
          <p id="hc-best-time-message" role="status" className="m-0 mt-3 text-sm font-semibold">
            {message}
          </p>
        ) : (
          <>
            {dangerous && coolestLevel && (
              <p
                id="hc-best-time-warning"
                className="m-0 mt-2 flex items-start gap-1.5 rounded-lg bg-rose-500/15 px-2 py-1.5 text-xs font-semibold text-rose-950 dark:text-rose-100"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {COPY.bestTime.stillDangerous(coolestLevel.label.toLowerCase())}
              </p>
            )}
            <h3 id="hc-best-time-list-title" className="m-0 mt-2 text-xs font-semibold text-[var(--hc-text-muted)]">
              {dangerous ? COPY.bestTime.leastHot : COPY.bestTime.coolest}
            </h3>
            <ol id="hc-best-time-list" aria-labelledby="hc-best-time-list-title" className="m-0 mt-0.5 list-none p-0">
              {shown.map((h, i) => {
                const level = levelAt('utci', h.feelsC)!;
                const hour = formatHour(h.utcMs, lng);
                const onMap = h.utcMs === mapUtcMs;
                return (
                  <li key={h.utcMs}>
                    <button
                      type="button"
                      data-hour={h.utcMs}
                      aria-current={onMap ? 'time' : undefined}
                      title={COPY.bestTime.showHour(hour)}
                      onClick={() => showOnMap(h)}
                      className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/10 ${focusRing} ${
                        onMap ? 'bg-orange-600/12 dark:bg-orange-400/20' : ''
                      }`}
                    >
                      <span className="w-5 shrink-0 text-xs font-semibold text-[var(--hc-text-muted)]">{i + 1}.</span>
                      <span className="w-14 shrink-0 font-bold">{hour}</span>
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 shrink-0 rounded border border-black/25"
                        style={{
                          background: `linear-gradient(to right, ${heatLevelColors('utci', level, colorMode, colorblindSafe).join(', ')})`,
                        }}
                      />
                      <span className="font-mono-num w-12 shrink-0 font-bold">{formatFeels('utci', h.feelsC, tempUnit)}</span>
                      <span className="min-w-0 truncate text-xs">{level.label}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
            {ranking.hours.length > TOP_HOURS && (
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <p id="hc-best-time-hottest" className="m-0 px-2 text-xs font-semibold">
                  {ranking.hottest &&
                    COPY.bestTime.hottest(
                      formatHour(ranking.hottest.utcMs, lng),
                      formatFeels('utci', ranking.hottest.feelsC, tempUnit)
                    )}
                </p>
                <button
                  id="hc-best-time-all"
                  type="button"
                  aria-expanded={showAll}
                  aria-controls="hc-best-time-list"
                  onClick={() => setShowAll((v) => !v)}
                  className={`min-h-11 shrink-0 rounded-lg px-2 text-xs font-bold underline underline-offset-2 hover:bg-black/5 dark:hover:bg-white/10 ${focusRing}`}
                >
                  {showAll ? COPY.bestTime.showFewer : COPY.bestTime.showAll(ranking.hours.length)}
                </button>
              </div>
            )}
          </>
        )}
        {guide && !message && (
          <p id="hc-best-time-margin" className="m-0 mt-1 text-xs leading-snug font-semibold">
            {COPY.bestTime.margin(formatMargin(guide.marginC, tempUnit))}
            {guide.trust === 'forecast' ? '' : ` ${COPY.calendar.trust[guide.trust]}`}
          </p>
        )}
        <p className="m-0 mt-1 text-xs leading-snug text-[var(--hc-text-muted)]">{COPY.bestTime.note(exposureMode)}</p>
      </div>
    </aside>
  );
};
