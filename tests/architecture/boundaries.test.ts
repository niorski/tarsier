import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

describe('AGENTS.md architectural & unit guardrails', () => {
  it('keeps src/thermal/ 100% pure TypeScript with zero DOM, React, MapLibre, or fetch imports', () => {
    const thermalFiles = walkTsFiles(join(process.cwd(), 'src/thermal'));
    expect(thermalFiles.length).toBeGreaterThan(8);
    for (const file of thermalFiles) {
      const code = readFileSync(file, 'utf8');
      expect(code, `${file} must not import react`).not.toMatch(/from\s+['"]react['"]/);
      expect(code, `${file} must not import maplibre-gl`).not.toMatch(/maplibre-gl/);
      expect(code, `${file} must not reference document.`).not.toMatch(/\bdocument\./);
      expect(code, `${file} must not call fetch(`).not.toMatch(/\bfetch\s*\(/);
    }
  });

  it('keeps all maplibre-gl imports strictly inside src/map/', () => {
    const allSrcFiles = walkTsFiles(join(process.cwd(), 'src'));
    for (const file of allSrcFiles) {
      if (file.includes('/src/map/')) continue;
      const code = readFileSync(file, 'utf8');
      expect(code, `${file} imports maplibre-gl outside src/map/`).not.toMatch(/maplibre-gl/);
    }
  });

  it('enforces wind_speed_unit=ms and timezone=UTC in OpenMeteoProvider', () => {
    const providerCode = readFileSync(
      join(process.cwd(), 'src/data/openMeteoProvider.ts'),
      'utf8'
    );
    expect(providerCode).toContain("wind_speed_unit: 'ms'");
    expect(providerCode).toContain("timezone: 'UTC'");
  });
});
