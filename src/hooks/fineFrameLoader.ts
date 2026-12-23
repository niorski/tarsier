import { createFineSolver, type FineSolver } from '../thermal/fine';
import type { FineFrame, FineFrameRequest, FineLandGrid, FineLandMessage } from '../thermal/fineTypes';

type FrameInput = Omit<FineFrameRequest, 'type' | 'jobId'>;

const MAX_CACHED_FRAMES = 12;

/**
 * Keeps the neighbourhood frame for the current hour and metric. Only one frame is computed at a
 * time and only the newest request is kept waiting, so fast scrubbing never builds a queue.
 */
export class FineFrameLoader {
  private land: FineLandGrid | null = null;
  private solver: FineSolver | null = null;
  private landSentTo: Worker | null = null;
  private cache = new Map<string, FineFrame>();
  private wanted: { key: string; input: FrameInput } | null = null;
  private running: { key: string; jobId: number; input: FrameInput } | null = null;
  private jobId = 0;
  private weatherIds = new WeakMap<object, number>();
  private nextWeatherId = 1;
  private current: FineFrame | null = null;
  private currentKey: string | null = null;
  /** What the screen should show now */
  private latestKey: string | null = null;

  constructor(
    private getWorker: () => Worker | null,
    private onFrame: () => void
  ) {}

  setLand(land: FineLandGrid): void {
    this.land = land;
    this.solver = null;
    this.landSentTo = null;
    this.cache.clear();
  }

  request(input: FrameInput): void {
    if (!this.land) return;
    const key = this.keyOf(input);
    this.latestKey = key;
    const hit = this.cache.get(key);
    if (hit) {
      this.wanted = null;
      if (this.current !== hit) {
        this.current = hit;
        this.currentKey = key;
        this.onFrame();
      }
      return;
    }
    this.wanted = { key, input };
    if (!this.running) this.startNext();
  }

  /** Drops the frame on screen, e.g. when there is no weather for this view. */
  clear(): void {
    this.wanted = null;
    this.running = null;
    this.current = null;
    this.latestKey = null;
  }

  /** The frame to draw: the one asked for, or the previous one while its replacement is computed. */
  visible(): FineFrame | null {
    return this.currentKey === this.latestKey || this.running || this.wanted ? this.current : null;
  }

  handleFrame(frame: FineFrame): void {
    if (!this.running || frame.jobId !== this.running.jobId) return;
    this.finish(frame);
  }

  /** Returns true when the failed job was one of ours. */
  handleError(jobId: number): boolean {
    if (!this.running || jobId !== this.running.jobId) return false;
    this.running = null;
    return true;
  }

  /** The worker died: redo the pending frame on the main thread. */
  handleWorkerLost(): void {
    this.landSentTo = null;
    if (!this.running) return;
    this.wanted ??= { key: this.running.key, input: this.running.input };
    this.running = null;
    this.startNext();
  }

  private keyOf(i: FrameInput): string {
    let id = this.weatherIds.get(i.weather);
    if (id === undefined) {
      id = this.nextWeatherId++;
      this.weatherIds.set(i.weather, id);
    }
    return `${id}:${i.hourIndex}:${i.metric}:${i.uhiEnabled ? 1 : 0}:${i.exposureMode}`;
  }

  private startNext(): void {
    if (!this.wanted || !this.land) return;
    const { key, input } = this.wanted;
    this.wanted = null;
    // Fine job ids are negative so they never collide with regional or backdrop jobs
    const jobId = -++this.jobId;
    this.running = { key, jobId, input };
    const worker = this.getWorker();
    if (worker) {
      if (this.landSentTo !== worker) {
        worker.postMessage({ type: 'fine-land', land: this.land } satisfies FineLandMessage);
        this.landSentTo = worker;
      }
      worker.postMessage({ type: 'fine-frame', jobId, ...input } satisfies FineFrameRequest);
      return;
    }
    this.solver ??= createFineSolver(this.land);
    this.finish(this.solver.computeFrame({ jobId, ...input }));
  }

  private finish(frame: FineFrame): void {
    this.currentKey = this.running!.key;
    this.cache.set(this.currentKey, frame);
    if (this.cache.size > MAX_CACHED_FRAMES) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    this.running = null;
    this.current = frame;
    this.onFrame();
    this.startNext();
  }
}
