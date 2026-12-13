import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { formatHex, type AnyNetwork } from "../model/network";
import { search, type Hit } from "../model/search";

type FieldProps = {
  query: string;
  onQuery: (query: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  inputRef: Ref<HTMLInputElement>;
};

function FinderField({ query, onQuery, onKeyDown, inputRef }: FieldProps) {
  return (
    <div className="finder-field">
      <Search size={14} aria-hidden />
      <input
        ref={inputRef}
        value={query}
        placeholder="Find"
        aria-label="Find a signal, variable, message, node or register"
        title="Find a signal, variable, message, node or register (Ctrl+F)"
        spellCheck={false}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {query && (
        <button className="icon-button" title="Clear" aria-label="Clear" onClick={() => onQuery("")}>
          <X size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

const keyOf = (hit: Hit) => `${hit.id} ${hit.position ?? ""}`;

type Props = {
  networks: AnyNetwork[];
  query: string;
  onQuery: (query: string) => void;
  onOpen: (hit: Hit) => void;
  inputRef: Ref<HTMLInputElement>;
};

/**
 * A search field with its results. The arrow keys open the results one by one,
 * so the other panels show each of them in turn. Escape clears the field.
 */
export function Finder({ networks, query, onQuery, onOpen, inputRef }: Props) {
  const hits = useMemo(() => search(networks, query), [networks, query]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const openIndex = hits.findIndex((hit) => keyOf(hit) === openKey);

  useEffect(() => setOpenKey(null), [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [openKey]);

  function open(hit: Hit | undefined) {
    if (!hit) return;
    setOpenKey(keyOf(hit));
    onOpen(hit);
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === "ArrowDown") open(hits[openIndex + 1]);
    else if (event.key === "ArrowUp") open(hits[openIndex - 1]);
    else if (event.key === "Enter") open(hits[Math.max(openIndex, 0)]);
    else if (event.key === "Escape") onQuery("");
    else return;
    event.preventDefault();
  }

  return (
    <>
      <FinderField {...{ query, onQuery, inputRef }} onKeyDown={handleKey} />
      {query.trim() && (
        <>
          <p className="finder-count" role="status">
            {hits.length === 0 ? "Nothing found" : `${hits.length} found`}
          </p>
          <ul className="finder-results" ref={list} onKeyDown={handleKey}>
            {hits.map((hit, index) => (
              <li key={keyOf(hit)}>
                <button
                  className={hit.disabled ? "hit muted" : "hit"}
                  aria-current={index === openIndex}
                  title={[hit.title, hit.variable].filter(Boolean).join("\n")}
                  onClick={() => open(hit)}
                >
                  <span className="hit-title">{hit.title}</span>
                  <span className="hit-place">
                    <span>
                      {hit.place}
                      {hit.position !== null && `, ${hit.kind === "signal" ? "byte " : ""}${hit.position}`}
                      {hit.disabled && ", disabled"}
                    </span>
                    {hit.cobId !== null && <span className="mono">{formatHex(hit.cobId)}</span>}
                    {hit.address && <span className="mono">{hit.address}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
