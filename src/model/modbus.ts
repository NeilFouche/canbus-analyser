/**
 * Modbus TCP: network > server > area > register.
 *
 * Only servers (called slaves in CODESYS) are modelled: the controller offers
 * registers, and a client such as a laptop reads and writes them. A client
 * decides when, so how often that happens is in none of the CODESYS exports and
 * is entered by the user.
 *
 * Plain data and pure functions only, as in network.ts.
 */
import type { AnyNetwork, CodesysOrigin } from "./network.ts";
import { layoutOf, type Program } from "./program.ts";

export type ModbusNetwork = {
  id: string;
  kind: "modbus";
  name: string;
  /** IP address of the controller. Empty when not known. */
  address: string;
  servers: ModbusServer[];
  /** null when it was added by hand. */
  codesys: CodesysOrigin | null;
};

export type ModbusServer = {
  id: string;
  name: string;
  port: number;
  /** Id of the device in the CODESYS project. null when it was added by hand. */
  objectId: string | null;
  /** How often the client reads and writes the registers. null when not entered. */
  pollMs: number | null;
  /** Cycle of the PLC task that uses the registers. null when not entered. */
  cycleMs: number | null;
  /** How often the PLC takes a sample, and how many it sends together. null when it doesn't send batches. */
  sampleMs: number | null;
  batchSize: number | null;
  areas: RegisterArea[];
};

export type RegisterTable = "holding" | "input";

export type RegisterArea = {
  id: string;
  table: RegisterTable;
  /** Address of the first register, counting from 0. */
  start: number;
  /** Number of registers. */
  size: number;
  /** The CODESYS variable with the raw words. Empty when there is none. */
  variable: string;
  /** The struct the registers were filled in from, and its size. null when they were not: then they are entered by hand. */
  layout: { typeName: string; words: number; fileName: string } | null;
  registers: Register[];
};

export type RegisterBit = { bit: number; description: string };

/** One value, in one or more registers. */
export type Register = {
  id: string;
  name: string;
  type: string;
  /** Comment in the program, without the position it may start with. */
  description: string;
  /** Position written in the comment, or null. Compared with where the value really is. */
  statedWord: number | null;
  /** From the start of the area. */
  startByte: number;
  bytes: number;
  bits: RegisterBit[];
};

/** Types a register can be given by hand, with their size in bytes. */
export const REGISTER_TYPES: Record<string, number> = {
  WORD: 2, UINT: 2, INT: 2,
  DWORD: 4, UDINT: 4, DINT: 4, REAL: 4,
  LWORD: 8, ULINT: 8, LINT: 8, LREAL: 8,
};

/** Modbus addresses have 16 bits. */
export const ADDRESS_COUNT = 65536;

/**
 * `readLimit` and `writeLimit` are the most registers one request can hold
 * (MODBUS Application Protocol V1.1b3). Input registers can't be written.
 */
export const TABLES: Record<
  RegisterTable,
  { label: string; direction: string; functions: string; prefix: number; readLimit: number; writeLimit: number | null }
> = {
  holding: { label: "Holding registers", direction: "Written by the client", functions: "03 read, 06 and 16 write", prefix: 4, readLimit: 125, writeLimit: 123 },
  input: { label: "Input registers", direction: "Read by the client", functions: "04 read", prefix: 3, readLimit: 125, writeLimit: null },
};

export const isModbus = (network: object): network is ModbusNetwork => "kind" in network;

// --- Looking things up ---------------------------------------------------

export type LocatedModbus =
  | { type: "modbus"; network: ModbusNetwork }
  | { type: "server"; network: ModbusNetwork; server: ModbusServer }
  | { type: "area"; network: ModbusNetwork; server: ModbusServer; area: RegisterArea }
  | { type: "register"; network: ModbusNetwork; server: ModbusServer; area: RegisterArea; register: Register };

export function locateModbus(networks: AnyNetwork[], id: string | null): LocatedModbus | null {
  for (const network of networks.filter(isModbus)) {
    if (network.id === id) return { type: "modbus", network };
    for (const server of network.servers) {
      if (server.id === id) return { type: "server", network, server };
      for (const area of server.areas) {
        if (area.id === id) return { type: "area", network, server, area };
        const register = area.registers.find((item) => item.id === id);
        if (register) return { type: "register", network, server, area, register };
      }
    }
  }
  return null;
}

/** Ids of the items above this one, from the network down. */
export function modbusParentIds(item: LocatedModbus | null): string[] {
  switch (item?.type) {
    case "server":
      return [item.network.id];
    case "area":
      return [item.network.id, item.server.id];
    case "register":
      return [item.network.id, item.server.id, item.area.id];
    default:
      return [];
  }
}

