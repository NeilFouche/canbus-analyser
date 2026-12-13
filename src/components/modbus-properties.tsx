import {
  ADDRESS_COUNT,
  REGISTER_TYPES,
  TABLES,
  dataAge,
  findModbusProblems,
  readComment,
  referenceNumber,
  registerAddress,
  requestsNeeded,
  startWord,
  type LocatedModbus,
  type ModbusNetwork,
  type ModbusServer,
  type Register,
  type RegisterArea,
} from "../model/modbus";
import { Detail, Details, NumberField, OptionalNumberField, SelectField, TextField } from "./fields";
import { PanelFrame } from "./panel-frame";
import { Problem } from "./problem";

type OnChange = { onChange: (item: ModbusNetwork | ModbusServer | RegisterArea | Register) => void };
type Of<T extends LocatedModbus["type"]> = Extract<LocatedModbus, { type: T }>;

/**
 * Properties of the selected Modbus item. What was imported is in Details and
 * is changed in CODESYS. The same settings are fields on an item added by hand.
 */
export function ModbusProperties({ item, onChange }: OnChange & { item: LocatedModbus }) {
  const problems = findModbusProblems(item.network);
  switch (item.type) {
    case "modbus":
      return (
        <PanelFrame title="Properties: network">
          <NetworkProperties key={item.network.id} {...{ item, onChange }} />
        </PanelFrame>
      );
    case "server":
      return (
        <PanelFrame title="Properties: Modbus TCP slave">
          <ServerProperties key={item.server.id} {...{ item, onChange }} />
        </PanelFrame>
      );
    case "area":
      return (
        <PanelFrame title={`Properties: ${TABLES[item.area.table].label}`}>
          <Problem>{problems.get(item.area.id)}</Problem>
          <AreaProperties key={item.area.id} {...{ item, onChange }} />
        </PanelFrame>
      );
    case "register":
      return (
        <PanelFrame title="Properties: register" bodyKey={item.register.id}>
          <Problem>{problems.get(item.register.id)}</Problem>
          <RegisterProperties key={item.register.id} {...{ item, onChange }} />
        </PanelFrame>
      );
  }
}

function NetworkProperties({ item: { network }, onChange }: OnChange & { item: Of<"modbus"> }) {
  return (
    <div className="fields">
      <Details>
        <Detail label="Protocol">Modbus TCP</Detail>
        {network.codesys && (
          <>
            <Detail label="IP address" mono>{network.address}</Detail>
            <Detail label="CODESYS file">{network.codesys.fileName}</Detail>
          </>
        )}
      </Details>
      <TextField label="Name" required value={network.name} onCommit={(name) => onChange({ ...network, name })} />
      {!network.codesys && (
        <TextField label="IP address" value={network.address} onCommit={(address) => onChange({ ...network, address })} />
      )}
    </div>
  );
}

const AGE_HINT = "From one program writing it to the other reading it: one poll and one PLC task cycle at most.";

function ServerProperties({ item: { network, server }, onChange }: OnChange & { item: Of<"server"> }) {
  const age = dataAge(server);
  const imported = server.objectId !== null;
  return (
    <div className="fields">
      {(imported || network.address || age !== null) && (
        <Details>
          <Detail label="IP address" mono>{network.address}</Detail>
          <Detail label="Port" mono>{imported && server.port}</Detail>
          <Detail label="Worst data age" hint={AGE_HINT}>{age !== null && `${age} ms`}</Detail>
        </Details>
      )}
      <TextField label="Name" required value={server.name} onCommit={(name) => onChange({ ...server, name })} />
      {!imported && (
        <NumberField label="Port" value={server.port} min={1} max={65535} onCommit={(port) => onChange({ ...server, port })} />
      )}
      <OptionalNumberField
        label="Client polls every"
        unit="ms"
        value={server.pollMs}
        min={1}
        max={3600000}
        hint="How often the client reads and writes the registers. Not in the CODESYS export."
        onCommit={(pollMs) => onChange({ ...server, pollMs })}
      />
      <OptionalNumberField
        label="PLC task cycle"
        unit="ms"
        value={server.cycleMs}
        min={1}
        max={3600000}
        hint="Of the task that reads and writes these registers in the program."
        onCommit={(cycleMs) => onChange({ ...server, cycleMs })}
      />
      <OptionalNumberField
        label="Samples taken every"
        unit="ms"
        value={server.sampleMs}
        min={1}
        max={3600000}
        hint="Only for samples that the program collects and sends in batches."
        onCommit={(sampleMs) => onChange({ ...server, sampleMs })}
      />
      <OptionalNumberField
        label="Samples per batch"
        value={server.batchSize}
        min={1}
        max={1000}
        hint="The next batch is sent after the client has confirmed this one."
        onCommit={(batchSize) => onChange({ ...server, batchSize })}
      />
    </div>
  );
}

