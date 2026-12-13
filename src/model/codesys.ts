/**
 * Reads CAN networks, nodes and Modbus TCP servers from a CODESYS PLCopenXML export (seen with
 * V3.5 SP16).
 * Pure functions: the caller parses the XML and hands over the document.
 *
 * Every setting is a <Parameter>. For Object Dictionary entries, the
 * ParameterId holds the address: the index shifted left by 12 bits. For a
 * single sub-index, 0x10000000 is added and the sub-index is shifted left by 4.
 *
 *   0x01800000  PDO communication parameters of object 0x1800 (a struct)
 *   0x11A00010  first mapping entry of object 0x1A00 (a struct)
 *   0x11A00011  the I/O channel of that entry: its description and variable
 *   0x11018020  object 0x1018 sub-index 2, the product code
 *
 * Buses, managers and J1939 ECUs use small ParameterIds of their own instead.
 *
 * Every device sits in a <configuration>, which also holds the devices below
 * it. What a device is follows from its connectors: a manager is a child on
 * "Common.CANbus" and offers "Common.CANopen" or "Common.J1939" to its nodes.
 */
import { PROFILE_TYPES, type EdsDevice } from "./eds.ts";
import {
  ADDRESS_RANGE,
  BAUD_RATES,
  PROTOCOLS,
  defaultCobId,
  deviceName,
  isPdo,
  type AnyNetwork,
  type CanNode,
  type DeviceInfo,
  type Manager,
  type MappedItem,
  type Network,
  type NodeObject,
  type Pdo,
  type Protocol,
} from "./network.ts";
import { isModbus, type CodesysModbus } from "./modbus.ts";
import { readProgram, type Program } from "./program.ts";

export type CodesysNode = {
  /** Id of the device in the CODESYS project. Stays the same between exports. */
  objectId: string | null;
  name: string;
  /** Source address for a J1939 ECU. */
  nodeId: number;
  /** EDS file the device was installed from. Often missing. */
  edsFile: string | null;
  vendorId: number | null;
  productCode: number | null;
  profile: number | null;
  objects: NodeObject[];
};

export type CodesysManager = {
  protocol: Protocol;
  name: string;
  /** null for J1939, where the manager has no address. */
  nodeId: number | null;
  /** The SYNC and heartbeat it sends. */
  objects: NodeObject[];
  nodes: CodesysNode[];
};

export type CodesysNetwork = {
  objectId: string | null;
  name: string;
  /** bit/s */
  baudRate: number;
  managers: CodesysManager[];
};

const INTERFACES: Record<Protocol, string> = { canopen: "Common.CANopen", j1939: "Common.J1939" };
const BUS = "Common.CANbus";

const OBJECT = (index: number) => index * 0x1000;
const SUB_INDEX = (index: number, sub: number) => 0x10000000 + index * 0x1000 + sub * 0x10;

const elements = (parent: Document | Element, tag: string) => Array.from(parent.getElementsByTagName(tag));
const childElement = (parent: Element, tag: string) =>
  Array.from(parent.childNodes).find((node) => node.nodeName === tag) as Element | undefined;
const textOf = (element: Element | undefined) => element?.textContent?.trim() ?? "";

