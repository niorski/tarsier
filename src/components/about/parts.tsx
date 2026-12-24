import React from 'react';
import { ExternalLink } from 'lucide-react';

export const MUTED = 'text-[var(--hc-text-muted)]';

/** A link that leaves the app: underlined, opens in a new tab. */
export const Ext: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="font-semibold text-orange-800 underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-orange-600 dark:text-orange-300"
  >
    {children}
    <ExternalLink className="ml-0.5 inline h-3 w-3 align-baseline" aria-hidden="true" />
  </a>
);

export const Section: React.FC<{ id: string; title: string; children: React.ReactNode }> = ({
  id,
  title,
  children,
}) => (
  <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-3 flex flex-col gap-2.5">
    <h3
      id={`${id}-title`}
      tabIndex={-1}
      className="font-display m-0 text-base font-bold text-orange-800 outline-none dark:text-orange-300"
    >
      {title}
    </h3>
    {children}
  </section>
);