function AreaProperties({ item: { server, area }, onChange }: OnChange & { item: Of<"area"> }) {
  const imported = server.objectId !== null;
  const { direction, functions } = TABLES[area.table];
  return (
    <div className="fields">
      <Details>
        <Detail label="Direction">{direction}</Detail>
        <Detail label="Function codes">{functions}</Detail>
        <Detail label="Registers">{imported && area.size}</Detail>
        <Detail label="Addresses" mono>{`${area.start}-${area.start + area.size - 1}`}</Detail>
        <Detail label="Requests">{requestsNeeded(area)}</Detail>
        <Detail label="Variable" mono>{area.variable}</Detail>
        <Detail label="Data type" mono>{area.layout?.typeName}</Detail>
        <Detail label="Size of type">{area.layout && `${area.layout.words} registers`}</Detail>
        <Detail label="Program file">{area.layout?.fileName}</Detail>
      </Details>
      {!imported && (
        <>
          <NumberField
            label="First address"
            value={area.start}
            min={0}
            max={ADDRESS_COUNT - area.size}
            hint="As used in a request, counting from 0."
            onCommit={(start) => onChange({ ...area, start })}
          />
          <NumberField
            label="Number of registers"
            value={area.size}
            min={1}
            max={ADDRESS_COUNT - area.start}
            onCommit={(size) => onChange({ ...area, size })}
          />
        </>
      )}
    </div>
  );
}

function RegisterProperties({ item: { area, register }, onChange }: OnChange & { item: Of<"register"> }) {
  const imported = area.layout !== null;
  const isNumber = register.bytes > 2 && !/^(ARRAY|W?STRING)/.test(register.type);
  return (
    <div className="fields">
      <Details>
        <Detail label="Name">{imported && register.name}</Detail>
        <Detail label="Register" mono>{registerAddress(area, register)}</Detail>
        <Detail label="Reference" mono>{referenceNumber(area, register)}</Detail>
        <Detail label="Table">{TABLES[area.table].label}</Detail>
        <Detail label="Type">{imported && register.type}</Detail>
        <Detail label="Size">{`${register.bytes} bytes`}</Detail>
        {/* Copied from memory as it is, and the controller is little-endian. Not known for one added by hand. */}
        <Detail label="Word order">{imported && isNumber && "Lowest word first"}</Detail>
        <Detail label="Description">{imported && register.description}</Detail>
        <Detail label="Bits">
          {register.bits.length > 0 && (
            <ul className="bits">
              {register.bits.map(({ bit, description }) => (
                <li key={bit}>
                  <span className="mono">{bit}</span> {description}
                </li>
              ))}
            </ul>
          )}
        </Detail>
      </Details>
      {!imported && (
        <>
          <TextField label="Name" required value={register.name} onCommit={(name) => onChange({ ...register, name })} />
          <NumberField
            label="Address"
            value={area.start + startWord(register)}
            min={area.start}
            max={area.start + area.size - 1}
            hint="Of the first register, as used in a request."
            onCommit={(address) => onChange({ ...register, startByte: (address - area.start) * 2 })}
          />
          <SelectField
            label="Type"
            value={register.type}
            options={Object.keys(REGISTER_TYPES).map((type) => ({ value: type, label: type }))}
            onCommit={(type) => onChange({ ...register, type, bytes: REGISTER_TYPES[type] })}
          />
          <TextField
            label="Description"
            value={register.description}
            hint="Bits can be named as: bit0 logging, bit1 recording"
            onCommit={(description) => onChange({ ...register, description, bits: readComment(description, false).bits })}
          />
        </>
      )}
    </div>
  );
}
