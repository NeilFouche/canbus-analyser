import assert from "node:assert/strict";
import { test } from "node:test";
import * as model from "../src/model/network.ts";
import { search } from "../src/model/search.ts";

const item = (name, description = "", variable = "", bits = []) =>
  ({ index: 0x6000, subIndex: 1, length: 8, name, description, variable, bits });

/** Nodes 81 and 82, each with a TPDO1 and a disabled TPDO2. */
function example() {
  const network = model.createNetwork([]);
  const manager = model.createManager(network);
  const pdo = (id, number, enabled, items) =>
    ({ ...model.createObject({ ...network, managers: [{ ...manager, objects: [] }] }, { ...manager, objects: [] }, "heartbeat"), id, kind: "tpdo", name: "", number, cobId: null, cobIdBase: null, enabled, dataBytes: 8, transmissionType: 255, inhibitTimeMs: 0, eventTimerMs: 0, periodMs: null, items });
  const node = (nodeId, name) => ({
    id: `node${nodeId}`, name, type: "io", device: null, codesys: null, nodeId,
    objects: [
      pdo(`${nodeId}-1`, 1, true, [
        item("Inputs", "", "", [{ bit: 4, description: "E-Stop", variable: `App.Node${nodeId}.DIN[4]` }]),
        item("Analog IN 0"),
        item("Analog IN 1", "Oil Temp", `App.Node${nodeId}.AIN[1]`),
      ]),
      pdo(`${nodeId}-2`, 2, false, [item("Analog IN 2")]),
    ],
  });
  return [{ ...network, managers: [{ ...manager, nodes: [node(81, "Left"), node(82, "Right")] }] }];
}
const found = (query) => search(example(), query).map((hit) => [hit.id, hit.title, hit.position]);

test("a signal by its description, also without the hyphen", () => {
  assert.deepEqual(found("e-stop"), [["81-1", "E-Stop", "0.4"], ["82-1", "E-Stop", "0.4"]]);
  assert.deepEqual(found("ESTOP"), found("e-stop"));
  assert.deepEqual(found("temp oil"), [["81-1", "Oil Temp", "2"], ["82-1", "Oil Temp", "2"]]);
});

test("words can also name the node or PDO", () => {
  assert.deepEqual(found("82 estop"), [["82-1", "E-Stop", "0.4"]]);
  assert.deepEqual(found("right tpdo1 oil"), [["82-1", "Oil Temp", "2"]]);
  assert.deepEqual(found("left"), [["node81", "81: Left", null]]);
});

test("a CAN ID and a variable", () => {
  for (const query of ["0x1D1", "1d1", "16#1D1"]) assert.deepEqual(found(query), [["81-1", "TPDO1", null]]);
  assert.deepEqual(found("node82.ain[1]"), [["82-1", "Oil Temp", "2"]]);
});

test("used signals come first, disabled PDOs last", () => {
  assert.deepEqual(found("81 analog").map(([, title]) => title), ["Oil Temp", "Analog IN 0", "Analog IN 2"]);
  assert.equal(search(example(), "81 analog")[2].disabled, true);
});

test("nothing typed or nothing found", () => {
  assert.deepEqual(found("  "), []);
  assert.deepEqual(found("gearbox"), []);
});
