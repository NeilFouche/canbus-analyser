/**
 * A simulation of the bus: which frame is on it at what time.
 *
 * It follows the rules of CAN: while the bus is busy everybody waits, and when
 * it is free the waiting frame with the lowest ID goes first.
 *
 * The configuration leaves some things open, so these are assumptions:
 * - Every timer starts at 0, together with the first SYNC. That is the busiest
 *   moment there can be. Real nodes start at different times.
 * - Nodes answer a SYNC at once, and all count from the same SYNC.
 * - Every frame has the most stuff bits possible, as in the worst-case delay.
 * - A message still waiting when its next one is ready is replaced by it.
 */
import { frameBits, type AnalysedMessage } from "./analysis.ts";

/** How much time the views simulate. Long enough for the slowest common heartbeats. */
export const SIMULATED_MS = 1000;

export type BusFrame = {
  message: AnalysedMessage;
  /** When it was ready to be sent. */
  queuedMs: number;
  startMs: number;
  endMs: number;
};

/** A message that was replaced by the next one before the bus was free for it. */
export type MissedFrame = { message: AnalysedMessage; queuedMs: number; replacedMs: number };

export type Timeline = { durationMs: number; frames: BusFrame[]; missed: MissedFrame[] };

type Sender = {
  message: AnalysedMessage;
  lengthMs: number;
  /** When its timer is next due. Infinity when it waits for a SYNC. */
  nextMs: number;
  /** Since when a frame is waiting, or null. */
  waitingMs: number | null;
};

export function simulate(messages: AnalysedMessage[], baudRate: number, durationMs: number): Timeline {
  const complete = messages.filter((message) => message.missing === null);
  const sync = complete.find((message) => message.kind === "sync");
  const senders = complete
    .map((message): Sender => ({
      message,
      lengthMs: (frameBits(message.dataBytes).worst * 1000) / baudRate,
      nextMs: sync && message.everySyncs !== null ? Infinity : 0,
      waitingMs: null,
    }))
    .sort((a, b) => a.message.cobId! - b.message.cobId!);

  const frames: BusFrame[] = [];
  const missed: MissedFrame[] = [];
  let syncs = 0;
  let nowMs = 0;

  function queue(sender: Sender, atMs: number) {
    if (sender.waitingMs !== null) {
      missed.push({ message: sender.message, queuedMs: sender.waitingMs, replacedMs: atMs });
    }
    sender.waitingMs = atMs;
  }

  while (nowMs < durationMs) {
    for (const sender of senders) {
      while (sender.nextMs <= nowMs) {
        queue(sender, sender.nextMs);
        sender.nextMs += sender.message.period.ms!;
      }
    }

    // The senders are sorted by ID, so the first one waiting wins.
    const winner = senders.find((sender) => sender.waitingMs !== null);
    if (!winner) {
      nowMs = Math.min(...senders.map((sender) => sender.nextMs));
      continue;
    }
    const endMs = nowMs + winner.lengthMs;
    frames.push({ message: winner.message, queuedMs: winner.waitingMs!, startMs: nowMs, endMs });
    winner.waitingMs = null;
    nowMs = endMs;

    if (winner.message === sync) {
      for (const sender of senders) {
        const { everySyncs } = sender.message;
        if (everySyncs !== null && syncs % everySyncs === 0) queue(sender, endMs);
      }
      syncs++;
    }
  }
  return { durationMs, frames, missed };
}

/** Share of a stretch of time in which the bus is busy. */
export function busyShare(frames: BusFrame[], fromMs: number, toMs: number): number {
  const busyMs = frames.reduce(
    (sum, { startMs, endMs }) => sum + Math.max(0, Math.min(endMs, toMs) - Math.max(startMs, fromMs)),
    0,
  );
  return busyMs / (toMs - fromMs);
}
