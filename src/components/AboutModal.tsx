import React, { useEffect } from 'react';
import {
  ExternalLink,
  Flame,
  Gauge,
  Globe2,
  Info,
  MapPin,
  ThermometerSun,
  X,
} from 'lucide-react';
import { useMapStore } from '../store/useMapStore';
import { HEAT_INDEX_LEVELS } from '../thermal/constants';
import { formatHeatLevelRange } from '../utils/format';

const H3 = 'font-display text-sm font-bold tracking-wide uppercase text-orange-800 dark:text-orange-300';
const LINK =
  'inline-flex items-center gap-1 text-orange-800 underline-offset-2 hover:underline dark:text-orange-300';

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
  const tempUnit = useMapStore((s) => s.tempUnit);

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
                How to read the map, and where the data comes from
              </p>
            </div>
          </div>

          <button
            id="hc-close-about-btn"
            type="button"
            onClick={() => setAboutOpen(false)}
            className="flex h-11 w-11 items-center justify-center rounded-xl transition hover:bg-black/8 dark:hover:bg-white/10"
            aria-label="Close About page"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="hc-scrollbar flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm leading-relaxed">
          <section className="space-y-2" aria-labelledby="about-reading">
            <h3 id="about-reading" className={H3}>
              What the map shows
            </h3>
            <p className="m-0">
              Tarsier is a heat map of Metro Manila. Colours show <strong>where it is hotter and
              where it is cooler</strong>, hour by hour. Tap any spot to see how hot it feels there,
              what to do about it, and why that spot is hotter or cooler than its neighbours.
            </p>
            <p className="m-0">The colours follow five heat levels:</p>
            <ul className="m-0 list-none space-y-1.5 p-0">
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
            <p className="m-0 text-xs opacity-90">
              These ranges follow the heat index levels published by PAGASA. Tarsier is not a PAGASA
              product. For warnings and advice, please follow official PAGASA and local government
              advisories.
            </p>
          </section>

          <section className="space-y-2" aria-labelledby="about-layers">
            <h3 id="about-layers" className={H3}>
              Two layers
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="hc-subtle-box rounded-xl p-3.5">
                <ThermometerSun className="mb-2 h-5 w-5 text-orange-700 dark:text-orange-400" aria-hidden="true" />
                <div className="font-bold">Feels like</div>
                <p className="m-0 mt-1 text-xs opacity-90">
                  How hot it feels to a person, counting heat and humidity. It changes through the
                  day and the week, so use the time slider. Weather comes from a forecast model with
                  points roughly 9 km apart, so the map is not a thermometer on your street. In Metro
                  Manila, Tarsier adds neighbourhood detail: places with many buildings and little
                  greenery are estimated to be hotter, and places with trees or water cooler. That
                  detail is an <strong>estimate from buildings, trees and water</strong>, not a
                  measurement. It also assumes open sky.
                </p>
              </div>
              <div className="hc-subtle-box rounded-xl p-3.5">
                <Flame className="mb-2 h-5 w-5 text-rose-700 dark:text-rose-400" aria-hidden="true" />
                <div className="font-bold">Ground heat</div>
                <p className="m-0 mt-1 text-xs opacity-90">
                  How hot the <strong>ground and roofs</strong> get, measured by a satellite on typical
                  dry-season mornings. It shows which areas hold heat, such as large paved or built-up
                  places. It is <strong>not what you feel</strong> and it does not change by the hour,
                  so the time slider is hidden. It can be missing where clouds blocked the view.
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="about-sources">
            <div className="flex items-center gap-2">
              <Globe2 className="h-4 w-4 text-orange-700 dark:text-orange-400" aria-hidden="true" />
              <h3 id="about-sources" className={`${H3} m-0`}>
                Where the data comes from
              </h3>
            </div>
            <ul className="m-0 list-none space-y-2 p-0 text-xs">
              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Weather forecast</span>
                  <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className={LINK}>
                    Open-Meteo (CC BY 4.0) <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="m-0 mt-0.5 opacity-90">
                  Hourly temperature, humidity, wind, cloud and sunshine from the{' '}
                  <strong>ECMWF</strong> global weather model, served by Open-Meteo. How sure the
                  forecast is comes from ECMWF&rsquo;s 51-run ensemble.
                </p>
              </li>
              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Maps, buildings, water and roads</span>
                  <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className={LINK}>
                    OpenStreetMap via OpenFreeMap <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="m-0 mt-0.5 opacity-90">
                  Street map and building shapes from OpenStreetMap contributors, served by
                  OpenFreeMap. Backup map tiles come from CARTO and Esri. Our land grid is partly built
                  from this data, so it is shared under the same Open Database License (ODbL).
                </p>
              </li>
              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Trees, grass, pavement and water</span>
                  <a href="https://esa-worldcover.org/" target="_blank" rel="noreferrer" className={LINK}>
                    ESA WorldCover 2021 (CC BY 4.0) <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="m-0 mt-0.5 opacity-90">
                  A land cover map from the European Space Agency, used together with OpenStreetMap
                  buildings to estimate neighbourhood differences. © ESA WorldCover project 2021 /
                  Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
                  consortium.
                </p>
              </li>
              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>Ground heat</span>
                  <a href="https://www.usgs.gov/landsat-missions/landsat-8" target="_blank" rel="noreferrer" className={LINK}>
                    Landsat 8, USGS and NASA <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="m-0 mt-0.5 opacity-90">
                  Shows which ground and roofs run hotter than others, never degrees. It is the middle
                  value of 11 clear dry-season mornings seen by Landsat 8 from 2013 to 2021. Data
                  courtesy of the U.S. Geological Survey.
                </p>
              </li>
              <li className="hc-subtle-box rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  <span>City boundaries</span>
                  <a href="https://data.humdata.org/dataset/cod-ab-phl" target="_blank" rel="noreferrer" className={LINK}>
                    NAMRIA and PSA, through OCHA <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="m-0 mt-0.5 opacity-90">
                  Outlines of the 17 cities and municipalities of Metro Manila, used for place names,
                  prepared by faeldon/philippines-json-maps from OCHA&rsquo;s common boundaries.
                </p>
              </li>
            </ul>
          </section>

          <section className="hc-subtle-box space-y-2 rounded-xl p-4" aria-labelledby="about-off">
            <div className="flex items-center gap-2 font-bold">
              <Gauge className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              <h3 id="about-off" className="m-0 text-sm font-bold">
                What does &ldquo;% likely off&rdquo; mean?
              </h3>
            </div>
            <p className="m-0 text-xs opacity-90">
              No forecast is certain, and the further ahead we look, the harder it is. The{' '}
              <strong>% likely off</strong> figure (under Options) is a rough estimate of the chance
              that the real value differs from the map by more than <strong>2 °C (about 3.6 °F)</strong>.
              It has not been checked against weather stations, so treat it as a guide.
            </p>
          </section>

          <section className="flex items-start gap-2 rounded-xl bg-amber-500/15 p-3 text-xs text-amber-950 dark:text-amber-100">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <strong>Good to know:</strong> Tarsier is for planning your day, not for medical or
              safety decisions. A shaded sidewalk, a rooftop or an air-conditioned mall can feel very
              different from the map. If the weather service cannot be reached, Tarsier shows the last
              forecast it fetched, with the time, or shows no data. It never fills gaps with invented
              numbers. Heat levels follow PAGASA&rsquo;s published ranges, but Tarsier is not a PAGASA
              product. Please follow official advisories from PAGASA and your local government.
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="about-experts">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              <h3 id="about-experts" className={`${H3} m-0`}>
                For experts
              </h3>
            </div>
            <p className="m-0 text-xs opacity-90">
              Under Options you can switch the map to other measurements. They include the UTCI
              feels-like index (Br&ouml;de et al., 2012), solar mean radiant temperature, wet-bulb
              temperature (Stull, 2011), outdoor WBGT (a modelled screening estimate, not an
              occupational safety instrument) and an urban heat island adjustment (Oke, 1982; Stewart
              &amp; Oke, 2012). Forecast values are snapped to a fixed grid so colours stay steady when
              you resize the window.
            </p>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-black/10 px-5 py-3 text-xs dark:border-white/10">
          <span className="opacity-65">Tarsier — Metro Manila heat map</span>
          <button
            type="button"
            onClick={() => setAboutOpen(false)}
            className="min-h-11 rounded-xl bg-slate-900 px-4 font-semibold text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
          >
            Back to Map
          </button>
        </div>
      </div>
    </div>
  );
};
