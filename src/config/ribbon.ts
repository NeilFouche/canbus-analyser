/**
 * Ribbon content. The active menu decides which sections are shown; the
 * Ribbon component only renders them.
 */
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Binary,
  Cpu,
  FileInput,
  HeartPulse,
  ListTree,
  Monitor,
  Moon,
  Network,
  Pause,
  Play,
  Redo2,
  Server,
  Sun,
  Timer,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import canLogo from "../../data/images/CAN_Logo.svg.webp";
import codesysLogo from "../../data/images/Codesys_Logo.svg";
import modbusLogo from "../../data/images/Logo_of_Modbus.svg.webp";
import type { RegisterTable } from "../model/modbus";
import type { ObjectKind } from "../model/network";

export type MenuKey = "home" | "view";

export const MENUS: { key: MenuKey; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "view", label: "View" },
];

/**
 * A picture in place of the icon. Its size is set in App.css, by the class. With
 * `hasName` the name is part of the picture, so the label is not shown.
 */
export type Logo = { src: string; className: string; hasName: boolean };

export type RibbonAction = {
  id: string;
  label: string;
  icon: LucideIcon | Logo;
  /** Tooltip. For a disabled button, the reason. */
  hint?: string;
  /** Highlighted, for the current choice out of several. */
  active?: boolean;
  disabled?: boolean;
  run: () => void;
};

export type RibbonSection = {
  id: string;
  label: string;
  actions: RibbonAction[];
};

/** Why an item can't be added right now, or null when it can. */
export type Blocked = string | null;

/** Actions that only exist for a CAN network. */
export type CanActions = {
  addNetwork: () => void;
  addManager: () => void;
  managerBlocked: Blocked;
  addNode: () => void;
  nodeBlocked: Blocked;
  addFromEds: () => void;
  importBlocked: Blocked;
  addObject: (kind: ObjectKind) => void;
  objectBlocked: Record<ObjectKind, Blocked>;
};

/** Actions that only exist for a Modbus network. */
export type ModbusActions = {
  addNetwork: () => void;
  addServer: () => void;
  serverBlocked: Blocked;
  addArea: (table: RegisterTable) => void;
  areaBlocked: Record<RegisterTable, Blocked>;
  addRegister: () => void;
  registerBlocked: Blocked;
};

export type ProtocolKey = "can" | "modbus";

export type RibbonContext = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Follows the selected network. Decides which of the two groups is shown. */
  protocol: ProtocolKey;
  setProtocol: (protocol: ProtocolKey) => void;
  can: CanActions;
  modbus: ModbusActions;
  importCodesys: () => void;
  remove: () => void;
  canRemove: boolean;
  undo: () => void;
  canUndo: boolean;
  redo: () => void;
  canRedo: boolean;
  /** Only while the Timeline tab is shown. A zoom is null at its limit. */
  timeline: {
    playing: boolean;
    setPlaying: (playing: boolean) => void;
    zoomIn: (() => void) | null;
    zoomOut: (() => void) | null;
  } | null;
};

const OBJECTS: { kind: ObjectKind; label: string; hint: string; icon: LucideIcon }[] = [
  { kind: "tpdo", label: "TPDO", hint: "Process data this node sends", icon: ArrowUpFromLine },
  { kind: "rpdo", label: "RPDO", hint: "Process data this node receives", icon: ArrowDownToLine },
  { kind: "heartbeat", label: "Heartbeat", hint: "Heartbeat sent by the selected node or manager", icon: HeartPulse },
  { kind: "sync", label: "SYNC", hint: "Makes the selected node or manager the SYNC producer", icon: Timer },
];

