import React, { useEffect, useRef } from 'react';
import { Flame, ThermometerSun, X } from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { heatLevelColors } from '../thermal/colormaps';
import { levelsOf } from '../thermal/levels';
import { FORECAST_MARGIN_C } from '../thermal/calendar';
import { formatLevelRange, formatMargin } from '../utils/format';
import { MUTED, Section } from './about/parts';
import { SourcesSection } from './about/SourcesSection';
import { UtciSection } from './about/UtciSection';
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
  const colorblindSafe = useMapStore((s) => s.colorblindSafe);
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
              The main colours show <strong>UTCI</strong>: how hot it feels to your body, from air
              temperature, humidity, wind and heat from the sun and surfaces. The map starts{' '}
              <strong>in the shade</strong>. Tap a spot to read both shade and sun, or switch the whole
              map to direct sun under Options.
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
            <p className="m-0">The colours follow the heat stress classes of UTCI:</p>
            <ul id="hc-about-levels" className="m-0 list-none space-y-2 p-0">
              {levelsOf('utci').map((level) => (
                <li key={level.id} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-1 inline-block h-3.5 w-3.5 shrink-0 rounded border border-black/30"
                    style={{ backgroundColor: heatLevelColors('utci', level, 'categorical', colorblindSafe)[0] }}
                  />
                  <span>
                    <strong>{level.label}</strong> ({formatLevelRange('utci', level, tempUnit)}): {level.guidance}
                  </span>
                </li>
              ))}
            </ul>
            <p className="m-0">
              The classes are the same all over the world. People in Metro Manila are used to heat, so a
              night of &ldquo;moderate heat stress&rdquo; can feel mild here, or even cool. That is
              why Tarsier also says whether an hour is <strong>cooler or warmer than usual</strong>{' '}
              for the date and time of day. It compares the forecast with what the weather stations at Manila
              airport and Science Garden measured from 2016 to 2025. It says this for the next six days only:
              beyond that the forecast is not good enough.
            </p>
          </Section>

          <Section id={TOC.best.id} title={TOC.best.title}>
            <p className="m-0">
              Type an activity in the search box, such as <strong>jogging</strong> or{' '}
              <strong>laundry</strong>. Filipino words like <em>takbo</em> and <em>sampay</em> work too.
              Tarsier lists the hours of the day from the one that feels coolest (lowest UTCI) to the one
              that feels hottest, for your pinned place or for the middle of the map.
            </p>
            <p className="m-0">
              Each activity has its own usual hours, for example 7 AM to 5 PM for drying laundry, so
              the answer is never the middle of the night. The hours are for the shade, or for direct
              sun if you switched the map. Rain is not checked.
            </p>
          </Section>

          <Section id={TOC.two.id} title={TOC.two.title}>
            <div className="grid grid-cols-2 gap-2">
              <div className="hc-subtle-box rounded-xl p-3">
                <div className="font-bold">UTCI</div>
                <ul className="m-0 mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  <li>Temperature, humidity, wind, and heat from sun and surfaces</li>
                  <li>Sun or shade</li>
                  <li>Its own heat stress classes</li>
                  <li>
                    <strong>The main map colours</strong>
                  </li>
                </ul>
              </div>
              <div className="hc-subtle-box rounded-xl p-3">
                <div className="font-bold">Heat index</div>
                <ul className="m-0 mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  <li>Temperature and humidity only</li>
                  <li>In the shade</li>
                  <li>PAGASA&rsquo;s five levels</li>
                  <li>
                    <strong>An extra measurement under Options</strong>
                  </li>
                </ul>
              </div>
            </div>
            <p className="m-0">
              Heat index leaves out wind, so on a breezy evening it can sound much hotter than it feels.
              PAGASA uses it in its warnings, so Tarsier keeps it. <strong>To see it on the map:</strong> tap{' '}
              <strong>Options</strong>, scroll to <strong>{COPY.options.sectionExpertMeasures}</strong> and choose{' '}
              <strong>Heat Index</strong>. To go back, choose <strong>Feels like (UTCI)</strong> in the same
              list.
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
                  <strong>estimate from buildings, trees and water</strong>, not a measurement.
                  &ldquo;In the shade&rdquo; means out of direct sun, but still outdoors.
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
              past forecasts with two Metro Manila weather stations, at Ninoy Aquino airport and Science
              Garden in Quezon City. UTCI was within this margin about 8 times out of 10.
            </p>
            <ul className="m-0 list-disc space-y-1 pl-5">
              <li>
                <strong>The next six days:</strong> the forecast tells you more than the season alone does,
                and less with each day. Check again closer to the day.
              </li>
              <li>
                <strong>From about the seventh day on:</strong> the forecast was no better than knowing what
                is usual for the season. Do not choose between two such days by a few degrees.
              </li>
              <li>
                <strong>Two stations only.</strong> Nothing measures the heat in Makati or most other
                cities for this map, so the numbers there are not checked.
              </li>
            </ul>
            <p className="m-0">
              Neighbourhood detail adds its own uncertainty, which has not been measured. Other
              measurements, such as heat index, have no margin here.
            </p>
            <p className="m-0 rounded-xl bg-amber-500/15 p-3 text-amber-950 dark:text-amber-100">
              <strong>Good to know:</strong> Tarsier is for planning your day, not for medical or
              safety decisions. A shaded sidewalk, a rooftop or an air-conditioned mall can feel very
              different from the map. If the weather service cannot be reached, Tarsier shows the last
              forecast it fetched, with the time, or shows no data. It never fills gaps with invented
              numbers. Tarsier is not a PAGASA product. Please follow official advisories from PAGASA and your local government.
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
