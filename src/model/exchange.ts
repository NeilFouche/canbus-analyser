/**
 * How data gets from the PLC to a Modbus client, and how old it is by then.
 *
 * Two timers are involved. The PLC task writes the registers once per cycle,
 * and the client reads them once per poll. Data waits for the first, and then
 * for the second. Samples can also be sent in batches, so that the client gets
 * all of them although it polls less often than they are taken.
 *
 * Assumptions, because none of this is in the CODESYS exports:
 * - All timers start at 0. When a poll and a PLC cycle fall together, the poll
 *   goes first and just misses the new data. That is the longest wait for a value.
 * - A sample taken at the start of a PLC cycle is seen by that cycle, because
 *   sampling has the higher priority.
 * - The task and the transfer take no time.
 * - A batch is replaced only after the client has confirmed it, and the client
 *   does that in the same poll that read it.
 */
import type { ModbusServer } from "./modbus.ts";

export type Timing = { pollMs: number; cycleMs: number; batch: { sampleMs: number; size: number } | null };

/** null when the poll or the PLC cycle is not entered. */
export function timingOf({ pollMs, cycleMs, sampleMs, batchSize }: ModbusServer): Timing | null {
  if (pollMs === null || cycleMs === null) return null;
  return { pollMs, cycleMs, batch: sampleMs !== null && batchSize !== null ? { sampleMs, size: batchSize } : null };
}

// Rounding errors must not move an event to the next cycle.
const TOLERANCE = 1e-6;
/** The first multiple of a period at or after a time, and after it. */
const atOrAfter = (ms: number, period: number) => Math.ceil(ms / period - TOLERANCE) * period;
const after = (ms: number, period: number) => (Math.floor(ms / period + TOLERANCE) + 1) * period;
/** The last multiple of a period before a time. */
const before = (ms: number, period: number) => (Math.ceil(ms / period - TOLERANCE) - 1) * period;

/** The multiples of a period from one time up to and including another. Never before 0. */
export function eventsBetween(fromMs: number, toMs: number, period: number): number[] {
  const first = Math.max(0, Math.ceil(fromMs / period - TOLERANCE));
  const last = Math.floor(toMs / period + TOLERANCE);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => (first + index) * period);
}

/** The way of a value that changed right after the PLC looked, until the client has it. */
export type ValuePath = { changedMs: number; writtenMs: number; readMs: number };

/** For the oldest change this poll brings. null when nothing was written since the last poll. */
export function valuePath({ pollMs, cycleMs }: Timing, readMs: number): ValuePath | null {
  // What the client already had was written then. Anything that changed later is news.
  const changedMs = before(readMs - pollMs, cycleMs);
  const writtenMs = changedMs + cycleMs;
  if (changedMs < 0 || writtenMs >= readMs - TOLERANCE) return null;
  return { changedMs, writtenMs, readMs };
}

export type Batch = {
  number: number;
  /** When its first and last sample were taken. */
  firstMs: number;
  lastMs: number;
  writtenMs: number;
  readMs: number;
};

/** The first batches, sent one after the other. Empty when samples are not sent in batches. */
export function simulateBatches({ pollMs, cycleMs, batch }: Timing, count: number): Batch[] {
  if (!batch) return [];
  const { sampleMs, size } = batch;
  const batches: Batch[] = [];
  let confirmedMs = 0;
  for (let index = 0; index < count; index++) {
    const firstMs = index * size * sampleMs;
    const lastMs = firstMs + (size - 1) * sampleMs;
    const writtenMs = atOrAfter(Math.max(lastMs, confirmedMs), cycleMs);
    const readMs = after(writtenMs, pollMs);
    batches.push({ number: index + 1, firstMs, lastMs, writtenMs, readMs });
    confirmedMs = readMs;
  }
  return batches;
}

/** Enough to find the pattern: it repeats as soon as the timers are in step again. */
const ROUNDS = 1000;

/**
 * Time between two batches when there are always enough samples waiting. Samples
 * that take less time than that to collect come in faster than they are read.
 */
export function fastestBatchMs({ pollMs, cycleMs }: Timing): number {
  let ms = 0;
  for (let round = 0; round < ROUNDS; round++) ms = atOrAfter(after(ms, pollMs), cycleMs);
  return ms / ROUNDS;
}

export function fallsBehind(timing: Timing): boolean {
  const { batch } = timing;
  // A little margin, because the last round can end halfway the pattern.
  return batch !== null && fastestBatchMs(timing) > batch.size * batch.sampleMs * (1 + 2 / ROUNDS);
}

/** Age of the samples when the client gets them, over all batches. null when there are none, or when they keep getting older. */
export function sampleAge(timing: Timing): { oldestMs: number; newestMs: number } | null {
  if (!timing.batch || fallsBehind(timing)) return null;
  const batches = simulateBatches(timing, ROUNDS);
  return {
    oldestMs: Math.max(...batches.map(({ firstMs, readMs }) => readMs - firstMs)),
    newestMs: Math.min(...batches.map(({ lastMs, readMs }) => readMs - lastMs)),
  };
}
