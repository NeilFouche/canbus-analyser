import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  TABLES,
  findModbusProblems,
  isSpare,
  mapRows,
  registerAddress,
  registerUse,
  requestLimit,
  requestsNeeded,
  sortedRegisters,
  type MapBlock,
  type MapRow,
  type ModbusNetwork,
  type Register,
  type RegisterArea,
} from "../model/modbus";
import { ChartTooltip, cornerOf, type Point } from "./chart-tooltip";

type Props = {
  network: ModbusNetwork;
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** Ten, so that an address can be read from the row and the column. */
const PER_ROW = 10;
const COLUMNS = Array.from({ length: PER_ROW }, (_, index) => index);

/** What is where: every register a cell, every value a block as wide as its size. */
export function RegisterMapPanel({ network, selectedId, onSelect }: Props) {
  const map = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const item = map.current?.querySelector('[aria-current="true"], .block.selected');
    // A table shows its first registers, a register only has to be in view.
    item?.scrollIntoView({ block: item.matches("section") ? "start" : "nearest" });
  }, [selectedId]);

  const problems = findModbusProblems(network);
  const areas = network.servers.flatMap((server) => server.areas.map((area) => ({ server, area })));
  if (areas.length === 0) return <p className="placeholder">No registers yet.</p>;
  return (
    <div className="register-map" ref={map}>
      {areas.map(({ server, area }) => (
        <AreaMap
          key={area.id}
          title={network.servers.length > 1 ? `${server.name}: ${TABLES[area.table].label}` : TABLES[area.table].label}
          {...{ area, problems, selectedId, onSelect }}
        />
      ))}
    </div>
  );
}

type AreaProps = { title: string; area: RegisterArea; problems: Map<string, string> } & Pick<Props, "selectedId" | "onSelect">;

