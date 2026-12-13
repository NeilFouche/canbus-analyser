import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronRight,
  CircleOff,
  Cpu,
  HeartPulse,
  ListTree,
  Network as NetworkIcon,
  Timer,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import {
  effectiveCobId,
  findProblems,
  formatHex,
  isPdo,
  isManager,
  locate,
  namedLabel,
  parentIds,
  sortedNodes,
  sortedObjects,
  type CanNode,
  type Manager,
  type Network,
  type ObjectKind,
} from "../model/network";
import type { Hit } from "../model/search";
import { Finder } from "./finder";
import { PanelFrame } from "./panel-frame";

type Props = {
  networks: Network[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: () => void;
  onOpenHit: (hit: Hit) => void;
  finderRef: Ref<HTMLInputElement>;
};

const OBJECT_ICONS: Record<ObjectKind, LucideIcon> = {
  sync: Timer,
  heartbeat: HeartPulse,
  tpdo: ArrowUpFromLine,
  rpdo: ArrowDownToLine,
};

type Row = {
  id: string;
  parentId: string | null;
  level: number;
  icon: LucideIcon;
  label: string;
  /** Shown at the right edge: baud rate, node ID or COB-ID. */
  detail?: string;
  mono?: boolean;
  hasChildren: boolean;
  /** A disabled PDO. */
  disabled?: boolean;
  problem?: string;
};

/** The tree as a flat list, without the rows inside collapsed items. */
function visibleRows(networks: Network[], collapsed: Set<string>): Row[] {
  return networks.flatMap((network) => {
    const problems = findProblems(network);
    const row: Row = {
      id: network.id,
      parentId: null,
      level: 1,
      icon: NetworkIcon,
      label: network.name,
      detail: `${network.baudRate / 1000} kbit/s`,
      hasChildren: network.managers.length > 0,
    };
    if (collapsed.has(network.id)) return [row];
    return [row, ...network.managers.flatMap((manager) => stationRows(manager, network.id, 2, problems, collapsed))];
  });
}

/** A manager or node with its objects and, for a manager, its nodes. */
function stationRows(
  station: Manager | CanNode,
  parentId: string,
  level: number,
  problems: Map<string, string>,
  collapsed: Set<string>,
): Row[] {
  const nodes = isManager(station) ? sortedNodes(station) : [];
  // A J1939 manager only groups its ECUs: it has no node ID or objects.
  const sender = isManager(station) && station.protocol === "j1939" ? null : station;
  const isCollapsed = collapsed.has(station.id);
  // A problem stays visible when the item it belongs to is hidden.
  const hidden = [...(sender?.objects ?? []), ...nodes, ...nodes.flatMap((node) => node.objects)];
  const hidesProblem = isCollapsed && hidden.some(({ id }) => problems.has(id));
  const common = {
    id: station.id,
    parentId,
    level,
    hasChildren: (sender?.objects.length ?? 0) > 0 || nodes.length > 0,
    problem: problems.get(station.id) ?? (hidesProblem ? "Something inside has a warning." : undefined),
  };
  const row: Row = isManager(station)
    ? { ...common, icon: ListTree, label: station.name, detail: sender ? `Node ${sender.nodeId}` : undefined }
    : { ...common, icon: Cpu, label: station.name ? `${station.nodeId}: ${station.name}` : `Node ${station.nodeId}` };
  if (isCollapsed) return [row];

  const objects = (sender ? sortedObjects(sender) : []).map((object): Row => {
    const cobId = effectiveCobId(object, sender?.nodeId ?? 0);
    const disabled = isPdo(object) && !object.enabled;
    return {
      id: object.id,
      parentId: station.id,
      level: level + 1,
      icon: disabled ? CircleOff : OBJECT_ICONS[object.kind],
      label: namedLabel(object),
      detail: cobId === null ? undefined : formatHex(cobId),
      mono: true,
      hasChildren: false,
      disabled,
      problem: problems.get(object.id),
    };
  });
  return [row, ...objects, ...nodes.flatMap((node) => stationRows(node, station.id, level + 1, problems, collapsed))];
}

export function Explorer({ networks, selectedId, onSelect, onDelete, onOpenHit, finderRef }: Props) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const tree = useRef<HTMLDivElement>(null);
  const rows = visibleRows(networks, collapsed);
  const selectedIndex = rows.findIndex((row) => row.id === selectedId);

  function setExpanded(id: string, expanded: boolean) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (expanded) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggle(row: Row) {
    const expanded = collapsed.has(row.id);
    setExpanded(row.id, expanded);
    // Don't leave the selection on a row that is now hidden.
    if (!expanded && parentIds(locate(networks, selectedId)).includes(row.id)) onSelect(row.id);
  }

  // A newly added or restored item may sit in a collapsed part of the tree.
  useEffect(() => {
    for (const id of parentIds(locate(networks, selectedId))) setExpanded(id, true);
    // Only when the selection changes: a parent can be collapsed afterwards.
  }, [selectedId]);

  // Keep the selected row in view, and keep focus on it during keyboard use.
  useEffect(() => {
    const row = tree.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    row?.scrollIntoView({ block: "nearest" });
    if (tree.current?.contains(document.activeElement)) row?.focus();
  }, [selectedId, selectedIndex, searching]);

  function handleKey(event: KeyboardEvent) {
    const row = rows[selectedIndex];
    const go = (index: number) => rows[index] && onSelect(rows[index].id);
    const isOpen = row?.hasChildren && !collapsed.has(row.id);

    switch (event.key) {
      case "ArrowDown":
        go(selectedIndex + 1);
        break;
      case "ArrowUp":
        go(selectedIndex - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(rows.length - 1);
        break;
      case "ArrowRight":
        if (isOpen) go(selectedIndex + 1);
        else if (row?.hasChildren) toggle(row);
        break;
      case "ArrowLeft":
        if (row && isOpen) toggle(row);
        else if (row?.parentId) onSelect(row.parentId);
        break;
      case "Delete":
        if (row) onDelete();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <PanelFrame title="Explorer">
      {networks.length === 0 ? (
        <p className="placeholder">No networks yet. Use Network in the ribbon to add one.</p>
      ) : (
        <>
          <Finder {...{ networks, query }} onQuery={setQuery} onOpen={onOpenHit} inputRef={finderRef} />
          {/* Only hidden during a search, so that it comes back as it was. */}
          <div className="tree" role="tree" aria-label="CAN networks" ref={tree} hidden={searching} onKeyDown={handleKey}>
            {rows.map((row, index) => {
              const { id, level, icon: Icon, label, detail, mono, hasChildren, disabled, problem } = row;
              const expanded = !collapsed.has(id);
              const Chevron = expanded ? ChevronDown : ChevronRight;
              return (
                <div
                  key={id}
                  role="treeitem"
                  aria-level={level}
                  aria-selected={id === selectedId}
                  aria-expanded={hasChildren ? expanded : undefined}
                  tabIndex={index === Math.max(selectedIndex, 0) ? 0 : -1}
                  className={["tree-row", id === selectedId && "selected", disabled && "muted"].filter(Boolean).join(" ")}
                  style={{ paddingLeft: 6 + (level - 1) * 16 }}
                  onClick={() => onSelect(id)}
                  onDoubleClick={() => hasChildren && toggle(row)}
                >
                  <span
                    className="tree-chevron"
                    onClick={(event) => {
                      if (!hasChildren) return;
                      event.stopPropagation();
                      toggle(row);
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                  >
                    {hasChildren && <Chevron size={14} aria-hidden />}
                  </span>
                  <Icon size={16} strokeWidth={1.8} aria-hidden={!disabled} aria-label={disabled ? "Disabled" : undefined} />
                  <span className="tree-label" title={label}>
                    {label}
                  </span>
                  {problem && (
                    <span className="tree-problem" role="img" aria-label={`Warning: ${problem}`} title={`Warning: ${problem}`}>
                      <TriangleAlert size={14} />
                    </span>
                  )}
                  {detail && <span className={mono ? "tree-detail mono" : "tree-detail"}>{detail}</span>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </PanelFrame>
  );
}
