import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { useWidth } from "../hooks/use-width";
import { loadScale } from "../libs/scale";
import { BAND_SIZE, ID_BANDS, type AnalysedMessage, type Analysis } from "../model/analysis";
import { formatHex } from "../model/network";
import { ChartTooltip, cornerOf, type Point } from "./chart-tooltip";
import { formatDelay, formatLoad, formatPeriod } from "./messages-panel";

type Props = {
  analysis: Analysis | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** What is on the bus. */
export function IdMapPanel({ analysis, selectedId, onSelect }: Props) {
  if (!analysis || analysis.messages.length === 0) return null;
  return (
    <div className="analysis">
      <IdMap messages={analysis.messages} {...{ selectedId, onSelect }} />
    </div>
  );
}

type Line = { message: AnalysedMessage; cobId: number; load: number; x: number };

/** Closest the pointer must be to a line, in pixels. */
const REACH = 12;
/** Distance kept between lines, in pixels, so that neighbours stay visible. */
const SPACING = 5;

/**
 * The CAN ID range as a map: the bands allocated by CANopen at the
 * top, and below them a line for every message. The ID gives its place (further
 * left wins the bus), its share of the load the height. One band can be opened.
 */
function IdMap({ messages, selectedId, onSelect }: { messages: AnalysedMessage[] } & Pick<Props, "selectedId" | "onSelect">) {
  const [band, setBand] = useState<number | null>(null);
  const [active, setActive] = useState<({ id: string } & Point) | null>(null);
  const [plot, width] = useWidth<HTMLDivElement>();

  const bands = band === null ? ID_BANDS.map((_, index) => index) : [band];
  const firstId = bands[0] * BAND_SIZE;
  const idCount = bands.length * BAND_SIZE;
  const inBand = (index: number) => messages.filter(({ cobId }) => cobId !== null && Math.floor(cobId / BAND_SIZE) === index);

  // With all bands shown, neighbouring IDs are less than a pixel apart. Move
  // them aside just enough to tell them apart, without leaving their band.
  const bandWidth = width / bands.length;
  const lines = bands.flatMap((index) => {
    const own = inBand(index);
    const spacing = Math.min(SPACING, bandWidth / (own.length + 1));
    let next = 0;
    const placed = own.map((message): Line => {
      const x = Math.max((((message.cobId! - firstId + 0.5) / idCount) * width), next);
      next = x + spacing;
      return { message, cobId: message.cobId!, load: message.load?.typical ?? 0, x };
    });
    // Pushed past the end of the band: move back from the right.
    let limit = (bands.indexOf(index) + 1) * bandWidth - 2;
    for (const line of [...placed].reverse()) {
      line.x = Math.min(line.x, limit);
      limit = line.x - spacing;
    }
    return placed;
  });

  const highest = Math.max(0, ...messages.map((message) => message.load?.typical ?? 0));
  const scale = loadScale(highest);
  const activeLine = lines.find(({ message }) => message.id === active?.id);

  function open(index: number | null) {
    setActive(null);
    setBand(index);
  }

  function nearest(event: MouseEvent<HTMLElement>): Line | null {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const [closest] = [...lines].sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
    return closest && Math.abs(closest.x - x) <= REACH ? closest : null;
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step && lines.length > 0) {
      const index = lines.findIndex((line) => line === activeLine);
      const { id } = lines[Math.min(Math.max(index + step, 0), lines.length - 1)].message;
      const mark = event.currentTarget.querySelector(`[data-id="${id}"]`);
      if (mark) setActive({ id, ...cornerOf(mark) });
    } else if (event.key === "Enter" && activeLine) onSelect(activeLine.message.id);
    else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  }

  // Band limits, or every 32 IDs inside a single band.
  const ticks = Array.from({ length: 5 }, (_, index) => (index * idCount) / 4);

  return (
    <section className="id-map" aria-label="ID map">
      <h2>
        {band === null ? "CAN IDs" : `${formatHex(firstId)} to ${formatHex(firstId + BAND_SIZE - 1)}`}
        {band !== null && (
          <button className="link-button" onClick={() => open(null)}>
            Show all
          </button>
        )}
      </h2>

      <div className="chart-grid">
        <div className={band === null ? "bands" : "bands single"}>
          {bands.map((index) => {
            const own = inBand(index);
            const load = own.reduce((sum, message) => sum + (message.load?.typical ?? 0), 0);
            const use = ID_BANDS[index] || "No default use";
            return (
              <button
                key={index}
                className={own.length > 0 ? "band used" : "band"}
                title={`${use}\n${formatHex(index * BAND_SIZE)} to ${formatHex((index + 1) * BAND_SIZE - 1)}`}
                onClick={() => open(band === null ? index : null)}
              >
                <span className="band-use">{ID_BANDS[index]}</span>
                <span className="band-load">{own.length > 0 && formatLoad(load)}</span>
              </button>
            );
          })}
        </div>

        <div className="chart-scale" aria-hidden>
          {[1, 0.5, 0].map((part) => (
            <span key={part} style={{ bottom: `${part * 100}%` }}>
              {Number((scale * part * 100).toFixed(1))}%
            </span>
          ))}
        </div>
        <div
          ref={plot}
          className="chart-plot"
          role="group"
          tabIndex={0}
          aria-label="Share of the bus by CAN ID. Use the left and right arrow keys to step through the messages."
          onKeyDown={handleKey}
          onBlur={() => setActive(null)}
          onMouseLeave={() => setActive(null)}
          onMouseMove={(event) => {
            const line = nearest(event);
            setActive(line && { id: line.message.id, x: event.clientX, y: event.clientY });
          }}
          onClick={(event) => {
            const line = nearest(event);
            if (line) onSelect(line.message.id);
          }}
        >
          {bands.slice(1).map((index) => (
            <span key={index} className="band-edge" style={{ left: `${((index * BAND_SIZE - firstId) / idCount) * 100}%` }} />
          ))}
          {lines.map(({ message: { id }, load, x }) => (
            <i
              key={id}
              data-id={id}
              className={[id === active?.id && "active", id === selectedId && "selected"].filter(Boolean).join(" ")}
              style={{ left: x, height: `max(3px, ${(load / scale) * 100}%)` }}
            />
          ))}
        </div>

        <div className="chart-axis" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick} className="mono" style={{ left: `${(tick / idCount) * 100}%` }}>
              {formatHex(Math.min(firstId + tick, firstId + idCount - 1))}
            </span>
          ))}
        </div>
      </div>

      {active && activeLine && (
        <ChartTooltip at={active}>
          <strong className="mono">{formatHex(activeLine.cobId)}</strong> <strong>{activeLine.message.label}</strong>
          <div>{activeLine.message.sender}</div>
          {activeLine.message.load ? (
            <div>
              {formatLoad(activeLine.load)} load, every {formatPeriod(activeLine.message)} ms,{" "}
              {formatDelay(activeLine.message.delayMs!)}
              {Number.isFinite(activeLine.message.delayMs) && " ms"} worst delay
            </div>
          ) : (
            <div>{activeLine.message.missing}</div>
          )}
        </ChartTooltip>
      )}
    </section>
  );
}
