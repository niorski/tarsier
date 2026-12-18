# 05 — Local Setup & Project Bootstrap Guide

Follow these steps in a **new, empty directory** to spin up a clean React + TypeScript + MapLibre GL JS project with zero API keys required.

---

## 1. Prerequisites
- **Node.js 20 LTS or 22 LTS** (`node -v` and `npm -v`)
- **Git** (`git --version`)
- *(Optional, for physics golden-test generation only)* **Python 3** with `pythermalcomfort` or `ladybug-comfort`

---

## 2. Create the Repository & Copy Starter Docs

```bash
# 1. Create the new Vite + React + TypeScript project
npm create vite@latest thermal-maps -- --template react-ts
cd thermal-maps

# 2. Initialize Git
git init

# 3. Copy the starter docs/ folder, AGENTS.md, and BOOTSTRAP_PROMPT.md into thermal-maps/
```

---

## 3. Install Dependencies

### Core Runtime Packages
```bash
npm install maplibre-gl zustand lucide-react tailwindcss @tailwindcss/vite
```

*(Optional — only needed if using deck.gl `BitmapLayer` / Phase 2 3D layers instead of a standalone MapLibre WebGL2 custom layer):*
```bash
npm install @deck.gl/core @deck.gl/layers @deck.gl/maplibre
```

### Testing & Code Quality Dev Dependencies
```bash
npm install -D vitest @vitest/ui @testing-library/react @testing-library/jest-dom jsdom @playwright/test
```

---

## 4. Core Configuration Files

### `vite.config.ts`
```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  worker: {
    format: 'es',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['tests/thermal/**/*.test.ts', 'src/**/*.test.ts'],
  },
});
```

### `src/index.css`
```css
@import "tailwindcss";
@import "maplibre-gl/dist/maplibre-gl.css";

html,
body,
#root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
```

### `tsconfig.app.json` Strictness Checklist
Ensure these compiler flags are enabled so physical units and nullable grid reads stay safe:
- `"strict": true`
- `"noUncheckedIndexedAccess": true`
- `"noUnusedLocals": true`
- `"noUnusedParameters": true`

### `package.json` Scripts
```json
{
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "playwright test",
    "typecheck": "tsc --noEmit"
  }
}
```

---

## 5. Environment Variables (`.env.example`)

Copy `.env.example` to `.env.local` if you want to override defaults. **No keys are needed for v1!**

```dotenv
# Primary basemap adapter: maplibre (default, free) | google | apple
VITE_BASEMAP_PROVIDER=maplibre

# Weather API endpoint (switch to commercial Open-Meteo or your proxy for production)
VITE_WEATHER_API_BASE=https://api.open-meteo.com/v1/forecast

# Default map startup viewport (e.g., Manila — change to your preferred city)
VITE_DEFAULT_LAT=14.5995
VITE_DEFAULT_LNG=120.9842
VITE_DEFAULT_ZOOM=10

# --- Optional Commercial Basemaps (Leave blank for v1 MapLibre) ---
# VITE_GOOGLE_MAPS_API_KEY=
# VITE_GOOGLE_MAPS_MAP_ID=
# VITE_APPLE_MAPKIT_TOKEN=
```

Add `.env.local` to `.gitignore` immediately so future API keys are never committed.

---

## 6. First-Run Verification Checklist

Run these three commands right after Milestone 0 setup:

```bash
npm run typecheck   # Must exit 0
npm run test        # Must run Vitest cleanly
npm run dev         # Opens local dev server; verify MapLibre map renders with zero console errors
```

---

## 7. Future Onboarding: Swapping in Google Maps or Apple Maps Later

Because all map code sits behind `src/map/BasemapAdapter.ts`, switching basemaps later does not touch `src/thermal/`, `src/data/`, or `src/components/LegendHUD.tsx`:

- **Google Maps Platform:**
  1. Enable **Maps JavaScript API** in Google Cloud Console and create a **Vector Map ID**.
  2. Restrict the API key by HTTP referrer.
  3. Install `@googlemaps/js-api-loader` + `@deck.gl/google-maps` and implement `GoogleMapsAdapter.ts`.
- **Apple MapKit JS:**
  1. Register a Maps ID and private key in the **Apple Developer Portal**.
  2. Issue short-lived signed JWT tokens from a lightweight serverless endpoint (never embed a permanent private key in the browser).
  3. Implement `AppleMapKitAdapter.ts` using `mapkit.TileOverlay` over the same `Float32Array` field renderer.
