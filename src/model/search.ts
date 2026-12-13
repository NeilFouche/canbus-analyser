/**
 * Finds nodes, objects, the signals inside PDOs and Modbus registers, on all networks.
 * Answers questions such as "which message carries the E-Stop?".
 */
import { isModbus, registerAddress, TABLES, type ModbusNetwork } from "./modbus.ts";
import {
  effectiveCobId,
  formatHex,
  isManager,
  isPdo,
  itemPositions,
  namedLabel,
  objectLabel,
  sortedNodes,
  sortedObjects,
  type AnyNetwork,
  type Network,
  type ObjectKind,
  type Station,
} from "./network.ts";

export type Hit = {
  /** The node or object to select. */
  id: string;
  kind: "node" | "signal" | "register" | ObjectKind;
  title: string;
  /** Where it is: "Node 81 TPDO1". */
  place: string;
  cobId: number | null;
  /** Of a register: the address used in a request. */
  address?: string;
  /** Of a signal: where it is in the frame, as in itemPositions. */
  position: string | null;
  variable: string;
  disabled: boolean;
};

/** Lower case, so "estop" finds "E-Stop" and "16#1D1" finds 0x1D1. */
const simplify = (text: string) => text.toLowerCase().replace(/16#/g, "0x").replace(/[-_]/g, "");

/**
 * Every word must be found in the item itself or in what it belongs to, and at
 * least one in the item itself. So "81 estop" finds the signal on node 81, and
 * "81" alone doesn't list everything on that node.
 *
 * Names given by the user come first, then names from the device, then matches
 * in variables. Spare signals and disabled PDOs go last.
 */
export function search(networks: AnyNetwork[], query: string): Hit[] {
  const words = simplify(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found: { hit: Hit; rank: number }[] = [];

  /** `own` is ordered by importance. The first text with all the words gives the rank. */
  function check(hit: Hit, own: string[], context: string, penalty = 0) {
    const texts = own.map(simplify);
    const around = simplify(context);
    const ownText = texts.join("\n");
    if (!words.some((word) => ownText.includes(word))) return;
    if (!words.every((word) => ownText.includes(word) || around.includes(word))) return;
    const best = texts.findIndex((text) => words.every((word) => text.includes(word) || around.includes(word)));
    found.push({ hit, rank: (best < 0 ? texts.length : best) + penalty });
  }

  function searchStation(network: Network, station: Station) {
    const { id, name, nodeId } = station;
    const none = { cobId: null, position: null, variable: "", disabled: false };
    const title = !isManager(station) && name ? `${nodeId}: ${name}` : name || `Node ${nodeId}`;
    check({ ...none, id, kind: "node", title, place: network.name }, [`${title} node ${nodeId}`], network.name);

    for (const object of sortedObjects(station)) {
      const cobId = effectiveCobId(object, nodeId);
      const disabled = isPdo(object) && !object.enabled;
      const common = { id: object.id, cobId, disabled };
      const around = `${network.name}\n${title} node ${nodeId}`;
      const address = cobId === null ? "" : formatHex(cobId);
      const penalty = disabled ? 20 : 0;
      const label = namedLabel(object);
      check({ ...common, kind: object.kind, title: label, place: title, position: null, variable: "" }, [`${label} ${address}`], around, penalty);
      if (!isPdo(object)) continue;

      const signal = { ...common, kind: "signal" as const, place: `Node ${nodeId} ${objectLabel(object)}` };
      const context = `${around}\n${label}`;
      for (const { item, position, bits } of itemPositions(object.items)) {
        const { name: deviceName, description, variable } = item;
        const spare = !description && !variable && bits.length === 0;
        const itemTitle = description || deviceName || formatHex(item.index, 4);
        check({ ...signal, title: itemTitle, position, variable }, [description, deviceName, variable], context, penalty + (spare ? 10 : 0));
        for (const bit of bits) {
          const bitTitle = bit.description || `${deviceName} bit ${bit.bit}`;
          check({ ...signal, title: bitTitle, position: bit.position, variable: bit.variable }, [bit.description, "", bit.variable], `${context}\n${deviceName}`, penalty);
        }
      }
    }
  }

  function searchModbus(network: ModbusNetwork) {
    const none = { cobId: null, position: null, variable: "", disabled: false };
    for (const server of network.servers) {
      for (const area of server.areas) {
        const { label } = TABLES[area.table];
        const around = `${network.name}\n${server.name}\n${label} modbus`;
        check({ ...none, id: area.id, kind: "register", title: label, place: server.name, variable: area.variable }, [label, area.variable], around);
        for (const register of area.registers) {
          const hit = { ...none, id: register.id, kind: "register" as const, place: label, address: registerAddress(area, register) };
          const { name, description, bits } = register;
          check({ ...hit, title: name }, [name, description], around);
          for (const { bit, description: meaning } of bits) {
            check({ ...hit, title: meaning, place: `${label}, ${name}`, position: `bit ${bit}` }, [meaning], `${around}\n${name}`);
          }
        }
      }
    }
  }

  for (const network of networks) {
    if (isModbus(network)) {
      searchModbus(network);
      continue;
    }
    for (const manager of network.managers) {
      if (manager.protocol === "canopen") searchStation(network, manager);
      for (const node of sortedNodes(manager)) searchStation(network, node);
    }
  }
  // sort() keeps the order of the tree between equal ranks.
  return found.sort((a, b) => a.rank - b.rank).map(({ hit }) => hit);
}