const firstWord = ({ startByte }: Register) => Math.floor(startByte / 2);
export const startWord = firstWord;
const lastWord = ({ startByte, bytes }: Register) => Math.floor((startByte + bytes - 1) / 2);

/** The address used in a request, "8" or "8-11". ".0" or ".1" is the byte, when it doesn't start on a register. */
export function registerAddress(area: RegisterArea, register: Register): string {
  const first = area.start + firstWord(register);
  const last = area.start + lastWord(register);
  if (first !== last) return `${first}-${last}`;
  return register.bytes % 2 === 1 ? `${first} byte ${register.startByte % 2}` : String(first);
}

/** The older notation, which counts from 1 and starts with the table: 40001 or 30001. */
export const referenceNumber = (area: RegisterArea, register: Register) =>
  `${TABLES[area.table].prefix}${String(area.start + firstWord(register) + 1).padStart(4, "0")}`;

export const isOutside = (area: RegisterArea, register: Register) => lastWord(register) >= area.size;
export const isMisplaced = (register: Register) => register.statedWord !== null && register.statedWord !== firstWord(register);

/** The most registers one request can transfer, in the direction the table is meant for. */
export const requestLimit = ({ table }: Pick<RegisterArea, "table">) => TABLES[table].writeLimit ?? TABLES[table].readLimit;

/** Requests needed to transfer the whole area. */
export const requestsNeeded = (area: RegisterArea) => Math.ceil(area.size / requestLimit(area));

/**
 * The longest time from a value changing to the other side having it, in ms.
 * Worst case, it changes right after the PLC task looked, so it waits a cycle to
 * be written, and the client has just polled by then, so it waits a poll to be
 * read. The other way round it is the same sum. Transfer takes well under 1 ms,
 * and is left out. Samples sent in batches take longer, see exchange.ts.
 */
export const dataAge = ({ pollMs, cycleMs }: ModbusServer): number | null =>
  pollMs === null || cycleMs === null ? null : pollMs + cycleMs;

/** Fills in what a network saved by an earlier build lacks. */
export const completeModbus = (network: ModbusNetwork): ModbusNetwork => ({
  ...network,
  servers: network.servers.map((server) => ({ ...server, pollMs: server.pollMs ?? null, cycleMs: server.cycleMs ?? null, sampleMs: server.sampleMs ?? null, batchSize: server.batchSize ?? null })),
});

/** Problems to flag, by the id of the area or register. */
export function findModbusProblems(network: ModbusNetwork): Map<string, string> {
  const problems = new Map<string, string>();
  for (const area of network.servers.flatMap((server) => server.areas)) {
    const found: string[] = [];
    if (area.layout && area.layout.words !== area.size) {
      found.push(`${area.layout.typeName} takes ${area.layout.words} registers, but there are ${area.size} here.`);
    }
    if (requestsNeeded(area) > 1) {
      const verb = TABLES[area.table].writeLimit === null ? "read" : "write";
      found.push(`One request can ${verb} ${requestLimit(area)} registers, so ${area.size} take ${requestsNeeded(area)}.`);
    }
    if (found.length > 0) problems.set(area.id, found.join(" "));
    for (const register of area.registers) {
      if (isOutside(area, register)) {
        problems.set(register.id, `Past the last register, ${area.start + area.size - 1}.`);
      } else if (isMisplaced(register)) {
        problems.set(register.id, `The comment says word ${register.statedWord}, but it starts at word ${firstWord(register)}.`);
      } else if (!area.layout) {
        // In a program this can be meant, with a union. By hand it is a mistake.
        const other = area.registers.find(
          (item) => item !== register && firstWord(item) <= lastWord(register) && firstWord(register) <= lastWord(item),
        );
        if (other) problems.set(register.id, `Uses the same registers as ${other.name}.`);
      }
    }
  }
  return problems;
}

// --- Register map --------------------------------------------------------

/** Kept free on purpose, going by the name. */
export const isSpare = ({ name }: Register) => /(^|\.)_?(spare|reserved?|unused|dummy)\d*$/i.test(name);

/** How many registers of the table have a value, are spare, or have nothing assigned. */
export function registerUse(area: RegisterArea): { data: number; spare: number; free: number } {
  const use: ("data" | "spare" | undefined)[] = Array(area.size).fill(undefined);
  for (const register of area.registers) {
    for (let word = firstWord(register); word <= lastWord(register) && word < area.size; word++) {
      if (use[word] !== "data") use[word] = isSpare(register) ? "spare" : "data";
    }
  }
  const count = (kind: "data" | "spare" | undefined) => use.filter((item) => item === kind).length;
  return { data: count("data"), spare: count("spare"), free: count(undefined) };
}

