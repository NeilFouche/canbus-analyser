/**
 * Reads EDS files (Electronic Data Sheet, CiA 306): the text file in which a
 * CANopen device manufacturer lists the device's Object Dictionary and its
 * default values. Pure functions, no file access.
 */
import {
  deviceName,
  hasSync,
  isPdo,
  stations,
  type CanNode,
  type DeviceInfo,
  type Network,
  type NodeObject,
  type MappedItem,
  type NodeType,
  type Pdo,
} from "./network.ts";

export type EdsDevice = {
  info: DeviceInfo;
  type: NodeType;
  /** Object 0x1018, which identifies the device. */
  vendorId: number | null;
  productCode: number | null;
  objects: NodeObject[];
};

type Sections = Map<string, Map<string, string>>;

/** EDS is an INI file. Section and key names are not case-sensitive. */
function parseSections(text: string): Sections {
  const sections: Sections = new Map();
  let section: Map<string, string> | null = null;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith(";")) continue;
    const header = /^\[\s*(.+?)\s*\]/.exec(line);
    if (header) {
      const name = header[1].toLowerCase();
      section = sections.get(name) ?? new Map();
      sections.set(name, section);
      continue;
    }
    const equals = line.indexOf("=");
    if (section && equals > 0) {
      section.set(line.slice(0, equals).trim().toLowerCase(), line.slice(equals + 1).trim());
    }
  }
  return sections;
}

/** Decimal, hexadecimal (0x) or octal (leading 0), as CiA 306 defines. */
function parseNumber(text: string | undefined): number | null {
  const value = text?.trim() ?? "";
  if (/^0x[0-9a-f]+$/i.test(value)) return parseInt(value, 16);
  if (/^0[0-7]+$/.test(value)) return parseInt(value, 8);
  return /^\d+$/.test(value) ? parseInt(value, 10) : null;
}

type NodeIdValue = { value: number; addsNodeId: boolean };

/** A number that may be written relative to the node ID: $NODEID+0x180. */
function parseWithNodeId(text: string | undefined): NodeIdValue | null {
  let value = 0;
  let addsNodeId = false;
  for (const term of (text ?? "").split("+")) {
    if (term.trim().toUpperCase() === "$NODEID") {
      addsNodeId = true;
      continue;
    }
    const number = parseNumber(term);
    if (number === null) return null;
    value += number;
  }
  return { value, addsNodeId };
}

const hex = (value: number) => value.toString(16).toLowerCase();

/** Looks up default values in the Object Dictionary. */
function dictionary(sections: Sections) {
  const text = (index: number, sub?: number): string | undefined => {
    const main = sections.get(hex(index));
    if (sub === undefined) return main?.get("defaultvalue");
    const own = sections.get(`${hex(index)}sub${hex(sub)}`)?.get("defaultvalue");
    if (own !== undefined) return own;
    // Short notation: one section describes all sub-indexes, and [1A00Value]
    // lists those that differ. Sub-index 0 is then the number of entries.
    const entries = parseNumber(main?.get("compactsubobj"));
    if (!entries) return undefined;
    if (sub === 0) return String(entries);
    if (sub > entries) return undefined;
    return sections.get(`${hex(index)}value`)?.get(String(sub)) ?? main?.get("defaultvalue");
  };
  return {
    has: (index: number) => sections.has(hex(index)),
    text,
    /** What the device calls an entry. One section may describe all sub-indexes. */
    name: (index: number, sub: number): string => {
      const own = sections.get(`${hex(index)}sub${hex(sub)}`)?.get("parametername");
      const main = sections.get(hex(index))?.get("parametername") ?? "";
      return own ?? (main && sub > 0 ? `${main} ${sub}` : main);
    },
    number: (index: number, sub?: number) => parseNumber(text(index, sub)),
  };
}

type Dictionary = ReturnType<typeof dictionary>;

/** CiA device profile number (the low 16 bits of object 0x1000). */
export const PROFILE_TYPES: Record<number, NodeType | undefined> = {
  401: "io",
  402: "drive",
  404: "sensor", // measuring devices and closed-loop controllers
  405: "controller",
  406: "encoder",
  408: "valve",
  410: "sensor", // inclinometers
};

