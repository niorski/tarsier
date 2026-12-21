import React, { useEffect } from 'react';
import {
  CloudSun,
  ExternalLink,
  Gauge,
  Globe2,
  Info,
  MapPin,
  ThermometerSun,
  Trees,
  X,
} from 'lucide-react';
import { useMapStore } from '../store/useMapStore';

const TarsierBadge: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    fill="none"
    className="h-9 w-9 shrink-0 rounded-xl shadow-md"
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="16" fill="#0F172A" />
    <path d="M12 24C9 15 15 10 23 15" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M52 24C55 15 49 10 41 15" stroke="#94A3B8" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M26 47L32 51L38 47" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" />
    <circle cx="22.5" cy="33" r="10.5" fill="#1E293B" stroke="#F59E0B" strokeWidth="2.2" />
    <circle cx="41.5" cy="33" r="10.5" fill="#1E293B" stroke="#F59E0B" strokeWidth="2.2" />
    <circle cx="22.5" cy="33" r="6" fill="#EA580C" />
    <circle cx="41.5" cy="33" r="6" fill="#EA580C" />
    <circle cx="22.5" cy="33" r="2.7" fill="#0F172A" />
    <circle cx="41.5" cy="33" r="2.7" fill="#0F172A" />
    <circle cx="20.6" cy="31" r="1.3" fill="#FFFBEB" />
    <circle cx="39.6" cy="31" r="1.3" fill="#FFFBEB" />
  </svg>
);

