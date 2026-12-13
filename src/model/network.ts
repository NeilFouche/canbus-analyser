import { completeModbus, isModbus, modbusParentIds, locateModbus, type ModbusNetwork, type ModbusServer, type Register, type RegisterArea } from "./modbus.ts";

/**
 * The data model of a CAN bus: network > manager > node > object. Modbus is in
 * modbus.ts. A project can hold networks of both kinds.
 *
 * The network is the physical bus. A manager belongs to one protocol running
 * on that bus, and groups the nodes that speak it.
 *
 * Plain data and pure functions only. Nothing here knows about React, so it
 * can be tested from Node (npm test).
 */

/** Bit rates supported by CANopen (CiA 301), plus the common 100 kbit/s. */
export const BAUD_RATES = [1_000_000, 800_000, 500_000, 250_000, 125_000, 100_000, 50_000, 20_000, 10_000];

/** A CAN bus. */
export type Network = {
  id: string;
  name: string;
  /** bit/s. Set only here: everything on one bus must use the same rate. */
  baudRate: number;
  managers: Manager[];
  /** Where the network was imported from. null when it was added by hand. */
  codesys: CodesysOrigin | null;
};

export type AnyNetwork = Network | ModbusNetwork;

/** The id is null when the export didn't give one. */
export type CodesysOrigin = { objectId: string | null; fileName: string };

/**
 * The CANopen manager is itself a node on the bus, with its own node ID and
 * its own SYNC and heartbeat. It has no PDO list: the PDOs it sends are the
 * RPDOs of its nodes, so they are worked out instead of entered twice.
 */
export type CanopenManager = {
  id: string;
  protocol: "canopen";
  name: string;
  nodeId: number;
  objects: NodeObject[];
  nodes: CanNode[];
};

/**
 * J1939 has no bus master. This groups the J1939 ECUs on the network, the way
 * CODESYS does. Their messages (PGNs) are not modelled yet.
 */
export type J1939Manager = {
  id: string;
  protocol: "j1939";
  name: string;
  nodes: CanNode[];
};

export type Manager = CanopenManager | J1939Manager;
export type Protocol = Manager["protocol"];

export const PROTOCOLS: Record<Protocol, { label: string; managerName: string }> = {
  canopen: { label: "CANopen", managerName: "CANopen Manager" },
  j1939: { label: "J1939", managerName: "J1939 Manager" },
};

/** What kind of device a node is, as found in its EDS file. */
export const NODE_TYPES = {
  unspecified: "Not set",
  controller: "Controller",
  display: "Display",
  drive: "Drive",
  encoder: "Encoder",
  io: "I/O Module",
  sensor: "Sensor",
  valve: "Valve",
};
export type NodeType = keyof typeof NODE_TYPES;

/** What an imported EDS file said about the device. */
export type DeviceInfo = {
  fileName: string;
  /** Short name, such as "CR2042 - I/O Module". */
  name: string;
  vendor: string;
  product: string;
  /** CiA profile number, such as 401 for generic I/O. */
  profile: number | null;
  /** Rates the device supports, in bit/s. Empty when the file doesn't say. */
  baudRates: number[];
  /** What was missing from the file or filled in during the import. */
  notes: string[];
};

export type CanNode = {
  id: string;
  name: string;
  type: NodeType;
  /** null when not set up from an EDS file. */
  device: DeviceInfo | null;
  /** Where the node was imported from. null when it was added by hand. */
  codesys: CodesysOrigin | null;
  /**
   * CANopen node ID, 1 to 127, unique on the network including the manager.
   * Under a J1939 manager it is the source address, 0 to 253.
   */
  nodeId: number;
  objects: NodeObject[];
};

/**
 * TPDO and RPDO are named from the device's point of view: a TPDO is sent by
 * this node, an RPDO is received by it.
 */
/** A single bit of a mapped item that was given a name or a variable. */
export type MappedBit = { bit: number; description: string; variable: string };