/** A register, or the part of it that fits on one row. Positions are in bytes from the start of the row. */
export type MapBlock = {
  register: Register;
  from: number;
  to: number;
  /** The register started on an earlier row, or goes on in the next one. */
  continued: boolean;
  continues: boolean;
  /** Registers that overlap are drawn above each other, in this many levels. */
  level: number;
  levels: number;
};

export type MapRow =
  | { kind: "row"; word: number; blocks: MapBlock[] }
  /** Rows without anything in them, taken together. */
  | { kind: "gap"; from: number; to: number };

/** Longest run of empty rows that is still drawn. */
const MAX_EMPTY_ROWS = 2;

/** The table cut into rows of `perRow` registers. Goes on past its end when there are values there. */
export function mapRows(area: RegisterArea, perRow: number): MapRow[] {
  // The lowest level that is still free at that address. Without overlap that is always the first.
  const ends: number[] = [];
  const placed = sortedRegisters(area).map((register) => {
    let level = ends.findIndex((end) => end <= register.startByte);
    if (level < 0) level = ends.length;
    ends[level] = register.startByte + register.bytes;
    return { register, level };
  });

  const words = Math.max(area.size, ...area.registers.map((register) => lastWord(register) + 1));
  const rowBytes = perRow * 2;
  const rows = Array.from({ length: Math.ceil(words / perRow) }, (_, index) => ({ kind: "row" as const, word: index * perRow, blocks: [] as MapBlock[] }));
  for (const { register, level } of placed) {
    const end = register.startByte + register.bytes;
    for (let row = Math.floor(register.startByte / rowBytes); row * rowBytes < end; row++) {
      const start = row * rowBytes;
      const from = Math.max(register.startByte - start, 0);
      const to = Math.min(end - start, rowBytes);
      rows[row].blocks.push({ register, from, to, continued: register.startByte < start, continues: end > start + rowBytes, level, levels: 1 });
    }
  }
  for (const { blocks } of rows) {
    const levels = Math.max(1, ...blocks.map(({ level }) => level + 1));
    for (const block of blocks) {
      const alone = blocks.every((other) => other === block || other.to <= block.from || other.from >= block.to);
      if (alone) block.level = 0;
      else block.levels = levels;
    }
  }

  const result: MapRow[] = [];
  for (let index = 0; index < rows.length; ) {
    let next = index;
    while (next < rows.length && rows[next].blocks.length === 0) next++;
    if (next - index > MAX_EMPTY_ROWS) {
      result.push({ kind: "gap", from: rows[index].word, to: Math.min(next * perRow, words) - 1 });
      index = next;
    } else {
      result.push(rows[index]);
      index++;
    }
  }
  return result;
}

// --- Adding by hand ------------------------------------------------------

export function createModbusNetwork(existing: AnyNetwork[]): ModbusNetwork {
  const names = existing.map((network) => network.name);
  let number = 1;
  while (names.includes(`Modbus network ${number}`)) number++;
  return { id: crypto.randomUUID(), kind: "modbus", name: `Modbus network ${number}`, address: "", servers: [], codesys: null };
}

/** 502 is the port reserved for Modbus TCP. */
export const createServer = (): ModbusServer => ({ id: crypto.randomUUID(), name: "Modbus TCP slave", port: 502, objectId: null, pollMs: null, cycleMs: null, sampleMs: null, batchSize: null, areas: [] });

/** null when the server already has this table. */
export function createArea(server: ModbusServer, table: RegisterTable): RegisterArea | null {
  if (server.areas.some((area) => area.table === table)) return null;
  return { id: crypto.randomUUID(), table, start: 0, size: 10, variable: "", layout: null, registers: [] };
}

/** In the first free register. null when they are all used, or follow from the program. */
export function createRegister(area: RegisterArea): Register | null {
  if (area.layout) return null;
  const used = new Set(area.registers.flatMap((item) => Array.from({ length: lastWord(item) - firstWord(item) + 1 }, (_, i) => firstWord(item) + i)));
  let word = 0;
  while (used.has(word)) word++;
  if (word >= area.size) return null;
  return {
    id: `${area.id}/${crypto.randomUUID()}`,
    name: `Register ${area.start + word}`,
    type: "UINT",
    description: "",
    statedWord: null,
    startByte: word * 2,
    bytes: 2,
    bits: [],
  };
}

/** Areas and registers that came from CODESYS are changed there, and then imported again. */
export function canRemoveModbus(item: LocatedModbus | null): boolean {
  switch (item?.type) {
    case "modbus":
    case "server":
      return true;
    case "area":
      return item.server.objectId === null;
    case "register":
      return item.area.layout === null;
    default:
      return false;
  }
}