/** For files without a usable profile: words to look for in the product name. */
const TYPE_WORDS: [RegExp, NodeType][] = [
  [/encoder/i, "encoder"],
  [/inclinometer|sensor/i, "sensor"],
  [/valve/i, "valve"],
  [/display/i, "display"],
  [/drive|motor/i, "drive"],
  [/\bI\/?O\b/, "io"],
];

const MAX_PDOS = 512;
const COB_ID_INVALID = 2 ** 31;
const COB_ID_29_BIT = 2 ** 29;
const SYNC_PRODUCER = 2 ** 30;
/** Bits of a COB-ID entry are tested by division: bit 31 makes `&` go negative. */
const hasBit = (value: number, bit: number) => Math.floor(value / bit) % 2 === 1;

function readPdos(od: Dictionary, kind: Pdo["kind"], notes: string[]): Pdo[] {
  const [communication, mapping] = kind === "tpdo" ? [0x1800, 0x1a00] : [0x1400, 0x1600];
  const pdos: Pdo[] = [];
  const noCobId: string[] = [];
  const noMapping: string[] = [];

  for (let offset = 0; offset < MAX_PDOS; offset++) {
    const index = communication + offset;
    if (!od.has(index)) continue;
    const number = offset + 1;
    const label = `${kind.toUpperCase()}${number}`;

    // COB-ID. What the model calls the default is the function code plus the
    // node ID, so only other values need storing.
    const standardBase = number <= 4 ? (kind === "tpdo" ? 0x180 : 0x200) + offset * 0x100 : null;
    const entry = parseWithNodeId(od.text(index, 1));
    let cobId: number | null = null;
    let cobIdBase: number | null = null;
    let enabled = true;
    if (entry) {
      enabled = !hasBit(entry.value, COB_ID_INVALID);
      const id = entry.value % 0x800;
      if (hasBit(entry.value, COB_ID_29_BIT)) {
        notes.push(`${label} uses a 29-bit COB-ID, which is not supported. Set its COB-ID by hand.`);
      } else if (entry.addsNodeId) {
        if (id !== standardBase) cobIdBase = id;
      } else if (id !== 0 && id !== standardBase) {
        // Some files leave out $NODEID. The bare function code is then taken
        // as the default; any other value is a fixed COB-ID.
        cobId = id;
      }
    }
    if ((!entry || entry.value === 0) && standardBase === null) {
      enabled = false;
      noCobId.push(label);
    }

    // Data bytes: the sum of the mapped lengths, which are the low 8 bits of
    // each mapping entry.
    const count = od.number(mapping + offset, 0);
    let bits = 0;
    const items: MappedItem[] = [];
    if (count === 0xfe || count === 0xff) {
      bits = 64; // Multiplexed PDO (CiA 301), always 8 bytes
    } else {
      for (let sub = 1; sub <= Math.min(count ?? 64, 64); sub++) {
        // index (16 bits) | sub-index (8) | length in bits (8)
        const mapped = od.number(mapping + offset, sub) ?? 0;
        const length = mapped % 0x100;
        if (length === 0) continue;
        bits += length;
        const index = Math.floor(mapped / 0x10000);
        const subIndex = Math.floor(mapped / 0x100) % 0x100;
        items.push({ index, subIndex, length, name: od.name(index, subIndex), description: "", variable: "", bits: [] });
      }
    }
    if (bits === 0 && enabled) noMapping.push(label);
    if (bits > 64) notes.push(`${label} maps ${bits} bits, more than the 64 that fit in a frame. Set to 8 bytes.`);

    pdos.push({
      id: crypto.randomUUID(),
      kind,
      name: "",
      number,
      cobId,
      cobIdBase,
      enabled,
      dataBytes: Math.min(Math.ceil(bits / 8), 8),
      transmissionType: Math.min(od.number(index, 2) ?? 255, 255),
      inhibitTimeMs: Math.min(od.number(index, 3) ?? 0, 65535) / 10,
      eventTimerMs: Math.min(od.number(index, 5) ?? 0, 65535),
      periodMs: null,
      items,
    });
  }

  if (noCobId.length > 0) notes.push(`No COB-ID in the file, so disabled: ${noCobId.join(", ")}.`);
  if (noMapping.length > 0) notes.push(`No mapping in the file, so set to 0 data bytes: ${noMapping.join(", ")}.`);
  return pdos;
}

