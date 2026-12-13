import { DOMParser } from "@xmldom/xmldom";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readCodesys } from "../src/model/codesys.ts";
import * as modbus from "../src/model/modbus.ts";
import * as model from "../src/model/network.ts";
import * as exchange from "../src/model/exchange.ts";
import { layoutOf } from "../src/model/program.ts";
import { search } from "../src/model/search.ts";

// Made up for this test, with the structure of CODESYS V3.5 SP16 exports.
const read = (xml) => readCodesys(new DOMParser().parseFromString(`<project>${xml}</project>`, "text/xml"), "x.xml");
const derived = (name) => `<derived name="${name}" />`;
const array = (lower, upper, type) => `<array><dimension lower="${lower}" upper="${upper}" /><baseType>${type}</baseType></array>`;
const variable = ([name, type, comment = "", initial]) =>
  `<variable name="${name}"><type>${type}</type>${initial ? `<initialValue><simpleValue value="${initial}" /></initialValue>` : ""}
   <documentation><xhtml>${comment}</xhtml></documentation></variable>`;
const struct = (name, members, pack) =>
  `<dataType name="${name}"><baseType><struct>${members.map(variable).join("")}</struct></baseType>
   ${pack ? `<addData><data><Attributes><Attribute Name="pack_mode" Value="${pack}" /></Attributes></data></addData>` : ""}</dataType>`;
const globals = (name, members) => `<globalVars name="${name}">${members.map(variable).join("")}</globalVars>`;

const program = (laptop, extra = "", pack = 2) =>
  read(
    struct("Rx", [["LaptopRaw", array("0", "(Link.Words - 1)", "<WORD />")], ["Laptop", derived("Laptop")]]) +
      struct("Laptop", laptop, pack) +
      extra +
      globals("Link", [["Words", "<UINT />", "", "10"]]) +
      globals("Inbound", [["Modbus", derived("Rx")]]),
  ).program;
const VARIABLE = "Application.Inbound.Modbus.LaptopRaw";
const places = (...args) => layoutOf(program(...args), VARIABLE).fields.map(({ path, startByte }) => [path, startByte]);

const parameter = (id, value, more = "") => `<Parameter ParameterId="${id}"><Value>${value}</Value>${more}</Parameter>`;
const device = (name, type, connectors, below = "") => `<configuration name="${name}"><addData>
  <data><Device><DeviceType><DeviceIdentification><Type>${type}</Type></DeviceIdentification>${connectors}</DeviceType></Device></data>
  ${below}<data><ObjectId>id-${name}</ObjectId></data></addData></configuration>`;
const connector = (role, parameters) =>
  `<Connector interface="Common.Ethernet" ${role}><HostParameterSet>${parameters}</HostParameterSet></Connector>`;
const exported = (size = 10) =>
  read(
    device("Ethernet", 110, connector("", parameter(0, "[192,168,1,80]")),
      device("Slave", 115, connector('role="child"',
        parameter(3, size) + parameter(4, 4) + parameter(6, 502) +
        `<Parameter ParameterId="20"><Value><Element name="HoldingRegister">100</Element></Value></Parameter>` +
        parameter(1000, "", `<Mapping>${VARIABLE}</Mapping>`) + parameter(2000, "")))),
  ).modbus;
const imported = (networks = [], size) => modbus.addCodesysModbus(networks, exported(size)[0], "x.xml").networks;

const LAPTOP = [
  ["Status", "<WORD />", " 0     bit0 logging, bit1 drive connected"],
  ["Key", '<string length="3" />'],
  ["Capacity", "<ULINT />", " 1-4   bytes"],
];

test("pack_mode 2 places values on whole registers, without it there are gaps", () => {
  const members = [["A", "<BYTE />"], ["B", "<ULINT />"], ["C", "<WORD />"]];
  assert.deepEqual(places(members), [["A", 0], ["B", 2], ["C", 10]]);
  assert.deepEqual(places(members, "", 1), [["A", 0], ["B", 1], ["C", 9]]);
  assert.deepEqual(places(members, "", null), [["A", 0], ["B", 8], ["C", 16]]);
  // Filled up to a multiple of its alignment.
  assert.equal(layoutOf(program(members, "", null), VARIABLE).bytes, 24);
});