/** One value carried by a PDO: an entry of its mapping (0x1600 or 0x1A00 and up). */
export type MappedItem = {
  /** The object in the device's dictionary that is sent, such as 0x6000 sub 1. */
  index: number;
  subIndex: number;
  /** Length in bits. */
  length: number;
  /** What the device calls it, such as "Analog Input IN 0". Empty when unknown. */
  name: string;
  /** What the user calls it, typed in the CODESYS I/O mapping. */
  description: string;
  /** The CODESYS variable it is mapped to. */
  variable: string;
  /** Only the bits with a description or a variable. */
  bits: MappedBit[];
};

export type Pdo = {
  id: string;
  kind: "tpdo" | "rpdo";
  name: string;
  /** 1 for TPDO1, which is object 0x1800. Up to 512. */
  number: number;
  /** null means the default COB-ID, which follows the node ID. */
  cobId: number | null;
  /**
   * Only when an EDS gives the device its own default: this number plus the
   * node ID. null means the CANopen default.
   */
  cobIdBase: number | null;
  enabled: boolean;
  dataBytes: number;
  /** 0 to 240 are SYNC-based, 254 and 255 are event-driven. */
  transmissionType: number;
  /** Shortest time between two sends. 0 is off. Stored by CANopen in 0.1 ms steps. */
  inhibitTimeMs: number;
  /** Sends at least this often. 0 is off. */
  eventTimerMs: number;
  /** How often it is sent, entered by the user. null means: follow the settings above. */
  periodMs: number | null;
  /** What is in the data, in the order it is sent. Empty when not known. */
  items: MappedItem[];
};

export type Heartbeat = { id: string; kind: "heartbeat"; periodMs: number };

/** At most one node on a network produces SYNC. */
export type Sync = { id: string; kind: "sync"; cobId: number | null; periodMs: number };

export type NodeObject = Pdo | Heartbeat | Sync;
export type ObjectKind = NodeObject["kind"];

/** Anything with a CANopen node ID that sends and receives. */
export type Station = CanopenManager | CanNode;

export const isManager = (station: Manager | CanNode): station is Manager => "protocol" in station;

/** An item on a CAN bus together with the items above it. */
export type Located =
  | { type: "network"; network: Network }
  | { type: "manager"; network: Network; manager: Manager }
  | { type: "node"; network: Network; manager: Manager; node: CanNode }
  | { type: "object"; network: Network; manager: Manager; owner: Station; object: NodeObject };

export function locate(networks: AnyNetwork[], id: string | null): Located | null {
  for (const network of networks) {
    if (isModbus(network)) continue;
    if (network.id === id) return { type: "network", network };
    for (const manager of network.managers) {
      if (manager.id === id) return { type: "manager", network, manager };
      for (const owner of stationsOf(manager)) {
        if (owner.id === id && !isManager(owner)) return { type: "node", network, manager, node: owner };
        const object = owner.objects.find((item) => item.id === id);
        if (object) return { type: "object", network, manager, owner, object };
      }
    }
  }
  return null;
}

/** Ids of the items above the one with this id, from the network down. */
export const pathTo = (networks: AnyNetwork[], id: string | null): string[] =>
  [...parentIds(locate(networks, id)), ...modbusParentIds(locateModbus(networks, id))];

function parentIds(item: Located | null): string[] {
  switch (item?.type) {
    case "manager":
      return [item.network.id];
    case "node":
      return [item.network.id, item.manager.id];
    case "object": {
      const managerPath = [item.network.id, item.manager.id];
      return isManager(item.owner) ? managerPath : [...managerPath, item.owner.id];
    }
    default:
      return [];
  }
}

/** The manager, when it is itself on the bus, and its nodes. */
const stationsOf = (manager: Manager): Station[] =>
  manager.protocol === "canopen" ? [manager, ...manager.nodes] : manager.nodes;

/** Everything that speaks CANopen on the network. */
export const stations = (network: Network): Station[] =>
  network.managers.filter((manager) => manager.protocol === "canopen").flatMap(stationsOf);

export const hasSync = (station: Station) => station.objects.some((object) => object.kind === "sync");

/**
 * Why an address can't be used, or null when it can. CANopen node IDs are
 * shared by the whole network, J1939 source addresses by their manager.
 */
