import { DOMParser } from "@xmldom/xmldom";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCodesysNetwork, addCodesysNode, readCodesys } from "../src/model/codesys.ts";
import * as model from "../src/model/network.ts";

const parameter = (id, value, type = "std:UINT") =>
  `<Parameter ParameterId="${id}" type="${type}"><Attributes /><Value>${value}</Value></Parameter>`;
const struct = (fields) => Object.entries(fields).map(([name, value]) => `<Element name="${name}">${value}</Element>`).join("");
const pdo = (index, cobId, generic, extra = {}) =>
  parameter(index << 12, struct({ COBID: cobId, TransmissionType: "16#01", InhibitTime: 0, EventTimer: 0, ...extra })) +
  parameter((index << 12) + 1, `'${generic}'`, "std:STRING");
const mapping = (index, sub, bits) => parameter(0x10000000 + (index << 12) + (sub << 4), struct({ ObjectLength: bits }));

/** Made up for this test, with the structure of a CODESYS V3.5 SP16 export. */
const exported = ({ objectId = "id-81", name = "Node_81", nodeId = 81, iface = "Common.CANopen", version = "FileVersion=1.1" } = {}) => `
<project xmlns="http://www.plcopen.org/xml/tc6_0200"><instances><configurations><configuration><addData>
  <data name="Device"><Device xmlns=""><DeviceType>
    <DeviceIdentification><Type>18</Type><Version>${version}</Version></DeviceIdentification>
    <Connector moduleType="18" role="child" interface="${iface}"><HostParameterSet>
      ${parameter(1, nodeId, "localTypes:RangeNodeID")}
      ${parameter(0x1000 << 12, "16#191")}
      ${parameter(0x1017 << 12, 200)}
      ${parameter(0x11018010, 6907501)}${parameter(0x11018020, 2042)}
      ${pdo(0x1800, "16#000001D1", "$NODEID+16#180")}${mapping(0x1a00, 1, 8)}${mapping(0x1a00, 2, 16)}
      ${pdo(0x1804, "16#800001D2", "$NODEID+16#181")}
      ${pdo(0x180a, "16#00000681", "16#681", { TransmissionType: "16#FF", InhibitTime: 15, EventTimer: 50 })}
    </HostParameterSet></Connector>
  </DeviceType></Device></data>
  <data name="objectid"><ObjectId>${objectId}</ObjectId></data>
</addData></configuration></configurations></instances>
<addData><data><ProjectStructure><Object Name="${name}" ObjectId="${objectId}" /></ProjectStructure></data></addData></project>`;

