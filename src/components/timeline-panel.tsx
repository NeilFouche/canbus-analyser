import { CircleHelp, TriangleAlert } from "lucide-react";
import { memo, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useWidth } from "../hooks/use-width";
import type { AnalysedMessage, Analysis } from "../model/analysis";
import { formatHex, type Network } from "../model/network";
import { busyStretches } from "../model/rates";
import { SIMULATED_MS, busyShare, simulate, type BusFrame, type MissedFrame } from "../model/timeline";
import { ChartTooltip, cornerOf, type Point } from "./chart-tooltip";
import { formatLoad } from "./messages-panel";

/** Widths of the visible stretch of time, for the zoom buttons. */
export const SPANS_MS = [5, 10, 20, 50, 100];
/** Time between the marks on the ms scale, per width. Chosen to land on a 5 ms SYNC cycle. */
const TICK_MS: Record<number, number> = { 5: 1, 10: 1, 20: 5, 50: 5, 100: 10 };
/** Seconds a frame takes to travel through the visible stretch. */
const TRAVEL_S = 10;
/** Closest the pointer must be to a frame, in pixels. */
const REACH = 8;
/** Narrowest frame that can hold its ID, in pixels. */
const LABEL_WIDTH = 40;

type Props = {
  network: Network | null;
  analysis: Analysis | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  spanMs: number;
  playing: boolean;
};

type Active = { frame: BusFrame | MissedFrame } & Point;

const isSent = (frame: BusFrame | MissedFrame): frame is BusFrame => "startMs" in frame;
const ms = (value: number) => `${value.toFixed(2)} ms`;

/** TPDOs are filled, RPDOs outlined, and everything else is grey. */
const toneOf = ({ kind }: AnalysedMessage) => (kind === "tpdo" || kind === "rpdo" ? kind : "other");

