import { TriangleAlert } from "lucide-react";
import { useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";
import { usePlayback } from "../hooks/use-playback";
import { useWidth } from "../hooks/use-width";
import { eventsBetween, fallsBehind, fastestBatchMs, sampleAge, simulateBatches, timingOf, valuePath, type Batch, type Timing } from "../model/exchange";
import { dataAge, type ModbusNetwork, type ModbusServer } from "../model/modbus";
import { ChartTooltip, cornerOf, type Point } from "./chart-tooltip";

/** Widths of the visible stretch of time, for the zoom buttons. */
export const MODBUS_SPANS_MS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
/** Closest the pointer must be to a poll, in pixels. */
const REACH = 12;
/** Closer together than this, marks become one bar. In pixels. */
const MIN_SPACING = 4;
/** Narrowest part that can hold its duration, in pixels. */
const LABEL_WIDTH = 36;

type Props = {
  network: ModbusNetwork;
  selectedId: string | null;
  onSelect: (id: string) => void;
  spanMs: number;
  playing: boolean;
};

const ms = (value: number) => `${Number(value.toFixed(2))} ms`;

/** How data gets from the PLC to the client, and how long it waits on the way. */
export function ModbusTimelinePanel({ network, selectedId, onSelect, spanMs, playing }: Props) {
  if (network.servers.length === 0) return <p className="placeholder">No slaves yet.</p>;
  return network.servers.map((server) => {
    const timing = timingOf(server);
    const title = network.servers.length > 1 && (
      <h2 className="timeline-title">
        <button className="cell-button" onClick={() => onSelect(server.id)}>{server.name}</button>
      </h2>
    );
    return (
      <section key={server.id} aria-label={server.name}>
        {title}
        {timing ? (
          <ServerTimeline {...{ server, timing, spanMs, playing }} />
        ) : (
          <p className="placeholder">
            {server.id === selectedId ? "Enter “Client polls every” and “PLC task cycle” in Properties." : (
              <button className="link-button" onClick={() => onSelect(server.id)}>Enter the poll time and the PLC task cycle</button>
            )}
          </p>
        )}
      </section>
    );
  });
}

type Part = { className: string; title: string; fromMs: number; toMs: number };

function ServerTimeline({ server, timing, spanMs, playing }: { server: ModbusServer; timing: Timing } & Pick<Props, "spanMs" | "playing">) {
  const [startMs, setStartMs] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [active, setActive] = useState<({ pollMs: number } & Point) | null>(null);
  const [track, width] = useWidth<HTMLDivElement>();
  const { pollMs, cycleMs, batch } = timing;

  const batchMs = batch ? batch.size * batch.sampleMs : 0;
  const durationMs = Math.max(1000, spanMs, 10 * Math.max(pollMs, cycleMs, batchMs));
  const latestStart = durationMs - spanMs;
  const fromMs = Math.min(startMs, latestStart);
  const toMs = fromMs + spanMs;
  usePlayback(playing, spanMs, latestStart, setStartMs);
  // A tooltip would stay behind when the content moves or changes.
  useEffect(() => setActive(null), [playing, spanMs, timing.pollMs, timing.cycleMs]);

  const pixels = (atMs: number) => ((atMs - fromMs) / spanMs) * width;
  const polls = eventsBetween(fromMs, toMs, pollMs);
  // A batch takes at least one poll, so there can't be more than this.
  const batches = simulateBatches(timing, Math.ceil(durationMs / Math.max(batchMs, pollMs)) + 1);
  const readAt = (poll: number) => batches.find(({ readMs }) => Math.abs(readMs - poll) < 1e-6);
  const behind = fallsBehind(timing);
  const age = sampleAge(timing);

  /** The poll whose data took longest, out of those that are shown from the start. */
  function longest<T>(paths: (T | null | undefined)[], start: (path: T) => number, end: (path: T) => number): T | null {
    const found = paths.filter((path): path is T => path !== null && path !== undefined);
    const whole = found.filter((path) => start(path) >= fromMs - 1e-6);
    return (whole.length > 0 ? whole : found).reduce<T | null>((best, path) => (!best || end(path) - start(path) > end(best) - start(best) + 1e-6 ? path : best), null);
  }

  const chosen = picked !== null && picked >= fromMs && picked <= toMs + 1e-6 ? [picked] : polls;
  const value = longest(chosen.map((poll) => valuePath(timing, poll)), (path) => path.changedMs, (path) => path.readMs);
  const sent = longest<Batch>(chosen.map(readAt), (item) => item.firstMs, (item) => item.readMs);

  const valueParts: Part[] = value
    ? [
        { className: "task", title: "Waits for the PLC task", fromMs: value.changedMs, toMs: value.writtenMs },
        { className: "poll", title: "Waits for the poll", fromMs: value.writtenMs, toMs: value.readMs },
      ]
    : [];
  const sampleParts: Part[] = sent
    ? [
        { className: "collect", title: "Waits for the rest of the batch", fromMs: sent.firstMs, toMs: sent.lastMs },
        { className: "task", title: "Waits for the PLC task, and for the previous batch to be confirmed", fromMs: sent.lastMs, toMs: sent.writtenMs },
        { className: "poll", title: "Waits for the poll", fromMs: sent.writtenMs, toMs: sent.readMs },
      ]
    : [];

  function handleKey(event: KeyboardEvent<HTMLElement>) {
    const change = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (change && polls.length > 0) {
      const index = polls.findIndex((poll) => poll === (active?.pollMs ?? picked));
      const next = polls[Math.min(Math.max(index + change, 0), polls.length - 1)];
      const mark = event.currentTarget.querySelector(`[data-ms="${next}"]`);
      setActive({ pollMs: next, ...cornerOf(mark ?? event.currentTarget) });
    } else if (event.key === "Enter" && active) setPicked(active.pollMs);
    else if (event.key === "Escape") {
      setActive(null);
      setPicked(null);
    } else return;
    event.preventDefault();
  }

  function nearest(event: MouseEvent<HTMLElement>): number | null {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const distance = (poll: number) => Math.abs(pixels(poll) - x);
    const closest = polls.reduce<number | null>((best, poll) => (best === null || distance(poll) < distance(best) ? poll : best), null);
    return closest !== null && distance(closest) <= REACH ? closest : null;
  }

  /** A mark for each event, or one bar when they are too close together to tell apart. */
  function marks(period: number, classOf: (atMs: number) => string) {
    if ((period / spanMs) * width < MIN_SPACING) return <i className="event-bar" />;
    return eventsBetween(fromMs, toMs, period).map((atMs) => (
      <i key={atMs} data-ms={atMs} className={`event ${classOf(atMs)}`} style={{ left: pixels(atMs) }} />
    ));
  }

  function path(label: string, hint: string, parts: Part[]) {
    const total = parts.length > 0 ? parts[parts.length - 1].toMs - parts[0].fromMs : null;
    return (
      <div className="timeline-row exchange path">
        <span title={hint}>
          {label} <strong>{total !== null && ms(total)}</strong>
        </span>
        <div className="track">
          {parts.filter((part) => part.toMs > part.fromMs).map((part) => {
            // Cut off at the edges, so that the duration stays in view.
            const left = Math.max(pixels(part.fromMs), 0);
            const size = Math.min(pixels(part.toMs), width) - left;
            return size > 0 && (
              <i key={part.className} className={`part ${part.className}`} title={`${part.title}: ${ms(part.toMs - part.fromMs)}`} style={{ left, width: size }}>
                {size >= LABEL_WIDTH && ms(part.toMs - part.fromMs)}
              </i>
            );
          })}
        </div>
      </div>
    );
  }

  const step = [5, 10, 20, 50, 100, 200, 500, 1000].find((size) => spanMs / size <= 10) ?? spanMs / 10;
  const activeBatch = active ? readAt(active.pollMs) : undefined;
  const activeValue = active && valuePath(timing, active.pollMs);

  return (
    <div className="modbus-timeline">
      <div className="timeline-summary">
        <span title="From a value changing to the client having it: one PLC task cycle and one poll at most.">
          Worst data age <strong>{ms(dataAge(server)!)}</strong>
        </span>
        {age && (
          <>
            <span title="The first sample of a batch, when the client gets it.">
              Oldest sample <strong>{ms(age.oldestMs)}</strong>
            </span>
            <span title="The last sample of a batch, when the client gets it.">
              Newest sample <strong>{ms(age.newestMs)}</strong>
            </span>
          </>
        )}
        {behind && (
          <span className="state warning">
            <TriangleAlert size={14} aria-hidden /> {batch!.size} samples take {ms(batchMs)}, but a batch can only be sent every {ms(fastestBatchMs(timing))}. Samples will be lost.
          </span>
        )}
        <span className="legend">
          {batch && <span><i className="part collect" /> Collecting</span>}
          <span><i className="part task" /> Waits for PLC task</span>
          <span><i className="part poll" /> Waits for poll</span>
        </span>
      </div>

      <div className="timeline-row axis" aria-hidden>
        <span>ms</span>
        <div>
          {eventsBetween(fromMs, toMs, step).map((tick) => (
            <span key={tick} style={{ left: pixels(tick) }}>{tick}</span>
          ))}
        </div>
      </div>

      {batch && (
        <div className="timeline-row exchange">
          <span title="The samples of each batch, in turns of dark and light.">Samples, every {ms(batch.sampleMs)}</span>
          <div className="track">{marks(batch.sampleMs, (atMs) => (Math.floor(atMs / batchMs + 1e-6) % 2 === 0 ? "" : "alternate"))}</div>
        </div>
      )}
      <div className="timeline-row exchange">
        <span title="Reads its inputs and writes the registers.">PLC task, every {ms(cycleMs)}</span>
        <div className="track">{marks(cycleMs, () => "")}</div>
      </div>
      {batch && (
        <div className="timeline-row exchange">
          <span title="Stays until the client has confirmed it and the next one is complete.">Batch in the registers</span>
          <div className="track">
            {batches.map((item, index) => {
              const until = batches[index + 1]?.writtenMs ?? durationMs;
              if (until <= fromMs || item.writtenMs >= toMs) return null;
              const left = Math.max(pixels(item.writtenMs), 0);
              const size = Math.min(pixels(until), width) - left;
              return (
                <i key={item.number} className={item.number % 2 === 1 ? "part batch" : "part batch alternate"} title={`Batch ${item.number}\nWritten at ${ms(item.writtenMs)}\nRead at ${ms(item.readMs)}`} style={{ left, width: Math.max(size - 1, 1) }}>
                  {size >= LABEL_WIDTH && item.number}
                </i>
              );
            })}
          </div>
        </div>
      )}
      <div className="timeline-row exchange polls">
        <span>Client polls, every {ms(pollMs)}</span>
        <div
          ref={track}
          className="track"
          role="group"
          tabIndex={0}
          aria-label="Polls of the client. Use the left and right arrow keys to step through them, and Enter to follow the data of one."
          onKeyDown={handleKey}
          onBlur={() => setActive(null)}
          onMouseLeave={() => setActive(null)}
          onMouseMove={(event) => {
            if (playing) return;
            const poll = nearest(event);
            setActive(poll === null ? null : { pollMs: poll, x: event.clientX, y: event.clientY });
          }}
          onClick={(event) => {
            const poll = nearest(event);
            setPicked(poll === picked ? null : poll);
          }}
        >
          {marks(pollMs, (atMs) => [batch && !readAt(atMs) && "repeat", atMs === picked && "selected", atMs === active?.pollMs && "active"].filter(Boolean).join(" "))}
        </div>
      </div>

      {path("A value", "That changed right after the PLC task looked.", valueParts)}
      {batch && path("First of the batch", "The oldest sample in it.", sampleParts)}

      <div className="overview-slider">
        <input
          type="range"
          aria-label="Start of the visible time"
          aria-valuetext={ms(fromMs)}
          min={0}
          max={latestStart}
          step={spanMs / 20}
          value={fromMs}
          disabled={latestStart === 0}
          onChange={(event) => {
            setActive(null);
            setStartMs(Number(event.target.value));
          }}
        />
      </div>

      {active && (
        <ChartTooltip at={active}>
          <strong>Poll at {ms(active.pollMs)}</strong>
          <div>{activeValue ? `A value is at most ${ms(activeValue.readMs - activeValue.changedMs)} old` : "No new values"}</div>
          {batch && (
            <div>
              {activeBatch
                ? `Batch ${activeBatch.number}: samples of ${ms(activeBatch.readMs - activeBatch.lastMs)} to ${ms(activeBatch.readMs - activeBatch.firstMs)} old`
                : "No new batch"}
            </div>
          )}
        </ChartTooltip>
      )}
    </div>
  );
}