/** Throws an Error with a readable message when the text is not a CANopen EDS. */
export function parseEds(text: string, fileName: string): EdsDevice {
  const sections = parseSections(text);
  const od = dictionary(sections);
  // EtherNet/IP uses the .eds extension for an unrelated format. A zero byte
  // means a binary file, such as a zip that happens to contain an EDS.
  if (text.includes("\0") || !sections.has("deviceinfo") || !(od.has(0x1000) || od.has(0x1018))) {
    throw new Error(`${fileName} is not a CANopen EDS file.`);
  }

  const device = sections.get("deviceinfo");
  const notes: string[] = [];
  const deviceType = od.number(0x1000);
  const profile = deviceType === null ? 0 : deviceType % 0x10000;
  const product = device?.get("productname") ?? "";
  let type = PROFILE_TYPES[profile] ?? "unspecified";
  if (type === "unspecified") {
    type = TYPE_WORDS.find(([word]) => word.test(product))?.[1] ?? type;
    if (type !== "unspecified") notes.push("No usable device profile in the file. The type is taken from the product name.");
  }

  const objects: NodeObject[] = [...readPdos(od, "tpdo", notes), ...readPdos(od, "rpdo", notes)];
  const heartbeatMs = od.number(0x1017);
  if (heartbeatMs) objects.push({ id: crypto.randomUUID(), kind: "heartbeat", periodMs: Math.min(heartbeatMs, 65535) });

  const sync = parseWithNodeId(od.text(0x1005));
  const syncPeriodUs = od.number(0x1006);
  if (sync && hasBit(sync.value, SYNC_PRODUCER) && syncPeriodUs) {
    const id = sync.value % 0x800;
    const cobId = id === 0x080 || id === 0 ? null : id;
    objects.push({ id: crypto.randomUUID(), kind: "sync", cobId, periodMs: Math.round(syncPeriodUs / 100) / 10 });
  }

  const baudRates = [10, 20, 50, 100, 125, 250, 500, 800, 1000].filter((rate) =>
    parseNumber(device?.get(`baudrate_${rate}`)),
  );
  return {
    type,
    vendorId: od.number(0x1018, 1) ?? parseNumber(device?.get("vendornumber")),
    productCode: od.number(0x1018, 2) ?? parseNumber(device?.get("productnumber")),
    objects,
    info: {
      fileName,
      name: deviceName(fileName, type),
      vendor: device?.get("vendorname") ?? "",
      product,
      profile: profile === 0 ? null : profile,
      baudRates: baudRates.map((rate) => rate * 1000),
      notes,
    },
  };
}

/** Most files are ASCII, some older ones use the Windows character set. */
export function decodeEds(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/**
 * Sets up a node from an EDS. The PDOs are replaced by those in the file. A
 * heartbeat or SYNC already on the node stays unless the file defines one. A
 * name typed by the user stays too, but not one that came from another EDS.
 */
export function applyEds(network: Network, node: CanNode, eds: EdsDevice): CanNode {
  const notes = [...eds.info.notes];
  let incoming = eds.objects;
  const others = stations(network).filter((other) => other.id !== node.id);
  if (incoming.some((object) => object.kind === "sync") && others.some(hasSync)) {
    incoming = incoming.filter((object) => object.kind !== "sync");
    notes.push("The file makes this device a SYNC producer. Left out, because the network already has one.");
  }
  const kept = node.objects.filter(
    (object) => !isPdo(object) && !incoming.some((added) => added.kind === object.kind),
  );
  const hasOwnName = node.name !== "" && node.name !== node.device?.name;
  return {
    ...node,
    name: hasOwnName ? node.name : eds.info.name,
    type: eds.type,
    device: { ...eds.info, notes },
    objects: [...kept, ...incoming],
  };
}
