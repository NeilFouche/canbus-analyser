import { FileInput, TriangleAlert } from "lucide-react";
import { DEVICE_LIBRARY } from "../libs/device-library";
import { defaultPeriod, sentByManager } from "../model/analysis";
import type { EdsDevice } from "../model/eds";
import {
  ADDRESS_RANGE,
  BAUD_RATES,
  NODE_TYPES,
  PROTOCOLS,
  addressProblem,
  changeProtocol,
  connectedPdos,
  defaultCobId,
  describeTransmissionType,
  dictionaryIndex,
  findProblems,
  formatHex,
  isPdo,
  isValidTransmissionType,
  objectLabel,
  protocolUsed,
  type CanNode,
  type Heartbeat,
  type Located,
  type Manager,
  type Network,
  type Pdo,
  type Protocol,
  type Station,
  type Sync,
} from "../model/network";
import { CheckboxField, CobIdField, Detail, Details, NumberField, OptionalNumberField, SelectField, TextField } from "./fields";
import { PanelFrame } from "./panel-frame";

type Props = {
  item: Located | null;
  onChange: (item: Network | Manager | CanNode | Pdo | Heartbeat | Sync) => void;
  /** Asks for an EDS file and applies it to the node. */
  onImportEds: (node: CanNode) => void;
  onApplyEds: (node: CanNode, eds: EdsDevice) => void;
};

/** Settings of the item selected in the Explorer. */
export function PropertiesPanel({ item, onChange, onImportEds, onApplyEds }: Props) {
  if (!item) return <PanelFrame title="Properties" />;

  // The keys start every item with fresh fields, so half-typed text never
  // carries over to the next selection.
  switch (item.type) {
    case "network":
      return (
        <PanelFrame title="Properties: network">
          <NetworkProperties key={item.network.id} network={item.network} onChange={onChange} />
        </PanelFrame>
      );
    case "manager":
      return (
        <PanelFrame title={`Properties: ${PROTOCOLS[item.manager.protocol].managerName}`}>
          <Problem network={item.network} id={item.manager.id} />
          <ManagerProperties key={item.manager.id} network={item.network} manager={item.manager} onChange={onChange} />
        </PanelFrame>
      );
    case "node":
      return (
        <PanelFrame title={`Properties: Node ${item.node.nodeId}`}>
          <Problem network={item.network} id={item.node.id} />
          <NodeProperties
            key={item.node.id}
            network={item.network}
            manager={item.manager}
            node={item.node}
            {...{ onChange, onImportEds, onApplyEds }}
          />
        </PanelFrame>
      );
    case "object": {
      const { network, manager, owner, object } = item;
      const { nodeId } = owner;
      return (
        <PanelFrame title={`Properties: ${objectLabel(object)}`}>
          <Problem network={network} id={object.id} />
          {isPdo(object) && <PdoProperties key={object.id} {...{ network, manager, owner, onChange }} pdo={object} />}
          {object.kind === "heartbeat" && (
            <HeartbeatProperties key={object.id} {...{ nodeId, onChange }} heartbeat={object} />
          )}
          {object.kind === "sync" && <SyncProperties key={object.id} {...{ nodeId, onChange }} sync={object} />}
        </PanelFrame>
      );
    }
  }
}

function Problem({ network, id }: { network: Network; id: string }) {
  const problem = findProblems(network).get(id);
  if (!problem) return null;
  return (
    <p className="problem">
      <TriangleAlert size={16} aria-hidden />
      <span>
        <strong>Warning:</strong> {problem}
      </span>
    </p>
  );
}

type OnChange = { onChange: Props["onChange"] };

function NetworkProperties({ network, onChange }: OnChange & { network: Network }) {
  return (
    <div className="fields">
      {network.codesys && (
        <Details>
          <Detail label="CODESYS file">{network.codesys.fileName}</Detail>
        </Details>
      )}
      <TextField label="Name" required value={network.name} onCommit={(name) => onChange({ ...network, name })} />
      <SelectField
        label="Baud rate"
        value={network.baudRate}
        options={BAUD_RATES.map((rate) => ({ value: rate, label: `${rate / 1000} kbit/s` }))}
        onCommit={(baudRate) => onChange({ ...network, baudRate })}
      />
    </div>
  );
}

type AddressProps = {
  network: Network;
  manager: Manager;
  stationId: string;
  value: number;
  onCommit: (value: number) => void;
};

function AddressField({ network, manager, stationId, value, onCommit }: AddressProps) {
  const isCanopen = manager.protocol === "canopen";
  return (
    <NumberField
      label={isCanopen ? "Node ID" : "Source address"}
      value={value}
      {...ADDRESS_RANGE[manager.protocol]}
      hint={isCanopen ? "Default COB-IDs follow the node ID." : undefined}
      check={(address) => addressProblem(network, manager, stationId, address)}
      onCommit={onCommit}
    />
  );
}

