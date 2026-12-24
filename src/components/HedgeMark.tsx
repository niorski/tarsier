import React from 'react';

/** Legend symbol for a green space: a leafy edge around an empty middle, as on the map. */
export const HedgeMark: React.FC = () => (
  <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true">
    <path
      d="M3 3a2 2 0 0 1 3.33 0a2 2 0 0 1 3.34 0a2 2 0 0 1 3.33 0a2 2 0 0 1 0 3.33a2 2 0 0 1 0 3.34a2 2 0 0 1 0 3.33a2 2 0 0 1-3.33 0a2 2 0 0 1-3.34 0a2 2 0 0 1-3.33 0a2 2 0 0 1 0-3.33a2 2 0 0 1 0-3.34a2 2 0 0 1 0-3.33Z"
      fill="none"
      className="stroke-green-700 dark:stroke-green-400"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
  </svg>
);