export const AboutModal: React.FC = () => {
  const isAboutOpen = useMapStore((s) => s.isAboutOpen);
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);

  useEffect(() => {
    if (!isAboutOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAboutOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isAboutOpen, setAboutOpen]);

  if (!isAboutOpen) return null;

  return (
    <div
      id="hc-about-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hc-about-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) setAboutOpen(false);
      }}
    >
      <div className="hc-panel-elevated hc-scrollbar relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-black/10 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-3">
            <TarsierBadge />
            <div>
              <h2 id="hc-about-title" className="font-display m-0 text-lg font-bold tracking-tight">
                About Tarsier
              </h2>
              <p className="text-xs opacity-70">
                A simple guide to how this heat & comfort map works and where the data comes from
              </p>
            </div>
          </div>

          <button
            id="hc-close-about-btn"
            type="button"
            onClick={() => setAboutOpen(false)}
            className="rounded-xl p-1.5 opacity-70 transition hover:bg-black/8 hover:opacity-100 dark:hover:bg-white/10"
            aria-label="Close About page"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="hc-scrollbar flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm leading-relaxed">
          {/* Plain-language mission */}
          <section className="space-y-2">
            <h3 className="font-display text-sm font-bold tracking-wide uppercase text-orange-700 dark:text-orange-300">
              Why Tarsier exists
            </h3>
            <p className="opacity-90">
              A regular weather app tells you the air temperature — say, 30 °C — but standing in
              direct midday sun with no breeze feels completely different from walking under shade
              by the water.
            </p>
            <p className="opacity-85">
              <strong>Tarsier</strong> combines real weather forecasts, sunlight, wind, humidity,
              and city layouts to map how hot or cold it actually feels outdoors. You can use it to
              pick the best time to step outside, spot cooler parks and coastal breezes, or compare
              cities when planning where to move.
            </p>
          </section>

          {/* How it works — 3 everyday cards */}
          <section className="space-y-2.5">
            <h3 className="font-display text-sm font-bold tracking-wide uppercase text-orange-700 dark:text-orange-300">
              How it works
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="hc-subtle-box rounded-xl p-3.5">
                <CloudSun className="mb-2 h-5 w-5 text-sky-600 dark:text-sky-400" />
                <div className="text-xs font-bold">1. Official Live Weather</div>
                <p className="mt-1 text-xs opacity-80">
                  We pull hourly air temperature, humidity, wind, clouds, and sunshine from trusted
                  global weather models every time you explore a new region.
                </p>
              </div>
              <div className="hc-subtle-box rounded-xl p-3.5">
                <ThermometerSun className="mb-2 h-5 w-5 text-orange-600 dark:text-orange-400" />
                <div className="text-xs font-bold">2. Real Feels-Like Heat</div>
                <p className="mt-1 text-xs opacity-80">
                  Our default map uses <strong>UTCI</strong> — an international comfort scale that
                  blends temperature, sun, wind, and sweat-cooling humidity into one number.
                </p>
              </div>
              <div className="hc-subtle-box rounded-xl p-3.5">
                <Trees className="mb-2 h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <div className="text-xs font-bold">3. Cities vs. Nature</div>
                <p className="mt-1 text-xs opacity-80">
                  Concrete and tall buildings trap extra warmth at night (the Urban Heat Island
                  effect), while parks, trees, rivers, and higher ground help cool neighborhoods.
                </p>
              </div>
            </div>
          </section>

          {/* Understanding "% likely off" */}
          <section className="hc-subtle-box space-y-2 rounded-xl p-4">
            <div className="flex items-center gap-2 text-xs font-bold">
              <Gauge className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span>What does &ldquo;% likely off&rdquo; mean?</span>
            </div>
            <p className="text-xs opacity-85">
              No forecast is 100% certain, and the further ahead we look, the harder weather is to
              pin down. The <strong>% likely off</strong> badge shows the estimated chance that the
              real feels-like temperature turns out to be more than <strong>2 °C (about 3.6 °F)</strong>{' '}
              higher or lower than what is shown on screen. It is a <strong>rough estimate</strong>{' '}
              built from forecast spread and lead time; it has not been checked against weather-station
              observations, so treat it as a guide, not a precise probability.
            </p>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[11px]">
              <div className="rounded-lg bg-emerald-500/12 px-2 py-1.5">
                <div className="font-bold text-emerald-800 dark:text-emerald-300">Next 48 Hours</div>
                <div className="opacity-75">Most reliable for daily plans</div>
              </div>
              <div className="rounded-lg bg-amber-500/14 px-2 py-1.5">
                <div className="font-bold text-amber-800 dark:text-amber-300">7–14 Days</div>
                <div className="opacity-75">Checked with 51 weather runs</div>
              </div>
              <div className="rounded-lg bg-rose-500/14 px-2 py-1.5">
                <div className="font-bold text-rose-800 dark:text-rose-300">2035 &amp; 2050</div>
                <div className="opacity-75">Long-term climate trends only</div>
              </div>
            </div>
          </section>

          {/* Consistent grid note */}
          <section className="flex items-start gap-2.5 rounded-xl bg-sky-500/10 p-3.5 text-xs">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
            <p className="opacity-90">
              <strong>Why do colors stay steady when you resize the window?</strong> Tarsier snaps
              every forecast to a fixed world grid instead of stretching data to fit your browser
              window — and blends a continuous global layer underneath so you can zoom smoothly from
              one city out to the whole planet without sudden color jumps or cut-off boxes.
            </p>
          </section>

          {/* Sources & Citations */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Globe2 className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              <h3 className="font-display text-sm font-bold tracking-wide uppercase text-orange-700 dark:text-orange-300">
                Where our data comes from
              </h3>
            </div>
            <ul className="space-y-2 text-xs">
              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Live Hourly Weather &amp; Elevation</span>
                  <a
                    href="https://open-meteo.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-orange-700 hover:underline dark:text-orange-300"
                  >
                    Open-Meteo (CC BY 4.0) <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-0.5 opacity-80">
                  Forecasts come from the <strong>ECMWF IFS</strong> global model (~9 km grid), requested
                  explicitly so the source shown is the model actually used. On coasts, Open-Meteo picks
                  a nearby <strong>land</strong> grid cell at similar elevation (using{' '}
                  <strong>Copernicus 90 m DEM</strong> data), so bays and open sea don&rsquo;t dampen
                  afternoon heat on land.
                </p>
              </li>

              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Forecast Uncertainty (51-Member Ensemble)</span>
                  <a
                    href="https://open-meteo.com/en/docs/ensemble-api"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-orange-700 hover:underline dark:text-orange-300"
                  >
                    ECMWF ENS via Open-Meteo <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-0.5 opacity-80">
                  Compares 51 slightly different runs of the same ECMWF model as the main forecast to
                  measure how much they agree over the next 2 weeks.
                </p>
              </li>

              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>2035 &amp; 2050 Climate Outlooks</span>
                  <a
                    href="https://open-meteo.com/en/docs/climate-api"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-orange-700 hover:underline dark:text-orange-300"
                  >
                    CMIP6 HighResMIP / IPCC AR6 <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-0.5 opacity-80">
                  Uses multi-model future projections from <strong>EC-Earth3P-HR</strong> and{' '}
                  <strong>MRI-AGCM3-2-S</strong> compared against a 2018–2022 baseline, scaled for{' '}
                  <strong>SSP2-4.5</strong> (moderate emissions) and <strong>SSP5-8.5</strong> (high
                  emissions) following IPCC AR6 WG1.
                </p>
              </li>

              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Maps, Parks, Water, Buildings &amp; Terrain</span>
                  <a
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-orange-700 hover:underline dark:text-orange-300"
                  >
                    OpenStreetMap Contributors <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="mt-0.5 opacity-80">
                  Street maps, parks, woods, lakes, rivers, and 3D building shapes are served via{' '}
                  <strong>OpenFreeMap</strong>, <strong>CARTO</strong>, and <strong>Esri</strong>.
                  Optional 3D mountain terrain uses <strong>AWS Open Data (Terrarium DEM)</strong>.
                </p>
              </li>

              <li className="hc-subtle-box rounded-lg p-3">
                <div className="font-bold">Comfort &amp; Urban Heat Science References</div>
                <p className="mt-0.5 opacity-80">
                  UTCI feels-like index (Bröde et al., 2012, <em>Int. J. Biometeorol.</em>) • Solar
                  Mean Radiant Temperature (Thorsson et al.; Di Napoli et al., ERA5-HEAT) • Wet-Bulb
                  (Stull, 2011) • Urban Heat Island &amp; Local Climate Zones (Oke, 1982; Stewart &amp;
                  Oke, 2012).
                </p>
              </li>
            </ul>
          </section>

          {/* Honest limits */}
          <section className="flex items-start gap-2 rounded-xl bg-amber-500/12 p-3 text-xs text-amber-900 dark:text-amber-200">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>Good to know:</strong> Weather forecast grids measure areas roughly 9 km
              across, so an individual shaded sidewalk, rooftop, or air-conditioned plaza can feel
              different from the map average. Outdoor WBGT is a helpful planning estimate rather than
              an official workplace safety sensor. If the weather server can&rsquo;t be reached, Tarsier
              shows the last forecast it fetched, with the time it was fetched, or shows no data. It
              never fills gaps with invented values.
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-black/10 px-5 py-3 text-xs dark:border-white/10">
          <span className="opacity-65">Tarsier — Human Thermal Atlas</span>
          <button
            type="button"
            onClick={() => setAboutOpen(false)}
            className="rounded-xl bg-slate-900 px-4 py-1.5 font-semibold text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
          >
            Back to Map
          </button>
        </div>
      </div>
    </div>
  );
};
