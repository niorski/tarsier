# Bootstrap Prompt (Paste into a New Agent Session in Your New Repo)

Copy and paste the prompt below after creating your new empty repository folder and copying this starter pack (`README.md`, `AGENTS.md`, and `docs/`) into it:

---

```text
We are starting a brand-new web mapping application: an interactive thermal comfort map showing UTCI and complementary temperature layers on a smooth geographic heatmap with a dynamic legend.

Read AGENTS.md and all documents in docs/ (01 through 06) thoroughly before writing any code.

Your first goal is to execute Milestone 0 (Repo Scaffold & Keyless Basemap) and Milestone 1 (Pure Thermal Math Kernel + Golden Validation Tests) from docs/06-roadmap.md:

1. Scaffold the Vite + React + TypeScript (strict) + Tailwind v4 + Zustand + MapLibre GL JS + Vitest project following docs/05-setup-and-bootstrap.md.
2. Create the clean folder structure from docs/02-architecture.md, including src/map/BasemapAdapter.ts and src/map/MapLibreAdapter.ts using keyless OpenFreeMap vector tiles with light/dark theme switching and TopBar controls (My Location, Map Style, °C/°F toggle).
3. Build the pure TypeScript thermal calculation kernel in src/thermal/ (psychrometrics.ts, solar.ts, mrt.ts, utci.ts with the full official Bröde et al. 2012 210-term polynomial + validity clamping & 10 UTCI stress categories, indices.ts, and colormaps.ts) strictly following docs/03-thermal-science-and-legend.md.
4. Write comprehensive Vitest unit tests in tests/thermal/ validating UTCI, Solar MRT, Heat Index, Wet-Bulb, Outdoor WBGT, and Dew Point against published reference vectors (including clamping and edge cases).
5. Run npm run typecheck, npm run test, and npm run build, and verify every check passes before reporting back.

Do not start Milestone 2 (live Open-Meteo fetching) until Milestones 0 and 1 pass all tests cleanly.
```
