/**
 * Reads the data types from a CODESYS export of program code (PLCopenXML), and
 * works out where each member of a struct sits in memory. A Modbus area is
 * mapped to a plain array of words, so this is what gives registers a meaning.
 * Pure functions: the caller parses the XML and hands over the document.
 */

const childrenOf = (parent: Element): Element[] =>
  Array.from(parent.childNodes).filter((node): node is Element => node.nodeType === 1);
const child = (parent: Element | undefined, tag: string) => parent && childrenOf(parent).find((node) => node.nodeName === tag);
const elements = (parent: Document | Element, tag: string) => Array.from(parent.getElementsByTagName(tag));

type Variable = { name: string; type: Element; comment: string; initial: string };

export type Program = {
  types: Map<string, Element>;
  /** Global variable lists, such as Inbound. */
  globals: Map<string, Variable[]>;
};

/** Names are not case-sensitive in CODESYS. */
const keyOf = (name: string) => name.toLowerCase();

function readVariables(parent: Element): Variable[] {
  return childrenOf(parent)
    .filter((node) => node.nodeName === "variable")
    .flatMap((node) => {
      const type = childrenOf(child(node, "type") ?? node)[0];
      if (!type) return [];
      return {
        name: node.getAttribute("name") ?? "",
        type,
        comment: child(node, "documentation")?.textContent?.trim() ?? "",
        initial: child(child(node, "initialValue"), "simpleValue")?.getAttribute("value") ?? "",
      };
    });
}

/** null when the document holds no data types or global variables. */
export function readProgram(document: Document): Program | null {
  const types = new Map<string, Element>();
  for (const element of elements(document, "dataType")) {
    const key = keyOf(element.getAttribute("name") ?? "");
    if (!types.has(key)) types.set(key, element);
  }
  const globals = new Map<string, Variable[]>();
  for (const element of elements(document, "globalVars")) {
    const key = keyOf(element.getAttribute("name") ?? "");
    // A list with both constants and variables is exported in several parts.
    globals.set(key, [...(globals.get(key) ?? []), ...readVariables(element)]);
  }
  return types.size + globals.size > 0 ? { types, globals } : null;
}

// --- Constants -----------------------------------------------------------

