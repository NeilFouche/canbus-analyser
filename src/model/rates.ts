/**
 * The bus by message rate: the frequency view of the traffic.
 *
 * A message sent every 10 ms has a rate of 100 Hz. This is about how often
 * messages are sent, not about the electrical signal on the cable.
 */
import { frameBits, type AnalysedMessage } from "./analysis.ts";
import { busyShare, type Timeline } from "./timeline.ts";

/** All messages sent equally often. */
export type RateGroup = { periodMs: number; rateHz: number; messages: AnalysedMessage[]; load: number };

/** Whole microseconds, so that equal periods compare as equal. */
const toUs = (ms: number) => Math.round(ms * 1000);

const complete = (messages: AnalysedMessage[]) => messages.filter((message) => message.missing === null);

/** Slowest first. Incomplete messages are left out. */
export function rateGroups(messages: AnalysedMessage[]): RateGroup[] {
  const groups = new Map<number, RateGroup>();
  for (const message of complete(messages)) {
    const periodMs = message.period.ms!;
    const group = groups.get(toUs(periodMs)) ?? { periodMs, rateHz: 1000 / periodMs, messages: [], load: 0 };
    group.messages.push(message);
    group.load += message.load!.typical;
    groups.set(toUs(periodMs), group);
  }
  return [...groups.values()].sort((a, b) => a.rateHz - b.rateHz);
}

const greatestCommonDivisor = (a: number, b: number): number => (b === 0 ? a : greatestCommonDivisor(b, a % b));
const HOUR_US = 3_600_000_000;

/**
 * The hyperperiod: after this time the whole pattern of messages repeats. It is
 * the least common multiple of all periods. null without messages, and when it
 * is over an hour, which says no more than that the periods don't fit together.
 */
export function hyperperiodMs(messages: AnalysedMessage[]): number | null {
  const periods = complete(messages).map((message) => toUs(message.period.ms!));
  if (periods.length === 0 || periods.includes(0)) return null;
  let common = 1;
  for (const period of periods) {
    common = (common / greatestCommonDivisor(common, period)) * period;
    if (common > HOUR_US) return null;
  }
  return common / 1000;
}

/**
 * Signals in a PDO must change slower than this to be followed: half the rate
 * at which they are sampled (Nyquist). null for messages that carry no signals.
 */
export const signalLimitHz = ({ kind, period }: AnalysedMessage): number | null =>
  (kind === "tpdo" || kind === "rpdo") && period.ms ? 500 / period.ms : null;

/**
 * The most a message can stray from a steady rhythm: its worst-case delay less
 * the shortest time the frame can take, which is without waiting or stuff bits.
 *
 * Not taken from the simulation: there all timers start together, so a message
 * meets the same others every time and seems steadier than it is.
 */
export function worstJitterMs(message: AnalysedMessage, baudRate: number): number | null {
  if (message.delayMs === null) return null;
  return message.delayMs - (frameBits(message.dataBytes).typical * 1000) / baudRate;
}

/** How busy the bus is in each stretch of time, to find bursts. */
export function busyStretches({ frames, durationMs }: Timeline, stretchMs: number): number[] {
  const count = Math.floor(durationMs / stretchMs + 1e-6);
  const byStretch = Array.from({ length: count }, (): Timeline["frames"] => []);
  for (const frame of frames) {
    const last = Math.min(Math.floor(frame.endMs / stretchMs), count - 1);
    for (let index = Math.floor(frame.startMs / stretchMs); index <= last; index++) byStretch[index].push(frame);
  }
  return byStretch.map((own, index) => busyShare(own, index * stretchMs, (index + 1) * stretchMs));
}
