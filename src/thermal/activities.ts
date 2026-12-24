/** Something people plan around the heat. Hours are local whole hours, both ends included. */
export interface Activity {
  id: string;
  /** Short name for the search results */
  name: string;
  /** Finishes the sentence "Best time to …" */
  phrase: string;
  /** Other words people type, English and Filipino, lower case */
  words: readonly string[];
  fromHour: number;
  toHour: number;
}

export const ACTIVITIES: readonly Activity[] = [
  { id: 'run', name: 'Jogging or running', phrase: 'jog or run', words: ['jog', 'jogging', 'run', 'running', 'exercise', 'workout', 'takbo', 'tumakbo', 'ehersisyo'], fromHour: 5, toHour: 21 },
  { id: 'walk', name: 'Walking', phrase: 'go for a walk', words: ['walk', 'walking', 'stroll', 'lakad', 'maglakad', 'pasyal', 'mamasyal'], fromHour: 5, toHour: 21 },
  { id: 'laundry', name: 'Drying laundry', phrase: 'dry laundry', words: ['laundry', 'dry clothes', 'drying clothes', 'clothes', 'sampay', 'magsampay', 'laba', 'maglaba', 'labada'], fromHour: 7, toHour: 17 },
  { id: 'market', name: 'Going to the market', phrase: 'go to the market', words: ['market', 'groceries', 'grocery', 'shopping', 'palengke', 'mamalengke'], fromHour: 5, toHour: 20 },
  { id: 'errands', name: 'Errands and commuting', phrase: 'run errands or commute', words: ['errand', 'errands', 'commute', 'commuting', 'travel', 'biyahe', 'bumiyahe', 'lakarin'], fromHour: 5, toHour: 20 },
  { id: 'cycle', name: 'Cycling', phrase: 'go cycling', words: ['cycle', 'cycling', 'bike', 'biking', 'bicycle', 'bisikleta', 'magbisikleta'], fromHour: 5, toHour: 21 },
  { id: 'dog', name: 'Walking the dog', phrase: 'walk the dog', words: ['dog', 'dog walk', 'pet', 'aso'], fromHour: 5, toHour: 21 },
  { id: 'basketball', name: 'Basketball', phrase: 'play basketball', words: ['basketball', 'ball', 'liga', 'basketbol'], fromHour: 6, toHour: 21 },
  { id: 'sports', name: 'Outdoor sports', phrase: 'play sports outdoors', words: ['sport', 'sports', 'football', 'soccer', 'volleyball', 'tennis', 'badminton', 'pickleball', 'laro', 'maglaro'], fromHour: 6, toHour: 21 },
  { id: 'garden', name: 'Gardening', phrase: 'work in the garden', words: ['garden', 'gardening', 'plants', 'halaman', 'maghalaman', 'dilig', 'magdilig'], fromHour: 7, toHour: 17 },
  { id: 'work', name: 'Outdoor work', phrase: 'work outdoors', words: ['work', 'outdoor work', 'construction', 'repair', 'repairs', 'trabaho', 'magtrabaho'], fromHour: 7, toHour: 17 },
  { id: 'picnic', name: 'Picnic', phrase: 'have a picnic', words: ['picnic', 'piknik', 'magpiknik'], fromHour: 7, toHour: 18 },
  { id: 'playground', name: 'Playground with children', phrase: 'take children to the playground', words: ['playground', 'children', 'kids', 'play', 'bata', 'palaruan'], fromHour: 7, toHour: 18 },
];

/** Offered before anything is typed */
export const SUGGESTED_ACTIVITY_IDS: readonly string[] = ['run', 'walk', 'laundry', 'market'];

/** Words around the activity in "best time to go jogging" or "kailan maganda mag jogging" */
const FILLER = new Set(
  'a an the best good time hour when what is it should can i to for do go going have my of outside outdoors in be coolest kailan ano anong oras maganda magandang pinakamagandang mag ang ng sa para mga na pwede'.split(' ')
);

/** Activities whose name or words start the way the text does, best match first. */
export function searchActivities(text: string): Activity[] {
  const tokens = text.toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && FILLER.has(tokens[0]!)) tokens.shift();
  const query = tokens.join(' ');
  if (query.length < 2 || FILLER.has(query)) return [];
  const score = (a: Activity): number => {
    const terms = [...a.words, a.name.toLowerCase()];
    if (terms.includes(query)) return 3;
    if (terms.some((t) => t.startsWith(query))) return 2;
    // "jogging in the park", "laundry today"
    if (terms.some((t) => query.startsWith(`${t} `))) return 1;
    return 0;
  };
  return ACTIVITIES.map((a) => ({ a, s: score(a) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s)
    .map((x) => x.a);
}

export interface HourHeat {
  utcMs: number;
  heatIndexC: number;
}

export interface DayRanking {
  /** 'over': none of the activity's hours are left; 'missing': the forecast does not cover them all */
  status: 'ready' | 'over' | 'missing';
  /** Coolest first; empty unless ready */
  hours: HourHeat[];
  /** Highest heat index among the same hours */
  hottest: HourHeat | null;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Coolest first; equal hours stay in time order. Hours without a value are left out. */
export function rankCoolest(hours: readonly HourHeat[]): HourHeat[] {
  return hours
    .filter((h) => Number.isFinite(h.heatIndexC))
    .sort((a, b) => a.heatIndexC - b.heatIndexC || a.utcMs - b.utcMs);
}

/**
 * Ranks an activity's hours on one local day (0 = today, 1 = tomorrow) from the coolest up.
 * Hours that have ended are left out. Local time follows longitude, as everywhere in the app.
 */
export function rankActivityDay(
  timeline: readonly HourHeat[],
  lng: number,
  activity: Pick<Activity, 'fromHour' | 'toHour'>,
  dayOffset: 0 | 1,
  nowUtcMs: number
): DayRanking {
  const offsetMs = Math.round(lng / 15) * HOUR_MS;
  const midnightUtcMs = Math.floor((nowUtcMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs + dayOffset * DAY_MS;
  const byTime = new Map(timeline.map((h) => [h.utcMs, h.heatIndexC]));
  const wanted: HourHeat[] = [];
  for (let h = activity.fromHour; h <= activity.toHour; h++) {
    const utcMs = midnightUtcMs + h * HOUR_MS;
    if (utcMs + HOUR_MS > nowUtcMs) wanted.push({ utcMs, heatIndexC: byTime.get(utcMs) ?? NaN });
  }
  if (wanted.length === 0) return { status: 'over', hours: [], hottest: null };
  const hours = rankCoolest(wanted);
  // A gap could hide the coolest hour, so an incomplete day is not ranked
  if (hours.length < wanted.length) return { status: 'missing', hours: [], hottest: null };
  const hottest = hours.find((h) => h.heatIndexC === hours.at(-1)!.heatIndexC)!;
  return { status: 'ready', hours, hottest };
}
