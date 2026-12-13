import { CircleHelp, Copy, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { AnalysedMessage, Analysis } from "../model/analysis";
import { formatHex } from "../model/network";

type Props = {
  analysis: Analysis | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
};

/** Every message on the selected network, highest priority first. */
export function MessagesPanel({ analysis, selectedId, onSelect }: Props) {
  const table = useRef<HTMLTableElement>(null);
  useEffect(() => {
    table.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  if (!analysis || analysis.messages.length === 0) return null;
  return (
    <table className="messages" ref={table}>
      <thead>
        <tr>
          <th>CAN ID</th>
          <th>Message</th>
          <th>Status</th>
          <th>Sender</th>
          <th className="number">Bytes</th>
          <th className="number">Period (ms)</th>
          <th className="number" title="Without stuff bits">Typical load</th>
          <th className="number" title="With the most stuff bits possible">Worst load</th>
          <th className="number" title="Longest time from queueing the message to its last bit">Worst delay (ms)</th>
        </tr>
      </thead>
      <tbody>
        {analysis.messages.map((message) => {
          const selected = message.id === selectedId;
          return (
            <tr
              key={message.id}
              className={selected ? "selected" : undefined}
              aria-current={selected}
              onClick={() => onSelect(message.id)}
            >
              <td className="mono">
                <button className="cell-button">{message.cobId === null ? "None" : formatHex(message.cobId)}</button>
              </td>
              <td className="message-name" title={message.label}>{message.label}</td>
              <td>
                <Status message={message} />
              </td>
              <td>{message.sender}</td>
              <td className="number">{message.dataBytes}</td>
              <td className="number" title={message.period.assumption ?? undefined}>
                {formatPeriod(message)}
              </td>
              <td className="number">{message.load && formatLoad(message.load.typical)}</td>
              <td className="number">{message.load && formatLoad(message.load.worst)}</td>
              <td className="number">{message.delayMs !== null && formatDelay(message.delayMs)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Status({ message }: { message: AnalysedMessage }) {
  const states: { text: string; icon: LucideIcon; tone: string; hint?: string }[] = [];
  if (message.missing) {
    states.push({ text: message.missing, icon: TriangleAlert, tone: "warning", hint: "Left out of the load and delays." });
  }
  if (message.duplicate) states.push({ text: "Duplicate ID", icon: Copy, tone: "error" });
  if (message.late) {
    states.push({ text: "Late", icon: TriangleAlert, tone: "error", hint: "The worst delay is longer than the period." });
  }
  if (message.period.assumption) {
    states.push({ text: "Assumed", icon: CircleHelp, tone: "muted", hint: message.period.assumption });
  }
  return (
    <span className="states">
      {states.map(({ text, icon: Icon, tone, hint }) => (
        <span key={text} className={`state ${tone}`} title={hint}>
          <Icon size={14} aria-hidden /> {text}
        </span>
      ))}
    </span>
  );
}

export const formatLoad = (load: number) => `${(load * 100).toFixed(1)}%`;
export const formatDelay = (ms: number) => (Number.isFinite(ms) ? ms.toFixed(2) : "Unbounded");
/** Up to three decimals, without trailing zeros. */
export const formatPeriod = ({ period }: AnalysedMessage) => (period.ms === null ? "" : String(Number(period.ms.toFixed(3))));
