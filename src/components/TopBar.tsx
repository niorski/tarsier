import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Check,
  Compass,
  GitCompare,
  Info,
  Layers,
  LocateFixed,
  Mountain,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { FEATURED_CITIES, searchLocations, type GeocodeMatch } from '../data/geocoder';
import { MAP_THEME_OPTIONS } from '../map/styles';
import { useMapStore } from '../store/useMapStore';

interface TopBarProps {
  onCaptureSnapshot: () => void;
  onSelectLocation?: (match: GeocodeMatch) => void;
}

const TarsierLogo: React.FC = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 64 64"
    fill="none"
    className="h-7 w-7 shrink-0 rounded-lg"
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="16" fill="#0F172A" />
    <path
      d="M12 24C9 15 15 10 23 15"
      stroke="#94A3B8"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M52 24C55 15 49 10 41 15"
      stroke="#94A3B8"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M17 20C22 14 42 14 47 20" stroke="#334155" strokeWidth="1.8" strokeLinecap="round" />
    <path
      d="M26 47L32 51L38 47"
      stroke="#F59E0B"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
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

export const TopBar: React.FC<TopBarProps> = ({ onCaptureSnapshot, onSelectLocation }) => {
  const theme = useMapStore((s) => s.theme);
  const setTheme = useMapStore((s) => s.setTheme);
  const is3D = useMapStore((s) => s.is3D);
  const set3D = useMapStore((s) => s.set3D);
  const terrainEnabled = useMapStore((s) => s.terrainEnabled);
  const setTerrainEnabled = useMapStore((s) => s.setTerrainEnabled);
  const tempUnit = useMapStore((s) => s.tempUnit);
  const setTempUnit = useMapStore((s) => s.setTempUnit);
  const requestFlyTo = useMapStore((s) => s.requestFlyTo);
  const compareCount = useMapStore((s) => s.compareLocations.length);
  const isCompareOpen = useMapStore((s) => s.isCompareOpen);
  const setCompareOpen = useMapStore((s) => s.setCompareOpen);
  const setAboutOpen = useMapStore((s) => s.setAboutOpen);
  const showToast = useMapStore((s) => s.showToast);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeMatch[]>([...FEATURED_CITIES]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isStyleOpen, setIsStyleOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const styleBoxRef = useRef<HTMLDivElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
      if (styleBoxRef.current && !styleBoxRef.current.contains(e.target as Node)) {
        setIsStyleOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([...FEATURED_CITIES]);
      return;
    }

    const timer = setTimeout(() => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      searchLocations(trimmed, ctrl.signal)
        .then((matches) => {
          if (!ctrl.signal.aborted) setResults(matches);
        })
        .catch(() => undefined);
    }, 320);

    return () => clearTimeout(timer);
  }, [query]);

  const handleSelectMatch = (m: GeocodeMatch) => {
    requestFlyTo([m.lng, m.lat], m.zoomHint);
    onSelectLocation?.(m);
    setQuery(m.name);
    setIsSearchOpen(false);
  };

  const handleMyLocation = () => {
    if (!navigator.geolocation) {
      showToast('warning', 'Geolocation unavailable in this browser');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lngLat: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        requestFlyTo(lngLat, 13);
        onSelectLocation?.({
          id: 'my-loc',
          name: 'My Location',
          subtitle: 'Device GPS',
          lat: lngLat[1],
          lng: lngLat[0],
          zoomHint: 13,
          source: 'coordinates',
        });
      },
      () => {
        showToast('warning', 'Location permission denied — use search or presets');
      },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  };

  const handleShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      showToast('info', 'Shareable thermal map link copied to clipboard');
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      showToast('info', 'Link updated in your browser address bar');
    }
  };

  return (
    <header className="pointer-events-none fixed top-2.5 right-2.5 left-2.5 z-30 flex flex-col gap-1.5 md:flex-row md:items-center md:justify-between md:gap-2">
      {/* Brand + Search Cluster */}
      <div className="pointer-events-auto flex w-full min-w-0 items-center gap-2 md:w-auto md:flex-initial">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            requestFlyTo([120.9842, 14.5995], 11);
          }}
          className="hc-panel flex h-10 shrink-0 items-center gap-2.5 rounded-xl px-2.5 transition hover:opacity-95 md:h-11 md:px-3"
          title="Tarsier — Human Thermal Atlas"
        >
          <TarsierLogo />
          <div className="hidden leading-tight sm:block">
            <h1 className="font-display m-0 text-sm font-bold tracking-tight">TARSIER</h1>
            <p className="text-[10px] font-medium tracking-wide uppercase opacity-65">
              Human Thermal Atlas
            </p>
          </div>
        </a>

        {/* Search Input & Autocomplete */}
        <div ref={searchBoxRef} className="relative min-w-0 flex-1 md:w-64 lg:w-80">
          <div className="hc-panel flex h-10 items-center gap-2 rounded-xl px-3 md:h-11">
            <Search className="h-4 w-4 shrink-0 opacity-55" />
            <input
              id="hc-search-input"
              type="text"
              value={query}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setIsSearchOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && results[0]) {
                  handleSelectMatch(results[0]);
                }
              }}
              placeholder="Search city or lat, lng..."
              className="w-full min-w-0 bg-transparent text-xs font-medium outline-none placeholder:opacity-55 md:text-sm"
              aria-label="Search city or coordinates"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([...FEATURED_CITIES]);
                }}
                className="rounded-md p-1 opacity-60 hover:opacity-100"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {isSearchOpen && (
            <div className="hc-panel-elevated hc-scrollbar absolute top-11 left-0 z-50 max-h-72 w-full overflow-y-auto rounded-xl p-1.5 md:top-12">
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider uppercase opacity-55">
                {query.trim() ? 'Matching Places' : 'Featured Thermal Cities'}
              </div>
              {results.length === 0 ? (
                <div className="px-3 py-2.5 text-xs opacity-65">No matching places found.</div>
              ) : (
                results.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectMatch(m)}
                    className="flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{m.name}</div>
                      <div className="truncate text-[11px] opacity-65">{m.subtitle}</div>
                    </div>
                    <span className="font-mono-num shrink-0 text-[10px] opacity-55">
                      {m.lat.toFixed(2)}°, {m.lng.toFixed(2)}°
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Toolbar Controls */}
      <div className="pointer-events-auto flex items-center justify-end gap-1.5">
        <button
          id="hc-my-location-btn"
          type="button"
          onClick={handleMyLocation}
          className="hc-panel flex h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition hover:opacity-90"
          title="Jump to My Location"
          aria-label="My Location"
        >
          <LocateFixed className="h-4 w-4 text-orange-600 dark:text-orange-400" />
          <span className="hidden lg:inline">My Loc</span>
        </button>

        {/* 3D Pitch + Buildings Toggle */}
        <button
          id="hc-3d-btn"
          type="button"
          onClick={() => set3D(!is3D)}
          aria-pressed={is3D}
          className={`hc-panel flex h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition ${
            is3D
              ? 'ring-2 ring-orange-600/80 dark:ring-orange-400/80'
              : 'hover:opacity-90'
          }`}
          title="Toggle 3D Buildings, Solar Shadows & Camera Tilt"
        >
          <Box className={`h-4 w-4 ${is3D ? 'text-orange-600 dark:text-orange-400' : 'opacity-75'}`} />
          <span>3D</span>
        </button>

        {/* 3D Terrain Toggle */}
        <button
          id="hc-terrain-btn"
          type="button"
          onClick={() => {
            const next = !terrainEnabled;
            setTerrainEnabled(next);
            if (next && !is3D) set3D(true);
          }}
          aria-pressed={terrainEnabled}
          className={`hc-panel hidden h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition sm:flex ${
            terrainEnabled
              ? 'ring-2 ring-orange-600/80 dark:ring-orange-400/80'
              : 'hover:opacity-90'
          }`}
          title="Toggle 3D Elevation Terrain (AWS Terrarium DEM)"
        >
          <Mountain
            className={`h-4 w-4 ${terrainEnabled ? 'text-orange-600 dark:text-orange-400' : 'opacity-75'}`}
          />
          <span className="hidden xl:inline">Terrain</span>
        </button>

        {/* Map Style Switcher */}
        <div ref={styleBoxRef} className="relative">
          <button
            id="hc-style-btn"
            type="button"
            onClick={() => setIsStyleOpen((o) => !o)}
            className="hc-panel flex h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition hover:opacity-90"
            title="Switch Basemap Style"
          >
            <Layers className="h-4 w-4 opacity-75" />
            <span className="hidden md:inline capitalize">{theme}</span>
          </button>

          {isStyleOpen && (
            <div className="hc-panel-elevated absolute top-12 right-0 z-50 w-56 rounded-xl p-1.5">
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider uppercase opacity-55">
                Basemap Theme
              </div>
              {MAP_THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setTheme(opt.id);
                    setIsStyleOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition ${
                    theme === opt.id
                      ? 'bg-orange-600/12 font-semibold text-orange-700 dark:text-orange-300'
                      : 'hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <div>
                    <div className="text-xs">{opt.label}</div>
                    <div className="text-[10px] opacity-65">{opt.description}</div>
                  </div>
                  {theme === opt.id && <Check className="h-3.5 w-3.5" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* °C / °F Toggle */}
        <div className="hc-panel flex h-11 items-center rounded-xl p-1 text-xs font-semibold">
          <button
            id="hc-unit-c"
            type="button"
            onClick={() => setTempUnit('C')}
            className={`rounded-lg px-2 py-1 transition ${
              tempUnit === 'C'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'opacity-65 hover:opacity-100'
            }`}
          >
            °C
          </button>
          <button
            id="hc-unit-f"
            type="button"
            onClick={() => setTempUnit('F')}
            className={`rounded-lg px-2 py-1 transition ${
              tempUnit === 'F'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'opacity-65 hover:opacity-100'
            }`}
          >
            °F
          </button>
        </div>

        {/* Relocation Compare Drawer Button */}
        <button
          id="hc-compare-btn"
          type="button"
          onClick={() => setCompareOpen(!isCompareOpen)}
          className={`hc-panel relative flex h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition ${
            isCompareOpen ? 'ring-2 ring-sky-600/75' : 'hover:opacity-90'
          }`}
          title="Compare Saved Locations for Relocation"
        >
          <GitCompare className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <span className="hidden lg:inline">Compare</span>
          {compareCount > 0 && (
            <span className="font-mono-num flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-600 px-1 text-[10px] font-bold text-white">
              {compareCount}
            </span>
          )}
        </button>

        {/* About / Sources Button */}
        <button
          id="hc-about-btn"
          type="button"
          onClick={() => setAboutOpen(true)}
          className="hc-panel flex h-11 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition hover:opacity-90"
          title="About Tarsier & Data Sources"
          aria-label="About Tarsier"
        >
          <Info className="h-4 w-4 text-orange-600 dark:text-orange-400" />
          <span className="hidden xl:inline">About</span>
        </button>

        {/* Share + PNG Snapshot */}
        <button
          id="hc-share-btn"
          type="button"
          onClick={handleShareLink}
          className="hc-panel hidden h-11 items-center justify-center rounded-xl px-2.5 transition hover:opacity-90 sm:flex"
          title="Copy Shareable Map URL"
          aria-label="Share URL"
        >
          {copiedLink ? (
            <Check className="h-4 w-4 text-emerald-600" />
          ) : (
            <Share2 className="h-4 w-4 opacity-75" />
          )}
        </button>

        <button
          id="hc-export-btn"
          type="button"
          onClick={onCaptureSnapshot}
          className="hc-panel hidden h-11 items-center justify-center rounded-xl px-2.5 transition hover:opacity-90 md:flex"
          title="Export PNG Map Snapshot"
          aria-label="Export PNG Snapshot"
        >
          <Camera className="h-4 w-4 opacity-75" />
        </button>

        <button
          type="button"
          onClick={() => requestFlyTo([120.9842, 14.5995], 11)}
          className="sr-only"
          aria-label="Reset view"
        >
          <Compass className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
};
