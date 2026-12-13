import { useEffect, useRef, type ReactNode } from "react";
import { formatHex, itemPositions, objectLabel, type Pdo, type Station } from "../model/network";
import { PanelFrame } from "./panel-frame";

type Props = {
  owner: Station;
  pdo: Pdo;
  /** Position of the signal opened from the search results. */
  found: string | null;
};

/** What is in the data of a PDO: the byte (or byte.bit) and what is there. */
export function ContentsPanel({ owner, pdo, found }: Props) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [pdo.id, found]);

  // A node imported before the contents were read (project version 7).
  const importAgain = pdo.items.length === 0 && pdo.dataBytes > 0 && "codesys" in owner && owner.codesys !== null;

  return (
    <PanelFrame title={`Contents: ${objectLabel(pdo)}`} bodyKey={pdo.id}>
      {importAgain && <p className="contents-missing">Not imported yet. Import the CODESYS export again.</p>}
      <ul className="contents" ref={list}>
        {itemPositions(pdo.items).map(({ item, position, bits }) => {
          const address = `${formatHex(item.index, 4)}:${item.subIndex.toString(16).toUpperCase().padStart(2, "0")}`;
          const deviceName = item.name || address;
          return (
            <li key={position} title={`${address}, ${item.length} bits`}>
              <ContentLine position={position} found={position === found} name={item.description || deviceName} variable={item.variable}>
                {item.description && deviceName}
              </ContentLine>
              {bits.length > 0 && (
                <ul>
                  {bits.map((bit) => (
                    <li key={bit.bit}>
                      <ContentLine
                        position={bit.position}
                        found={bit.position === found}
                        name={bit.description || `Bit ${bit.bit}`}
                        variable={bit.variable}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </PanelFrame>
  );
}

type LineProps = { position: string; found: boolean; name: string; variable: string; children?: ReactNode };

function ContentLine({ position, found, name, variable, children }: LineProps) {
  return (
    <div className={found ? "content-line found" : "content-line"} aria-current={found}>
      <span className="mono">{position}</span>
      <div>
        {name}
        {children && <small>{children}</small>}
        {variable && <small className="mono">{variable}</small>}
      </div>
    </div>
  );
}
