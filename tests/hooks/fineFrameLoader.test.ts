import { describe, expect, it } from 'vitest';
import { FineFrameLoader } from '../../src/hooks/fineFrameLoader';
import type { FineFrame, FineLandGrid } from '../../src/thermal/fineTypes';
import type { RawWeatherGridPayload } from '../../src/thermal/workerTypes';

function setup() {
  const sent: Array<{ type: string; jobId: number; hourIndex: number }> = [];
  const worker = { postMessage: (m: (typeof sent)[number]) => sent.push(m) } as unknown as Worker;
  const loader = new FineFrameLoader(() => worker, () => undefined);
  loader.setLand({} as FineLandGrid);
  const weather = {} as RawWeatherGridPayload;
  const ask = (hourIndex: number) =>
    loader.request({ weather, hourIndex, metric: 'heat_index', uhiEnabled: true, exposureMode: 'sun' });
  const answer = () => {
    const job = sent.filter((m) => m.type === 'fine-frame').at(-1)!;
    loader.handleFrame({ jobId: job.jobId, hourIndex: job.hourIndex } as FineFrame);
  };
  const lastJob = () => sent.at(-1)!.jobId;
  return { loader, ask, answer, lastJob };
}

describe('FineFrameLoader.visible', () => {
  it('keeps the previous hour only while the next one is being computed', () => {
    const { loader, ask, answer } = setup();
    expect(loader.visible()).toBeNull();
    ask(1);
    answer();
    expect(loader.visible()?.hourIndex).toBe(1);
    ask(2);
    expect(loader.visible()?.hourIndex).toBe(1);
    answer();
    expect(loader.visible()?.hourIndex).toBe(2);
    ask(1);
    expect(loader.visible()?.hourIndex).toBe(1);
  });

  it('hides an old hour when the new one failed', () => {
    const { loader, ask, answer, lastJob } = setup();
    ask(1);
    answer();
    ask(2);
    expect(loader.handleError(lastJob())).toBe(true);
    expect(loader.visible()).toBeNull();
  });

  it('shows nothing after clear', () => {
    const { loader, ask, answer } = setup();
    ask(1);
    answer();
    loader.clear();
    expect(loader.visible()).toBeNull();
  });
});