const BaudRate = ({ network }: { network: Network }) => (
  <Detail label="Baud rate">{network.baudRate / 1000} kbit/s</Detail>
);

function ManagerProperties({ network, manager, onChange }: OnChange & { network: Network; manager: Manager }) {
  const hasNodes = manager.nodes.length > 0;
  return (
    <div className="fields">
      <Details>
        <BaudRate network={network} />
      </Details>
      <TextField label="Name" required value={manager.name} onCommit={(name) => onChange({ ...manager, name })} />
      <SelectField
        label="Type"
        value={manager.protocol}
        disabled={hasNodes}
        hint={hasNodes ? "Can only be changed while the manager has no nodes." : undefined}
        options={(Object.keys(PROTOCOLS) as Protocol[]).map((protocol) => ({
          value: protocol,
          label: PROTOCOLS[protocol].label,
          disabled: protocol !== manager.protocol && protocolUsed(network, protocol),
        }))}
        onCommit={(protocol) => {
          const changed = changeProtocol(network, manager, protocol);
          if (changed) onChange(changed);
        }}
      />
      {manager.protocol === "canopen" && (
        <AddressField
          {...{ network, manager }}
          stationId={manager.id}
          value={manager.nodeId}
          onCommit={(nodeId) => onChange({ ...manager, nodeId })}
        />
      )}
    </div>
  );
}

type NodeProps = OnChange & Pick<Props, "onImportEds" | "onApplyEds"> & { network: Network; manager: Manager; node: CanNode };