test("a string takes one byte more than its length", () => {
  assert.deepEqual(places(LAPTOP), [["Status", 0], ["Key", 2], ["Capacity", 6]]);
});

test("structs in arrays are taken apart, plain arrays are not", () => {
  const sample = struct("Sample", [["Time", "<UDINT />"], ["Value", "<REAL />"], ["Flags", "<WORD />"]], 2);
  const members = [["Samples", array("1", "2", derived("sample"))], ["Spare", array("0", "Link.Words", "<WORD />")]];
  const layout = layoutOf(program(members, sample), VARIABLE);
  assert.deepEqual(layout.fields.map(({ path, startByte }) => [path, startByte]), [
    ["Samples[1].Time", 0], ["Samples[1].Value", 4], ["Samples[1].Flags", 8],
    ["Samples[2].Time", 10], ["Samples[2].Value", 14], ["Samples[2].Flags", 18], ["Spare", 20],
  ]);
  assert.equal(layout.fields.at(-1).type, "ARRAY[0..10] OF WORD");
  assert.equal(layout.bytes, 42);
});

test("a missing type says which, and another program gives nothing", () => {
  assert.throws(() => places([["A", derived("Other")]]), /Laptop.*Other is not in the export/);
  assert.equal(layoutOf(program(LAPTOP), "Application.Outbound.Modbus.LaptopRaw"), null);
});

test("a comment can start with a position", () => {
  assert.deepEqual(modbus.readComment(" 2      bit0 record, bit1 test running"), {
    description: "bit0 record, bit1 test running",
    statedWord: 2,
    bits: [{ bit: 0, description: "record" }, { bit: 1, description: "test running" }],
  });
  assert.deepEqual(modbus.readComment(" 12-15 bytes"), { description: "bytes", statedWord: 12, bits: [] });
  assert.equal(modbus.readComment("28-29").statedWord, 28);
  assert.deepEqual(modbus.readComment("5 ms after the start"), { description: "5 ms after the start", statedWord: null, bits: [] });
});

test("a Modbus TCP slave is read with its address, port and registers", () => {
  const [network] = imported();
  assert.equal(network.address, "192.168.1.80");
  assert.equal(network.servers[0].port, 502);
  assert.deepEqual(network.servers[0].areas.map(({ table, start, size, variable }) => [table, start, size, variable]), [
    ["holding", 100, 10, VARIABLE],
    ["input", 0, 4, ""],
  ]);
});

test("the program gives the registers their names, and differences are flagged", () => {
  const { networks, areaId } = modbus.addProgram(imported(), program(LAPTOP), "code.xml");
  const [area] = networks[0].servers[0].areas;
  assert.equal(areaId, area.id);
  assert.deepEqual(area.registers.map((register) => modbus.registerAddress(area, register)), ["100", "101-102", "103-106"]);
  assert.equal(modbus.referenceNumber(area, area.registers[0]), "40101");
  const problems = modbus.findModbusProblems(networks[0]);
  assert.match(problems.get(area.id), /takes 7 registers, but there are 10/);
  assert.match(problems.get(area.registers[2].id), /says word 1, but it starts at word 3/);
  assert.equal(problems.size, 2);
});

test("registers past the end are flagged", () => {
  const { networks } = modbus.addProgram(imported([], 5), program(LAPTOP), "code.xml");
  const [area] = networks[0].servers[0].areas;
  assert.match(modbus.findModbusProblems(networks[0]).get(area.registers[2].id), /Past the last register, 104/);
});

test("importing again keeps ids, names and registers", () => {
  const [first] = modbus.addProgram(imported(), program(LAPTOP), "code.xml").networks;
  const again = imported([{ ...first, name: "Laptop link", servers: first.servers.map((server) => ({ ...server, pollMs: 20, cycleMs: 20, sampleMs: 5, batchSize: 16 })) }]);
  assert.equal(again.length, 1);
  assert.equal(again[0].name, "Laptop link");
  assert.deepEqual(again[0].servers, [{ ...first.servers[0], pollMs: 20, cycleMs: 20, sampleMs: 5, batchSize: 16 }]);
});

