import { METRIC_METADATA } from '../thermal/constants';
import { levelAt, type HeatLevel, type LevelMetric } from '../thermal/levels';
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

/** Size of a temperature difference with no sign, e.g. "1.2°C" (converted for °F). */
export function formatDeltaSize(deltaC: number, unit: TemperatureUnit, decimals = 1): string {
  if (!Number.isFinite(deltaC)) return '—';
  return `${Math.abs(convertDeltaTempFromC(deltaC, unit)).toFixed(decimals)}°${unit}`;
}

/**
 * Plain-words time for the slider: "Today, 2 PM", "Tomorrow, 9 AM", "Wed, 6 PM". Uses the same
 * longitude-based local time as `formatLocalTimeFromLng`. `nowUtcMs` decides what "today" is.
 */
export function formatFriendlyTime(utcMs: number, lng: number, nowUtcMs: number): string {
  const offsetMs = Math.round(lng / 15) * 3_600_000;
  const local = new Date(utcMs + offsetMs);
  const today = new Date(nowUtcMs + offsetMs);
  const dayStart = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dayDiff = Math.round((dayStart(local) - dayStart(today)) / 86_400_000);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day =
    dayDiff === 0
      ? 'Today'
      : dayDiff === 1
      ? 'Tomorrow'
      : dayDiff > 1 && dayDiff < 7
      ? (days[local.getUTCDay()] ?? '')
      : `${days[local.getUTCDay()] ?? ''} ${months[local.getUTCMonth()] ?? ''} ${local.getUTCDate()}`;
  return `${day}, ${formatHour(utcMs, lng)}`;
}

/** A local day in words: weekday "Sat", date "Dec 26" and the day of the month alone. */
export function formatDay(utcMs: number, lng: number): { weekday: string; date: string; dateNumber: number } {
  const local = new Date(utcMs + Math.round(lng / 15) * 3_600_000);
  const part = (o: Intl.DateTimeFormatOptions) => local.toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
  return { weekday: part({ weekday: 'short' }), date: part({ month: 'short', day: 'numeric' }), dateNumber: local.getUTCDate() };
}

/** Margin of error rounded up to half a degree, so that it never promises more than was measured: "±2.5°C" */
export function formatMargin(marginC: number, unit: TemperatureUnit): string {
  return `±${Math.ceil(convertDeltaTempFromC(marginC, unit) * 2 - 0.01) / 2}°${unit}`;
}

/** Local clock time in words, such as "7 AM". */
export function formatHour(utcMs: number, lng: number): string {
  const local = new Date(utcMs + Math.round(lng / 15) * 3_600_000);
  const h24 = local.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const minutes = local.getUTCMinutes();
  return `${h12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${h24 < 12 ? 'AM' : 'PM'}`;
}

/**
 * Whole-degree range of a level in the chosen unit. UTCI classes share their borders ("26–32°C",
 * "32–38°C"); PAGASA publishes whole degrees that do not overlap ("33–41°C", "42–51°C").
 */
export function formatLevelRange(
  metric: LevelMetric,
  level: Pick<HeatLevel, 'minC' | 'maxC'>,
  unit: TemperatureUnit,
  /** Short form for tight spaces: "≤26°C" and "46°C+" instead of "up to 26°C" and "46°C and above" */
  compact = false
): string {
  const [lo, hi] = levelWholeDegrees(metric, level, unit);
  // The first level in the key also stands for anything cooler
  if (!Number.isFinite(lo) || level.minC === 9) {
    if (metric === 'heat_index') return `below ${hi + 1}°${unit}`;
    return compact ? `≤${hi}°${unit}` : `up to ${hi}°${unit}`;
  }
  if (!Number.isFinite(hi)) return compact ? `${lo}°${unit}+` : `${lo}°${unit} and above`;
  return `${lo}–${hi}°${unit}`;
}