/** A mapping entry with a name, followed by its I/O channel. */
const channel = (index, sub, bits, name, content) =>
  `<Parameter ParameterId="${0x10000000 + (index << 12) + (sub << 4)}" type="localTypes:Struct_PDOMappingEntry"><Attributes />
    <Value>${struct({ Index: "16#6404", SubIndex: `16#0${sub}`, ObjectLength: bits })}</Value><Name>${name}</Name></Parameter>
  <Parameter ParameterId="${0x10000001 + (index << 12) + (sub << 4)}" type="std:UINT"><Attributes channel="input" />${content}</Parameter>`;

const parse = (xml) => new DOMParser().parseFromString(xml, "text/xml");
const read = (options) => readCodesys(parse(exported(options)), "Node 81.xml").nodes;
const pdosOf = (node) => Object.fromEntries(node.objects.filter(model.isPdo).map((item) => [model.objectLabel(item), item]));

function managed() {
  const network = model.createNetwork([]);
  return { ...network, managers: [model.createManager(network)] };
}

test("device details", () => {
  const [node] = read({ version: "FileVersion=1.2, File=RM9000.eds" });
  assert.deepEqual([node.objectId, node.name, node.nodeId, node.edsFile], ["id-81", "Node_81", 81, "RM9000.eds"]);
  assert.deepEqual([node.vendorId, node.productCode, node.profile], [6907501, 2042, 401]);
  assert.equal(node.objects.find((object) => object.kind === "heartbeat").periodMs, 200);
});

test("PDO settings", () => {
  const { TPDO1, TPDO5, TPDO11 } = pdosOf(read()[0]);
  assert.deepEqual([TPDO1.cobId, TPDO1.cobIdBase, TPDO1.enabled, TPDO1.dataBytes, TPDO1.transmissionType], [null, null, true, 3, 1]);
  assert.deepEqual([TPDO5.cobId, TPDO5.cobIdBase, TPDO5.enabled], [null, 0x181, false]);
  assert.deepEqual([TPDO11.cobId, TPDO11.inhibitTimeMs, TPDO11.eventTimerMs, TPDO11.transmissionType], [0x681, 1.5, 50, 255]);
});

test("what is in a PDO, with the names from the I/O mapping", () => {
  const xml = exported().replace(/<\/HostParameterSet>/, `
    ${pdo(0x1801, "16#2D1", "$NODEID+16#280")}
    ${channel(0x1a01, 1, 8, "Inputs", `<Value>
      <Element name="in_0" visiblename="Bit0">0</Element><Element name="in_1" visiblename="Bit1" desc="E-Stop">0</Element>
      <Element name="in_2" visiblename="Bit2">0</Element></Value>
      <Mapping><Element name="in_1">App.DIN[1]</Element><Element name="in_2">App.DIN[2]</Element></Mapping>`)}
    ${channel(0x1a01, 2, 16, "Analog IN 0", `<Value desc="Oil Temp">0</Value><Description>Oil Temp</Description><Mapping>App.AIN[0]</Mapping>`)}
  $&`);
  const { TPDO1, TPDO2 } = pdosOf(readCodesys(parse(xml), "a.xml").nodes[0]);
  assert.equal(TPDO2.dataBytes, 3);
  assert.deepEqual(TPDO2.items, [
    { index: 0x6404, subIndex: 1, length: 8, name: "Inputs", description: "", variable: "", bits: [
      { bit: 1, description: "E-Stop", variable: "App.DIN[1]" }, { bit: 2, description: "", variable: "App.DIN[2]" },
    ] },
    { index: 0x6404, subIndex: 2, length: 16, name: "Analog IN 0", description: "Oil Temp", variable: "App.AIN[0]", bits: [] },
  ]);
  // An entry without a channel still counts.
  assert.deepEqual(TPDO1.items.map((item) => [item.length, item.description]), [[8, ""], [16, ""]]);
});

test("a second device with the same node ID is added, and both are flagged", () => {
  const network = managed();
  const first = addCodesysNode(network.managers[0], read()[0], null, "a.xml");
  const second = addCodesysNode(first.manager, read({ objectId: "other", name: "Boom" })[0], null, "b.xml");
  assert.equal(second.manager.nodes.length, 2);
  const problems = model.findProblems({ ...network, managers: [second.manager] });
  assert.match(problems.get(first.nodeId), /Node ID 81 is also used by Boom/);
  assert.ok(problems.has(second.nodeId));
  const [a, b] = second.manager.nodes.map((node) => pdosOf(node).TPDO1.id);
  assert.ok(problems.has(a) && problems.has(b));
});

test("the same device is updated, keeping names and SYNC", () => {
  const { managers } = managed();
  let { manager, nodeId } = addCodesysNode(managers[0], read()[0], null, "a.xml");
  const [node] = manager.nodes;
  const sync = { id: "s", kind: "sync", cobId: null, periodMs: 20 };
  const objects = [...node.objects.map((object) => (object.number === 1 ? { ...object, name: "Inputs" } : object)), sync];
  manager = { ...manager, nodes: [{ ...node, name: "Left side", objects }] };
  const again = addCodesysNode(manager, read({ nodeId: 85 })[0], null, "new.xml");
  assert.equal(again.nodeId, nodeId);
  const [updated] = again.manager.nodes;
  assert.deepEqual([updated.name, updated.nodeId, updated.codesys.fileName], ["Left side", 85, "new.xml"]);
  assert.equal(pdosOf(updated).TPDO1.name, "Inputs");
  assert.ok(updated.objects.includes(sync));
});

test("files without CANopen nodes are refused", () => {
  assert.throws(() => read({ iface: "Common.PCI" }), /no CAN networks or CANopen nodes/);
  assert.throws(() => readCodesys(parse("<html><Device /></html>"), "x.xml"), /no CAN networks or CANopen nodes/);
});

// --- A whole CAN bus -------------------------------------------------------

const connector = (iface, role, parameters = "") =>
  `<Connector interface="${iface}" ${role ? `role="${role}"` : ""}><HostParameterSet>${parameters}</HostParameterSet></Connector>`;
/** Like CODESYS, with the devices below placed before this device's own id. */
const device = (name, connectors, below = []) => `<configuration name="${name}"><addData>
  <data name="Device"><Device xmlns=""><DeviceType>${connectors}</DeviceType></Device></data>
  <data name="configurations"><configurations>${below.join("")}</configurations></data>
  <data name="objectid"><ObjectId>id-${name}</ObjectId></data>