export function addressProblem(network: Network, manager: Manager, stationId: string, address: number): string | null {
  const isCanopen = manager.protocol === "canopen";
  const others = isCanopen ? stations(network) : stationsOf(manager);
  if (!others.some((other) => other.id !== stationId && other.nodeId === address)) return null;
  return isCanopen
    ? `node ID ${address} is already used on this network`
    : `source address ${address} is already used`;
}

export const ADDRESS_RANGE: Record<Protocol, { min: number; max: number }> = {
  canopen: { min: 1, max: 127 },
  j1939: { min: 0, max: 253 },
};

// --- CANopen rules -------------------------------------------------------

export const isPdo = (object: NodeObject): object is Pdo => object.kind === "tpdo" || object.kind === "rpdo";

/**
 * Default COB-ID from the CANopen predefined connection set (CiA 301):
 * 0x180 + node for TPDO1, 0x200 + node for RPDO1, then 0x100 further for each
 * next PDO. Only PDO 1 to 4 have a default.
 */
export function defaultCobId(object: NodeObject, nodeId: number): number | null {
  switch (object.kind) {
    case "sync":
      return 0x080;
    case "heartbeat":
      return 0x700 + nodeId;
    case "tpdo":
    case "rpdo":
      if (object.cobIdBase !== null) return object.cobIdBase + nodeId;
      if (object.number > 4) return null;
      return (object.kind === "tpdo" ? 0x180 : 0x200) + (object.number - 1) * 0x100 + nodeId;
  }
}

export function effectiveCobId(object: NodeObject, nodeId: number): number | null {
  const own = object.kind === "heartbeat" ? null : object.cobId;
  return own ?? defaultCobId(object, nodeId);
}

/** Object Dictionary index holding the object's settings. */
export function dictionaryIndex(object: NodeObject): number {
  switch (object.kind) {
    case "sync":
      return 0x1005;
    case "heartbeat":
      return 0x1017;
    case "tpdo":
      return 0x1800 + object.number - 1;
    case "rpdo":
      return 0x1400 + object.number - 1;
  }
}

export function isValidTransmissionType(value: number): boolean {
  // 241 to 251 are reserved. 252 and 253 answer remote requests, which
  // CANopen advises against. They can come from an EDS but not be typed in.
  return Number.isInteger(value) && ((value >= 0 && value <= 240) || value === 254 || value === 255);
}

export function describeTransmissionType(value: number): string {
  if (value === 0) return "On the next SYNC after a change";
  if (value === 1) return "On every SYNC";
  if (value <= 240) return `On every ${value} SYNCs`;
  if (value <= 251) return "Reserved";
  if (value <= 253) return "Only when requested (RTR)";
  return "Event-driven";
}

export const formatHex = (value: number, digits = 3) => `0x${value.toString(16).toUpperCase().padStart(digits, "0")}`;

export function objectLabel(object: NodeObject): string {
  switch (object.kind) {
    case "sync":
      return "SYNC producer";
    case "heartbeat":
      return "Heartbeat producer";
    case "tpdo":
    case "rpdo":
      return `${object.kind.toUpperCase()}${object.number}`;
  }
}

/** The label with the name given by the user, if any: "TPDO1: Inputs". */
export const namedLabel = (object: NodeObject) =>
  isPdo(object) && object.name ? `${objectLabel(object)}: ${object.name}` : objectLabel(object);

/** PDOs at the other end of this one: same COB-ID, opposite direction. */
export function connectedPdos(network: Network, nodeId: number, pdo: Pdo): { nodeId: number; pdo: Pdo }[] {
  const cobId = effectiveCobId(pdo, nodeId);
  if (cobId === null || !pdo.enabled) return [];
  return stations(network).flatMap((other) =>
    other.objects
      .filter(isPdo)
      .filter((item) => item.enabled && item.kind !== pdo.kind && effectiveCobId(item, other.nodeId) === cobId)
      .map((item) => ({ nodeId: other.nodeId, pdo: item })),
  );
}

