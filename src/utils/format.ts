import { METRIC_METADATA } from '../thermal/constants';
import type { MetricId, TemperatureUnit, WindUnit } from '../thermal/types';

export function convertTempFromC(valC: number, unit: TemperatureUnit): number {
  return unit === 'F' ? (valC * 9) / 5 + 32 : valC;
}

export function convertDeltaTempFromC(deltaC: number, unit: TemperatureUnit): number {
  return unit === 'F' ? (deltaC * 9) / 5 : deltaC;
}

export function formatTemp(
  valC: number | null | undefined,
  unit: TemperatureUnit,
  decimals = 1,
  isDelta = false
): string {
  if (valC === null || valC === undefined || !Number.isFinite(valC)) return '—';
  const converted = isDelta ? convertDeltaTempFromC(valC, unit) : convertTempFromC(valC, unit);
  const sign = isDelta && converted > 0 ? '+' : '';
  return `${sign}${converted.toFixed(decimals)}°${unit}`;
}

export function formatMetricTick(valC: number, unit: TemperatureUnit, metricId: MetricId): string {
  const isDelta = Boolean(METRIC_METADATA[metricId].isDelta);
  const converted = isDelta ? convertDeltaTempFromC(valC, unit) : convertTempFromC(valC, unit);
  const sign = isDelta && converted > 0 ? '+' : '';
  return `${sign}${Math.round(converted)}°`;
}

export function formatWind(v10Ms: number, unit: WindUnit = 'ms'): string {
  if (!Number.isFinite(v10Ms)) return '—';
  if (unit === 'kmh') return `${(v10Ms * 3.6).toFixed(1)} km/h`;
  if (unit === 'mph') return `${(v10Ms * 2.23694).toFixed(1)} mph`;
  return `${v10Ms.toFixed(1)} m/s`;
}

export function formatLocalTimeFromLng(utcMs: number, lng: number): {
  localLabel: string;
  utcLabel: string;
  dayShort: string;
} {
  const offsetHours = Math.round(lng / 15);
  const localDate = new Date(utcMs + offsetHours * 3_600_000);
  const utcDate = new Date(utcMs);

  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const dayShort = days[localDate.getUTCDay()] ?? '';
  const monthShort = months[localDate.getUTCMonth()] ?? '';
  const dateNum = localDate.getUTCDate();
  const lh = localDate.getUTCHours().toString().padStart(2, '0');
  const lm = localDate.getUTCMinutes().toString().padStart(2, '0');

  const uh = utcDate.getUTCHours().toString().padStart(2, '0');
  const um = utcDate.getUTCMinutes().toString().padStart(2, '0');

  const sign = offsetHours >= 0 ? '+' : '';
  return {
    localLabel: `${dayShort}, ${monthShort} ${dateNum} • ${lh}:${lm} (UTC${sign}${offsetHours})`,
    utcLabel: `${uh}:${um} UTC`,
    dayShort: `${dayShort} ${lh}:00`,
  };
}

export function formatLeadOffset(leadHours: number): string {
  if (leadHours < 1) return 'Now';
  if (leadHours < 48) return `+${Math.round(leadHours)}h`;
  const days = Math.floor(leadHours / 24);
  const remH = Math.round(leadHours % 24);
  return remH > 0 ? `+${days}d ${remH}h` : `+${days}d`;
}

export function exportMapSnapshotPNG(
  mapDataUrl: string,
  meta: {
    title: string;
    subtitle: string;
    lut: Uint8Array;
    minLabel: string;
    maxLabel: string;
    uncertaintyPct: number;
  }
): Promise<void> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas 2D context unavailable'));
        return;
      }

      ctx.drawImage(img, 0, 0);

      // Brand legend card bottom-right
      const pad = 20;
      const cardW = Math.min(360, canvas.width - pad * 2);
      const cardH = 88;
      const x = canvas.width - cardW - pad;
      const y = canvas.height - cardH - pad;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.beginPath();
      ctx.roundRect(x, y, cardW, cardH, 12);
      ctx.fill();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 14px Inter, sans-serif';
      ctx.fillText(`TARSIER  •  ${meta.title}`, x + 14, y + 24);

      ctx.fillStyle = '#CBD5E1';
      ctx.font = '400 11px Inter, sans-serif';
      ctx.fillText(`${meta.subtitle}  •  ~${meta.uncertaintyPct}% likely off (>±2°C, rough estimate)`, x + 14, y + 42);

      // Colorbar rendered directly from active 256-entry LUT
      const barW = cardW - 28;
      const barX = x + 14;
      const barY = y + 52;
      const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      const stopCount = 32;
      for (let i = 0; i <= stopCount; i++) {
        const idx = Math.min(255, Math.round((i / stopCount) * 255));
        const o = idx * 4;
        grad.addColorStop(
          i / stopCount,
          `rgb(${meta.lut[o] ?? 0}, ${meta.lut[o + 1] ?? 0}, ${meta.lut[o + 2] ?? 0})`
        );
      }
      ctx.fillStyle = grad;
      ctx.fillRect(barX, barY, barW, 10);

      ctx.fillStyle = '#E2E8F0';
      ctx.font = '500 10px monospace';
      ctx.fillText(meta.minLabel, barX, y + 76);
      const maxWidth = ctx.measureText(meta.maxLabel).width;
      ctx.fillText(meta.maxLabel, barX + barW - maxWidth, y + 76);

      const link = document.createElement('a');
      link.download = `tarsier-${Date.now()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
      resolve();
    };
    img.onerror = () => reject(new Error('Failed to load map snapshot image'));
    img.src = mapDataUrl;
  });
}
