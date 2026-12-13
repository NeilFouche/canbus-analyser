import names from "../../data/eds/names.json";
import type { CodesysNode } from "../model/codesys";
import { parseEds, type EdsDevice } from "../model/eds";

/**
 * The EDS files in data/eds, built into the app. Adding a file there adds the
 * device to the list: straight away with npm start, and after a rebuild in
 * the Windows app. Names come from the file name and device type, unless
 * data/eds/names.json gives a better one.
 */
const files = import.meta.glob<string>("/data/eds/*.{eds,EDS}", { query: "?raw", import: "default", eager: true });
const ownNames: Record<string, string> = names;

export type LibraryDevice = { fileName: string; name: string; read: () => EdsDevice };

function loadLibrary(): LibraryDevice[] {
  const devices: LibraryDevice[] = [];
  for (const [path, text] of Object.entries(files)) {
    const fileName = path.split("/").at(-1)!;
    // Parsed again for every use, because each node needs objects with new ids.
    const read = () => {
      const eds = parseEds(text, fileName);
      return { ...eds, info: { ...eds.info, name: ownNames[fileName] ?? eds.info.name } };
    };
    try {
      devices.push({ fileName, name: read().info.name, read });
    } catch (reason) {
      // One bad file should not stop the app from starting.
      console.warn(reason);
    }
  }
  return devices.sort((a, b) => a.name.localeCompare(b.name));
}

export const DEVICE_LIBRARY = loadLibrary();

/** The library device an export refers to: by EDS file, or else by its ids. */
export function findDevice(node: CodesysNode): EdsDevice | null {
  const byFile = DEVICE_LIBRARY.find((item) => item.fileName.toLowerCase() === node.edsFile?.toLowerCase());
  if (byFile) return byFile.read();
  // Some devices leave the product code at 0, which identifies nothing.
  if (!node.productCode) return null;
  return (
    DEVICE_LIBRARY.map((item) => item.read()).find(
      (eds) => eds.vendorId === node.vendorId && eds.productCode === node.productCode,
    ) ?? null
  );
}
