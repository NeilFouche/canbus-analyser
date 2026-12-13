import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseMessages } from "../src/model/analysis.ts";
import { busyShare, simulate } from "../src/model/timeline.ts";

const BAUD = 500_000; // an 8-byte frame takes 0.27 ms, SYNC 0.11 ms
const message = (cobId, ms, extra = {}) => ({
  id: String(cobId), kind: "tpdo", cobId, dataBytes: 8, label: "", sender: "", trigger: "", everySyncs: null,
  period: { ms, assumption: null }, ...extra,
});
const SYNC = message(0x80, 5, { kind: "sync", dataBytes: 0 });
const run = (messages, duration, baud = BAUD) => simulate(analyseMessages(messages, baud).messages, baud, duration);
const round = (value) => Number(value.toFixed(4));
const sent = ({ frames }, cobId) => frames.filter((frame) => frame.message.cobId === cobId).map((frame) => round(frame.startMs));

test("the lowest ID goes first, and nobody is interrupted", () => {
  const { frames } = run([message(0x300, 10), message(0x100, 10), message(0x200, 10)], 5);
  assert.deepEqual(frames.map((frame) => [frame.message.cobId, round(frame.startMs), round(frame.endMs)]), [
    [0x100, 0, 0.27], [0x200, 0.27, 0.54], [0x300, 0.54, 0.81],
  ]);
});

test("SYNC-based messages follow every nth SYNC", () => {
  const timeline = run([SYNC, message(0x181, 5, { everySyncs: 1 }), message(0x281, 10, { everySyncs: 2 })], 14);
  assert.deepEqual(sent(timeline, 0x80), [0, 5, 10]);
  assert.deepEqual(sent(timeline, 0x181), [0.11, 5.11, 10.11]);
  assert.deepEqual(sent(timeline, 0x281), [0.38, 10.38]);
});

test("a message that can't be sent before its next one is ready is replaced", () => {
  // At 100 kbit/s a frame takes 1.35 ms, so 0x100 leaves no room for 0x200.
  const { frames, missed } = run([message(0x100, 1.35), message(0x200, 4)], 9, 100_000);
  assert.ok(frames.every((frame) => frame.message.cobId === 0x100));
  assert.deepEqual(missed.map((frame) => [frame.queuedMs, frame.replacedMs]), [[0, 4], [4, 8]]);
});

test("frames never overlap, and no wait is longer than the worst-case delay", () => {
  const analysis = analyseMessages([SYNC, ...[0x181, 0x1d8, 0x281, 0x301, 0x381].map((id, index) =>
    message(id, index === 1 ? 3 : 5, { everySyncs: index === 1 ? null : 1 })), message(0x701, 50, { dataBytes: 1 })], BAUD);
  const { frames } = simulate(analysis.messages, BAUD, 500);
  assert.ok(frames.length > 600);
  frames.forEach((frame, index) => {
    assert.ok(index === 0 || frame.startMs >= frames[index - 1].endMs);
    assert.ok(frame.startMs >= frame.queuedMs);
    assert.ok(frame.endMs - frame.queuedMs <= frame.message.delayMs + 1e-9);
  });
  // Over a long time the bus is as busy as the worst-case load says.
  assert.ok(Math.abs(busyShare(frames, 0, 500) - analysis.load.worst) < 0.005);
});

test("incomplete messages and an empty bus", () => {
  assert.deepEqual(run([message(0x100, null)], 10).frames, []);
  assert.deepEqual(run([], 10), { durationMs: 10, frames: [], missed: [] });
});
