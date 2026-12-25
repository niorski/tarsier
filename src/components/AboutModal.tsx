import React, { useEffect, useRef } from 'react';
import { Flame, ThermometerSun, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { HEAT_INDEX_LEVELS } from '../thermal/constants';
import { FORECAST_MARGIN_C } from '../thermal/calendar';
import { formatDeltaSize, formatHeatLevelRange, formatMargin } from '../utils/format';
import { MUTED, Section } from './about/parts';
import { SourcesSection } from './about/SourcesSection';
import { UtciSection } from './about/UtciSection';
import { FeelsLikeList } from './FeelsLikeList';
import { COPY } from './copy';
import { TarsierMark } from './TarsierMark';

const TOC = COPY.about.toc;

function scrollToSection(id: string) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
}

/** Keeps Tab inside the dialog while it is open. */
function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'Tab') return;
  const items = e.currentTarget.querySelectorAll<HTMLElement>('button, a[href]');
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

const isShown = (el: Element | null): el is HTMLElement =>
  el instanceof HTMLElement && el !== document.body && el.getClientRects().length > 0;

export const AboutModal: React.FC = () => {
  const isAboutOpen = useMapStore((s) => s.isAboutOpen);
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isAboutOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAboutOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isAboutOpen, setAboutOpen]);

  // Focus moves into the page, and back to whatever opened it when it closes
  useEffect(() => {
    if (!isAboutOpen) return;
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => {
      const target = isShown(opener)
        ? opener
        : Array.from(document.querySelectorAll('[data-about-opener]')).find(isShown);
      target?.focus();
    };
  }, [isAboutOpen]);

  if (!isAboutOpen) return null;

  return (
    <div
      id="hc-about-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hc-about-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm select-text md:p-6"
      onKeyDown={trapTab}
      onClick={(e) => {
        if (e.target === e.currentTarget) setAboutOpen(false);
      }}
    >
      <div className="hc-panel-elevated relative flex h-dvh w-full max-w-2xl flex-col overflow-hidden md:h-auto md:max-h-[90vh] md:rounded-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-black/10 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-3">
            <TarsierMark className="h-9 w-9 rounded-lg shadow-md" />
            <div>
              <h2 id="hc-about-title" className="font-display m-0 text-lg font-bold tracking-tight">
                {COPY.about.title}
              </h2>
              <p className={`m-0 text-xs ${MUTED}`}>{COPY.about.subtitle}</p>
            </div>
          </div>

          <button
            ref={closeRef}
            id="hc-close-about-btn"
            type="button"
            onClick={() => setAboutOpen(false)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition hover:bg-black/8 focus-visible:outline-2 focus-visible:outline-orange-600 dark:hover:bg-white/10"
            aria-label={COPY.about.close}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div id="hc-about-body" className="hc-scrollbar min-h-0 flex-1 space-y-7 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-relaxed md:px-5">
          <nav aria-label={COPY.about.tocLabel}>
            <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {Object.values(TOC).map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(item.id)}
                    className="hc-subtle-box min-h-11 rounded-full px-3.5 text-xs font-bold transition hover:opacity-80 focus-visible:outline-2 focus-visible:outline-orange-600"
                  >
                    {item.short}
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <Section id={TOC.map.id} title={TOC.map.title}>
            <p className="m-0">
              Tarsier is a heat map of Metro Manila. It shows <strong>where it is hotter and where
              it is cooler</strong>, hour by hour. Tap a spot to read how hot it feels there. Pin it
              to see what to do about it, and why that spot is hotter or cooler than its neighbours.
            </p>
            <p className="m-0">
              The main colours show the <strong>heat index</strong>: how hot it feels in the shade,
              from temperature and humidity.
            </p>
            <p className="m-0">
              Green spaces have a green outline and their name. Zoom in and you also see their trees,
              drawn like a landscape architect&rsquo;s watercolour plan, with gaps between the leaves and a
              shadow that follows the sun. Only some of the trees are drawn, and the ground is never filled
              in, because the colour underneath always means heat. The outlines come from Overture
              Maps, built from OpenStreetMap.
            </p>
            <p id="hc-about-3d-trees" className="m-0">
              With 3D buildings on, the trees stand up too. <strong>They are for representation only
              and do not reflect the actual existing vegetation.</strong> Where they stand, how tall
              and how wide they are follows a canopy height map from satellite pictures. The shapes,
              such as palms or round crowns, are our own drawings, chosen for variety. Buildings hide the trees behind
              them. To see through, raise <strong>Building transparency</strong> in Options.
            </p>
          </Section>

          <Section id={TOC.levels.id} title={TOC.levels.title}>
            <p className="m-0">The colours follow five heat levels:</p>
            <ul className="m-0 list-none space-y-2 p-0">
              {HEAT_INDEX_LEVELS.map((level) => (
                <li key={level.id} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-1 inline-block h-3.5 w-3.5 shrink-0 rounded border border-black/30"
                    style={{ backgroundColor: level.hex }}
                  />
                  <span>
                    <strong>{level.label}</strong> ({formatHeatLevelRange(level, tempUnit)}):{' '}
                    {level.guidance}
                  </span>
                </li>
              ))}
            </ul>
            <FeelsLikeList id="hc-about-objects" tempUnit={tempUnit} />
            <p className="m-0">
              These numbers are for the shade. In direct sun it can feel hotter still.
            </p>
            <p className={`m-0 text-xs ${MUTED}`}>
              These ranges follow the heat index levels published by PAGASA. Tarsier is not a PAGASA
              product. For warnings and advice, please follow official PAGASA and local government
              advisories.
            </p>
          </Section>

          <Section id={TOC.best.id} title={TOC.best.title}>
            <p className="m-0">
              Type an activity in the search box, such as <strong>jogging</strong> or{' '}
              <strong>laundry</strong>. Filipino words like <em>takbo</em> and <em>sampay</em> work too.
              Tarsier lists the hours of the day from the lowest heat index to the highest, for your
              pinned place or for the middle of the map.
            </p>
            <p className="m-0">
              Each activity has its own usual hours, for example 7 AM to 5 PM for drying laundry, so
              the answer is never the middle of the night. {COPY.bestTime.note}
            </p>
          </Section>

          <Section id={TOC.two.id} title={TOC.two.title}>
            <div className="grid grid-cols-2 gap-2">
              <div className="hc-subtle-box rounded-xl p-3">
                <div className="font-bold">Heat index</div>
                <ul className="m-0 mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  <li>Temperature and humidity</li>
                  <li>In the shade</li>
                  <li>PAGASA&rsquo;s five levels</li>
                  <li>
                    <strong>The main map colours</strong>
                  </li>
                </ul>
              </div>
              <div className="hc-subtle-box rounded-xl p-3">
                <div className="font-bold">UTCI</div>
                <ul className="m-0 mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  <li>Also wind and heat from sun and surfaces</li>
                  <li>Sun or shade</li>
                  <li>Its own stress levels</li>
                  <li>
                    <strong>An extra measurement under Options</strong>
                  </li>
                </ul>
              </div>
            </div>
            <p className="m-0">
              <strong>To see UTCI on the map:</strong> tap <strong>Options</strong>, scroll to{' '}
              <strong>Other measurements (expert)</strong> and choose{' '}
              <strong>UTCI (Feels-Like)</strong>. To go back, choose <strong>Heat Index</strong> in the
              same list. Under Options you can also switch between sun and shade.
            </p>
            <p className="m-0">
              A pinned place always shows the heat index as its big number. Only its &ldquo;Sun
              and shade&rdquo; line is worked out with UTCI.
            </p>
          </Section>

          <UtciSection tempUnit={tempUnit} />

          <Section id={TOC.layers.id} title={TOC.layers.title}>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="hc-subtle-box rounded-xl p-3">
                <ThermometerSun className="mb-1.5 h-5 w-5 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                <div className="font-bold">{COPY.layers.feelsLike}</div>
                <p className="m-0 mt-1 text-xs leading-relaxed">
                  How hot it feels to a person. It changes through the day and the week, so use the
                  time slider. Weather comes from a forecast model with points roughly 9 km apart, so
                  the map is not a thermometer on your street. In Metro Manila, Tarsier adds
                  neighbourhood detail: places with many buildings and little greenery are estimated
                  to be hotter, and places with trees or water cooler. That detail is an{' '}
                  <strong>estimate from buildings, trees and water</strong>, not a measurement. It
                  also assumes open sky.
                </p>
              </div>
              <div className="hc-subtle-box rounded-xl p-3">
                <Flame className="mb-1.5 h-5 w-5 text-rose-700 dark:text-rose-400" aria-hidden="true" />
                <div className="font-bold">{COPY.layers.groundHeat}</div>
                <p className="m-0 mt-1 text-xs leading-relaxed">
                  How hot the <strong>ground and roofs</strong> get, measured by a satellite on typical
                  dry-season mornings. It shows which areas hold heat, such as large paved or built-up
                  places. It is <strong>not what you feel</strong> and it does not change by the hour,
                  so the time slider is hidden. It can be missing where clouds blocked the view.
                </p>
              </div>
            </div>
          </Section>

          <SourcesSection />

          <Section id={TOC.limits.id} title={TOC.limits.title}>
            <h4 className="m-0 text-sm font-bold">How far off can the forecast be?</h4>
            <p id="hc-about-margin" className="m-0">
              The <strong>±</strong> next to the time and in the calendar is the margin of error for
              that day: about <strong>{formatMargin(FORECAST_MARGIN_C[0]!, tempUnit)} today</strong> and{' '}
              <strong>{formatMargin(FORECAST_MARGIN_C[13]!, tempUnit)} in two weeks</strong>. We compared
              past ECMWF forecasts from March 2024 to August 2025 with two Metro Manila weather
              stations, at Ninoy Aquino airport and Science Garden in Quezon City. On 8 of 10 days, the
              heat index was within this margin.
            </p>
            <ul className="m-0 list-disc space-y-1 pl-5">
              <li>
                <strong>Today and tomorrow:</strong> the forecast tells you more than the season alone
                does.
              </li>
              <li>
                <strong>From the third to the sixth day:</strong> a rough guide. Check again closer to the day.
              </li>
              <li>
                <strong>From the seventh day on:</strong> the forecast was no better than knowing what is
                usual for the season. Do not choose between two such days by a few degrees.
              </li>
              <li>
                <strong>The forecast tends to run cool.</strong> On average the stations measured a heat
                index about {formatDeltaSize(2, tempUnit, 0)} higher. Tarsier does not correct for this
                yet, so plan for a little more heat than shown.
              </li>
            </ul>
            <p className="m-0">
              The margin was measured for the regional forecast. Neighbourhood detail adds its own
              uncertainty, which has not been measured.
            </p>
            <p className="m-0 rounded-xl bg-amber-500/15 p-3 text-amber-950 dark:text-amber-100">
              <strong>Good to know:</strong> Tarsier is for planning your day, not for medical or
              safety decisions. A shaded sidewalk, a rooftop or an air-conditioned mall can feel very
              different from the map. If the weather service cannot be reached, Tarsier shows the last
              forecast it fetched, with the time, or shows no data. It never fills gaps with invented
              numbers. Heat levels follow PAGASA&rsquo;s published ranges, but Tarsier is not a PAGASA
              product. Please follow official advisories from PAGASA and your local government.
            </p>
          </Section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-black/10 px-4 py-2 text-xs dark:border-white/10">
          <span className={MUTED}>Tarsier, a Metro Manila heat map</span>
          <button
            type="button"
            onClick={() => setAboutOpen(false)}
            className="min-h-11 rounded-xl bg-slate-900 px-4 font-semibold text-white transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600 dark:bg-slate-100 dark:text-slate-900"
          >
            {COPY.about.back}
          </button>
        </div>
      </div>
    </div>
  );
};
