import assert from "node:assert/strict";
import { test } from "node:test";
import { analyse, analyseMessages, frameBits, loadState, messagesOf } from "../src/model/analysis.ts";
import * as model from "../src/model/network.ts";

const message = (cobId, ms, dataBytes = 8, id = `${cobId}-${ms}`) => ({ id, cobId, dataBytes, label: "", sender: "", period: { ms, assumption: null } });
const run = (messages, baudRate = 500_000) => analyseMessages(messages, baudRate);

let counter = 0;
const pdo = (kind, number, extra = {}) => ({
  id: `pdo${counter++}`, kind, name: "", number, cobId: null, cobIdBase: null, enabled: true, dataBytes: 8,
  transmissionType: 255, inhibitTimeMs: 0, eventTimerMs: 0, periodMs: null, items: [], ...extra,
});
/** A network whose manager sends SYNC every 5 ms, with one node per list of PDOs. */
function build(...nodes) {
  const network = model.createNetwork([]);
  const manager = { ...model.createManager(network), objects: [{ id: "sync", kind: "sync", cobId: null, periodMs: 5 }] };
  manager.nodes = nodes.map((objects, index) => ({ ...model.createNode(network, manager), nodeId: index + 1, objects }));
  return { ...network, managers: [manager] };
}
/** The only message besides SYNC. */
const only = (network) => {
  const rest = messagesOf(network).filter((item) => item.id !== "sync");
  assert.equal(rest.length, 1);
  return rest[0];
};

test("frame bits, typical and worst case", () => {
  assert.deepEqual([0, 1, 2, 4, 8].map((n) => Object.values(frameBits(n))), [[47, 55], [55, 65], [63, 75], [79, 95], [111, 135]]);
});

test("load and delay of two 8-byte frames at 500 kbit/s", () => {
  const { messages, load } = run([message(0x200, 100), message(0x100, 10)]);
  assert.deepEqual(messages.map((item) => [item.cobId, item.delayMs, item.late]), [[0x100, 0.54, false], [0x200, 0.54, false]]);
  assert.ok(Math.abs(load.typical - 0.02442) < 1e-9);
  assert.ok(Math.abs(load.worst - 0.0297) < 1e-9);
});

test("a higher-priority frame that comes again during the wait counts again", () => {
  // At 100 kbit/s a frame takes 1.35 ms. The last one waits for 0x100 at
  // 0, 2 and 4 ms and for 0x200 once, then sends itself: 5 frames.
  const { messages } = run([message(0x100, 2), message(0x200, 50), message(0x300, 50)], 100_000);
  assert.equal(messages[2].delayMs, 6.75);
});

test("an overloaded bus: late frames and unbounded delays", () => {
  const { messages, load } = run([message(0x100, 1), message(0x200, 10)], 100_000);
  assert.ok(load.worst > 1);
  assert.deepEqual(messages.map((item) => [item.delayMs, item.late]), [[2.7, true], [Infinity, true]]);
});

test("a duplicate ID is flagged, and each waits for the other", () => {
  const { messages } = run([message(0x100, 10, 8, "a"), message(0x100, 10, 8, "b")]);
  assert.deepEqual(messages.map((item) => [item.duplicate, item.delayMs]), [[true, 0.54], [true, 0.54]]);
});

test("incomplete messages are left out of the sums", () => {
  const whole = run([message(0x100, 10)]);
  const rest = [message(null, 10), message(0x800, 10), message(0x200, null), message(0x201, 0), message(0x202, 10, 9)];
  const { messages, load, incomplete } = run([message(0x100, 10), ...rest]);
  assert.deepEqual([load, incomplete, messages[0].delayMs], [whole.load, 5, whole.messages[0].delayMs]);
  assert.ok(messages.filter((item) => item.load === null).every((item) => item.missing));
});

test("where the period of a TPDO comes from", () => {
  const period = (extra) => only(build([pdo("tpdo", 1, extra)])).period;
  assert.deepEqual(period({ transmissionType: 4 }), { ms: 20, assumption: null });
  assert.deepEqual(period({ eventTimerMs: 50, inhibitTimeMs: 10 }), { ms: 50, assumption: null });
  assert.equal(period({ inhibitTimeMs: 10 }).ms, 10);
  assert.ok(period({ inhibitTimeMs: 10 }).assumption);
  assert.ok(period({ transmissionType: 0 }).assumption);
  assert.deepEqual(period({}), { ms: null, assumption: null });
  assert.deepEqual(period({ inhibitTimeMs: 10, periodMs: 100 }), { ms: 100, assumption: null });
});

test("each COB-ID is counted once", () => {
  // Sent by node 1, received by node 2.
  const linked = only(build([pdo("tpdo", 1)], [pdo("rpdo", 1, { cobId: 0x181 })]));
  assert.equal(linked.label, "TPDO1");
  // Sent by the manager to both nodes.
  const shared = only(build([pdo("rpdo", 1, { transmissionType: 2 })], [pdo("rpdo", 1, { cobId: 0x201, transmissionType: 1 })]));
  assert.deepEqual([shared.sender, shared.period.ms, shared.label], ["CANopen Manager", 5, "RPDO1 of node 1, RPDO1 of node 2"]);
  assert.ok(shared.period.assumption);
  assert.equal(messagesOf(build([pdo("tpdo", 1, { enabled: false })])).length, 1);
});

test("a whole network", () => {
  const { messages } = analyse(build([pdo("tpdo", 1, { transmissionType: 1 })]));
  assert.deepEqual(messages.map((item) => item.cobId), [0x080, 0x181]);
});

test("load states", () => {
  assert.deepEqual([0.49, 0.5, 0.7, 0.71].map(loadState), ["healthy", "busy", "busy", "overloaded"]);
});
