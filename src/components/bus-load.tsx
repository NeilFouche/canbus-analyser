import { TriangleAlert } from "lucide-react";
import { loadState, type Analysis } from "../model/analysis";
import { formatLoad } from "./messages-panel";

/** The planning guide as parts of the scale. From 50% the bus is busy, above 70% it is overloaded. */
const SEGMENTS = [
  { from: 0, to: 0.3, color: "var(--color-load-low)" },
  { from: 0.3, to: 0.5, color: "var(--color-load-good)" },
  { from: 0.5, to: 0.7, color: "var(--color-load-busy)" },
  { from: 0.7, to: 1, color: "var(--color-load-over)" },
];

const LIMITS = SEGMENTS.slice(1).map(({ from }) => `${from * 100}%`).join(", ");

/** Total load, typical and worst case, in one row below every tab. */
export function BusLoad({ analysis: { load, incomplete } }: { analysis: Analysis }) {
  return (
    <footer className="bus-load" aria-label="Bus load">
      <h2>Bus load</h2>
      <LoadScale label="Typical" load={load.typical} />
      <LoadScale label="Worst case" load={load.worst} />
      {incomplete > 0 && (
        <span className="state warning">
          <TriangleAlert size={14} aria-hidden /> {incomplete} incomplete {incomplete === 1 ? "message" : "messages"} left out
        </span>
      )}
    </footer>
  );
}

/** The load as a marker on a colored scale. */
function LoadScale({ label, load }: { label: string; load: number }) {
  const description = `${label}: ${formatLoad(load)}, ${loadState(load)}`;
  return (
    <div className="load" title={`${description}\nColors change at ${LIMITS}`}>
      <span>{label}</span>
      <strong>{formatLoad(load)}</strong>
      <div className="load-track" role="img" aria-label={description}>
        {SEGMENTS.map(({ from, to, color }) => (
          <span key={from} style={{ flexGrow: (to - from) * 100, background: color }} />
        ))}
        {/* Above 100% the marker stays at the end. */}
        <i style={{ left: `${Math.min(load, 1) * 100}%` }} />
      </div>
    </div>
  );
}