/** Decimal, or hexadecimal written as 16#1D1. */
function parseNumber(text: string): number | null {
  const value = text.replace(/_/g, "");
  if (/^16#[0-9a-f]+$/i.test(value)) return parseInt(value.slice(3), 16);
  return /^\d+$/.test(value) ? parseInt(value, 10) : null;
}

/** '$NODEID+16#180' gives 0x180. null for a fixed COB-ID. */
function parseBase(text: string): number | null {
  const terms = text.replace(/'/g, "").split("+").map((term) => term.trim());
  if (!terms.some((term) => term.toUpperCase() === "$NODEID")) return null;
  return terms.reduce((sum, term) => sum + (parseNumber(term) ?? 0), 0);
}

const connects = (device: Element, name: string, asChild: boolean) =>
  elements(device, "Connector").some(
    (connector) => connector.getAttribute("interface") === name && (connector.getAttribute("role") === "child") === asChild,
  );

/** The <configuration> around a device, which also holds the devices below it. */
function configurationOf(device: Element): Element | null {
  let element = device.parentNode as Element | null;
  while (element && element.nodeName !== "configuration") element = element.parentNode as Element | null;
  return element;
}

const devicesBelow = (device: Element): Element[] => {
  const configuration = configurationOf(device);
  return configuration ? elements(configuration, "Device").filter((other) => other !== device) : [];
};

/** The id and name sit next to the device, outside its own element. */
function identify(device: Element): { objectId: string | null; name: string } {
  const configuration = configurationOf(device);
  // The devices below have an id as well, so take the one that belongs here.
  const idElement =
    configuration &&
    elements(configuration, "ObjectId").find((element) => {
      let parent = element.parentNode;
      while (parent && parent.nodeName !== "configuration") parent = parent.parentNode;
      return parent === configuration;
    });
  const objectId = (idElement && textOf(idElement)) || null;
  const object = elements(device.ownerDocument!, "Object").find((item) => item.getAttribute("ObjectId") === objectId);
  return { objectId, name: object?.getAttribute("Name") ?? configuration?.getAttribute("name") ?? "" };
}

/**
 * Looks up settings by ParameterId. Connectors number their parameters
 * separately, so for a device with several the interface must be given.
 */
function readParameters(device: Element, connector?: string) {
  const sources = connector
    ? elements(device, "Connector").filter((item) => item.getAttribute("interface") === connector)
    : [device];
  const parameters = new Map<number, Element>();
  for (const parameter of sources.flatMap((source) => elements(source, "Parameter"))) {
    parameters.set(Number(parameter.getAttribute("ParameterId")), parameter);
  }
  const valueOf = (id: number) => {
    const parameter = parameters.get(id);
    return parameter ? textOf(childElement(parameter, "Value")) : "";
  };
  return {
    parameters,
    valueOf,
    numberOf: (id: number) => parseNumber(valueOf(id)),
    isTrue: (id: number) => valueOf(id).toUpperCase() === "TRUE",
  };
}

/**
 * The I/O channel of a mapped item, as shown on the I/O mapping page in
 * CODESYS. Every channel lists its separate bits too, whether used or not.
 * CODESYS leaves channels out that are disabled.
 */
function readChannel(channel: Element | undefined): Pick<MappedItem, "description" | "variable" | "bits"> {
  if (!channel) return { description: "", variable: "", bits: [] };
  const value = childElement(channel, "Value");
  const mapping = childElement(channel, "Mapping");
  // The names of the bits end in the bit number: "..._4".
  const partsOf = (element: Element | undefined) =>
    new Map(element ? elements(element, "Element").map((part) => [Number(/_(\d+)$/.exec(part.getAttribute("name") ?? "")?.[1]), part]) : []);
  const values = partsOf(value);
  const variables = partsOf(mapping);
  const bits = [...new Set([...values.keys(), ...variables.keys()])]
    .filter(Number.isInteger)
    .sort((a, b) => a - b)
    .map((bit) => ({ bit, description: values.get(bit)?.getAttribute("desc")?.trim() ?? "", variable: textOf(variables.get(bit)) }))
    .filter(({ description, variable }) => description || variable);
  return {
    description: textOf(childElement(channel, "Description")),
    // Either the whole item is mapped to a variable, or its separate bits are.
    variable: variables.size > 0 ? "" : textOf(mapping),
    bits,
  };
}

function readNode(device: Element): CodesysNode | null {
  const { parameters, valueOf, numberOf } = readParameters(device);
  const idParameter = [...parameters.values()].find((item) => item.getAttribute("type")?.endsWith("RangeNodeID"));
  const nodeId = idParameter ? parseNumber(textOf(childElement(idParameter, "Value"))) : null;
  if (nodeId === null || nodeId < 1 || nodeId > 127) return null;

  /** A named field of a struct parameter. */
  const field = (parameter: Element, name: string) =>
    parseNumber(textOf(elements(parameter, "Element").find((element) => element.getAttribute("name") === name)));

  function readPdos(kind: Pdo["kind"], nodeId: number): Pdo[] {
    const [communication, mapping] = kind === "tpdo" ? [0x1800, 0x1a00] : [0x1400, 0x1600];
    const pdos: Pdo[] = [];
    for (let offset = 0; offset < 512; offset++) {
      const parameter = parameters.get(OBJECT(communication + offset));
      const entry = parameter && field(parameter, "COBID");
      if (!parameter || entry === null || entry === undefined) continue;

      const items: MappedItem[] = [];
      for (let sub = 1; sub <= 64; sub++) {
        const mapped = parameters.get(SUB_INDEX(mapping + offset, sub));
        const length = mapped && field(mapped, "ObjectLength");
        if (!mapped || !length) continue;
        items.push({
          index: field(mapped, "Index") ?? 0,
          subIndex: field(mapped, "SubIndex") ?? 0,
          length,
          name: textOf(childElement(mapped, "Name")),
          ...readChannel(parameters.get(SUB_INDEX(mapping + offset, sub) + 1)),
        });
      }
      const bits = items.reduce((sum, item) => sum + item.length, 0);

      const pdo: Pdo = {
        id: crypto.randomUUID(),
        kind,
        name: "",
        number: offset + 1,
        cobId: null,
        cobIdBase: null,
        enabled: entry < 2 ** 31, // bit 31 set means disabled
        dataBytes: Math.min(Math.ceil(bits / 8), 8),
        transmissionType: field(parameter, "TransmissionType") ?? 255,
        // Taken as the raw Object Dictionary value, in steps of 0.1 ms.
        inhibitTimeMs: (field(parameter, "InhibitTime") ?? 0) / 10,
        eventTimerMs: field(parameter, "EventTimer") ?? 0,
        periodMs: null,
        items,
      };
      // Keep a COB-ID that follows the node ID as such, and any other as fixed.
      const base = parseBase(valueOf(OBJECT(communication + offset) + 1));
      if (base !== null && base + nodeId !== defaultCobId(pdo, nodeId)) pdo.cobIdBase = base;
      const cobId = entry % 0x800;
      if (cobId !== 0 && cobId !== defaultCobId(pdo, nodeId)) pdo.cobId = cobId;
      pdos.push(pdo);
    }
    return pdos;
  }

  const objects: NodeObject[] = [...readPdos("tpdo", nodeId), ...readPdos("rpdo", nodeId)];
  const heartbeatMs = numberOf(OBJECT(0x1017));
  if (heartbeatMs) objects.push({ id: crypto.randomUUID(), kind: "heartbeat", periodMs: heartbeatMs });

  const deviceType = numberOf(OBJECT(0x1000));

  return {
    ...identify(device),
    nodeId,
    edsFile: /File=([^,]+)/.exec(textOf(elements(device, "Version")[0]))?.[1].trim().replace(/^.*[\\/]/, "") ?? null,
    vendorId: numberOf(SUB_INDEX(0x1018, 1)),
    productCode: numberOf(SUB_INDEX(0x1018, 2)),
    profile: deviceType ? deviceType % 0x10000 || null : null,
    objects,
  };
}

/** A J1939 ECU. Its messages (PGNs) are in the export, but not modelled yet. */
function readEcu(device: Element): CodesysNode | null {
  const address = readParameters(device).numberOf(0);
  const { min, max } = ADDRESS_RANGE.j1939;
  if (address === null || address < min || address > max) return null;
  return {
    ...identify(device),
    nodeId: address,
    edsFile: null,
    vendorId: null,
    productCode: null,
    profile: null,
    objects: [],
  };
}

function readManager(device: Element, protocol: Protocol): CodesysManager {
  const children = devicesBelow(device).filter((item) => connects(item, INTERFACES[protocol], true));
  const { name } = identify(device);
  if (protocol === "j1939") {
    return { protocol, name, nodeId: null, objects: [], nodes: children.map(readEcu).filter((node) => node !== null) };
  }

  const { numberOf, isTrue } = readParameters(device, BUS);
  const objects: NodeObject[] = [];
  const syncUs = numberOf(0x100);
  if (isTrue(0x101) && syncUs) {
    const cobId = numberOf(0x102);
    objects.push({ id: crypto.randomUUID(), kind: "sync", cobId: cobId === 0x80 ? null : cobId, periodMs: syncUs / 1000 });
  }
  const heartbeatMs = numberOf(0x110);
  if (isTrue(0x111) && heartbeatMs) objects.push({ id: crypto.randomUUID(), kind: "heartbeat", periodMs: heartbeatMs });
  // CODESYS uses 127 unless it is changed.
  const nodeId = numberOf(0x120) ?? numberOf(0x112) ?? 127;
  return { protocol, name, nodeId, objects, nodes: children.map(readNode).filter((node) => node !== null) };
}

function readNetwork(device: Element): CodesysNetwork {
  const identity = identify(device);
  const kbits = readParameters(device, BUS).numberOf(0);
  if (kbits === null || !BAUD_RATES.includes(kbits * 1000)) {
    throw new Error(`${identity.name} has an unsupported baud rate (${kbits ?? "none"} kbit/s).`);
  }
  const below = devicesBelow(device).filter((item) => connects(item, BUS, true));
  const managers = (Object.keys(INTERFACES) as Protocol[]).flatMap((protocol) => {
    const found = below.filter((item) => connects(item, INTERFACES[protocol], false));
    if (found.length > 1) throw new Error(`${identity.name} has more than one ${PROTOCOLS[protocol].managerName}.`);
    return found.map((item) => readManager(item, protocol));
  });
  return { ...identity, baudRate: kbits * 1000, managers };
}

// --- Modbus TCP ----------------------------------------------------------

const ETHERNET = "Common.Ethernet";
/** Device type of "ModbusTCP Slave Device", where the controller is the server. */
const MODBUS_SERVER_TYPE = "115";

const isModbusServer = (device: Element) => textOf(elements(device, "Type")[0]) === MODBUS_SERVER_TYPE;

/**
 * An Ethernet adapter with the Modbus servers below it. CODESYS names both
 * tables from the client's side: the holding registers are inputs of the
 * program, and the input registers are its outputs.
 */
function readModbus(adapter: Element): CodesysModbus {
  // "[192,168,1,80]"
  const address = (readParameters(adapter, ETHERNET).valueOf(0).match(/\d+/g) ?? []).join(".");
  const servers = devicesBelow(adapter).filter(isModbusServer).map((device) => {
    const { parameters, numberOf } = readParameters(device);
    const start = (name: string) => {
      const addresses = parameters.get(20);
      const element = addresses && elements(addresses, "Element").find((item) => item.getAttribute("name") === name);
      return parseNumber(textOf(element)) ?? 0;
    };
    const variable = (id: number) => {
      const channel = parameters.get(id);
      return channel ? textOf(childElement(channel, "Mapping")) : "";
    };
    return {
      ...identify(device),
      port: numberOf(6) ?? 502,
      areas: [
        { table: "holding" as const, start: start("HoldingRegister"), size: numberOf(3) ?? 0, variable: variable(1000) },
        { table: "input" as const, start: start("InputRegister"), size: numberOf(4) ?? 0, variable: variable(2000) },
      ].filter(({ size }) => size > 0),
    };
  });
  return { ...identify(adapter), address, servers };
}

export type CodesysExport = {
  networks: CodesysNetwork[];
  nodes: CodesysNode[];
  modbus: CodesysModbus[];
  /** Data types and global variables, when the export has them. */
  program: Program | null;
};

/**
 * An export of a CAN bus gives networks. An export of single nodes doesn't say
 * which bus they are on, and gives nodes only.
 *
 * Throws an Error with a readable message when there is nothing to import.
 */
export function readCodesys(document: Document, fileName: string): CodesysExport {
  const isExport = document.documentElement?.nodeName === "project";
  const devices = isExport ? elements(document, "Device") : [];
  const networks = devices.filter((device) => connects(device, BUS, false)).map(readNetwork);
  const modbus = devices
    .filter((device) => connects(device, ETHERNET, false) && devicesBelow(device).some(isModbusServer))
    .map(readModbus);
  const program = isExport ? readProgram(document) : null;
  if (networks.length > 0) return { networks, nodes: [], modbus, program };

  // Without its bus there is no baud rate, so don't import half a network.
  if (devices.some((device) => connects(device, BUS, true))) {
    throw new Error(`${fileName} has a manager without its CAN bus. Export the CAN bus above the manager.`);
  }
  const nodes = devices
    .filter((device) => connects(device, INTERFACES.canopen, true))
    .map(readNode)
    .filter((node) => node !== null);
  if (nodes.length === 0 && modbus.length === 0 && !program) {
    throw new Error(`${fileName} has no CAN networks, CANopen nodes, Modbus TCP slaves or data types exported from CODESYS.`);
  }
  return { networks, nodes, modbus, program };
}

/**
 * Adds an imported node to a manager. A node imported earlier from the same
 * CODESYS device is updated. Any other node is added even when its node ID is
 * taken, because that is a mistake in the project that should be seen.
 *
 * `known` is the matching device from the library. It only supplies the name
 * and details: all settings come from the export.
 */
export function addCodesysNode<T extends Manager>(
  manager: T,
  imported: CodesysNode,
  known: EdsDevice | null,
  fileName: string,
): { manager: T; nodeId: string } {
  const { objectId, nodeId } = imported;
  const type = known?.type ?? PROFILE_TYPES[imported.profile ?? 0] ?? "unspecified";
  // "Node_81" only repeats the node ID, so the device name says more.
  const ownName = /^node[ _-]?\d*$/i.test(imported.name) ? "" : imported.name;
  const eds = imported.edsFile ?? "";
  const device: DeviceInfo | null = known
    ? { ...known.info, notes: [] }
    : eds
      ? { fileName: eds, name: deviceName(eds, type), vendor: "", product: "", profile: imported.profile, baudRates: [], notes: [] }
      : null;

  const existing = objectId ? manager.nodes.find((node) => node.codesys?.objectId === objectId) : undefined;
  // PDO names, entered periods and a SYNC producer are not in the export, so they are kept.
  const objects = imported.objects.map((object) => {
    if (!isPdo(object)) return object;
    const before = existing?.objects.filter(isPdo).find((pdo) => pdo.kind === object.kind && pdo.number === object.number);
    return before ? { ...object, id: before.id, name: before.name, periodMs: before.periodMs } : object;
  });
  const node: CanNode = {
    id: existing?.id ?? crypto.randomUUID(),
    name: existing?.name || ownName || device?.name || "",
    type,
    device,
    codesys: { objectId, fileName },
    nodeId,
    objects: [...(existing?.objects.filter((object) => object.kind === "sync") ?? []), ...objects],
  };
  const nodes = existing ? manager.nodes.map((item) => (item === existing ? node : item)) : [...manager.nodes, node];
  return { manager: { ...manager, nodes }, nodeId: node.id };
}

/**
 * Adds an imported network with everything on it. A network imported earlier
 * from the same CODESYS bus is updated: names given here are kept, and so are
 * nodes that are not in the export.
 */
export function addCodesysNetwork(
  networks: AnyNetwork[],
  imported: CodesysNetwork,
  findKnown: (node: CodesysNode) => EdsDevice | null,
  fileName: string,
): { networks: AnyNetwork[]; networkId: string } {
  const { objectId } = imported;
  const existing = objectId
    ? networks.find((network): network is Network => !isModbus(network) && network.codesys?.objectId === objectId)
    : undefined;

  const managers = imported.managers.map((item): Manager => {
    const before = existing?.managers.find((manager) => manager.protocol === item.protocol);
    const common = {
      id: before?.id ?? crypto.randomUUID(),
      name: before?.name ?? (item.name || PROTOCOLS[item.protocol].managerName),
      nodes: before?.nodes ?? [],
    };
    const manager: Manager =
      item.protocol === "canopen"
        ? { ...common, protocol: "canopen", nodeId: item.nodeId ?? 127, objects: item.objects }
        : { ...common, protocol: "j1939" };
    return item.nodes.reduce((result, node) => addCodesysNode(result, node, findKnown(node), fileName).manager, manager);
  });
  const notInExport = existing?.managers.filter((old) => !managers.some((manager) => manager.id === old.id)) ?? [];

  const network: Network = {
    id: existing?.id ?? crypto.randomUUID(),
    name: existing?.name ?? (imported.name || "CAN network"),
    baudRate: imported.baudRate,
    managers: [...managers, ...notInExport],
    codesys: { objectId, fileName },
  };
  return {
    networks: existing ? networks.map((item) => (item === existing ? network : item)) : [...networks, network],
    networkId: network.id,
  };
}