function AreaMap({ title, area, problems, selectedId, onSelect }: AreaProps) {
  const [active, setActive] = useState<({ id: string } & Point) | null>(null);
  const registers = sortedRegisters(area);
  const activeRegister = registers.find(({ id }) => id === active?.id);
  const use = registerUse(area);
  const problem = problems.get(area.id);
  const selected = area.id === selectedId;

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step && registers.length > 0) {
      // Starts at the selected register, if there is one in this table.
      const current = registers.findIndex(({ id }) => id === (activeRegister?.id ?? selectedId));
      const { id } = registers[Math.min(Math.max(current + step, 0), registers.length - 1)];
      const block = event.currentTarget.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if (block) {
        block.scrollIntoView({ block: "nearest" });
        setActive({ id, ...cornerOf(block) });
      }
    } else if (event.key === "Enter" && activeRegister) onSelect(activeRegister.id);
    else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  }

  function block({ register, from, to, continued, continues, level, levels }: MapBlock) {
    const classes = [
      "block",
      isSpare(register) ? "spare" : isAlternate(register) && "alternate",
      continued && "continued",
      continues && "continues",
      register.id === active?.id && "active",
      register.id === selectedId && "selected",
    ];
    return (
      <div
        key={register.id}
        data-id={register.id}
        className={classes.filter(Boolean).join(" ")}
        style={{
          left: `${(from / (PER_ROW * 2)) * 100}%`,
          width: `${((to - from) / (PER_ROW * 2)) * 100}%`,
          top: `${(level / levels) * 100}%`,
          height: `${100 / levels}%`,
        }}
        onClick={() => onSelect(register.id)}
        onMouseMove={(event) => setActive({ id: register.id, x: event.clientX, y: event.clientY })}
      >
        {problems.has(register.id) && <TriangleAlert size={12} aria-hidden />}
        {!continued && <span>{shortName(register)}</span>}
      </div>
    );
  }

  function row(item: MapRow) {
    if (item.kind === "gap") {
      return (
        <div key={item.from} className="map-gap">
          {area.start + item.from}-{area.start + item.to} unused
        </div>
      );
    }
    const inTable = Math.min(Math.max(area.size - item.word, 0), PER_ROW);
    // Where the next request has to start, when the table doesn't fit in one.
    const limit = requestLimit(area);
    const edge = Math.ceil(Math.max(item.word, 1) / limit) * limit;
    return (
      <div key={item.word} className="map-row">
        <span className="mono">{area.start + item.word}</span>
        <div className="map-cells">
          <div className="cells" style={{ width: `${(inTable / PER_ROW) * 100}%`, "--cell": `${100 / inTable}%` } as CSSProperties} />
          {item.blocks.map(block)}
          {edge < item.word + inTable && (
            <span
              className="request-edge"
              style={{ left: `${((edge - item.word) / PER_ROW) * 100}%` }}
              title={`Request ${edge / limit + 1} starts at ${area.start + edge}`}
            />
          )}
        </div>
      </div>
    );
  }

  const legend = [
    { label: "Data", className: "block", count: use.data },
    { label: "Spare", className: "block spare", count: use.spare },
    { label: "Unused", className: "block free", count: use.free },
  ];

  return (
    <section aria-label={title} aria-current={selected}>
      <div className={selected ? "map-heading selected" : "map-heading"}>
        <h2>
          <button onClick={() => onSelect(area.id)}>{title}</button>
        </h2>
        <span className="map-direction">{TABLES[area.table].direction}</span>
        {problem && (
          <span className="state warning">
            <TriangleAlert size={14} aria-hidden /> {problem}
          </span>
        )}
        {registers.length > 0 && (
          <div className="legend">
            {legend.map(({ label, className, count }) => (
              <span key={label}>
                <i className={className} aria-hidden /> {label} {count}
              </span>
            ))}
            {requestsNeeded(area) > 1 && (
              <span>
                <i className="request-edge" aria-hidden /> Next request
              </span>
            )}
          </div>
        )}
      </div>

      {registers.length === 0 ? (
        <p className="map-direction">
          {area.variable ? "No names yet. Import a CODESYS export of the data types and global variables." : "No registers yet."}
        </p>
      ) : (
        <div
          role="group"
          tabIndex={0}
          aria-label={`${title}. Use the arrow keys to step through the registers, and Enter to select one.`}
          onKeyDown={handleKey}
          onBlur={() => setActive(null)}
          onMouseLeave={() => setActive(null)}
          onMouseMove={(event) => {
            if (!(event.target as Element).closest(".block")) setActive(null);
          }}
        >
          <div className="map-columns" aria-hidden>
            <span />
            <div>
              {COLUMNS.map((column) => (
                <span key={column} className="mono">
                  +{column}
                </span>
              ))}
            </div>
          </div>
          {mapRows(area, PER_ROW).map(row)}
        </div>
      )}

      {active && activeRegister && (
        <ChartTooltip at={active}>
          <strong className="mono">{registerAddress(area, activeRegister)}</strong> <strong>{activeRegister.name}</strong>
          <div>{activeRegister.type}</div>
          {activeRegister.description && <div>{activeRegister.description}</div>}
          {problems.has(activeRegister.id) && (
            <div className="state warning">
              <TriangleAlert size={14} aria-hidden /> {problems.get(activeRegister.id)}
            </div>
          )}
        </ChartTooltip>
      )}
    </section>
  );
}

/** "Samples[3].OffsetUs": the number of the array element, and the name in it. */
const ELEMENT = /\[(-?\d+)\][^[\]]*$/;

/** The elements of an array of structs take turns in shade, so that one can be told from the next. */
const isAlternate = ({ name }: Register) => Math.abs(Number(ELEMENT.exec(name)?.[1] ?? 0)) % 2 === 1;

/** The last part of the name, with the number of the array element in front. */
function shortName({ name }: Register): string {
  const index = ELEMENT.exec(name)?.[1];
  const last = name.slice(name.lastIndexOf(".") + 1);
  return index !== undefined && !last.includes("[") ? `[${index}] ${last}` : last;
}