/** A whole number, or a sum such as (LaptopLink.RxWords - 1). */
function evaluate(program: Program, text: string, depth = 0): number {
  if (depth > 10) throw new Error(`can't work out ${text}`);
  const tokens = text.match(/16#[0-9a-f_]+|[a-z_][\w.]*|\d[\d_]*|[-+*/()]/gi) ?? [];
  let at = 0;

  function factor(): number {
    const token = tokens[at++] ?? "";
    if (token === "-") return -factor();
    if (token === "(") {
      const value = sum();
      at++; // the closing bracket
      return value;
    }
    if (/^16#/.test(token)) return parseInt(token.slice(3).replace(/_/g, ""), 16);
    if (/^\d/.test(token)) return parseInt(token.replace(/_/g, ""), 10);
    const [list, name] = token.split(".").slice(-2);
    const constant = name && program.globals.get(keyOf(list))?.find((item) => keyOf(item.name) === keyOf(name));
    if (!constant || !constant.initial) throw new Error(`${token || text} is not in the export`);
    return evaluate(program, constant.initial, depth + 1);
  }
  function product(): number {
    let value = factor();
    while (tokens[at] === "*" || tokens[at] === "/") value = tokens[at++] === "*" ? value * factor() : Math.trunc(value / factor());
    return value;
  }
  function sum(): number {
    let value = product();
    while (tokens[at] === "+" || tokens[at] === "-") value = tokens[at++] === "+" ? value + product() : value - product();
    return value;
  }
  return sum();
}

// --- Layout --------------------------------------------------------------

/** Size in bytes. Each of these is also aligned to its own size (IEC 61131-3 types in CODESYS). */
const SIZES: Record<string, number> = {
  BOOL: 1, BYTE: 1, SINT: 1, USINT: 1, CHAR: 1,
  WORD: 2, INT: 2, UINT: 2, WCHAR: 2,
  DWORD: 4, DINT: 4, UDINT: 4, REAL: 4, TIME: 4, DATE: 4, DT: 4, TOD: 4,
  LWORD: 8, LINT: 8, ULINT: 8, LREAL: 8, LTIME: 8,
};

/** What CODESYS uses when a struct has no pack_mode. */
const DEFAULT_PACK = 8;

/**
 * One value in the struct. Nested structs are taken apart: "Samples[0].Pressure".
 * `positioned` means the comment starts with the one in the struct itself, so a
 * position in it counts from the start of that struct.
 */
export type Field = { path: string; type: string; comment: string; startByte: number; bytes: number; positioned: boolean };

export type Layout = { typeName: string; bytes: number; fields: Field[] };

type Shape = {
  name: string;
  bytes: number;
  align: number;
  /** Members relative to the start. Empty for a single value, such as a WORD. */
  fields: Field[];
};

const alignUp = (value: number, align: number) => Math.ceil(value / align) * align;

function shapeOf(program: Program, type: Element, depth = 0): Shape {
  if (depth > 20) throw new Error("the types contain each other");
  const single = (name: string, bytes: number, align = bytes): Shape => ({ name, bytes, align, fields: [] });
  const tag = type.nodeName;

  if (tag === "string" || tag === "wstring") {
    // One more character than the length, for the closing zero. 80 is the default.
    const characters = evaluate(program, type.getAttribute("length") ?? "80");
    const width = tag === "string" ? 1 : 2;
    return single(`${tag.toUpperCase()}(${characters})`, (characters + 1) * width, width);
  }
  if (tag === "array") {
    const item = shapeOf(program, childrenOf(child(type, "baseType")!)[0], depth + 1);
    const ranges = childrenOf(type)
      .filter((node) => node.nodeName === "dimension")
      .map((node) => [evaluate(program, node.getAttribute("lower") ?? "0"), evaluate(program, node.getAttribute("upper") ?? "0")]);
    const count = ranges.reduce((product, [from, to]) => product * (to - from + 1), 1);
    const name = `ARRAY[${ranges.map(([from, to]) => `${from}..${to}`).join(", ")}] OF ${item.name}`;
    const shape = single(name, count * item.bytes, item.align);
    // An array of plain values stays one field. An array of structs is written out.
    if (item.fields.length > 0 && ranges.length === 1) {
      for (let index = 0; index < count; index++) {
        for (const field of item.fields) {
          const startByte = index * item.bytes + field.startByte;
          shape.fields.push({ ...field, path: `[${ranges[0][0] + index}].${field.path}`, startByte });
        }
      }
    }
    return shape;
  }
  if (tag === "derived") {
    const name = type.getAttribute("name") ?? "";
    const definition = program.types.get(keyOf(name));
    const base = definition && childrenOf(child(definition, "baseType")!)[0];
    if (!definition || !base) throw new Error(`type ${name} is not in the export`);
    if (base.nodeName === "struct" || base.nodeName === "union") return structShape(program, definition, base, name, depth);
    return { ...shapeOf(program, base, depth + 1), name };
  }
  if (tag === "enum") {
    const base = child(type, "baseType");
    return base ? shapeOf(program, childrenOf(base)[0], depth + 1) : single("INT", 2);
  }
  const bytes = SIZES[tag.toUpperCase()];
  if (!bytes) throw new Error(`${tag} can't be placed in registers`);
  return single(tag, bytes);
}

/**
 * Members follow each other, each starting at a multiple of its alignment. That
 * leaves gaps, unless pack_mode limits the alignment to a lower number of bytes.
 */
function structShape(program: Program, definition: Element, struct: Element, name: string, depth: number): Shape {
  const packMode = elements(definition, "Attribute").find((item) => item.getAttribute("Name") === "pack_mode");
  // pack_mode 0 and 1 both leave no gaps.
  const pack = packMode ? Math.max(Number(packMode.getAttribute("Value")) || 1, 1) : DEFAULT_PACK;
  const fields: Field[] = [];
  let end = 0;
  let align = 1;
  let widest = 0;
  for (const { name: member, type, comment } of readVariables(struct)) {
    const shape = shapeOf(program, type, depth + 1);
    const memberAlign = Math.min(shape.align, pack);
    const startByte = struct.nodeName === "union" ? 0 : alignUp(end, memberAlign);
    align = Math.max(align, memberAlign);
    end = startByte + shape.bytes;
    widest = Math.max(widest, end);
    if (shape.fields.length === 0) {
      fields.push({ path: member, type: shape.name, comment, startByte, bytes: shape.bytes, positioned: true });
    } else {
      for (const [index, field] of shape.fields.entries()) {
        const path = field.path.startsWith("[") ? member + field.path : `${member}.${field.path}`;
        // The struct's own comment, such as its position, belongs to its first value.
        const own = index === 0 ? [comment, field.comment].filter(Boolean).join(". ") : field.comment;
        fields.push({ ...field, path, comment: own, startByte: startByte + field.startByte, positioned: index === 0 && comment !== "" });
      }
    }
  }
  return { name, bytes: alignUp(widest, align), align, fields };
}

/**
 * The struct behind a variable that Modbus registers are mapped to. The raw
 * words are copied to or from a struct beside them, and by convention in the
 * user's projects only the name tells which: LaptopRaw goes with Laptop.
 *
 * null when the variable is not in this program. Throws an Error with a
 * readable message when the struct is there but can't be worked out.
 */
export function layoutOf(program: Program, variable: string): Layout | null {
  const parts = variable.split(".");
  const start = parts.findIndex((part) => program.globals.has(keyOf(part)));
  if (start < 0) return null;
  let members = program.globals.get(keyOf(parts[start]))!;
  for (const part of parts.slice(start + 1, -1)) {
    const type = members.find((member) => keyOf(member.name) === keyOf(part))?.type;
    const definition = type?.nodeName === "derived" ? program.types.get(keyOf(type.getAttribute("name") ?? "")) : undefined;
    const struct = child(child(definition, "baseType"), "struct");
    if (!struct) return null;
    members = readVariables(struct);
  }
  const raw = parts[parts.length - 1];
  const name = keyOf(raw).replace(/_?raw$/, "");
  const match = name !== keyOf(raw) && members.find((member) => keyOf(member.name) === name);
  if (!match) return null;
  try {
    const { name: typeName, bytes, fields } = shapeOf(program, match.type);
    return { typeName, bytes, fields };
  } catch (reason) {
    throw new Error(`Can't place ${match.name} in registers: ${reason instanceof Error ? reason.message : reason}.`);
  }
}