/** Problems to flag, by the id of the manager, node or object. */
export function findProblems(network: Network): Map<string, string> {
  const problems = new Map<string, string>();
  // Only senders count: an RPDO is meant to share its ID with a TPDO.
  const senders = new Map<number, { id: string; label: string }[]>();

  for (const station of stations(network)) {
    for (const object of station.objects) {
      if (isPdo(object) && !object.enabled) continue;
      const cobId = effectiveCobId(object, station.nodeId);
      if (cobId === null) {
        problems.set(object.id, "Needs a COB-ID. Only PDO 1 to 4 have a default.");
      } else if (object.kind !== "rpdo") {
        const sender = { id: object.id, label: `node ${station.nodeId} ${objectLabel(object)}` };
        senders.set(cobId, [...(senders.get(cobId) ?? []), sender]);
      }
    }
  }

  // Can't be typed in, but an import can bring in a project with this mistake.
  const groups = [
    { label: "Node ID", members: stations(network) },
    ...network.managers
      .filter((manager) => manager.protocol === "j1939")
      .map((manager) => ({ label: "Source address", members: stationsOf(manager) })),
  ];
  for (const { label, members } of groups) {
    for (const station of members) {
      const others = members.filter((other) => other !== station && other.nodeId === station.nodeId);
      if (others.length === 0) continue;
      const names = others.map((other) => other.name || "another node").join(", ");
      problems.set(station.id, `${label} ${station.nodeId} is also used by ${names}.`);
    }
  }

  for (const [cobId, sharing] of senders) {
    if (sharing.length < 2) continue;
    for (const sender of sharing) {
      const others = sharing.filter((other) => other !== sender).map((other) => other.label);
      problems.set(sender.id, `${formatHex(cobId)} is also sent by ${others.join(", ")}.`);
    }
  }
  return problems;
}

/** Short device name from the file name, without a version like _V020013. */
export function deviceName(fileName: string, type: NodeType): string {
  const model = fileName.replace(/\.eds$/i, "").replace(/[_ -]v\d.*$/i, "").replace(/_/g, " ");
  return type === "unspecified" ? model : `${model} - ${NODE_TYPES[type]}`;
}

// --- Creating items ------------------------------------------------------

/** Lowest number in the range that is not taken. */
function firstFree(taken: number[], max: number, min = 1): number | null {
  for (let value = min; value <= max; value++) if (!taken.includes(value)) return value;
  return null;
}

export function createNetwork(existing: AnyNetwork[]): Network {
  const names = existing.map((network) => network.name);
  let number = 1;
  while (names.includes(`CAN network ${number}`)) number++;
  return { id: crypto.randomUUID(), name: `CAN network ${number}`, baudRate: 500_000, managers: [], codesys: null };
}

/** A network has at most one manager per protocol. */
export const protocolUsed = (network: Network, protocol: Protocol) =>
  network.managers.some((manager) => manager.protocol === protocol);

/** A CANopen manager starts as node 127 with SYNC and a heartbeat. */
function newManager(id: string, protocol: Protocol): Manager {
  const name = PROTOCOLS[protocol].managerName;
  if (protocol === "j1939") return { id, protocol, name, nodes: [] };
  return {
    id,
    protocol,
    name,
    nodeId: 127,
    objects: [
      { id: crypto.randomUUID(), kind: "sync", cobId: null, periodMs: 100 },
      { id: crypto.randomUUID(), kind: "heartbeat", periodMs: 1000 },
    ],
    nodes: [],
  };
}

/** The first protocol the network has no manager for, or null when all are used. */
export function createManager(network: Network): Manager | null {
  const free = (Object.keys(PROTOCOLS) as Protocol[]).find((protocol) => !protocolUsed(network, protocol));
  return free ? newManager(crypto.randomUUID(), free) : null;
}

/**
 * The manager with another protocol, or null when it can't change. Node IDs
 * and PDOs mean nothing in J1939, so that is only possible without nodes.
 */