test("requests follow the limits of Modbus", () => {
  const needed = (table, size) => modbus.requestsNeeded({ table, size });
  assert.deepEqual([needed("input", 125), needed("input", 126), needed("holding", 123), needed("holding", 124)], [1, 2, 1, 2]);
});

test("a table that takes more than one request is flagged", () => {
  const problem = (table, size) => {
    const area = { id: "a", table, start: 0, size, variable: "", layout: null, registers: [] };
    return modbus.findModbusProblems({ servers: [{ areas: [area] }] }).get("a");
  };
  assert.equal(problem("input", 125), undefined);
  assert.equal(problem("input", 126), "One request can read 125 registers, so 126 take 2.");
  assert.equal(problem("holding", 123), undefined);
  assert.equal(problem("holding", 124), "One request can write 123 registers, so 124 take 2.");
});

const mapped = (size, ...registers) => ({
  id: "a", table: "input", start: 0, size, variable: "", layout: null,
  registers: registers.map(([name, word, words]) => ({ id: name, name, type: "", description: "", statedWord: null, startByte: word * 2, bytes: words * 2, bits: [] })),
});
const blocks = (row) => row.blocks.map(({ register, from, to, continued, continues, level, levels }) => [register.name, from, to, continued, continues, level, levels]);

test("the register map cuts values at the end of a row", () => {
  const rows = modbus.mapRows(mapped(20, ["A", 8, 4], ["B", 12, 1]), 10);
  assert.deepEqual(rows.map(blocks), [
    [["A", 16, 20, false, true, 0, 1]],
    [["A", 0, 4, true, false, 0, 1], ["B", 4, 6, false, false, 0, 1]],
  ]);
});

test("the register map puts overlapping values above each other", () => {
  const [row] = modbus.mapRows(mapped(10, ["A", 0, 2], ["B", 1, 1], ["C", 5, 1]), 10);
  assert.deepEqual(blocks(row), [["A", 0, 4, false, false, 0, 2], ["B", 2, 4, false, false, 1, 2], ["C", 10, 12, false, false, 0, 1]]);
});

test("the register map takes empty rows together, and goes on past the end", () => {
  const places = (area) => modbus.mapRows(area, 10).map((row) => (row.kind === "gap" ? [row.from, row.to] : row.word));
  assert.deepEqual(places(mapped(65, ["A", 0, 1], ["B", 30, 1])), [0, 10, 20, 30, [40, 64]]);
  assert.deepEqual(places(mapped(5, ["A", 12, 1])), [0, 10]);
});

test("spare and unused registers are counted apart", () => {
  assert.deepEqual(modbus.registerUse(mapped(10, ["A", 0, 2], ["Spare", 2, 3], ["Past", 9, 4])), { data: 3, spare: 3, free: 4 });
  const spare = (name) => modbus.isSpare({ name });
  assert.deepEqual(["Spare", "Head._reserved2", "Unused", "SpareParts", "Compare"].map(spare), [true, true, true, false, false]);
});

test("a value waits for the PLC task and then for the poll", () => {
  const worst = (pollMs, cycleMs) => {
    const paths = exchange.eventsBetween(0, 10000, pollMs).map((poll) => exchange.valuePath({ pollMs, cycleMs, batch: null }, poll)).filter(Boolean);
    return Math.max(...paths.map(({ changedMs, readMs }) => readMs - changedMs));
  };
  assert.deepEqual(exchange.valuePath({ pollMs: 20, cycleMs: 20, batch: null }, 40), { changedMs: 0, writtenMs: 20, readMs: 40 });
  for (const [poll, cycle] of [[20, 20], [50, 20], [5, 20], [30, 20], [1000, 10]]) {
    assert.equal(worst(poll, cycle), modbus.dataAge({ pollMs: poll, cycleMs: cycle }));
  }
  // Polled again before the PLC wrote anything.
  assert.equal(exchange.valuePath({ pollMs: 5, cycleMs: 20, batch: null }, 30), null);
});

