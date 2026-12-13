/**
 * Bus load and worst-case delay of everything sent on a network.
 *
 * Plain data and pure functions only, like network.ts.
 */
import {
  connectedPdos,
  describeTransmissionType,
  effectiveCobId,
  isManager,
  isPdo,
  namedLabel,
  objectLabel,
  stations,
  type Network,
  type NodeObject,
  type ObjectKind,
  type Pdo,
  type Station,
} from "./network.ts";

/** How often a message is sent. */
export type Period = {
  /** null when nothing in the configuration says how often. */
  ms: number | null;
  /** Why the value is an assumption, or null when it was configured or entered. */
  assumption: string | null;
};

export type Message = {
  /** Id of the network object it comes from. */
  id: string;
  kind: ObjectKind;
  cobId: number | null;
  label: string;
  sender: string;
  dataBytes: number;
  period: Period;
  /** Sent after every nth SYNC. null when it has its own timing. */
  everySyncs: number | null;
  /** What makes it go out, such as "On every 4 SYNCs". */
  trigger: string;
};

export type AnalysedMessage = Message & {
  /** Share of the bus, 1 is 100%. null when the message is incomplete. */
  load: { typical: number; worst: number } | null;
  /** From being queued to the last bit sent. Infinity is unbounded, null is incomplete. */
  delayMs: number | null;
  /** The delay is longer than the period, so a message can be overtaken by the next one. */
  late: boolean;
  duplicate: boolean;
  /** What is missing, or null. An incomplete message is left out of all sums. */
  missing: string | null;
};

export type Analysis = {
  /** Highest priority (lowest CAN ID) first. */
  messages: AnalysedMessage[];
  load: { typical: number; worst: number };
  incomplete: number;
};

/**
 * Bits of a frame with a standard 11-bit ID. 47 bits surround the data,
 * including the 3 bits of space after the frame. After five equal bits the
 * sender stuffs in an opposite one. That covers 34 of the 47 bits plus the
 * data, and in the worst case adds a bit for every four.
 */
export function frameBits(dataBytes: number): { typical: number; worst: number } {
  const typical = 8 * dataBytes + 47;
  return { typical, worst: typical + Math.floor((34 + 8 * dataBytes - 1) / 4) };
}

// --- Which messages are sent, and how often --------------------------------

const stationLabel = (station: Station) =>
  isManager(station) ? station.name : station.name ? `${station.nodeId}: ${station.name}` : `Node ${station.nodeId}`;

const syncPeriod = (network: Network): number | null =>
  stations(network)
    .flatMap((station) => station.objects)
    .find((object) => object.kind === "sync")?.periodMs ?? null;

/** What the PDO's own settings say. */
function configuredPeriod(network: Network, pdo: Pdo): Period {
  const type = pdo.transmissionType;
  if (type <= 240) {
    const syncMs = syncPeriod(network);
    if (syncMs === null) return { ms: null, assumption: null };
    if (type === 0) return { ms: syncMs, assumption: "Sent after a change. The SYNC cycle is the fastest it can be." };
    return { ms: syncMs * type, assumption: null };
  }
  if (type < 254) return { ms: null, assumption: null };
  if (pdo.eventTimerMs > 0) return { ms: pdo.eventTimerMs, assumption: null };
  if (pdo.inhibitTimeMs > 0) {
    return { ms: pdo.inhibitTimeMs, assumption: "Sent on a change. The inhibit time is the fastest it can be." };
  }
  return { ms: null, assumption: null };
}

/**
 * The period used when the user has not entered one. When the PLC sends is not
 * in the configuration, so for an RPDO it is always an assumption.
 */
export function defaultPeriod(network: Network, pdo: Pdo): Period {
  const period = configuredPeriod(network, pdo);
  if (pdo.kind === "tpdo" || period.ms === null) return period;
  return { ...period, assumption: period.assumption ?? "Assumes the manager sends as often as the RPDO's settings allow." };
}

const pdoPeriod = (network: Network, pdo: Pdo): Period =>
  pdo.periodMs === null ? defaultPeriod(network, pdo) : { ms: pdo.periodMs, assumption: null };

/**
 * An RPDO is sent by the manager when no node has a TPDO with its COB-ID.
 * An RPDO without a COB-ID can't be matched, so it counts as the manager's.
 */
export const sentByManager = (network: Network, nodeId: number, pdo: Pdo) =>
  pdo.kind === "rpdo" && connectedPdos(network, nodeId, pdo).length === 0;

/** Every message on the bus once, whatever the number of receivers. */
export function messagesOf(network: Network): Message[] {
  const messages: Message[] = [];
  const managerPdos = new Map<number, Message>();

  for (const manager of network.managers) {
    if (manager.protocol !== "canopen") continue;
    for (const station of [manager, ...manager.nodes]) {
      for (const object of station.objects) {
        const message = toMessage(network, manager.name, station, object);
        if (!message) continue;
        if (object.kind !== "rpdo" || message.cobId === null) {
          messages.push(message);
          continue;
        }
        // Several nodes can listen to one message from the manager.
        const sent = managerPdos.get(message.cobId);
        if (!sent) {
          managerPdos.set(message.cobId, message);
          messages.push(message);
          continue;
        }
        sent.label += `, ${message.label}`;
        sent.dataBytes = Math.max(sent.dataBytes, message.dataBytes);
        if (message.period.ms !== null && (sent.period.ms === null || message.period.ms < sent.period.ms)) {
          sent.period = message.period;
          sent.everySyncs = message.everySyncs;
          sent.trigger = message.trigger;
        }
      }
    }
  }
  return messages;
}