export function changeProtocol(network: Network, manager: Manager, protocol: Protocol): Manager | null {
  if (manager.nodes.length > 0 || protocolUsed(network, protocol)) return null;
  const changed = newManager(manager.id, protocol);
  const hasOwnName = manager.name !== PROTOCOLS[manager.protocol].managerName;
  return hasOwnName ? { ...changed, name: manager.name } : changed;
}

/** null when all addresses are in use. */
export function createNode(network: Network, manager: Manager): CanNode | null {
  const { min, max } = ADDRESS_RANGE[manager.protocol];
  const used = manager.protocol === "canopen" ? stations(network) : stationsOf(manager);
  const nodeId = firstFree(used.map((station) => station.nodeId), max, min);
  if (nodeId === null) return null;
  return { id: crypto.randomUUID(), name: "", type: "unspecified", device: null, codesys: null, nodeId, objects: [] };
}

/**
 * null when the owner, or for SYNC the network, cannot have another one, for a
 * PDO on a manager (see CanopenManager), and for J1939 nodes.
 */
export function createObject(network: Network, owner: Station, kind: ObjectKind): NodeObject | null {
  if (!stations(network).some((station) => station.id === owner.id)) return null;
  const id = crypto.randomUUID();
  switch (kind) {
    case "heartbeat":
      return owner.objects.some((object) => object.kind === kind) ? null : { id, kind, periodMs: 1000 };
    case "sync": {
      return stations(network).some(hasSync) ? null : { id, kind, cobId: null, periodMs: 100 };
    }
    case "tpdo":
    case "rpdo": {
      if (isManager(owner)) return null;
      const numbers = owner.objects.filter(isPdo).filter((pdo) => pdo.kind === kind);
      const number = firstFree(numbers.map((pdo) => pdo.number), 512);
      if (number === null) return null;
      return {
        id,
        kind,
        name: "",
        number,
        cobId: null,
        cobIdBase: null,
        enabled: true,
        dataBytes: 8,
        transmissionType: 255,
        inhibitTimeMs: 0,
        eventTimerMs: 0,
        periodMs: null,
        items: [],
      };
    }
  }
}

/**
 * Where each mapped item sits in the frame. Items follow each other without
 * gaps, and bits count from the lowest bit of the first byte (CiA 301). Whole
 * bytes are written as "0" or "0-1", anything else as byte.bit: "0.4".
 */
export function itemPositions(items: MappedItem[]): { item: MappedItem; position: string; bits: (MappedBit & { position: string })[] }[] {
  const bitPosition = (bit: number) => `${Math.floor(bit / 8)}.${bit % 8}`;
  let start = 0;
  return items.map((item) => {
    const first = start;
    const last = first + item.length - 1;
    start += item.length;
    let position: string;
    if (first % 8 === 0 && item.length % 8 === 0) {
      position = item.length === 8 ? String(first / 8) : `${first / 8}-${(last - 7) / 8}`;
    } else {
      position = item.length === 1 ? bitPosition(first) : `${bitPosition(first)}-${bitPosition(last)}`;
    }
    return { item, position, bits: item.bits.map((bit) => ({ ...bit, position: bitPosition(first + bit.bit) })) };
  });
}

// --- Changing the tree ---------------------------------------------------
// Each function returns a new list and leaves the old one as it was, which is
// what makes undo simple.

type Item = AnyNetwork | ModbusServer | RegisterArea | Register | Manager | CanNode | NodeObject;

/** Copies the tree, passing the list of items at every level through `edit`. */
function mapTree(networks: AnyNetwork[], edit: <T extends Item>(items: T[]) => T[]): AnyNetwork[] {
  const editServer = (server: ModbusServer) => ({
    ...server,
    areas: edit(server.areas).map((area) => ({ ...area, registers: edit(area.registers) })),
  });
  return edit(networks).map((network) => {
    if (isModbus(network)) return { ...network, servers: edit(network.servers).map(editServer) };
    return {
      ...network,
      managers: edit(network.managers).map((manager) => ({
        ...manager,
        ...(manager.protocol === "canopen" && { objects: edit(manager.objects) }),
        nodes: edit(manager.nodes).map((node) => ({ ...node, objects: edit(node.objects) })),
      })),
    };
  });
}

