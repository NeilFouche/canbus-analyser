import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEds, decodeEds, parseEds } from "../src/model/eds.ts";
import * as model from "../src/model/network.ts";

// Written for this test, in the style of CiA 306.
const ENCODER = `
[DeviceInfo]
VendorName=Example
ProductName=Encoder 1
BaudRate_250=1
BaudRate_500=0x1
BaudRate_800=0
[1000]
DefaultValue=0x00020196
[1005]
DefaultValue=0x40000080
[1006]
DefaultValue=20000
[1017]
DefaultValue=200
[1800]
ParameterName=TPDO1
[1800sub1]
DefaultValue=$NodeID + 0x180
[1800SUB2]
DefaultValue=254
[1800sub3]
DefaultValue=15
[1800sub5]
DefaultValue=0x64
[1A00sub0]
DefaultValue=2
[1A00sub1]
DefaultValue=0x60040020
[1A00sub2]
DefaultValue=0x60300110
[1A00sub3]
DefaultValue=0x60300210
[1801]
[1801sub1]
DefaultValue=0x80000280+$NODEID
[1804]
[1804sub1]
[180A]
[180Asub1]
DefaultValue=$NODEID+0x630
[180B]
[180Bsub1]
DefaultValue=0x1F0
[1400]
[1400sub1]
DefaultValue=0x200
[1600]
CompactSubObj=2
DefaultValue=0x62000108
[1600Value]
NrOfEntries=1
2=0x62000210
`;

const read = (text) => parseEds(text, "test.eds");
const pdos = (eds) => Object.fromEntries(eds.objects.filter(model.isPdo).map((pdo) => [model.objectLabel(pdo), pdo]));

test("device details and type from the profile", () => {
  const { info, type } = read(ENCODER);
  assert.deepEqual([info.vendor, info.product, info.profile, type], ["Example", "Encoder 1", 406, "encoder"]);
  assert.deepEqual(info.baudRates, [250_000, 500_000]);
});

test("without a profile the type comes from the product name", () => {
  const eds = parseEds("[DeviceInfo]\nProductName=CANopen Encoder Rx900x\n[1000]\n", "RM9000.eds");
  assert.deepEqual([eds.type, eds.info.name, eds.info.notes.length], ["encoder", "RM9000 - Encoder", 1]);
});

test("PDO settings and units", () => {
  const { TPDO1 } = pdos(read(ENCODER));
  assert.deepEqual(
    [TPDO1.cobId, TPDO1.cobIdBase, TPDO1.enabled, TPDO1.transmissionType, TPDO1.inhibitTimeMs, TPDO1.eventTimerMs],
    [null, null, true, 254, 1.5, 100],
  );
  assert.equal(TPDO1.dataBytes, 6); // 32 + 16 bits: sub-index 0 says only 2 entries count
});

test("contents of a PDO, with the names the device gives", () => {
  const { items } = pdos(read(`${ENCODER}\n[6004]\nParameterName=Position value\n[6030sub1]\nParameterName=Speed\n`)).TPDO1;
  assert.deepEqual(items.map(({ index, subIndex, length, name }) => [index, subIndex, length, name]), [
    [0x6004, 0, 32, "Position value"],
    [0x6030, 1, 16, "Speed"],
  ]);
});

test("COB-ID forms", () => {
  const { TPDO2, TPDO5, TPDO11, TPDO12, RPDO1 } = pdos(read(ENCODER));
  const id = (pdo) => model.effectiveCobId(pdo, 0x51);
  assert.deepEqual([TPDO2.enabled, id(TPDO2)], [false, 0x2d1]); // bit 31: disabled
  assert.deepEqual([TPDO5.enabled, id(TPDO5)], [false, null]); // none, and no default exists
  assert.equal(id(TPDO11), 0x681); // follows the node ID from another base
  assert.equal(id(TPDO12), 0x1f0); // fixed
  assert.equal(id(RPDO1), 0x251); // function code without $NODEID
});

test("short notation for mappings", () => {
  assert.equal(pdos(read(ENCODER)).RPDO1.dataBytes, 3); // 8 bits by default, 16 for entry 2
});

test("heartbeat and SYNC", () => {
  const { objects } = read(ENCODER);
  assert.equal(objects.find((object) => object.kind === "heartbeat").periodMs, 200);
  assert.equal(objects.find((object) => object.kind === "sync").periodMs, 20);
});

test("applying to a node keeps its ID, name and heartbeat, and the network's SYNC", () => {
  const network = model.createNetwork([]);
  let [managed] = model.addManager([network], network, model.createManager(network));
  const node = { ...model.createNode(managed, managed.managers[0]), nodeId: 81, name: "Boom angle" };
  node.objects = [model.createObject(model.addNode([managed], managed.managers[0], node)[0], node, "tpdo")];
  const filled = applyEds(managed, node, read(ENCODER));
  assert.deepEqual([filled.id, filled.nodeId, filled.name, filled.type], [node.id, 81, "Boom angle", "encoder"]);
  assert.equal(filled.objects.includes(node.objects[0]), false);
  assert.equal(filled.objects.some((object) => object.kind === "sync"), false); // the manager has it
  assert.equal(filled.device.notes.some((note) => note.includes("SYNC")), true);

  const heartbeat = { id: "h", kind: "heartbeat", periodMs: 500 };
  const silent = read(ENCODER.replace("DefaultValue=200\n", "DefaultValue=0\n"));
  assert.ok(applyEds(managed, { ...node, objects: [heartbeat] }, silent).objects.includes(heartbeat));
});

test("another device replaces the name and type that came from the first", () => {
  const network = model.createNetwork([]);
  const node = { ...model.createNode(network, model.createManager(network)) };
  const first = applyEds(network, node, read(ENCODER));
  const unknown = parseEds("[DeviceInfo]\nProductName=Other\n[1000]\nDefaultValue=0\n", "other.eds");
  const second = applyEds(network, first, unknown);
  assert.deepEqual([first.name, first.type, second.name, second.type], ["test - Encoder", "encoder", "other", "unspecified"]);
});

test("other files are refused", () => {
  assert.throws(() => read(`PK\0\0${ENCODER}`), /not a CANopen EDS/);
  assert.throws(() => read("[File]\nDescText=EtherNet/IP\n[Device]\nVendCode=1\n"), /not a CANopen EDS/);
  assert.throws(() => read(""), /not a CANopen EDS/);
});

test("older files in the Windows character set", () => {
  assert.equal(decodeEds(new Uint8Array([0x4d, 0xfc]).buffer), "Mü");
});
