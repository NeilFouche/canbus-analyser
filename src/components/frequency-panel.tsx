import { useState, type KeyboardEvent } from "react";
import { useWidth } from "../hooks/use-width";
import { loadScale } from "../libs/scale";
import type { Analysis } from "../model/analysis";
import { formatHex, type Network } from "../model/network";
import { hyperperiodMs, rateGroups, signalLimitHz, worstJitterMs, type RateGroup } from "../model/rates";
import { ChartTooltip, cornerOf, type Point } from "./chart-tooltip";
import { formatDelay, formatLoad } from "./messages-panel";

type Props = {
  network: Network | null;
  analysis: Analysis | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** Three significant digits are enough, and whole numbers stay whole. */
const formatHz = (hz: number) => `${hz >= 1000 ? Math.round(hz) : Number(hz.toPrecision(3))}`;

/** How often everything is sent. */
export function FrequencyPanel({ network, analysis, selectedId, onSelect }: Props) {
  if (!network || !analysis) return null;
  const groups = rateGroups(analysis.messages);
  if (groups.length === 0) return null;
  const repeatMs = hyperperiodMs(analysis.messages);
  const framesPerSecond = groups.reduce((sum, group) => sum + group.rateHz * group.messages.length, 0);

  return (
    <>
      <div className="frequency">
        <dl className="figures">
          <div>
            <dt>Frames per second</dt>
            <dd>{formatHz(framesPerSecond)}</dd>
          </div>
          <div title="The least common multiple of all periods (hyperperiod)">
            <dt>Pattern repeats every</dt>
            <dd>{repeatMs === null ? "Over 1 hour" : `${repeatMs} ms`}</dd>
          </div>
        </dl>
        <h2>Load by message rate</h2>
        <RateChart groups={groups} selectedId={selectedId} />
      </div>

      <table className="messages">
        <thead>
          <tr>
            <th className="number">Rate (Hz)</th>
            <th>CAN ID</th>
            <th>Message</th>
            <th>Sender</th>
            <th className="number" title="Without stuff bits">Typical load</th>
            <th className="number" title="Worst delay less the shortest time the frame can take">
              Worst jitter (ms)
            </th>
            <th className="number" title="Signals must change slower than this, half the message rate (Nyquist)">
              Signal limit (Hz)
            </th>
          </tr>
        </thead>
        <tbody>
          {[...groups].reverse().flatMap((group) =>
            group.messages.map((message) => {
              const selected = message.id === selectedId;
              const limit = signalLimitHz(message);
              return (
                <tr
                  key={message.id}
                  className={selected ? "selected" : undefined}
                  aria-current={selected}
                  onClick={() => onSelect(message.id)}
                >
                  <td className="number">{formatHz(group.rateHz)}</td>
                  <td className="mono">
                    <button className="cell-button">{formatHex(message.cobId!)}</button>
                  </td>
                  <td className="message-name" title={message.label}>{message.label}</td>
                  <td>{message.sender}</td>
                  <td className="number">{formatLoad(message.load!.typical)}</td>
                  <td className="number">{formatDelay(worstJitterMs(message, network.baudRate)!)}</td>
                  <td className="number">{limit !== null && formatHz(limit)}</td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </>
  );
}

/** Messages named in a tooltip before the rest is only counted. */
const NAMED = 8;
/** As in .rate-height, in pixels. */
const PLOT_HEIGHT = 170;
/** Room a label above a bar needs, in pixels. */
const LABEL_WIDTH = 56;

/**
 * The traffic by frequency. Every rate in use has a bar, with a part for each
 * message. The axis is logarithmic, because rates go from 1 Hz to 1000 Hz.
 */
function RateChart({ groups, selectedId }: { groups: RateGroup[]; selectedId: string | null }) {
  const [active, setActive] = useState<({ index: number } & Point) | null>(null);
  const [plot, width] = useWidth<HTMLDivElement>();

  // Whole powers of ten, with room next to a bar on the edge.
  const low = Math.floor(Math.log10(groups[0].rateHz) - 0.1);
  const high = Math.ceil(Math.log10(groups[groups.length - 1].rateHz) + 0.1);
  const position = (hz: number) => (Math.log10(hz) - low) / (high - low);
  const decades = Array.from({ length: high - low + 1 }, (_, index) => 10 ** (low + index));
  const scale = loadScale(Math.max(...groups.map((group) => group.load)));

  // Where labels would overlap, the bar with the most load keeps its label.
  const labelled = new Set<RateGroup>();
  for (const group of [...groups].sort((a, b) => b.load - a.load)) {
    const isFree = [...labelled].every(
      (other) => Math.abs(position(other.rateHz) - position(group.rateHz)) * width >= LABEL_WIDTH,
    );
    if (isFree) labelled.add(group);
  }

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step) {
      const index = Math.min(Math.max((active?.index ?? -1) + step, 0), groups.length - 1);
      const bar = event.currentTarget.querySelectorAll(".rate-bar")[index];
      if (bar) setActive({ index, ...cornerOf(bar) });
    } else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  }

  const shown = active && groups[active.index];
  return (
    <div className="chart-grid">
      <div className="chart-scale rate-height" aria-hidden>
        {[1, 0.5, 0].map((part) => (
          <span key={part} style={{ bottom: `${part * 100}%` }}>
            {Number((scale * part * 100).toFixed(1))}%
          </span>
        ))}
      </div>
      <div
        ref={plot}
        className="chart-plot rate-height"
        role="group"
        tabIndex={0}
        aria-label="Load by message rate. Use the left and right arrow keys to step through the rates."
        onKeyDown={handleKey}
        onBlur={() => setActive(null)}
        onMouseLeave={() => setActive(null)}
      >
        {groups.map((group, index) => (
          <div
            key={group.periodMs}
            className={index === active?.index ? "rate-bar active" : "rate-bar"}
            style={{ left: `${position(group.rateHz) * 100}%` }}
            onMouseMove={(event) => setActive({ index, x: event.clientX, y: event.clientY })}
          >
            {labelled.has(group) && <span className="rate-label">{formatHz(group.rateHz)} Hz</span>}
            <div
              // Small parts without gaps, or the gaps would take all the room.
              className={((group.load / scale) * PLOT_HEIGHT) / group.messages.length < 3 ? "rate-parts solid" : "rate-parts"}
              style={{ height: `max(3px, ${(group.load / scale) * 100}%)` }}
            >
              {group.messages.map((message) => (
                <b
                  key={message.id}
                  className={message.id === selectedId ? "selected" : undefined}
                  // Shares of 100: when they add up to less than 1, they don't fill the bar.
                  style={{ flexGrow: (message.load!.typical / group.load) * 100 }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="chart-axis" aria-hidden>
        {decades.map((hz) => (
          <span key={hz} style={{ left: `${position(hz) * 100}%` }}>
            {hz} Hz
          </span>
        ))}
      </div>

      {active && shown && (
        <ChartTooltip at={active}>
          <strong>{formatHz(shown.rateHz)} Hz</strong>
          <div>
            Every {Number(shown.periodMs.toFixed(3))} ms, {formatLoad(shown.load)} load
          </div>
          {shown.messages.slice(0, NAMED).map((message) => (
            <div key={message.id}>
              <span className="mono">{formatHex(message.cobId!)}</span> {message.label}
            </div>
          ))}
          {shown.messages.length > NAMED && <div>and {shown.messages.length - NAMED} more</div>}
        </ChartTooltip>
      )}
    </div>
  );
}
