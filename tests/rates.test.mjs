import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseMessages } from "../src/model/analysis.ts";
import { busyStretches, hyperperiodMs, rateGroups, signalLimitHz, worstJitterMs } from "../src/model/rates.ts";
import { simulate } from "../src/model/timeline.ts";

const BAUD = 500_000;
const message = (cobId, ms, extra = {}) => ({
  id: String(cobId), kind: "tpdo", cobId, dataBytes: 8, label: "", sender: "", trigger: "", everySyncs: null,
  period: { ms, assumption: null }, ...extra,
});
const analysed = (...messages) => analyseMessages(messages, BAUD).messages;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

test("messages are grouped by rate, slowest first", () => {
  const groups = rateGroups(analysed(message(0x185, 10), message(0x206, 20), message(0x186, 10), message(0x701, 500), message(0x207, null)));
  assert.deepEqual(groups.map((group) => [group.rateHz, group.messages.length]), [[2, 1], [50, 1], [100, 2]]);
  // Two 8-byte frames of 111 bits, 100 times a second.
  near(groups[2].load, (2 * 111 * 100) / BAUD);
});

test("the pattern repeats after the least common multiple of the periods", () => {
  const repeat = (...periods) => hyperperiodMs(analysed(...periods.map((ms, index) => message(0x100 + index, ms))));
  assert.equal(repeat(5, 20, 200), 200);
  assert.equal(repeat(4, 6), 12);
  assert.equal(repeat(0.5, 0.3), 1.5);
  assert.equal(repeat(), null);
  assert.equal(repeat(9999.7, 9999.1, 9998.9), null);
});

test("a signal can be followed up to half the message rate", () => {
  assert.equal(signalLimitHz(message(0x181, 100)), 5);
  assert.equal(signalLimitHz(message(0x701, 100, { kind: "heartbeat" })), null);
});

test("jitter is the worst delay less the shortest frame time", () => {
  const [high, low] = analysed(message(0x100, 10), message(0x200, 100));
  // Both wait for one frame of 0.27 ms, and their own can be 0.222 to 0.27 ms.
  near(worstJitterMs(high, BAUD), 0.318);
  near(worstJitterMs(low, BAUD), 0.318);
  assert.equal(worstJitterMs(analysed(message(0x100, null))[0], BAUD), null);
});

test("bursts stand out in the busy stretches", () => {
  const timeline = simulate(analysed(message(0x100, 20), message(0x200, 20)), BAUD, 40);
  const shares = busyStretches(timeline, 5);
  assert.equal(shares.length, 8);
  shares.forEach((share, index) => near(share, index % 4 === 0 ? 0.54 / 5 : 0));
});
