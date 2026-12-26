/**
 * Every new piece of user-facing text for the three levels of detail lives here, so a Filipino
 * version can be added later by swapping this one file. Plain, short English: UTCI is named once, in
 * the key; no MRT, UHI or NWP on the first two levels.
 */
import type { GreenSpaceKind } from '../map/BasemapAdapter';
import type { FineReasonCode } from '../thermal/fineTypes';
import type { LevelMetric } from '../thermal/levels';
import type { ExposureMode } from '../thermal/types';
import type { VersusUsual } from '../thermal/usual';

export const COPY = {
  /** Shown on the map whenever 3D trees are */
  solidTrees: '3D trees are for representation only. They do not reflect the actual existing vegetation.',
  layers: {
    groupLabel: 'What the map shows',
    feelsLike: 'Feels like',
    groundHeat: 'Ground heat',
    feelsLikeHint: 'How hot it feels to a person, from heat, humidity, wind and sun',
    groundHeatHint: 'How hot the ground and roofs get, seen by satellite',
  },
  units: {
    groupLabel: 'Temperature unit',
  },
  legend: {
    ariaLabel: 'Map key',
    levelsTitle: { utci: 'How hot it feels', heat_index: 'Heat index' } satisfies Record<LevelMetric, string>,
    levelsSubtitle: (metric: LevelMetric, exposure: ExposureMode) =>
      metric === 'heat_index'
        ? 'Heat and humidity only, in the shade'
        : `UTCI heat stress, ${exposure === 'shade' ? 'in the shade' : 'in direct sun'}`,
    levelsAriaLabel: 'Heat levels from the coolest to the hottest',
    levelsSource: {
      utci: 'These are the standard heat stress classes of UTCI, which counts air temperature, humidity, wind and sun. Blue colours, far from Metro Manila, mean cold stress.',
      heat_index: 'Levels follow PAGASA ranges. Tarsier is not an official PAGASA product.',
    } satisfies Record<LevelMetric, string>,
    neighbourhoodEstimate: 'Neighbourhood detail is an estimate from buildings, trees and water.',
    moreInfo: 'More about this key',
    lessInfo: 'Hide extra details',
    expertTitle: 'Expert view',
    expertNote: 'This is an expert measurement. For how hot it feels, choose "Feels like (UTCI)" under Options.',
    expertInfoOpen: 'Show scale details',
    expertInfoClose: 'Hide scale details',
    hatchKey: 'Grey cross-hatch: next to missing data or outside what the formula can handle. Treat those values as unreliable.',
    natureStrip: {
      parks: 'Green spaces: parks, woods, golf courses',
      water: 'Water and rivers',
      high: 'Higher ground',
    },
    aboutLink: 'About & sources',
  },
  ground: {
    title: 'Ground heat',
    subtitle: 'Ground and roof temperature, not what you feel',
    seenBySatellite: 'Seen by satellite',
    scene: (years: string, scenes: number, localTime: string) =>
      `A typical dry-season morning (around ${localTime}), from Landsat 8 satellite images, ${years}. ${scenes} clear ${
        scenes === 1 ? 'scene' : 'scenes'
      } combined.`,
    sceneNoInfo: 'A typical dry-season mid-morning, from Landsat 8 satellite images.',
    noDataOutside: 'No ground heat data for this view. Zoom in to Metro Manila.',
    noDataLoading: 'Loading ground heat…',
    noDataError: 'Ground heat could not load. Try again in a moment.',
    cool: 'Cooler ground',
    hot: 'Hotter ground',
  },
  search: {
    placeholder: 'Search a place or activity',
    placeholderShort: 'Search',
    label: 'Search for a place, or an activity to find its coolest time',
    activities: 'Best time for…',
  },
  bestTime: {
    title: (phrase: string) => `Best time to ${phrase}`,
    close: 'Close best time',
    near: (city: string | null) => (city ? `Map centre, ${city}` : 'Map centre'),
    dayLabel: 'Day',
    days: ['Today', 'Tomorrow'] as const,
    coolest: 'Coolest hours',
    leastHot: 'Least hot hours',
    showHour: (hour: string) => `Show ${hour} on the map`,
    hottest: (hour: string, temp: string) => `Hottest: ${hour}, ${temp}`,
    stillDangerous: (level: string) =>
      `Even the coolest hour is at the ${level} level. If you can, choose another day or stay indoors.`,
    showAll: (n: number) => `Show all ${n} hours`,
    showFewer: 'Show fewer',
    over: 'The usual hours for this are over today.',
    missing: 'The forecast does not cover this whole day yet.',
    noData: 'No forecast for this place right now.',
    otherDay: 'Other day',
    margin: (margin: string) => `Margin of error on this day: ${margin}.`,
    note: (exposure: ExposureMode) =>
      exposure === 'shade'
        ? 'This is how it feels in the shade. Direct sun feels hotter, and rain is not checked.'
        : 'This is how it feels in direct sun. Shade feels cooler, and rain is not checked.',
  },
  calendar: {
    button: 'Plan ahead: two-week calendar',
    title: 'Plan the next two weeks',
    close: 'Close the calendar',
    daysLabel: 'Days',
    weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    dayLabel: (day: string, heat: string | null, margin: string | null) =>
      heat ? `${day}: up to ${heat}${margin ? `, ${margin.replace('±', 'plus or minus ')}` : ''}` : `${day}: no forecast`,
    hottest: 'Hottest',
    coolest: 'Coolest',
    around: (hour: string) => `about ${hour}`,
    loading: 'Loading the two-week forecast…',
    partial: 'Some days have no forecast right now.',
    trust: {
      forecast: 'Near enough to plan by.',
      rough: 'A rough guide: check again closer to the day.',
      season: 'Too far ahead to tell one day from another: treat it as usual for the season.',
    },
    marginNote:
      '± is the margin of error: 8 of 10 past Metro Manila forecasts were within it. The misses went both ways, hotter and cooler.',
    noMargin: 'The margin of error has only been checked for Metro Manila.',
  },
  /** The line in the key: one spot of the map in words */
  keySpot: {
    middle: 'Centre',
    pointer: 'Here',
    text: (temp: string, level: string) => `${temp}, ${level.toLowerCase()}.`,
  },
  /** Compared with weather station readings of 2016 to 2025 at the same time of year and day */
  usual: {
    much_cooler: 'Much cooler than usual for this date and hour.',
    cooler: 'Cooler than usual for this date and hour.',
    usual: 'About usual for this date and hour.',
    warmer: 'Warmer than usual for this date and hour.',
    much_warmer: 'Much warmer than usual for this date and hour.',
  } satisfies Record<VersusUsual, string>,
  usualShort: {
    much_cooler: 'Much cooler than usual.',
    cooler: 'Cooler than usual.',
    usual: 'About usual.',
    warmer: 'Warmer than usual.',
    much_warmer: 'Much warmer than usual.',
  } satisfies Record<VersusUsual, string>,
  usualNote: '"Usual" is what Metro Manila weather stations measured at this time of year and day, 2016 to 2025.',
  airport: (hour: string, temp: string, humidity: string, wind: string) =>
    `Measured at Manila airport at ${hour}: ${temp}, humidity ${humidity}, wind ${wind}.`,
  status: {
    loading: 'Loading neighbourhood detail…',
    error: 'Neighbourhood detail could not load. Showing the regional forecast.',
    outside: 'Regional forecast only here.',
  },
  weather: {
    unavailable: 'No weather data for this view: the forecast service could not be reached.',
    cached: (clock: string | null) =>
      `Showing an earlier forecast${clock ? ` fetched at ${clock}` : ''}: the forecast service could not be reached.`,
  },
  time: {
    sliderLabel: 'Forecast time',
    play: 'Play the forecast through time',
    pause: 'Pause the forecast',
    marginName: 'Margin of error',
    marginHint: 'Margin of error for this day: 8 of 10 past Metro Manila forecasts were within it',
    syncing: 'Syncing…',
  },
  options: {
    button: 'Options',
    buttonAria: 'Map options',
    title: 'Map options',
    done: 'Done',
    sectionMap: 'Map',
    sectionLook: 'Colours and overlays',
    sectionExpertMeasures: 'What the colours show',
    sectionExpertNote: 'The map normally shows UTCI: how hot it feels. The others are for people who know the measurements.',
    sectionHeatModel: 'Sun or shade, and heat island',
    sectionForecast: 'Forecast range',
    sectionMore: 'More',
    outlines: 'City outlines',
    nature: 'Green spaces and water',
    contours: 'Contour lines',
    hatch: 'Hatching where data is unreliable',
    colorblind: 'Colour-blind friendly colours',
    heatIsland: 'Heat island effect',
    exposure: 'Show how it feels',
    exposureSun: 'In the sun',
    exposureShade: 'In the shade',
    gradient: 'Smooth colours',
    bands: 'Colour bands',
    opacity: 'Colour strength',
    threeD: '3D buildings',
    buildingTransparency: 'Building transparency',
    solid: 'Solid',
    solidTreesHint:
      '3D buildings also shows trees in 3D. They are for representation only and do not reflect the actual existing vegetation.',
    terrain: '3D terrain',
    basemap: 'Map style',
    on: 'On',
    off: 'Off',
    horizonHint: 'How far ahead the slider can go',
    horizon48: 'Next 2 days',
    horizon7: 'Next 7 days',
    horizon14: 'Next 14 days',
    compare: 'Compare places',
    share: 'Copy link to this map',
    export: 'Save map as a picture',
    about: 'About and sources',
    likelyOff: (pct: number) => `About ${pct}% chance this is off by more than 2°C`,
    margin: (margin: string) => `Margin of error on this day: ${margin}.`,
    likelyOffInfo:
      'A rough guess, not checked against weather stations. The further ahead you look, the less sure the forecast is.',
  },
  pin: {
    button: 'Pin a place',
    buttonHint: 'Choose a spot to pin and see its details',
    placing: 'Tap the map to place the pin',
    cancel: 'Cancel',
    here: 'Pin here',
    readoutLabel: 'Heat at the spot you tapped',
    noValue: 'No data here',
  },
  /** The list of green spaces */
  greenSpaces: {
    kinds: {
      park: 'Park',
      garden: 'Garden',
      woodland: 'Woodland',
      golf_course: 'Golf course',
      memorial_park: 'Memorial park',
      campus: 'Campus',
    } satisfies Record<GreenSpaceKind, string>,
    title: 'Green spaces in view',
    short: 'Parks',
    toggle: (n: number) => `Parks and green spaces in view: ${n}`,
    none: 'No named green spaces in this view.',
    showAll: (n: number) => `Show all ${n}`,
    showFewer: 'Show fewer',
    hint: 'Tap a name to see it on the map.',
  },
  about: {
    button: 'About',
    buttonHint: 'How to read the map, and where the data comes from',
    title: 'About Tarsier',
    subtitle: 'How to read the map, and where the data comes from',
    close: 'Close About page',
    back: 'Back to Map',
    tocLabel: 'On this page',
    toc: {
      map: { id: 'about-map', short: 'The map', title: 'What the map shows' },
      levels: { id: 'about-levels', short: 'Heat levels', title: 'How to read it' },
      best: { id: 'about-best', short: 'Best time', title: 'Finding the best time for an activity' },
      two: { id: 'about-two', short: 'UTCI or heat index', title: 'UTCI and heat index: two ways to say how it feels' },
      utci: { id: 'about-utci', short: 'How UTCI works', title: 'How UTCI is worked out' },
      layers: { id: 'about-layers', short: 'Two layers', title: 'Two layers' },
      sources: { id: 'about-sources', short: 'Sources', title: 'Where the data comes from' },
      limits: { id: 'about-limits', short: 'Limits', title: 'What it cannot tell you' },
    },
  },
  card: {
    ariaLabel: 'Details for the pinned place',
    close: 'Close',
    feelsLabel: 'Feels like',
    feelsWhere: { shade: 'Feels like, in the shade', sun: 'Feels like, in direct sun' } satisfies Record<ExposureMode, string>,
    groundNote: 'Ground and roof temperature, not what you feel.',
    groundRank: (pct: number) => `Ground and roofs here are hotter than ${pct}% of Metro Manila`,
    groundNoData: 'No satellite reading here',
    noValue: 'No data for this time',
    /** The exposure the big number does not show */
    otherExposure: { shade: 'In direct sun', sun: 'In the shade' } satisfies Record<ExposureMode, string>,
    noSun: 'No sun at this hour, so sun and shade feel the same.',
    buildingShade: 'A building blocks the sun here at this hour.',
    bestTime: 'Best time to be outside',
    worstTime: 'Hottest time',
    whyHotter: 'Why is it hotter here?',
    whyCooler: 'Why is it cooler here?',
    whySame: 'Why is it like this here?',
    seeNumbers: 'See all the numbers',
    hideDetails: 'Show less',
  },
  why: {
    title: 'What makes this spot different',
    hotterSummary: (delta: string) => `The air here is about ${delta} hotter than the Metro Manila average at this hour.`,
    coolerSummary: (delta: string) => `The air here is about ${delta} cooler than the Metro Manila average at this hour.`,
    similarSummary: 'The air here is close to the Metro Manila average at this hour.',
    noReasons: 'Nothing about the buildings, trees or water here stands out.',
    smallReasons: 'No single thing explains it. Several small differences add up.',
    estimate: 'These are estimates from buildings, trees and water, not measurements.',
    hotterWord: 'hotter',
    coolerWord: 'cooler',
    reasons: {
      dense_buildings: 'Tightly packed buildings',
      fewer_buildings: 'Fewer buildings',
      pavement: 'Lots of pavement',
      less_pavement: 'Less pavement',
      little_greenery: 'Few trees',
      green_space: 'Trees and grass',
      near_water: 'Close to water',
    } satisfies Record<FineReasonCode, string>,
  },
  details: {
    title: 'All the numbers',
    tabGoingOut: 'Going out',
    tabHeatIsland: 'Heat island',
    pin: 'Save to compare',
    cityWarmth: 'City air compared with open countryside',
    cityWarmthNote:
      'The forecast already includes part of this. Only the difference from the Metro Manila average is added to the map.',
    sunCheck: 'Direct sun at this hour',
    sunDown: 'Sun is down',
    sunOpen: 'No building in the way',
    sunBlocked: (heightM: number) => `Blocked by a building about ${heightM} m tall`,
  },
  compare: {
    title: 'Compare places',
    intro: 'Up to 3 places, over the whole forecast range. Values are how hot it feels (UTCI).',
    empty: 'Pin a place on the map, open its details and choose "Save to compare".',
    place: 'Place',
    hottest: 'Hottest',
    coolest: 'Coolest',
    night: 'Nights',
    ground: 'Ground heat',
    groundRank: (pct: number) => `${pct}%`,
    groundNote: 'Ground heat: share of Metro Manila with cooler ground and roofs, seen by satellite.',
    close: 'Close comparison',
  },
  snapshot: {
    margin: (margin: string) => `Margin of error for this day: ${margin}.`,
    likelyOff: (pct: number) => `About ${pct}% chance this is off by more than 2°C (rough guess)`,
    estimate: 'Neighbourhood detail is an estimate, not a measurement.',
    heatIslandOff: 'Heat island effect switched off.',
    exposure: { shade: 'Calculated for the shade.', sun: 'Calculated for direct sun.' } satisfies Record<ExposureMode, string>,
    credits:
      '© OpenStreetMap contributors, OpenFreeMap, Overture Maps, CARTO, Esri · Trees: Meta and WRI canopy heights (CC BY 4.0), imagery © 2016 Vantor · Weather: Open-Meteo, ECMWF (CC BY 4.0) · ESA WorldCover 2021 · Landsat 8, USGS/NASA · Tarsier is not an official PAGASA product',
  },
} as const;

export function levelAriaLabel(name: string, range: string): string {
  return `${name}: ${range}`;
}