function NodeProperties({ network, manager, node, onChange, onImportEds, onApplyEds }: NodeProps) {
  const { device } = node;
  const inLibrary = DEVICE_LIBRARY.some((item) => item.fileName === device?.fileName);
  return (
    <div className="fields">
      <Details>
        <Detail label="Type">{NODE_TYPES[node.type]}</Detail>
        <BaudRate network={network} />
        {device && (
          <>
            <Detail label="Supported rates">
              {device.baudRates.length > 0 && `${device.baudRates.map((rate) => rate / 1000).join(", ")} kbit/s`}
            </Detail>
            <Detail label="Vendor">{device.vendor}</Detail>
            <Detail label="Product">{device.product}</Detail>
            <Detail label="Device profile">{device.profile !== null && `CiA ${device.profile}`}</Detail>
            <Detail label="EDS file">{device.fileName}</Detail>
            <Detail label="Import notes">
              {device.notes.length > 0 && (
                <ul className="notes">
                  {device.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}
            </Detail>
          </>
        )}
        <Detail label="CODESYS file">{node.codesys?.fileName}</Detail>
      </Details>
      <TextField label="Name" value={node.name} onCommit={(name) => onChange({ ...node, name })} />
      <AddressField
        {...{ network, manager }}
        stationId={node.id}
        value={node.nodeId}
        onCommit={(nodeId) => onChange({ ...node, nodeId })}
      />
      {manager.protocol === "canopen" && (
        <>
          <SelectField
            label="Device"
            value={device?.fileName ?? ""}
            hint="Replaces this node's PDOs with the device's defaults."
            options={[
              ...(device ? [] : [{ value: "", label: "Choose a device", disabled: true }]),
              ...(device && !inLibrary ? [{ value: device.fileName, label: device.name }] : []),
              ...DEVICE_LIBRARY.map(({ fileName, name }) => ({ value: fileName, label: name })),
            ]}
            onCommit={(fileName) => {
              const chosen = DEVICE_LIBRARY.find((item) => item.fileName === fileName);
              if (chosen) onApplyEds(node, chosen.read());
            }}
          />
          <button className="button" onClick={() => onImportEds(node)}>
            <FileInput size={16} strokeWidth={1.8} aria-hidden />
            Import another EDS file
          </button>
        </>
      )}

    </div>
  );
}

type PdoProps = OnChange & { network: Network; manager: Manager; owner: Station; pdo: Pdo };

function PdoProperties({ network, manager, owner, pdo, onChange }: PdoProps) {
  const kind = pdo.kind.toUpperCase();
  const standard = defaultCobId(pdo, owner.nodeId);

  // A CANopen manager receives every TPDO of its nodes, and sends every RPDO
  // that no other node sends.
  const others = connectedPdos(network, owner.nodeId, pdo).map((end) => `Node ${end.nodeId} ${objectLabel(end.pdo)}`);
  const withManager = pdo.kind === "tpdo" || others.length === 0;
  // Only the sending side decides how often the message is on the bus.
  const isSent = pdo.kind === "tpdo" || sentByManager(network, owner.nodeId, pdo);
  const standardPeriod = defaultPeriod(network, pdo);
  const connected = withManager ? [manager.name, ...others] : others;

  return (
    <div className="fields">
      <Details>
        <Detail label="Transmission">{describeTransmissionType(pdo.transmissionType)}</Detail>
        <Detail label={pdo.kind === "tpdo" ? "Received by" : "Sent by"}>
          {pdo.enabled && connected.join(", ")}
        </Detail>
        <Detail label="Object Dictionary" mono>
          {formatHex(dictionaryIndex(pdo), 4)}
        </Detail>
      </Details>
      <TextField label="Name" value={pdo.name} onCommit={(name) => onChange({ ...pdo, name })} />
      <CheckboxField label="Enabled" value={pdo.enabled} onCommit={(enabled) => onChange({ ...pdo, enabled })} />
      <NumberField
        label={`${kind} number`}
        value={pdo.number}
        min={1}
        max={512}
        check={(number) =>
          owner.objects.some(
            (other) => isPdo(other) && other.id !== pdo.id && other.kind === pdo.kind && other.number === number,
          )
            ? `this node already has ${kind}${number}`
            : null
        }
        onCommit={(number) => onChange({ ...pdo, number })}
      />
      <CobIdField
        value={pdo.cobId}
        defaultText={standard === null ? null : formatHex(standard)}
        hint={standard === null ? "Only PDO 1 to 4 have a default." : "Leave empty for the default."}
        onCommit={(cobId) => onChange({ ...pdo, cobId })}
      />
      <NumberField
        label="Data bytes"
        value={pdo.dataBytes}
        min={0}
        max={8}
        onCommit={(dataBytes) => onChange({ ...pdo, dataBytes })}
      />
      <NumberField
        label="Transmission type"
        value={pdo.transmissionType}
        min={0}
        max={255}
        check={(value) => (isValidTransmissionType(value) ? null : "use 0 to 240, 254 or 255")}
        onCommit={(transmissionType) => onChange({ ...pdo, transmissionType })}
      />
      <NumberField
        label="Event timer"
        unit="ms"
        value={pdo.eventTimerMs}
        min={0}
        max={65535}
        hint="0 is off."
        onCommit={(eventTimerMs) => onChange({ ...pdo, eventTimerMs })}
      />
      <NumberField
        label="Inhibit time"
        unit="ms"
        value={pdo.inhibitTimeMs}
        min={0}
        max={6553.5}
        step={0.1}
        hint="0 is off."
        onCommit={(inhibitTimeMs) => onChange({ ...pdo, inhibitTimeMs })}
      />
      {isSent && (
        <OptionalNumberField
          label="Period"
          unit="ms"
          value={pdo.periodMs}
          placeholder={standardPeriod.ms === null ? "Required" : String(Number(standardPeriod.ms.toFixed(3)))}
          min={0.1}
          max={3600000}
          step={0.1}
          hint={
            standardPeriod.ms === null
              ? "The settings don't say how often this is sent. Enter an estimate."
              : `Leave empty to follow the settings.${standardPeriod.assumption ? ` ${standardPeriod.assumption}` : ""}`
          }
          onCommit={(periodMs) => onChange({ ...pdo, periodMs })}
        />
      )}
    </div>
  );
}

function HeartbeatProperties({ nodeId, heartbeat, onChange }: OnChange & { nodeId: number; heartbeat: Heartbeat }) {
  return (
    <div className="fields">
      <Details>
        <Detail label="COB-ID" mono>
          {formatHex(0x700 + nodeId)}
        </Detail>
        <Detail label="Object Dictionary" mono>
          {formatHex(dictionaryIndex(heartbeat), 4)}
        </Detail>
      </Details>
      <NumberField
        label="Producer time"
        unit="ms"
        value={heartbeat.periodMs}
        min={1}
        max={65535}
        onCommit={(periodMs) => onChange({ ...heartbeat, periodMs })}
      />
    </div>
  );
}

function SyncProperties({ nodeId, sync, onChange }: OnChange & { nodeId: number; sync: Sync }) {
  return (
    <div className="fields">
      <Details>
        <Detail label="Object Dictionary" mono>
          0x1005, 0x1006
        </Detail>
      </Details>
      <NumberField
        label="Cycle period"
        unit="ms"
        value={sync.periodMs}
        min={0.1}
        max={60000}
        step={0.1}
        onCommit={(periodMs) => onChange({ ...sync, periodMs })}
      />
      <CobIdField
        value={sync.cobId}
        defaultText={formatHex(defaultCobId(sync, nodeId) ?? 0)}
        hint="Leave empty for the default."
        onCommit={(cobId) => onChange({ ...sync, cobId })}
      />
    </div>
  );
}