</addData></configuration>`;
const node = (name, nodeId) =>
  device(name, connector("Common.CANopen", "child", parameter(1, nodeId, "localTypes:RangeNodeID") + pdo(0x1800, "16#181", "$NODEID+16#180")));
const ecu = (name, address) => device(name, connector("Common.J1939", "child", parameter(0, address, "localTypes:RangeAddress")));
const canopen = (nodes, { sync = "TRUE", cycleUs = 5000 } = {}) =>
  device(
    "CANopen_Manager",
    connector("Common.CANbus", "child", [
      parameter(0x100, cycleUs), parameter(0x101, sync), parameter(0x102, 128),
      parameter(0x110, 200), parameter(0x111, "TRUE"), parameter(0x120, 126),
    ].join("")) + connector("Common.CANopen", null, parameter(0x100, 1)),
    nodes,
  );
const j1939 = (ecus) => device("J1939_Manager", connector("Common.CANbus", "child") + connector("Common.J1939", null), ecus);
const bus = (name, managers, kbits = 250) =>
  device(name, connector("ifm:globalCAN", "child") + connector("Common.CANbus", null, parameter(0, kbits)), managers);
const project = (...content) => `<project xmlns="http://www.plcopen.org/xml/tc6_0200">${content.join("")}</project>`;
const readAll = (xml) => readCodesys(parse(xml), "CAN.xml").networks;
const importAll = (networks, xml) =>
  readAll(xml).reduce((result, item) => addCodesysNetwork(result, item, () => null, "CAN.xml").networks, networks);

test("a CAN bus export gives networks, managers, nodes and ECUs", () => {
  const networks = importAll([], project(
    bus("CAN_1", [canopen([node("Left", 1), node("Right", 2)])]),
    bus("CAN_3", [j1939([ecu("Engine", "16#00"), ecu("Brakes", "16#0B")])], 500),
  ));
  assert.deepEqual(networks.map((item) => [item.name, item.baudRate, item.codesys.objectId]), [["CAN_1", 250_000, "id-CAN_1"], ["CAN_3", 500_000, "id-CAN_3"]]);
  const [manager] = networks[0].managers;
  assert.deepEqual([manager.name, manager.nodeId], ["CANopen_Manager", 126]);
  assert.deepEqual(manager.objects.map(({ kind, cobId, periodMs }) => [kind, cobId, periodMs]), [["sync", null, 5], ["heartbeat", undefined, 200]]);
  assert.deepEqual(manager.nodes.map((item) => [item.name, item.nodeId, item.codesys.objectId]), [["Left", 1, "id-Left"], ["Right", 2, "id-Right"]]);
  assert.equal(networks[1].managers[0].protocol, "j1939");
  assert.deepEqual(networks[1].managers[0].nodes.map((item) => [item.name, item.nodeId]), [["Engine", 0], ["Brakes", 11]]);
});

test("a manager that doesn't generate SYNC gets no SYNC producer", () => {
  const [network] = importAll([], project(bus("CAN_1", [canopen([], { sync: "FALSE" })])));
  assert.deepEqual(network.managers[0].objects.map((item) => item.kind), ["heartbeat"]);
});

test("importing the same bus again updates it and keeps names", () => {
  const [first] = importAll([], project(bus("CAN_1", [canopen([node("Left", 1)])])));
  const renamed = { ...first, name: "Machine" };
  const again = importAll([renamed], project(bus("CAN_1", [canopen([node("Left", 5)], { cycleUs: 10000 })], 125)));
  assert.equal(again.length, 1);
  const [network] = again;
  assert.deepEqual([network.id, network.name, network.baudRate], [first.id, "Machine", 125_000]);
  assert.equal(network.managers[0].objects[0].periodMs, 10);
  assert.deepEqual(network.managers[0].nodes.map((item) => item.nodeId), [5]);
});

test("duplicate J1939 source addresses are flagged", () => {
  const [network] = importAll([], project(bus("CAN_3", [j1939([ecu("Engine", 0), ecu("Brakes", 0)])])));
  const [engine] = network.managers[0].nodes;
  assert.match(model.findProblems(network).get(engine.id), /Source address 0 is also used by Brakes/);
});

test("a manager without its bus, and an unknown baud rate, are refused", () => {
  assert.throws(() => readAll(project(canopen([node("Left", 1)]))), /without its CAN bus/);
  assert.throws(() => readAll(project(bus("CAN_1", [], 83))), /CAN_1 has an unsupported baud rate \(83 kbit/);
});
