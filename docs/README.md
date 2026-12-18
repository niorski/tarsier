# Thermal Maps — New Project Starter Kit

A clean, self-contained documentation and engineering blueprint for building a **standalone web mapping application** that visualizes **UTCI** and multiple human/meteorological temperature layers as smooth geographic heatmaps with an interactive legend.

- **Platform:** React + TypeScript + Vite (desktop & mobile web / PWA)
- **Basemap:** MapLibre GL JS + OpenFreeMap / OpenStreetMap (free, zero API keys or billing required to start) with a clean adapter boundary so **Google Maps Platform** or **Apple MapKit JS** can be swapped in later.
- **Rollout Strategy:**
  - **Phase 1 (v1 MVP):** Global city & regional live/forecast thermal heatmaps (UTCI, Solar MRT, Dry-Bulb Air Temp, Heat Index, Apparent Temp, Wet-Bulb, Outdoor WBGT, Dew Point) powered by Open-Meteo + client-side Web Worker thermal solver + GPU scalar field overlay.
  - **Phase 2 (v2):** Street-level microclimate UTCI with 3D buildings (OSM / Overture), real-time solar shadow raycasting, Sky View Factor (SVF), and optional commercial basemap / backend tile adapters.

---

## How to Use This Starter Kit

1. **Copy this folder** (`tarsier-maps-starter/`) into your new empty repository root (or create a fresh folder and move these files into it).
2. **Keep `AGENTS.md` at the root** of the new repo so any AI coding assistant automatically follows the architecture, unit conventions, and rendering guardrails.
3. **Follow [docs/05-setup-and-bootstrap.md](./docs/05-setup-and-bootstrap.md)** to initialize Vite, React, TypeScript, MapLibre GL JS, and Vitest cleanly.
4. **Build milestone by milestone** using [docs/06-roadmap.md](./docs/06-roadmap.md) — or paste [BOOTSTRAP_PROMPT.md](./BOOTSTRAP_PROMPT.md) into a fresh agent session inside the new repo to scaffold Milestones 0 & 1 automatically.

---

## Document Map

| File | Purpose |
| :--- | :--- |
| [docs/01-product-brief.md](./docs/01-product-brief.md) | Product vision, target users, v1/v2 feature scope, UX layout, and acceptance criteria |
| [docs/02-architecture.md](./docs/02-architecture.md) | Tech stack, repository layout, Basemap Adapter pattern (MapLibre → Google/Apple), state & Web Worker architecture |
| [docs/03-thermal-science-and-legend.md](./docs/03-thermal-science-and-legend.md) | Exact temperature/UTCI definitions, Bröde (2012) validity bounds, 10 stress categories, color palettes, legend UX, and validation benchmarks |
| [docs/04-data-and-rendering-spec.md](./docs/04-data-and-rendering-spec.md) | Open-Meteo batch grid queries, call-weight budget math, caching, and GPU scalar field rendering (why not point-density heatmaps) |
| [docs/05-setup-and-bootstrap.md](./docs/05-setup-and-bootstrap.md) | Step-by-step local setup commands, config files, `.env.example`, and future Google Maps / Apple MapKit JS onboarding |
| [docs/06-roadmap.md](./docs/06-roadmap.md) | Phased milestones (M0–M4 for v1, plus Phase 2 street-level 3D shadows) with concrete Definitions of Done |
| [AGENTS.md](./AGENTS.md) | Root engineering rules & non-negotiable scientific/rendering guardrails for the new repo |
| [BOOTSTRAP_PROMPT.md](./BOOTSTRAP_PROMPT.md) | Copy-paste prompt to kick off Milestone 0 & 1 cleanly in a brand-new repository |