/** In the order of their addresses. */
export const sortedRegisters = (area: RegisterArea) => [...area.registers].sort((a, b) => a.startByte - b.startByte);

// --- Filling in from the program -----------------------------------------

/** "2      bit0 record, bit1 test running" gives word 2, the text and two bits. */
export function readComment(comment: string, positioned = true): Pick<Register, "description" | "statedWord" | "bits"> {
  // A position is a range or a single number in a column of its own. So not "5 ms after the start".
  const position = positioned ? /^\s*(\d+)(?:\s*-\s*\d+(?!\S)|\s*-\s*\d+(?=\. )|(?=\s{2}|\. |\s*$))[.\s]*/.exec(comment) : null;
  const description = (position ? comment.slice(position[0].length) : comment).replace(/\s+/g, " ").trim();
  const bits = [...description.matchAll(/\bbit\s*(\d+)\s*[:=]?\s+([^,;]+)/gi)]
    .map((match) => ({ bit: Number(match[1]), description: match[2].trim() }));
  return { description, statedWord: position ? Number(position[1]) : null, bits };
}

/** Gives the registers of an area the meaning they have in the program. */
function applyLayout(area: RegisterArea, program: Program, fileName: string): RegisterArea {
  const layout = layoutOf(program, area.variable);
  if (!layout) return area;
  return {
    ...area,
    layout: { typeName: layout.typeName, words: Math.ceil(layout.bytes / 2), fileName },
    registers: layout.fields.map(({ path, type, comment, startByte, bytes, positioned }) => ({
      // Made from the name, so the same value is still selected after another import.
      id: `${area.id}/${path}`,
      name: path,
      type,
      startByte,
      bytes,
      ...readComment(comment, positioned),
    })),
  };
}

/**
 * Fills in the registers of every area whose variable is in the program.
 * `areaId` is the first area that was filled in, or null when there was none.
 */
export function addProgram(
  networks: AnyNetwork[],
  program: Program,
  fileName: string,
): { networks: AnyNetwork[]; areaId: string | null } {
  let areaId: string | null = null;
  const updated = networks.map((network) => {
    if (!isModbus(network)) return network;
    const servers = network.servers.map((server) => ({
      ...server,
      areas: server.areas.map((area) => {
        const filled = applyLayout(area, program, fileName);
        if (filled !== area) areaId ??= area.id;
        return filled;
      }),
    }));
    return { ...network, servers };
  });
  return { networks: updated, areaId };
}

// --- Importing -----------------------------------------------------------

export type CodesysModbus = {
  objectId: string | null;
  name: string;
  address: string;
  servers: { objectId: string | null; name: string; port: number; areas: Omit<RegisterArea, "id" | "layout" | "registers">[] }[];
};

/** Adds an imported network, or updates the one imported earlier from the same CODESYS device. */
export function addCodesysModbus(
  networks: AnyNetwork[],
  imported: CodesysModbus,
  fileName: string,
): { networks: AnyNetwork[]; networkId: string } {
  const existing = networks.filter(isModbus).find((item) => imported.objectId !== null && item.codesys?.objectId === imported.objectId);
  const network: ModbusNetwork = {
    id: existing?.id ?? crypto.randomUUID(),
    kind: "modbus",
    name: existing?.name ?? (imported.name || "Modbus network"),
    address: imported.address,
    codesys: { objectId: imported.objectId, fileName },
    servers: [...imported.servers.map(({ areas, ...server }) => {
      const before = existing?.servers.find((item) => item.objectId !== null && item.objectId === server.objectId);
      return {
        ...server,
        id: before?.id ?? crypto.randomUUID(),
        name: before?.name ?? server.name,
        pollMs: before?.pollMs ?? null,
        cycleMs: before?.cycleMs ?? null,
        sampleMs: before?.sampleMs ?? null,
        batchSize: before?.batchSize ?? null,
        areas: areas.map((area) => {
          const old = before?.areas.find((item) => item.table === area.table);
          // The registers come from the program, which is a separate export. Keep them while they still apply.
          const same = old !== undefined && old.variable === area.variable;
          return { ...area, id: old?.id ?? crypto.randomUUID(), layout: same ? old.layout : null, registers: same ? old.registers : [] };
        }),
      };
    }), ...(existing?.servers.filter((server) => server.objectId === null) ?? [])],
  };
  return {
    networks: existing ? networks.map((item) => (item.id === existing.id ? network : item)) : [...networks, network],
    networkId: network.id,
  };
}