/** When each message is on the bus. */
export function TimelinePanel({ network, analysis, selectedId, onSelect, spanMs, playing }: Props) {
  const [startMs, setStartMs] = useState(0);
  const [active, setActive] = useState<Active | null>(null);
  const [channel, width] = useWidth<HTMLDivElement>();
  const [overview, overviewWidth] = useWidth<HTMLDivElement>();

  const baudRate = network?.baudRate ?? 0;
  const timeline = useMemo(() => analysis && simulate(analysis.messages, baudRate, SIMULATED_MS), [analysis, baudRate]);

  // One bar per SYNC cycle shows which cycles are crowded.
  const syncMs = analysis?.messages.find((message) => message.kind === "sync")?.period.ms ?? 0;
  const stretchMs = syncMs >= 2 && syncMs <= 50 ? syncMs : 5;
  const stretches = useMemo(() => (timeline ? busyStretches(timeline, stretchMs) : []), [timeline, stretchMs]);

  // The part of each bar that belongs to the selected message.
  const selectedStretches = useMemo(() => {
    const frames = timeline?.frames.filter((frame) => frame.message.id === selectedId) ?? [];
    return timeline && frames.length > 0 ? busyStretches({ ...timeline, frames }, stretchMs) : [];
  }, [timeline, stretchMs, selectedId]);

  const latestStart = SIMULATED_MS - spanMs;
  const fromMs = Math.min(startMs, latestStart);
  const toMs = fromMs + spanMs;

  useEffect(() => {
    if (!playing) return;
    setActive(null);
    let previous = performance.now();
    let request = requestAnimationFrame(function advance(now) {
      const movedMs = ((now - previous) / 1000 / TRAVEL_S) * spanMs;
      previous = now;
      // Starts over at the end.
      setStartMs((current) => (current + movedMs > latestStart ? 0 : current + movedMs));
      request = requestAnimationFrame(advance);
    });
    return () => cancelAnimationFrame(request);
  }, [playing, spanMs, latestStart]);

  // A tooltip would stay behind when the content moves or changes.
  useEffect(() => setActive(null), [timeline, spanMs]);

  if (!analysis || !timeline || analysis.messages.length === 0) return null;
  const lanes = analysis.messages.filter((message) => message.missing === null);

  const pixels = (atMs: number) => ((atMs - fromMs) / spanMs) * width;
  const visible = timeline.frames.filter((frame) => frame.endMs > fromMs && frame.queuedMs < toMs);
  const onBus = visible.filter((frame) => frame.startMs < toMs);
  const missed = timeline.missed.filter((frame) => frame.replacedMs > fromMs && frame.queuedMs < toMs);
  const syncs = onBus.filter((frame) => frame.message.kind === "sync");
  const step = TICK_MS[spanMs] ?? spanMs / 4;
  const ticks = Array.from({ length: Math.ceil(spanMs / step) + 2 }, (_, index) => (Math.floor(fromMs / step) + index) * step).filter(
    (tick) => tick >= fromMs && tick <= toMs,
  );

  /** The frame under the pointer, or the closest one. */
  function nearest(event: MouseEvent<HTMLElement>, frames: (BusFrame | MissedFrame)[]) {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const distance = (frame: BusFrame | MissedFrame) => {
      const [from, to] = isSent(frame) ? [frame.startMs, frame.endMs] : [frame.queuedMs, frame.replacedMs];
      return Math.max(pixels(from) - x, x - pixels(to), 0);
    };
    const [closest] = [...frames].sort((a, b) => distance(a) - distance(b));
    return closest && distance(closest) <= REACH ? closest : null;
  }

  const pointerEvents = (frames: (BusFrame | MissedFrame)[]) => ({
    onMouseMove: (event: MouseEvent<HTMLElement>) => {
      if (playing) return;
      const frame = nearest(event, frames);
      setActive(frame && { frame, x: event.clientX, y: event.clientY });
    },
    onMouseLeave: () => setActive(null),
  });

  /** Steps through the frames in the order they are sent. */
  function handleKey(event: KeyboardEvent<HTMLElement>) {
    const change = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (change && onBus.length > 0) {
      const index = active ? onBus.findIndex((frame) => frame === active.frame) : -1;
      const next = Math.min(Math.max(index + change, 0), onBus.length - 1);
      const mark = event.currentTarget.children[next];
      if (mark) setActive({ frame: onBus[next], ...cornerOf(mark) });
    } else if (event.key === "Enter" && active) onSelect(active.frame.message.id);
    else if (event.key === "Escape") setActive(null);
    else return;
    event.preventDefault();
  }

  const box = (frame: BusFrame) => ({
    left: pixels(frame.startMs),
    width: Math.max(pixels(frame.endMs) - pixels(frame.startMs) - 1, 2),
  });

  return (
    <div className="timeline">
      <div className="timeline-summary">
        <span>
          Bus in use <strong>{formatLoad(busyShare(onBus, fromMs, toMs))}</strong>
        </span>
        <span>
          Busiest {Number(stretchMs.toFixed(3))} ms <strong>{formatLoad(Math.max(0, ...stretches))}</strong>
        </span>
        <span className="legend">
          <span><i className="frame tpdo" /> TPDO</span>
          <span><i className="frame rpdo" /> RPDO</span>
          <span><i className="frame other" /> Other</span>
          <span><i className="waiting" /> Waiting</span>
          {timeline.missed.length > 0 && (
            <span title="Still waiting when the next one was ready, so the old data was never sent.">
              <TriangleAlert size={14} className="missed-icon" aria-hidden /> Not sent in time
            </span>
          )}
        </span>
      </div>

      <div className="timeline-row axis" aria-hidden>
        <span>ms</span>
        <div>
          {ticks.map((tick) => (
            <span key={tick} style={{ left: pixels(tick) }}>
              {Number(tick.toFixed(2))}
            </span>
          ))}
        </div>
      </div>

      <div className="timeline-row channel">
        <span>Bus</span>
        <div
          ref={channel}
          className="track"
          role="group"
          tabIndex={0}
          aria-label="Frames on the bus. Use the left and right arrow keys to step through them."
          {...pointerEvents(onBus)}
          onKeyDown={handleKey}
          onBlur={() => setActive(null)}
          onClick={(event) => {
            const frame = nearest(event, onBus);
            if (frame) onSelect(frame.message.id);
          }}
        >
          {onBus.map((frame) => {
            const style = box(frame);
            const { id, cobId } = frame.message;
            return (
              <i
                key={`${id} ${frame.startMs}`}
                className={[
                  "frame mono",
                  toneOf(frame.message),
                  id === selectedId && "selected",
                  frame === active?.frame && "active",
                ].filter(Boolean).join(" ")}
                style={style}
              >
                {style.width >= LABEL_WIDTH && formatHex(cobId!)}
              </i>
            );
          })}
        </div>
      </div>

      <div className="lanes">
        {lanes.map((message) => {
          const sent = visible.filter((frame) => frame.message === message);
          const lost = missed.filter((frame) => frame.message === message);
          const { assumption } = message.period;
          return (
            <div
              key={message.id}
              className={message.id === selectedId ? "timeline-row lane selected" : "timeline-row lane"}
              onClick={() => onSelect(message.id)}
            >
              <button className="lane-label" title={`${message.sender}\n${message.trigger}`}>
                <span className="mono">{formatHex(message.cobId!)}</span>
                <span className="lane-name">{message.label}</span>
                {assumption && (
                  <span role="img" aria-label="Assumed period" title={`Assumed period: ${assumption}`}>
                    <CircleHelp size={13} />
                  </span>
                )}
              </button>
              <div className="track" {...pointerEvents([...sent, ...lost])}>
                {syncs.map((frame) => (
                  <span key={frame.startMs} className="sync-line" style={{ left: pixels(frame.endMs) }} />
                ))}
                {sent.map((frame) => (
                  <span key={frame.queuedMs}>
                    <span
                      className="waiting"
                      style={{ left: pixels(frame.queuedMs), width: pixels(frame.startMs) - pixels(frame.queuedMs) }}
                    />
                    <i
                      className={["frame", toneOf(message), message.id === selectedId && "selected", frame === active?.frame && "active"].filter(Boolean).join(" ")}
                      style={box(frame)}
                    />
                  </span>
                ))}
                {lost.map((frame) => (
                  <span key={`lost ${frame.queuedMs}`}>
                    <span
                      className="waiting"
                      style={{ left: pixels(frame.queuedMs), width: pixels(frame.replacedMs) - pixels(frame.queuedMs) }}
                    />
                    <TriangleAlert size={14} className="missed-icon" style={{ left: pixels(frame.replacedMs) - 14 }} aria-hidden />
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="overview">
        <span>Bus in use</span>
        <div className="overview-track" ref={overview}>
          <Stretches shares={stretches} selectedShares={selectedStretches} stretchMs={stretchMs} width={overviewWidth} onOpen={setStartMs} />
          <span
            className="overview-window"
            style={{ left: `${(fromMs / SIMULATED_MS) * 100}%`, width: `${(spanMs / SIMULATED_MS) * 100}%` }}
          />
        </div>
      </div>
      <div className="overview-slider">
        <input
          type="range"
          aria-label="Start of the visible time"
          aria-valuetext={ms(fromMs)}
          min={0}
          max={latestStart}
          step={spanMs / 20}
          value={fromMs}
          onChange={(event) => {
            setActive(null);
            setStartMs(Number(event.target.value));
          }}
        />
      </div>

      {active && (
        <ChartTooltip at={active}>
          <strong className="mono">{formatHex(active.frame.message.cobId!)}</strong>{" "}
          <strong>{active.frame.message.label}</strong>
          <div>{active.frame.message.sender}</div>
          <div>{active.frame.message.trigger}</div>
          {isSent(active.frame) ? (
            <>
              <div>Sent at {ms(active.frame.startMs)}, takes {ms(active.frame.endMs - active.frame.startMs)}</div>
              <div>Waited {ms(active.frame.startMs - active.frame.queuedMs)}</div>
            </>
          ) : (
            <div>Not sent in time: waited {ms(active.frame.replacedMs - active.frame.queuedMs)}, then replaced</div>
          )}
        </ChartTooltip>
      )}
    </div>
  );
}

type StretchesProps = { shares: number[]; selectedShares: number[]; stretchMs: number; width: number; onOpen: (startMs: number) => void };

/** The whole simulation at a glance. Memoised, because it stays the same during play. */
const Stretches = memo(function Stretches({ shares, selectedShares, stretchMs, width, onOpen }: StretchesProps) {
  return shares.map((share, index) => {
    const fromMs = index * stretchMs;
    // Whole pixels, so that the gaps between the bars are all equally sharp.
    const left = Math.round((index / shares.length) * width);
    const next = Math.round(((index + 1) / shares.length) * width);
    const selected = selectedShares[index] ?? 0;
    const gap = width / shares.length >= 6 ? 2 : 1;
    return (
      <i
        key={index}
        title={`${Number(fromMs.toFixed(2))} to ${Number((fromMs + stretchMs).toFixed(2))} ms: ${formatLoad(share)}`}
        onClick={() => onOpen(fromMs)}
        style={{ left, width: next - left }}
      >
        <b style={{ height: `${share * 100}%`, width: Math.max(next - left - gap, 1) }}>
          {selected > 0 && <span style={{ height: `max(4px, ${(selected / share) * 100}%)` }} />}
        </b>
      </i>
    );
  });
});
