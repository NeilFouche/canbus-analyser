/**
 * Ribbon content. The active menu decides which sections are shown; the
 * Ribbon component only renders them.
 */
import type { LucideIcon } from "lucide-react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Cpu,
  FileCode,
  FileInput,
  HeartPulse,
  ListTree,
  Monitor,
  Moon,
  Network,
  Pause,
  Play,
  Redo2,
  Sun,
  Timer,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ObjectKind } from "../model/network";

export type MenuKey = "home" | "view";

export const MENUS: { key: MenuKey; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "view", label: "View" },
];

export type RibbonAction = {
  id: string;
  label: string;
  icon: LucideIcon;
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

export type RibbonContext = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  addNetwork: () => void;
  addManager: () => void;
  managerBlocked: Blocked;
  addNode: () => void;
  nodeBlocked: Blocked;
  addFromEds: () => void;
  importCodesys: () => void;
  importBlocked: Blocked;
  addObject: (kind: ObjectKind) => void;
  objectBlocked: Record<ObjectKind, Blocked>;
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
          id: "add",
          label: "Add",
          actions: [
            { id: "add.network", label: "Network", icon: Network, run: context.addNetwork },
            {
              id: "add.manager",
              label: "Manager",
              icon: ListTree,
              hint: context.managerBlocked ?? "Choose CANopen or J1939 in Properties",
              disabled: context.managerBlocked !== null,
              run: context.addManager,
            },
            {
              id: "add.node",
              label: "Node",
              icon: Cpu,
              hint: context.nodeBlocked ?? undefined,
              disabled: context.nodeBlocked !== null,
              run: context.addNode,
            },
            {
              id: "add.eds",
              label: "Node from EDS",
              icon: FileInput,
              hint: context.importBlocked ?? "Add a CANopen node from its EDS file",
              disabled: context.importBlocked !== null,
              run: context.addFromEds,
            },
            {
              id: "add.codesys",
              label: "From CODESYS",
              icon: FileCode,
              hint: "Add networks or single nodes from PLCopenXML exports",
              run: context.importCodesys,
            },
          ],
        },
        {
          id: "objects",
          label: "Add object",
          actions: OBJECTS.map(({ kind, label, hint, icon }) => ({
            id: `add.${kind}`,
            label,
            icon,
            hint: context.objectBlocked[kind] ?? hint,
            disabled: context.objectBlocked[kind] !== null,
            run: () => context.addObject(kind),
          })),
        },
        {
          id: "edit",
          label: "Edit",
          actions: [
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