function levelWholeDegrees(
  metric: LevelMetric,
  level: Pick<HeatLevel, 'minC' | 'maxC'>,
  unit: TemperatureUnit
): [number, number] {
  const edge = (c: number) => (Number.isFinite(c) ? Math.round(convertTempFromC(c, unit)) : c);
  return [edge(level.minC), edge(level.maxC) - (metric === 'heat_index' ? 1 : 0)];
}

/** Whole degrees that always fall inside the range printed for the value's own level. */
export function formatFeels(metric: LevelMetric, valueC: number, unit: TemperatureUnit): string {
  const level = levelAt(metric, valueC);
  if (!level) return '—';
  const [lo, hi] = levelWholeDegrees(metric, level, unit);
  return `${Math.max(lo, Math.min(hi, Math.round(convertTempFromC(valueC, unit))))}°${unit}`;
}

export function formatLeadOffset(leadHours: number): string {
  if (leadHours < 1) return 'Now';
  if (leadHours < 48) return `+${Math.round(leadHours)}h`;
  const days = Math.floor(leadHours / 24);
  const remH = Math.round(leadHours % 24);
  return remH > 0 ? `+${days}d ${remH}h` : `+${days}d`;
}

export interface SnapshotKey {
  title: string;
  /** Plain lines under the title: what it is, when, and how sure */
  notes: string[];
  /** Colour blocks from low to high; each holds one or more CSS colours */
  blocks: Array<{ colors: string[]; label: string }>;
  credits: string;
  /** Picture pixels per screen pixel, so the key is readable on high-density phones */
  scale: number;
}

/** Saves the map as a picture together with its key, time and credits. */
export function exportMapSnapshotPNG(mapDataUrl: string, key: SnapshotKey): Promise<void> {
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
      ctx.scale(key.scale, key.scale);
      const w = canvas.width / key.scale;
      const h = canvas.height / key.scale;
      const pad = 12;
      const cardW = Math.min(440, w - pad * 2);
      const inner = cardW - 24;

      const wrap = (text: string, font: string): string[] => {
        ctx.font = font;
        const lines: string[] = [];
        let line = '';
        for (const word of text.split(' ')) {
          const next = line ? `${line} ${word}` : word;
          if (line && ctx.measureText(next).width > inner) {
            lines.push(line);
            line = word;
          } else line = next;
        }
        return line ? [...lines, line] : lines;
      };
      const noteFont = '400 12px Inter, sans-serif';
      const creditFont = '400 10px Inter, sans-serif';
      const notes = key.notes.flatMap((n) => wrap(n, noteFont));
      const credits = wrap(key.credits, creditFont);
      const cardH = 32 + notes.length * 16 + 44 + credits.length * 13 + 8;
      const x = w - cardW - pad;
      let y = h - cardH - pad;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.beginPath();
      ctx.roundRect(x, y, cardW, cardH, 12);
      ctx.fill();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 15px Inter, sans-serif';
      ctx.fillText(key.title, x + 12, (y += 24));
      ctx.fillStyle = '#CBD5E1';
      ctx.font = noteFont;
      for (const n of notes) ctx.fillText(n, x + 12, (y += 16));

      y += 10;
      const gap = 3;
      const blockW = (inner - gap * (key.blocks.length - 1)) / key.blocks.length;
      key.blocks.forEach((block, i) => {
        const bx = x + 12 + i * (blockW + gap);
        const grad = ctx.createLinearGradient(bx, 0, bx + blockW, 0);
        block.colors.forEach((c, k) => grad.addColorStop(k / Math.max(1, block.colors.length - 1), c));
        ctx.fillStyle = grad;
        ctx.fillRect(bx, y, blockW, 12);
        ctx.fillStyle = '#E2E8F0';
        ctx.font = '500 10px Inter, sans-serif';
        ctx.fillText(block.label, bx, y + 25, blockW);
      });
      y += 34;

      ctx.fillStyle = '#94A3B8';
      ctx.font = creditFont;
      for (const c of credits) ctx.fillText(c, x + 12, (y += 13));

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