export function getRibbonSections(menu: MenuKey, context: RibbonContext): RibbonSection[] {
  switch (menu) {
    case "home":
      return [
        {
          id: "protocol",
          label: "Protocol",
          actions: [
            { id: "protocol.can", label: "CAN", icon: { src: canLogo, className: "logo-can", hasName: true }, active: context.protocol === "can", run: () => context.setProtocol("can") },
            { id: "protocol.modbus", label: "Modbus", icon: { src: modbusLogo, className: "logo-modbus", hasName: true }, active: context.protocol === "modbus", run: () => context.setProtocol("modbus") },
          ],
        },
        ...(context.protocol === "can" ? canSections(context.can) : modbusSections(context.modbus)),
        {
          id: "project",
          label: "Project",
          actions: [
            {
              id: "project.codesys",
              label: "Import from\nCODESYS",
              icon: { src: codesysLogo, className: "logo-codesys", hasName: false },
              hint: "Import networks, single nodes or program code from PLCopenXML exports",
              run: context.importCodesys,
            },
            { id: "delete", label: "Delete", icon: Trash2, disabled: !context.canRemove, run: context.remove },
            { id: "undo", label: "Undo", icon: Undo2, hint: "Ctrl+Z", disabled: !context.canUndo, run: context.undo },
            { id: "redo", label: "Redo", icon: Redo2, hint: "Ctrl+Y", disabled: !context.canRedo, run: context.redo },
          ],
        },
        ...timelineSection(context),
      ];

    case "view": {
      const option = (value: Theme, label: string, icon: LucideIcon): RibbonAction => ({
        id: `theme.${value}`,
        label,
        icon,
        active: context.theme === value,
        run: () => context.setTheme(value),
      });
      return [
        {
          id: "theme",
          label: "Theme",
          actions: [
            option("system", "System", Monitor),
            option("light", "Light", Sun),
            option("dark", "Dark", Moon),
          ],
        },
      ];
    }
  }
}

/** A button that is disabled with the reason as its tooltip. */
const blockable = (blocked: Blocked, hint?: string) => ({ hint: blocked ?? hint, disabled: blocked !== null });

/** What can be added to a CAN network. */
function canSections(can: CanActions): RibbonSection[] {
  return [
    {
      id: "add",
      label: "Add",
      actions: [
        { id: "add.network", label: "Network", icon: Network, run: can.addNetwork },
        { id: "add.manager", label: "Manager", icon: ListTree, ...blockable(can.managerBlocked, "Choose CANopen or J1939 in Properties"), run: can.addManager },
        { id: "add.node", label: "Node", icon: Cpu, ...blockable(can.nodeBlocked), run: can.addNode },
        { id: "add.eds", label: "From EDS", icon: FileInput, ...blockable(can.importBlocked, "Add a CANopen node from its EDS file"), run: can.addFromEds },
      ],
    },
    {
      id: "objects",
      label: "Add object",
      actions: OBJECTS.map(({ kind, label, hint, icon }) => ({
        id: `add.${kind}`,
        label,
        icon,
        ...blockable(can.objectBlocked[kind], hint),
        run: () => can.addObject(kind),
      })),
    },
  ];
}

/** What can be added to a Modbus network. */
function modbusSections(modbus: ModbusActions): RibbonSection[] {
  return [
    {
      id: "add",
      label: "Add",
      actions: [
        { id: "add.network", label: "Network", icon: Network, run: modbus.addNetwork },
        { id: "add.server", label: "Slave", icon: Server, ...blockable(modbus.serverBlocked, "The controller as a Modbus TCP slave"), run: modbus.addServer },
      ],
    },
    {
      id: "registers",
      label: "Add registers",
      actions: [
        // Arrows as seen from the controller, like the TPDOs and RPDOs.
        { id: "add.holding", label: "Holding table", icon: ArrowDownToLine, ...blockable(modbus.areaBlocked.holding, "Written by the client"), run: () => modbus.addArea("holding") },
        { id: "add.input", label: "Input table", icon: ArrowUpFromLine, ...blockable(modbus.areaBlocked.input, "Read by the client"), run: () => modbus.addArea("input") },
        { id: "add.register", label: "Register", icon: Binary, ...blockable(modbus.registerBlocked), run: modbus.addRegister },
      ],
    },
  ];
}

function timelineSection({ timeline }: RibbonContext): RibbonSection[] {
  if (!timeline) return [];
  const { playing, setPlaying, zoomIn, zoomOut } = timeline;
  return [
    {
      id: "timeline",
      label: "Timeline",
      actions: [
        {
          id: "timeline.play",
          label: playing ? "Pause" : "Play",
          icon: playing ? Pause : Play,
          hint: "Slow motion",
          active: playing,
          run: () => setPlaying(!playing),
        },
        { id: "timeline.in", label: "Zoom in", icon: ZoomIn, disabled: !zoomIn, run: () => zoomIn?.() },
        { id: "timeline.out", label: "Zoom out", icon: ZoomOut, disabled: !zoomOut, run: () => zoomOut?.() },
      ],
    },
  ];
}