function toMessage(network: Network, managerName: string, station: Station, object: NodeObject): Message | null {
  const common = {
    id: object.id,
    kind: object.kind,
    cobId: effectiveCobId(object, station.nodeId),
    label: objectLabel(object),
    sender: stationLabel(station),
  };
  if (!isPdo(object)) {
    // SYNC carries no data, a heartbeat carries the state of the node.
    const isSync = object.kind === "sync";
    const label = isSync ? "SYNC" : "Heartbeat";
    return { ...common, label, dataBytes: isSync ? 0 : 1, period: { ms: object.periodMs, assumption: null }, everySyncs: null, trigger: "Timer" };
  }
  if (!object.enabled) return null;
  const label = namedLabel(object);
  // An entered period replaces the PDO's own timing. Type 0 waits for a change,
  // and can then go out on any SYNC.
  const type = object.transmissionType;
  const everySyncs = object.periodMs === null && type <= 240 ? Math.max(type, 1) : null;
  const trigger = object.periodMs === null ? describeTransmissionType(type) : "Entered period";
  const message = { ...common, label, dataBytes: object.dataBytes, everySyncs, trigger };
  if (object.kind === "tpdo") return { ...message, period: pdoPeriod(network, object) };
  if (!sentByManager(network, station.nodeId, object)) return null;
  const period = pdoPeriod(network, object);
  return { ...message, label: `${label} of node ${station.nodeId}`, sender: managerName, period };
}

// --- Load and delay --------------------------------------------------------

function missingFrom({ cobId, dataBytes, period }: Message): string | null {
  if (cobId === null || cobId < 0 || cobId > 0x7ff) return "No COB-ID";
  if (!Number.isInteger(dataBytes) || dataBytes < 0 || dataBytes > 8) return "No data size";
  if (period.ms === null || !(period.ms > 0)) return "No period";
  return null;
}

type Frame = { message: Message; cobId: number; typical: number; worst: number; periodBits: number };

/**
 * Longest wait from queueing a frame to its last bit, in bit times. Counting
 * in bits keeps the frame lengths whole, so there is no rounding noise.
 *
 * First the frame waits for one lower-priority frame that may already be on
 * the wire. While it waits, higher-priority frames keep going first. A longer
 * wait lets more of them in, so the sum is repeated until it stops growing.
 */
function worstDelayBits(frame: Frame, all: Frame[]): number {
  const others = all.filter((other) => other !== frame);
  // Two frames with one ID is a fault. Assume the other always goes first.
  const higher = others.filter((other) => other.cobId <= frame.cobId);
  const blocking = Math.max(0, ...others.filter((other) => other.cobId > frame.cobId).map((other) => other.worst));

  // When these alone fill the bus, the frame may never get its turn.
  if (higher.reduce((sum, other) => sum + other.worst / other.periodBits, 0) >= 1) return Infinity;
  let wait = blocking;
  for (let round = 0; round < 100_000; round++) {
    const next = higher.reduce(
      (sum, other) => sum + Math.ceil((wait + 1) / other.periodBits) * other.worst,
      blocking,
    );
    if (next === wait) return wait + frame.worst;
    wait = next;
  }
  return Infinity;
}

export function analyse(network: Network): Analysis {
  return analyseMessages(messagesOf(network), network.baudRate);
}

export function analyseMessages(messages: Message[], baudRate: number): Analysis {
  const frames = new Map<string, Frame>();
  for (const message of messages) {
    if (missingFrom(message) !== null) continue;
    const periodBits = (message.period.ms! * baudRate) / 1000;
    frames.set(message.id, { message, cobId: message.cobId!, ...frameBits(message.dataBytes), periodBits });
  }
  const all = [...frames.values()];

  const analysed = messages.map((message): AnalysedMessage => {
    const frame = frames.get(message.id);
    const duplicate =
      message.cobId !== null && messages.some((other) => other !== message && other.cobId === message.cobId);
    if (!frame) return { ...message, load: null, delayMs: null, late: false, duplicate, missing: missingFrom(message) };
    const delayBits = worstDelayBits(frame, all);
    return {
      ...message,
      load: { typical: frame.typical / frame.periodBits, worst: frame.worst / frame.periodBits },
      delayMs: (delayBits * 1000) / baudRate,
      late: delayBits > frame.periodBits,
      duplicate,
      missing: null,
    };
  });

  const total = (kind: "typical" | "worst") => analysed.reduce((sum, message) => sum + (message.load?.[kind] ?? 0), 0);
  return {
    messages: analysed.sort((a, b) => (a.cobId ?? Infinity) - (b.cobId ?? Infinity)),
    load: { typical: total("typical"), worst: total("worst") },
    incomplete: messages.length - frames.size,
  };
}

export type LoadState = "healthy" | "busy" | "overloaded";

/** Planning guide: under 50% is healthy, above 70% is overloaded. */
export function loadState(load: number): LoadState {
  if (load < 0.5) return "healthy";
  return load <= 0.7 ? "busy" : "overloaded";
}

// --- ID map ----------------------------------------------------------------

/** CAN IDs in each band. The band is the upper 4 bits of the ID, the node ID the lower 7. */
export const BAND_SIZE = 128;

/** The default use of each band (CiA 301). Empty where there is none. */
export const ID_BANDS = [
  "NMT", "SYNC, EMCY", "TIME", "TPDO1", "RPDO1", "TPDO2", "RPDO2", "TPDO3",
  "RPDO3", "TPDO4", "RPDO4", "SDO response", "SDO request", "", "Heartbeat", "LSS",
];