/** Replaces the item that has the same id. */
export const replaceItem = (networks: AnyNetwork[], item: Item): AnyNetwork[] =>
  mapTree(networks, <T extends Item>(items: T[]) =>
    items.map((current) => (current.id === item.id ? (item as Item as T) : current)),
  );

/** Removes the item and everything below it. */
export const removeItem = (networks: AnyNetwork[], id: string): AnyNetwork[] =>
  mapTree(networks, (items) => items.filter((item) => item.id !== id));

export const addManager = (networks: AnyNetwork[], network: Network, manager: Manager): AnyNetwork[] =>
  replaceItem(networks, { ...network, managers: [...network.managers, manager] });

export const addNode = (networks: AnyNetwork[], manager: Manager, node: CanNode): AnyNetwork[] =>
  replaceItem(networks, { ...manager, nodes: [...manager.nodes, node] });

export const addObject = (networks: AnyNetwork[], owner: Station, object: NodeObject): AnyNetwork[] =>
  replaceItem(networks, { ...owner, objects: [...owner.objects, object] });

const KIND_ORDER: ObjectKind[] = ["sync", "heartbeat", "tpdo", "rpdo"];

export const sortedNodes = (manager: Manager) => [...manager.nodes].sort((a, b) => a.nodeId - b.nodeId);

export const sortedObjects = (station: Station) =>
  [...station.objects].sort(
    (a, b) =>
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      (isPdo(a) && isPdo(b) ? a.number - b.number : 0),
  );

// --- Saved projects ------------------------------------------------------

export const PROJECT_VERSION = 10;

/**
 * Older projects. Version 1 had nodes directly on the network. Version 2 had
 * no node type, EDS details or COB-ID base. Version 3 had no short device name.
 * Version 4 had no CODESYS origin for nodes, and version 5 none for networks.
 * Version 6 had no entered period for PDOs, and version 7 no contents.
 * Version 8 had CAN networks only, and version 9 no batches for Modbus.
 */
type OldNetwork = Omit<Network, "managers"> & { managers?: Manager[]; nodes?: CanNode[] };

/** Fills in what a node saved by an older version lacks. */
function completeNode(node: CanNode): CanNode {
  const type = node.type in NODE_TYPES ? node.type : "unspecified";
  let { name, device = null } = node;
  if (device && !device.name) {
    const shortName = deviceName(device.fileName, type);
    // The node was named after the product by the import, not by the user.
    if (name === device.product) name = shortName;
    device = { ...device, name: shortName };
  }
  const objects = node.objects.map((object) =>
    isPdo(object)
      ? { ...object, cobIdBase: object.cobIdBase ?? null, periodMs: object.periodMs ?? null, items: object.items ?? [] }
      : object,
  );
  return { ...node, name, type, device, codesys: node.codesys ?? null, objects };
}

/**
 * Reads a saved project of any version, or returns null when it can't. Goes by
 * the data itself rather than the version number: a live update during
 * development can save old data under the new number.
 *
 * Nodes from version 1 are placed under a manager. It gets no objects, so the
 * conversion adds no traffic, and a node that produced SYNC still does.
 */
export function readProject(saved: { version?: unknown; networks?: unknown } | null): AnyNetwork[] | null {
  if (!saved || !Array.isArray(saved.networks)) return null;
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, PROJECT_VERSION].includes(saved.version as number)) return null;

  return (saved.networks as (OldNetwork | ModbusNetwork)[]).map((item) => {
    if (isModbus(item)) return completeModbus(item);
    let { nodes = [], managers = [], ...network } = item;
    if (nodes.length > 0) {
      let nodeId = 127;
      while (nodeId > 1 && nodes.some((node) => node.nodeId === nodeId)) nodeId--;
      const { managerName: name } = PROTOCOLS.canopen;
      managers = [{ id: crypto.randomUUID(), protocol: "canopen", name, nodeId, objects: [], nodes }];
    }
    return {
      ...network,
      codesys: network.codesys ?? null,
      managers: managers.map((manager) => ({ ...manager, nodes: manager.nodes.map(completeNode) })),
    };
  });
}
