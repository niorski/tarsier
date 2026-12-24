import React from 'react';
import { HEAT_COMPARISONS } from '../thermal/constants';
import type { TemperatureUnit } from '../thermal/types';
import { formatHeatLevelRange } from '../utils/format';
import { COPY } from './copy';

/** Every heat index step with its everyday object */
export const FeelsLikeList: React.FC<{ id: string; tempUnit: TemperatureUnit }> = ({ id, tempUnit }) => (
  <div>
    <p id={`${id}-title`} className="m-0 font-bold">
      {COPY.keySpot.listTitle}
    </p>
    <ul id={id} aria-labelledby={`${id}-title`} className="m-0 mt-1 list-none space-y-0.5 p-0">
      {HEAT_COMPARISONS.map((c) => (
        <li key={c.object} className="flex gap-2">
          <span className="font-mono-num w-[5.5rem] shrink-0">{formatHeatLevelRange(c, tempUnit, true)}</span>
          <span>{c.object}</span>
        </li>
      ))}
    </ul>
    <p className="m-0 mt-1 text-[var(--hc-text-muted)]">{COPY.keySpot.listNote}</p>
  </div>
);
