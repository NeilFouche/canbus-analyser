import assert from "node:assert/strict";
import { test } from "node:test";
import * as model from "../src/model/network.ts";

/** A managed network with the given node IDs, each with the given object kinds. */
function build(nodes) {
  const network = model.createNetwork([]);
  let networks = model.addManager([network], network, model.createManager(network));
  for (const [nodeId, kinds] of nodes) {
    const node = { ...model.createNode(networks[0], networks[0].managers[0]), nodeId };
    networks = model.addNode(networks, networks[0].managers[0], node);
    for (const kind of kinds) {
      const owner = model.locate(networks, node.id).node;
      networks = model.addObject(networks, owner, model.createObject(networks[0], owner, kind));
    }
  }
  return networks;
}
const nodesOf = (networks) => networks[0].managers[0].nodes;

test("default COB-IDs follow the CANopen predefined connection set", () => {
  const id = (kind, number) => model.defaultCobId({ kind, number, cobIdBase: null }, 0x51);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => id("tpdo", n)), [0x1d1, 0x2d1, 0x3d1, 0x4d1, null]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => id("rpdo", n)), [0x251, 0x351, 0x451, 0x551, null]);
  assert.equal(id("heartbeat"), 0x751);
  assert.equal(id("sync"), 0x080);
});

test("a default COB-ID follows the node ID, an assigned one does not", () => {
  const pdo = { kind: "tpdo", number: 1, cobId: null, cobIdBase: null };
  assert.equal(model.effectiveCobId(pdo, 10), 0x18a);
  assert.equal(model.effectiveCobId({ ...pdo, cobId: 0x681 }, 10), 0x681);
  assert.equal(model.effectiveCobId({ ...pdo, number: 11, cobIdBase: 0x630 }, 0x51), 0x681);
});

test("new items take the first free number", () => {
  const networks = build([[1, ["tpdo", "tpdo", "rpdo"]], [3, []]]);
  assert.equal(model.createNode(networks[0], networks[0].managers[0]).nodeId, 2);
  assert.deepEqual(nodesOf(networks)[0].objects.map(model.objectLabel), ["TPDO1", "TPDO2", "RPDO1"]);
});

test("one SYNC producer and one CANopen manager per network, one heartbeat per node", () => {
  const networks = build([[1, ["heartbeat"]], [2, []]]);
  const [first, second] = nodesOf(networks);
  const { createObject } = model;
  assert.equal(model.createManager(networks[0]).protocol, "j1939");
  assert.equal(createObject(networks[0], second, "sync"), null); // the manager has it
  assert.equal(createObject(networks[0], first, "heartbeat"), null);
  assert.ok(createObject(networks[0], second, "heartbeat"));

  const sync = networks[0].managers[0].objects.find((object) => object.kind === "sync");
  assert.ok(createObject(model.removeItem(networks, sync.id)[0], second, "sync"));
});

test("a manager takes no PDOs, and its node ID is not given to a node", () => {
  let networks = build([]);
  const [manager] = networks[0].managers;
  assert.equal(model.createObject(networks[0], manager, "tpdo"), null);
  networks = model.replaceItem(networks, { ...manager, nodeId: 1 });
  assert.equal(model.createNode(networks[0], networks[0].managers[0]).nodeId, 2);
});

test("parents of an object on a node and on the manager", () => {
  const networks = build([[1, ["tpdo"]]]);
  const [network] = networks, [manager] = network.managers, [node] = manager.nodes;
  const parents = (object) => model.parentIds(model.locate(networks, object.id));
  assert.deepEqual(parents(node.objects[0]), [network.id, manager.id, node.id]);
  assert.deepEqual(parents(manager.objects[0]), [network.id, manager.id]);
});

test("a version 1 project gets a manager without extra traffic", () => {
  const node = (nodeId, kind) => ({ id: `n${nodeId}`, name: "", nodeId, objects: [{ id: `o${nodeId}`, kind, periodMs: 20 }] });
  const nodes = [node(81, "sync"), node(127, "heartbeat")];
  const networks = [{ id: "a", name: "Bus", baudRate: 250000, nodes }, { id: "b", name: "Empty", baudRate: 250000, nodes: [] }];
  const [bus, empty] = model.readProject({ version: 1, networks });
  const complete = nodes.map((item) => ({ ...item, type: "unspecified", device: null, codesys: null }));
  assert.deepEqual(bus.managers[0].nodes, complete);
  assert.deepEqual([bus.managers[0].nodeId, bus.managers[0].objects.length], [126, 0]);
  assert.equal("nodes" in bus, false);
  assert.deepEqual(empty.managers, []);
  assert.equal(model.readProject({ version: 2, networks })[0].managers.length, 1);
  assert.deepEqual(model.readProject({ version: 2, networks: [bus] }), [bus]);
  assert.equal(model.readProject({ version: 99, networks }), null);
});

