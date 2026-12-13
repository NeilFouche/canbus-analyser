import { Maximize2, Minimize2 } from "lucide-react";
import type { Analysis } from "../model/analysis";
import { isModbus, type ModbusNetwork } from "../model/modbus";
import type { Network } from "../model/network";
import type { ProtocolKey } from "../config/ribbon";
import { BusLoad } from "./bus-load";
import { FrequencyPanel } from "./frequency-panel";
import { MessagesPanel } from "./messages-panel";
import { ModbusTimelinePanel } from "./modbus-timeline-panel";
import { PanelFrame } from "./panel-frame";
import { IdMapPanel } from "./id-map-panel";
import { RegisterMapPanel } from "./register-map-panel";
import { RegistersPanel } from "./registers-panel";
import { Tabs } from "./tabs";
import { TimelinePanel } from "./timeline-panel";

export type TabKey = "messages" | "idmap" | "timeline" | "frequency";

const TABS: { key: TabKey; label: string }[] = [
  { key: "messages", label: "Messages" },
  { key: "idmap", label: "ID map" },
  { key: "timeline", label: "Timeline" },
  { key: "frequency", label: "Frequency" },
];

export type ModbusTabKey = "registers" | "map" | "timeline";

const MODBUS_TABS: { key: ModbusTabKey; label: string }[] = [
  { key: "registers", label: "Registers" },
  { key: "map", label: "Register map" },
  { key: "timeline", label: "Timeline" },
];

type Props = {
  protocol: ProtocolKey;
  tab: TabKey;
  onTab: (tab: TabKey) => void;
  modbusTab: ModbusTabKey;
  onModbusTab: (tab: ModbusTabKey) => void;
  network: Network | ModbusNetwork | null;
  analysis: Analysis | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Set with the ribbon. */
  timeline: { spanMs: number; playing: boolean };
  /** The side panels are collapsed, so this panel has all the room. */
  maximized: boolean;
  onToggleMaximized: () => void;
};

/** The middle of the window: everything about the selected network, in tabs. */
export function MainPanel(props: Props) {
  const { protocol, tab, onTab, modbusTab, onModbusTab, network: shown, analysis, selectedId, onSelect, timeline, maximized, onToggleMaximized } = props;
  const MaximizeIcon = maximized ? Minimize2 : Maximize2;
  const maximizeLabel = maximized ? "Restore panels" : "Maximize";
  const modbus = shown && isModbus(shown) ? shown : null;
  const network = shown && !isModbus(shown) ? shown : null;
  const title = (
    <>
      {protocol === "modbus" ? (
        <Tabs label="View" items={MODBUS_TABS} active={modbusTab} onChange={onModbusTab} />
      ) : (
        <Tabs label="View" items={TABS} active={tab} onChange={onTab} />
      )}
      <span className="panel-subject">{shown?.name}</span>
      <button className="icon-button" title={maximizeLabel} aria-label={maximizeLabel} onClick={onToggleMaximized}>
        <MaximizeIcon size={16} strokeWidth={1.8} aria-hidden />
      </button>
    </>
  );
  if (modbus) {
    return (
      <PanelFrame title={title} bodyKey={`${modbus.id} ${modbusTab}`}>
        {modbusTab === "registers" && <RegistersPanel network={modbus} {...{ selectedId, onSelect }} />}
        {modbusTab === "map" && <RegisterMapPanel network={modbus} {...{ selectedId, onSelect }} />}
        {modbusTab === "timeline" && <ModbusTimelinePanel network={modbus} {...{ selectedId, onSelect }} {...timeline} />}
      </PanelFrame>
    );
  }
  const hasEcus = network?.managers.some((manager) => manager.protocol === "j1939" && manager.nodes.length > 0);
  const footer = analysis && analysis.messages.length > 0 && <BusLoad analysis={analysis} />;
  return (
    <PanelFrame title={title} bodyKey={tab} footer={footer}>
      {hasEcus && <p className="placeholder">J1939 messages are not included yet.</p>}
      {network && !hasEcus && analysis?.messages.length === 0 && <p className="placeholder">No messages yet.</p>}
      {tab === "messages" && <MessagesPanel {...{ analysis, selectedId, onSelect }} />}
      {tab === "idmap" && <IdMapPanel key={network?.id} {...{ analysis, selectedId, onSelect }} />}
      {tab === "timeline" && <TimelinePanel key={network?.id} {...{ network, analysis, selectedId, onSelect }} {...timeline} />}
      {tab === "frequency" && <FrequencyPanel {...{ network, analysis, selectedId, onSelect }} />}
    </PanelFrame>
  );
}
