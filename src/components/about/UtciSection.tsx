import React from 'react';
import { ArrowDown, Droplets, Sun, Thermometer, Umbrella, Wind } from 'lucide-react';
import { UTCI_STRESS_CATEGORIES } from '../../thermal/constants';
import type { TemperatureUnit } from '../../thermal/types';
import { convertTempFromC, formatTemp } from '../../utils/format';
import { COPY } from '../copy';
import { Ext, MUTED, Section } from './parts';
import { computeUtciExample, UTCI_EXAMPLE_INPUT } from './utciExample';

const INGREDIENTS = [
  { icon: Thermometer, name: 'Air temperature', effect: 'Warm air makes it harder for your body to lose heat.' },
  { icon: Droplets, name: 'Humidity', effect: 'Damp air slows the drying of sweat, so sweat cools you less.' },
  { icon: Wind, name: 'Wind', effect: 'A breeze helps sweat dry and usually carries heat away.' },
  { icon: Sun, name: 'Radiant heat', effect: 'Sunshine, hot pavement and hot walls warm you directly, even without touching them.' },
];

const HEAT_STRESS = UTCI_STRESS_CATEGORIES.filter((c) => c.id >= 0);

export const UtciSection: React.FC<{ tempUnit: TemperatureUnit }> = ({ tempUnit }) => {
  const example = computeUtciExample();
  const i = UTCI_EXAMPLE_INPUT;
  const t = (c: number) => formatTemp(c, tempUnit, 0);
  const whole = (c: number) => Math.round(convertTempFromC(c, tempUnit));
  const stressRange = (min: number, max: number) =>
    Number.isFinite(max) ? `${whole(min)} to ${whole(max)}°${tempUnit}` : `above ${whole(min)}°${tempUnit}`;

  return (
    <Section id={COPY.about.toc.utci.id} title={COPY.about.toc.utci.title}>
      <p className="m-0">
        <strong>UTCI</strong> stands for Universal Thermal Climate Index. It asks one question:
      </p>
      <p className="hc-subtle-box m-0 rounded-xl p-3 font-semibold">
        &ldquo;On what calm, ordinary day would your body be working just as hard as it is in
        today&rsquo;s weather?&rdquo;
      </p>
      <p className="m-0">
        The air temperature of that ordinary day is the UTCI. If today&rsquo;s UTCI is{' '}
        {t(40)}, today strains your body about as much as the ordinary day would at {t(40)}.
      </p>
      <p className="m-0">The &ldquo;ordinary day&rdquo; is always the same:</p>
      <ul className="m-0 list-disc space-y-1 pl-5">
        <li>almost no wind (0.5 metres per second, measured 10 m above the ground);</li>
        <li>no extra heat from the sun, the ground or walls, a bit like a big, evenly shaded room;</li>
        <li>
          middling humidity (50%, but on very hot days never damper than a fixed limit: a vapour
          pressure of 2 kPa);
        </li>
        <li>
          a person walking at 4 km an hour (their body makes about 135 watts of heat per square
          metre of skin).
        </li>
      </ul>

      <h4 className="m-0 pt-1 text-sm font-bold">Four things go in</h4>
      <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0">
        {INGREDIENTS.map(({ icon: Icon, name, effect }) => (
          <li key={name} className="hc-subtle-box rounded-xl p-3">
            <Icon className="h-5 w-5 text-orange-700 dark:text-orange-400" aria-hidden="true" />
            <div className="mt-1 font-bold">{name}</div>
            <div className={`text-xs leading-snug ${MUTED}`}>{effect}</div>
          </li>
        ))}
      </ul>
      <div className="flex flex-col items-center gap-1">
        <ArrowDown className={`h-5 w-5 ${MUTED}`} aria-hidden="true" />
        <div className="rounded-xl border-2 border-orange-700 px-4 py-1.5 font-bold dark:border-orange-400">
          One number: the UTCI
        </div>
      </div>

      <h4 className="m-0 pt-1 text-sm font-bold">The steps</h4>
      <ol className="m-0 list-decimal space-y-1.5 pl-5">
        <li>Collect the four ingredients for one place and one hour.</li>
        <li>
          A computer model of the human body (skin, blood flow, sweating, and clothes that get
          lighter or heavier with the weather) works out how hard the body has to work.
        </li>
        <li>
          Find the ordinary day that gives the body the same strain. Its air temperature is the
          answer.
        </li>
      </ol>
      <p className="m-0">
        Tarsier does not run the whole body model. It uses a published short cut: a{' '}
        <Ext href="https://doi.org/10.1007/s00484-011-0454-1">formula with 210 terms (Br&ouml;de and others, 2012)</Ext>{' '}
        that closely copies the model. It is typically about 1&nbsp;°C (2&nbsp;°F) away from the full
        calculation, and now and then more than 2&nbsp;°C.
      </p>
      <p className="m-0">
        Where the ingredients come from: air temperature, humidity and wind come from the weather
        forecast. The weather feed Tarsier uses does not include radiant heat, so{' '}
        <strong>Tarsier estimates it</strong> from the forecast sunshine and cloud, how high the sun is, and simple assumptions about how warm the
        sky, the ground and nearby walls are. With the heat island effect on, buildings, pavement and
        greenery also nudge these inputs. The wind is the forecast wind above the city, not the
        breeze on your own street. In Metro Manila the first three are corrected to weather stations
        (see <strong>{COPY.about.toc.sources.title}</strong> below).
      </p>

      <h4 className="m-0 pt-1 text-sm font-bold">Example: a hot Manila noon, sun or shade</h4>
      <p className="m-0">
        12 noon in mid-April. Both people have the same air ({t(i.taC)}), the same humidity (
        {i.rhPct}%) and the same light breeze ({i.v10Ms} metres per second). Only the radiant heat is
        different.
      </p>
      <div id="hc-utci-example" className="grid grid-cols-2 gap-2">
        {[
          { key: 'sun', label: 'In the sun', icon: Sun, data: example.sun },
          { key: 'shade', label: 'In the shade', icon: Umbrella, data: example.shade },
        ].map(({ key, label, icon: Icon, data }) => (
          <div key={key} className="hc-subtle-box rounded-xl p-3 text-center">
            <div className="flex items-center justify-center gap-1.5 font-bold">
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </div>
            <div className={`mt-1 text-xs ${MUTED}`}>Radiant heat</div>
            <div className="font-mono-num font-semibold">{t(data.tmrtC)}</div>
            <div className={`mt-1.5 text-xs ${MUTED}`}>UTCI</div>
            <div id={`hc-utci-example-${key}`} className="font-mono-num text-3xl font-bold">
              {t(data.utciC)}
            </div>
            <div className="text-xs font-semibold">{data.stress}</div>
          </div>
        ))}
      </div>
      <p className={`m-0 text-xs ${MUTED}`}>
        &ldquo;Radiant heat&rdquo; is written as a temperature (experts call it mean radiant
        temperature). For the same weather the heat index, in the shade, is{' '}
        {t(example.heatIndexC)} ({example.heatIndexLabel}, in PAGASA&rsquo;s words). The two indexes are built differently and
        have their own levels, so do not compare their numbers one to one.
      </p>

      <h4 className="m-0 pt-1 text-sm font-bold">The full scale on the warm side</h4>
      <ul className="m-0 list-none space-y-1 p-0 text-xs">
        {HEAT_STRESS.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-3.5 w-3.5 shrink-0 rounded border border-black/30"
              style={{ backgroundColor: c.hex }}
            />
            <span>
              <strong>{c.label}</strong>: {stressRange(c.minC, c.maxC)}
            </span>
          </li>
        ))}
      </ul>

      <h4 className="m-0 pt-1 text-sm font-bold">Limits of UTCI</h4>
      <p className="m-0">
        It is an <strong>estimate</strong> for a typical healthy adult walking outdoors, not a medical
        tool. Children, older people, people who are ill and people working hard can be in trouble
        sooner. The formula only works within set ranges (for example air from {t(-50)} to {t(50)}).
        Tarsier keeps inputs inside those ranges and marks values that had to be forced in as
        unreliable. Very still air is simply treated as a wind of 0.5 metres per second.
      </p>
    </Section>
  );
};