test("samples in batches are older, and are lost when polled too slowly", () => {
  const timing = (pollMs) => ({ pollMs, cycleMs: 20, batch: { sampleMs: 5, size: 16 } });
  const [first, second] = exchange.simulateBatches(timing(20), 2);
  assert.deepEqual(first, { number: 1, firstMs: 0, lastMs: 75, writtenMs: 80, readMs: 100 });
  assert.deepEqual(second, { number: 2, firstMs: 80, lastMs: 155, writtenMs: 160, readMs: 180 });
  assert.deepEqual(exchange.sampleAge(timing(20)), { oldestMs: 100, newestMs: 25 });
  assert.deepEqual([20, 40, 60, 80, 100].map((poll) => exchange.fallsBehind(timing(poll))), [false, false, false, false, true]);
  assert.equal(exchange.sampleAge(timing(100)), null);
});

test("version 9 projects get empty batch settings", () => {
  const [network] = imported();
  const servers = network.servers.map(({ sampleMs, batchSize, ...server }) => server);
  const [read] = model.readProject({ version: 9, networks: [{ ...network, servers }] });
  assert.deepEqual([read.servers[0].sampleMs, read.servers[0].batchSize], [null, null]);
});

test("Modbus networks are saved, found, searched and removed beside CAN networks", () => {
  const can = model.createNetwork([]);
  const { networks } = modbus.addProgram(imported([can]), program(LAPTOP), "code.xml");
  assert.deepEqual(model.readProject({ version: model.PROJECT_VERSION, networks }), networks);

  const { id, servers } = networks[1];
  const register = servers[0].areas[0].registers[0];
  assert.deepEqual(model.pathTo(networks, register.id), [id, servers[0].id, servers[0].areas[0].id]);
  assert.equal(model.locate(networks, register.id), null);
  const [hit] = search(networks, "drive connected");
  assert.deepEqual([hit.id, hit.title, hit.address, hit.position], [register.id, "drive connected", "100", "bit 1"]);

  assert.deepEqual(model.removeItem(networks, servers[0].id)[1].servers, []);
  assert.deepEqual(model.removeItem(networks, id), [can]);
});

test("a network can be made by hand", () => {
  const network = modbus.createModbusNetwork([]);
  const server = modbus.createServer();
  const area = { ...modbus.createArea(server, "holding"), start: 100, size: 2 };
  const first = modbus.createRegister(area);
  const second = modbus.createRegister({ ...area, registers: [first] });
  assert.deepEqual([first.name, second.name], ["Register 100", "Register 101"]);
  assert.equal(modbus.createRegister({ ...area, registers: [first, second] }), null);

  const build = (registers) => [{ ...network, servers: [{ ...server, areas: [{ ...area, registers }] }] }];
  assert.equal(modbus.findModbusProblems(build([first, second])[0]).size, 0);
  // Two registers long, so it now covers the second one.
  const problems = modbus.findModbusProblems(build([{ ...first, type: "REAL", bytes: 4 }, second])[0]);
  assert.match(problems.get(first.id), /same registers as Register 101/);

  const networks = build([first, second]);
  const left = model.removeItem(networks, first.id);
  assert.deepEqual(left[0].servers[0].areas[0].registers, [second]);
  assert.equal(modbus.createArea(networks[0].servers[0], "holding"), null);
  assert.equal(model.replaceItem(networks, { ...second, name: "Speed" })[0].servers[0].areas[0].registers[1].name, "Speed");
});

test("only what was added by hand can be removed, and an import keeps it", () => {
  const { networks } = modbus.addProgram(imported(), program(LAPTOP), "code.xml");
  const [network] = networks;
  const [server] = network.servers;
  const can = (id) => modbus.canRemoveModbus(modbus.locateModbus(networks, id));
  assert.deepEqual([network.id, server.id, server.areas[0].id, server.areas[0].registers[0].id].map(can), [true, true, false, false]);
  const own = modbus.createServer();
  const again = imported([{ ...network, servers: [...network.servers, own] }]);
  assert.deepEqual(again[0].servers.map(({ id }) => id), [server.id, own.id]);
});

test("the worst data age is one poll and one PLC cycle, and timings survive an import", () => {
  const [network] = imported();
  const [server] = network.servers;
  assert.equal(modbus.dataAge(server), null);
  const timed = { ...server, pollMs: 20, cycleMs: 20 };
  assert.equal(modbus.dataAge(timed), 40);
  assert.deepEqual(imported([{ ...network, servers: [timed] }])[0].servers, [timed]);
});
