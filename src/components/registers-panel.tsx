import { TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import {
  TABLES,
  findModbusProblems,
  isMisplaced,
  isOutside,
  referenceNumber,
  registerAddress,
  sortedRegisters,
  type ModbusNetwork,
  type Register,
  type RegisterArea,
} from "../model/modbus";

type Props = {
  network: ModbusNetwork;
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** Every register the controller offers, in the order of their addresses. */
export function RegistersPanel({ network, selectedId, onSelect }: Props) {
  const table = useRef<HTMLTableElement>(null);
  useEffect(() => {
    const row = table.current?.querySelector('[aria-current="true"]');
    // An area shows its first registers, a register only has to be in view.
    row?.scrollIntoView({ block: row.classList.contains("group") ? "start" : "nearest" });
  }, [selectedId]);

  const problems = findModbusProblems(network);
  const areas = network.servers.flatMap((server) => server.areas.map((area) => ({ server, area })));

  function groupRow(area: RegisterArea, serverName: string) {
    const { label, direction } = TABLES[area.table];
    const problem = problems.get(area.id);
    const selected = area.id === selectedId;
    return (
      <tr key={area.id} className={selected ? "group selected" : "group"} aria-current={selected} onClick={() => onSelect(area.id)}>
        <td colSpan={5}>
          <button className="cell-button">{network.servers.length > 1 ? `${serverName}: ${label}` : label}</button>
          <span>{direction}</span>
          {problem && (
            <span className="state warning">
              <TriangleAlert size={14} aria-hidden /> {problem}
            </span>
          )}
        </td>
      </tr>
    );
  }

  function registerRow(area: RegisterArea, register: Register) {
    const selected = register.id === selectedId;
    const problem = problems.get(register.id);
    const state = isOutside(area, register) ? "Out of range" : isMisplaced(register) ? "Comment differs" : problem ? "Overlaps" : null;
    return (
      <tr key={register.id} className={selected ? "selected" : undefined} aria-current={selected} onClick={() => onSelect(register.id)}>
        <td className="mono" title={referenceNumber(area, register)}>
          <button className="cell-button">{registerAddress(area, register)}</button>
        </td>
        <td>{register.name}</td>
        <td className="register-type" title={register.type}>{register.type}</td>
        <td>
          {state && (
            <span className="state warning" title={problem}>
              <TriangleAlert size={14} aria-hidden /> {state}
            </span>
          )}
        </td>
        <td className="register-description" title={register.description}>{register.description}</td>
      </tr>
    );
  }

  if (areas.length === 0) return <p className="placeholder">No registers yet.</p>;
  return (
    <table className="messages registers" ref={table}>
      <thead>
        <tr>
          <th title="As used in a request, counting from 0">Register</th>
          <th>Name</th>
          <th>Type</th>
          <th>Status</th>
          <th>Description</th>
        </tr>
      </thead>
      {areas.map(({ server, area }) => (
        <tbody key={area.id}>
          {groupRow(area, server.name)}
          {sortedRegisters(area).map((register) => registerRow(area, register))}
          {area.registers.length === 0 && (
            <tr className="empty">
              <td colSpan={5}>
                {area.variable ? "No names yet. Import a CODESYS export of the data types and global variables." : "No registers yet."}
              </td>
            </tr>
          )}
        </tbody>
      ))}
    </table>
  );
}