test("two senders on one COB-ID are both flagged, a receiver is not", () => {
  let networks = build([[1, ["tpdo"]], [2, ["tpdo", "rpdo"]]]);
  const [a, b] = nodesOf(networks);
  networks = model.replaceItem(networks, { ...b.objects[1], cobId: 0x181 });
  assert.equal(model.findProblems(networks[0]).size, 0);
  assert.equal(model.connectedPdos(networks[0], a.nodeId, a.objects[0])[0].nodeId, 2);

  networks = model.replaceItem(networks, { ...b.objects[0], cobId: 0x181 });
  assert.deepEqual([...model.findProblems(networks[0]).keys()], [a.objects[0].id, b.objects[0].id]);

  networks = model.replaceItem(networks, { ...b.objects[0], cobId: 0x181, enabled: false });
  assert.equal(model.findProblems(networks[0]).size, 0);
});

test("PDO 5 and up without a COB-ID is flagged", () => {
  const [network] = build([[1, ["tpdo", "tpdo", "tpdo", "tpdo", "tpdo"]]]);
  assert.deepEqual([...model.findProblems(network).keys()], [network.managers[0].nodes[0].objects[4].id]);
});

test("removing a node removes its objects and leaves the original list alone", () => {
  const networks = build([[1, ["tpdo"]], [2, []]]);
  const [node] = nodesOf(networks);
  const after = model.removeItem(networks, node.id);
  assert.equal(nodesOf(after).length, 1);
  assert.equal(model.locate(after, node.objects[0].id), null);
  assert.equal(nodesOf(networks).length, 2);
});

test("transmission types", () => {
  const valid = [0, 1, 240, 254, 255], invalid = [-1, 1.5, 241, 252, 253, 256];
  assert.ok(valid.every(model.isValidTransmissionType));
  assert.ok(!invalid.some(model.isValidTransmissionType));
});

test("managers are added as CANopen first, then J1939", () => {
  const [network] = build([]);
  const second = model.createManager(network);
  assert.deepEqual([network.managers[0].protocol, second.protocol], ["canopen", "j1939"]);
  assert.equal(model.createManager(model.addManager([network], network, second)[0]), null);
});

test("a manager's type can change only while it has no nodes, and once per network", () => {
  const networks = build([]);
  const [network] = networks, [manager] = network.managers;
  const j1939 = model.changeProtocol(network, manager, "j1939");
  assert.deepEqual([j1939.id, j1939.protocol, j1939.name], [manager.id, "j1939", "J1939 Manager"]);
  assert.equal(model.changeProtocol(network, { ...manager, name: "Left" }, "j1939").name, "Left");
  assert.equal(model.changeProtocol(network, { ...manager, nodes: [{}] }, "j1939"), null);
  const both = model.addManager(networks, network, model.createManager(network));
  assert.equal(model.changeProtocol(both[0], manager, "j1939"), null);
});

test("short device names", () => {
  assert.equal(model.deviceName("CR2042_V020013.eds", "io"), "CR2042 - I/O Module");
  assert.equal(model.deviceName("CR2041_V020010.EDS", "io"), "CR2041 - I/O Module");
  assert.equal(model.deviceName("LBD-CAN_v1.16.eds", "unspecified"), "LBD-CAN");
});

test("long names from a version 3 import are shortened, the user's own are not", () => {
  const device = { fileName: "CR2042_V020013.eds", product: "System R360 CR2042" };
  const node = (id, name) => ({ id, name, type: "io", device, nodeId: 1, objects: [] });
  const manager = { id: "m", protocol: "canopen", name: "M", nodeId: 127, objects: [], nodes: [node("a", device.product), node("b", "Boom")] };
  const [read] = model.readProject({ version: 3, networks: [{ id: "n", name: "N", baudRate: 250000, managers: [manager] }] });
  assert.deepEqual(read.managers[0].nodes.map((item) => item.name), ["CR2042 - I/O Module", "Boom"]);
});

test("J1939 source addresses are separate from CANopen node IDs", () => {
  let networks = build([[1, []]]);
  networks = model.addManager(networks, networks[0], model.createManager(networks[0]));
  const j1939 = networks[0].managers[1];
  const ecu = model.createNode(networks[0], j1939);
  assert.equal(ecu.nodeId, 0);
  networks = model.addNode(networks, j1939, { ...ecu, nodeId: 1 });
  assert.equal(model.addressProblem(networks[0], networks[0].managers[0], "new", 1) !== null, true);
  assert.equal(model.addressProblem(networks[0], networks[0].managers[1], ecu.id, 127), null);
  assert.equal(model.createObject(networks[0], ecu, "tpdo"), null);
});

test("positions of mapped items in the frame", () => {
  const item = (length, bits = []) => ({ length, bits: bits.map((bit) => ({ bit })) });
  const positions = (...items) => model.itemPositions(items).map(({ position, bits }) => [position, ...bits.map((bit) => bit.position)]);
  assert.deepEqual(positions(item(8, [4]), item(16, [9]), item(8)), [["0", "0.4"], ["1-2", "2.1"], ["3"]]);
  assert.deepEqual(positions(item(1), item(3), item(4), item(32)), [["0.0"], ["0.1-0.3"], ["0.4-0.7"], ["1-4"]]);
});
