import React from 'react';

/** Legend symbol for a green space: a clean outline with a few trees inside, as on the map. */
export const GreenSpaceMark: React.FC = () => (
  <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" aria-hidden="true">
    <rect
      x="1.25"
      y="1.25"
      width="13.5"
      height="13.5"
      rx="4"
      fill="none"
      className="stroke-green-800 dark:stroke-green-400"
      strokeWidth="1.5"
    />
    <circle cx="6.3" cy="6.4" r="2.3" className="fill-green-700 dark:fill-green-500" />
    <circle cx="10.6" cy="8.6" r="1.6" className="fill-green-600 dark:fill-green-400" />
    <circle cx="7" cy="11" r="1.2" className="fill-lime-500 dark:fill-lime-300" />
  </svg>
);
