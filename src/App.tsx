import { TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { ContentsPanel } from "./components/contents-panel";
import { Explorer } from "./components/explorer";
import { MainPanel, type TabKey } from "./components/main-panel";
import { MenuBar } from "./components/menu-bar";
import { PropertiesPanel } from "./components/properties-panel";
import { Ribbon } from "./components/ribbon";
import { SidePanel } from "./components/side-panel";
import { SPANS_MS } from "./components/timeline-panel";
import { getRibbonSections, type Blocked, type MenuKey } from "./config/ribbon";
import { useProject } from "./hooks/use-project";
import { useSidePanels } from "./hooks/use-side-panels";
import { useTheme } from "./hooks/use-theme";
import { findDevice } from "./libs/device-library";
import { pickFiles } from "./libs/pick-file";
import { analyse } from "./model/analysis";
import { addCodesysNetwork, addCodesysNode, readCodesys } from "./model/codesys";
import { applyEds, decodeEds, parseEds, type EdsDevice } from "./model/eds";
import * as model from "./model/network";
import type { Hit } from "./model/search";

export default function App() {
  const [menu, setMenu] = useState<MenuKey>("home");
  const [tab, setTab] = useState<TabKey>("messages");
  const [spanMs, setSpanMs] = useState(20);
  const [playing, setPlaying] = useState(false);
  const [theme, setTheme] = useTheme();
  const sides = useSidePanels();
  const [error, setError] = useState<string | null>(null);
  const project = useProject();
  // The signal opened from the search results, for as long as its PDO is selected.
  const [found, setFound] = useState<Hit | null>(null);
  const finder = useRef<HTMLInputElement>(null);
  const focusFinder = useRef(false);
  const { networks, selectedId, change, undo, redo } = project;

  // New items go into the selected item, or the closest one above it. So with
  // an object selected, the next object is added to the same node.
  const selected = model.locate(networks, selectedId);
  const network = selected?.network ?? null;
  const analysis = useMemo(() => network && analyse(network), [network]);
  const manager = !selected || selected.type === "network" ? (network?.managers[0] ?? null) : selected.manager;
  const owner =
    selected?.type === "object"
      ? selected.owner
      : selected?.type === "node"
        ? selected.node
        : selected?.type === "manager" && selected.manager.protocol === "canopen"
          ? selected.manager
          : null;

  function addNetwork() {
    const added = model.createNetwork(networks);
    change([...networks, added], added.id);
  }

  function addManager() {
    const added = network && model.createManager(network);
    if (added) change(model.addManager(networks, network, added), added.id);
  }

  function addNode() {
    const added = network && manager && model.createNode(network, manager);
    if (added) change(model.addNode(networks, manager, added), added.id);
  }

  function addObject(kind: model.ObjectKind) {
    const added = network && owner && model.createObject(network, owner, kind);
    if (added) change(model.addObject(networks, owner, added), added.id);
  }

  /** Sets up a node from an EDS file the user picks. A new node is added first. */
  async function importEds(node: model.CanNode, isNew: boolean) {
    if (!network || !manager) return;
    setError(null);
    const [file] = await pickFiles(".eds");
    if (!file) return;
    try {
      const eds = parseEds(decodeEds(await file.arrayBuffer()), file.name);
      const filled = applyEds(network, node, eds);
      change(isNew ? model.addNode(networks, manager, filled) : model.replaceItem(networks, filled), filled.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  function applyDevice(node: model.CanNode, eds: EdsDevice) {
    if (!network) return;
    setError(null);
    change(model.replaceItem(networks, applyEds(network, node, eds)));
  }

  function addFromEds() {
    const added = network && manager && model.createNode(network, manager);
    if (added) importEds(added, true);
  }

  /**
   * Imports one or more CODESYS exports as a single undo step. Networks are
   * added to the project, single nodes to the selected manager.
   */
  async function importCodesys() {
    setError(null);
    const files = await pickFiles(".xml", true);
    let updated = networks;
    const addedIds: string[] = [];
    const failed: string[] = [];
    for (const file of files) {
      try {
        const document = new DOMParser().parseFromString(await file.text(), "application/xml");
        const imported = readCodesys(document, file.name);
        for (const item of imported.networks) {
          const result = addCodesysNetwork(updated, item, findDevice, file.name);
          updated = result.networks;
          addedIds.push(result.networkId);
        }
        for (const item of imported.nodes) {
          // Read again each time: the previous node or file may have changed it.
          const target = model.locate(updated, manager?.id ?? null);
          if (target?.type !== "manager" || target.manager.protocol !== "canopen") {
            throw new Error(`${file.name} has only nodes. Select a CANopen manager first.`);
          }
          const result = addCodesysNode(target.manager, item, findDevice(item), file.name);
          updated = model.replaceItem(updated, result.manager);
          addedIds.push(result.nodeId);
        }
      } catch (reason) {
        failed.push(reason instanceof Error ? reason.message : String(reason));
      }
    }
    if (addedIds.length > 0) change(updated, addedIds[0]);
    if (failed.length > 0) setError(failed.join(" "));
  }

  function managerBlocked(): Blocked {
    if (!network) return "Add or select a network first";
    return model.createManager(network) ? null : "This network already has a CANopen and a J1939 manager";
  }

  function nodeBlocked(): Blocked {
    if (!network) return "Add or select a network first";
    if (!manager) return "Add a manager to this network first";
    if (model.createNode(network, manager)) return null;
    return manager.protocol === "canopen" ? "All 127 node IDs are in use" : "All source addresses are in use";
  }

  function importBlocked(): Blocked {
    if (manager?.protocol === "j1939") return "Select a CANopen manager first";
    return nodeBlocked();
  }

  function objectBlocked(kind: model.ObjectKind): Blocked {
    if (selected?.type !== "network" && manager?.protocol === "j1939") return "J1939 messages can't be added yet";
    const isPdo = kind === "tpdo" || kind === "rpdo";
    if (!network || !owner) return isPdo ? "Select a node first" : "Select a node or manager first";
    if (model.createObject(network, owner, kind)) return null;
    if (kind === "sync") return "This network already has a SYNC producer";
    if (kind === "heartbeat") return "This item already has a heartbeat";
    if (model.isManager(owner)) return "Select a node first. The manager's PDOs follow from its nodes.";
    return "This node has no free PDO numbers";
  }

  function remove() {
    if (!selected) return;
    const parentId = model.parentIds(selected).at(-1);
    const remaining = model.removeItem(networks, selectedId!);
    change(remaining, parentId ?? remaining[0]?.id ?? null);
  }

  function openHit(hit: Hit) {
    setFound(hit);
    project.select(hit.id);
  }

  // With the Explorer collapsed, the field can only get focus once it is open.
  useEffect(() => {
    if (focusFinder.current && !sides.left.collapsed) finder.current?.select();
    focusFinder.current = false;
  }, [sides.left.collapsed]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        if (sides.left.collapsed) {
          focusFinder.current = true;
          sides.left.onCollapsed(false);
        } else finder.current?.select();
        return;
      }
      // Inside a text field, Ctrl+Z belongs to the text being typed.
      if (!event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) undo();
      else if (key === "y" || key === "z") redo();
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [undo, redo, sides.left.collapsed]);

  const zoomTo = (index: number) => (index in SPANS_MS ? () => setSpanMs(SPANS_MS[index]) : null);

  const sections = getRibbonSections(menu, {
    theme,
    setTheme,
    addNetwork,
    addManager,
    managerBlocked: managerBlocked(),
    addNode,
    nodeBlocked: nodeBlocked(),
    addFromEds,
    importCodesys,
    importBlocked: importBlocked(),
    addObject,
    objectBlocked: {
      tpdo: objectBlocked("tpdo"),
      rpdo: objectBlocked("rpdo"),
      heartbeat: objectBlocked("heartbeat"),
      sync: objectBlocked("sync"),
    },
    remove,
    canRemove: selected !== null,
    undo,
    canUndo: project.canUndo,
    redo,
    canRedo: project.canRedo,
    timeline: tab !== "timeline" || !analysis?.messages.length ? null : {
      playing,
      setPlaying,
      zoomIn: zoomTo(SPANS_MS.indexOf(spanMs) - 1),
      zoomOut: zoomTo(SPANS_MS.indexOf(spanMs) + 1),
    },
  });

  return (
    <div className="app">
      <MenuBar active={menu} onChange={setMenu} />
      <Ribbon sections={sections} />

      <main className="workspace">
        <Group orientation="horizontal">
          <SidePanel title="Explorer" side="left" {...sides.left}>
            <Explorer
              {...{ networks, selectedId }}
              onSelect={(id) => {
                setFound(null);
                project.select(id);
              }}
              onDelete={remove}
              onOpenHit={openHit}
              finderRef={finder}
            />
          </SidePanel>
          <Separator className="separator vertical" />

          <Panel minSize="300px">
            <MainPanel
              {...{ tab, network, analysis, selectedId }}
              onTab={setTab}
              onSelect={project.select}
              timeline={{ spanMs, playing }}
              maximized={sides.maximized}
              onToggleMaximized={sides.toggleMaximized}
            />
          </Panel>
          <Separator className="separator vertical" />

          <SidePanel title="Properties" side="right" {...sides.right}>
            <Group orientation="vertical">
              <Panel id="properties" defaultSize="60" minSize="100px">
                <PropertiesPanel
                  item={selected}
                  onChange={(item) => change(model.replaceItem(networks, item))}
                  onImportEds={(node) => importEds(node, false)}
                  onApplyEds={applyDevice}
                />
              </Panel>
              {/* Only a PDO has contents. Otherwise Properties gets the full height. */}
              {selected?.type === "object" && model.isPdo(selected.object) && (
                <>
                  <Separator className="separator horizontal" />
                  <Panel id="contents" defaultSize="40" minSize="100px">
                    <ContentsPanel
                      owner={selected.owner}
                      pdo={selected.object}
                      found={found?.id === selected.object.id ? found.position : null}
                    />
                  </Panel>
                </>
              )}
            </Group>
          </SidePanel>
        </Group>
      </main>

      <footer className="status-bar" role="status">
        {error ? (
          <span className="status-error">
            <TriangleAlert size={14} aria-hidden /> Error: {error}
          </span>
        ) : (
          "Ready"
        )}
      </footer>
    </div>
  );
}
