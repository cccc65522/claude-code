// The editable document model. Everything here is plain JSON so a project can be
// saved, exported and shared as-is.

/** Quarter turns clockwise. 0 = signal flows left → right (inputs west, outputs east). */
export type Rot = 0 | 1 | 2 | 3;

export type GateKind = 'buf' | 'not' | 'and' | 'or' | 'xor' | 'nand' | 'nor' | 'xnor';

export type PartKind =
  | 'in' // input pin: a toggle switch at the top level, an interface pin inside a chip
  | 'out' // output pin
  | 'button' // momentary push button
  | 'clock'
  | 'const'
  | 'led'
  | 'hex' // 4-bit hexadecimal display
  | 'seg7' // seven-segment display
  | GateKind
  | 'tri' // tri-state buffer
  | 'mux' // 2:1 multiplexer
  | 'dff'
  | 'jkff'
  | 'tff'
  | 'rom' // read-only memory, contents edited in the inspector
  | 'ram' // read/write memory, written on the rising clock edge
  | 'reg' // n-bit register
  | 'tunnel' // named connection: tunnels with the same label in a circuit are joined
  | 'bin' // multi-bit number input (drives a bus)
  | 'num' // multi-bit number display (reads a bus)
  | 'split' // splitter: one bus pin ↔ one pin per bit
  | 'term' // text terminal: appends the character on its data bus at each enabled clock edge
  | 'kbd' // keyboard: a queue of typed characters, the first one on its data bus
  | 'chip' // instance of a user-defined circuit
  | 'text'; // annotation

export interface Part {
  id: string;
  kind: PartKind;
  /** Grid position of the top-left corner of the (rotated) bounding box. */
  x: number;
  y: number;
  rot: Rot;
  label?: string;
  /** Number of inputs (gates). */
  n?: number;
  /** Constant value, or the current value of an input switch. */
  value?: 0 | 1;
  /** Clock: the output flips every `period` ticks. */
  period?: number;
  /** LED colour name. */
  color?: string;
  /** Chip instance: id of the circuit it instantiates. */
  chip?: string;
  /** Annotation text. */
  text?: string;
  /** Challenge mode: part cannot be moved away or deleted. */
  locked?: boolean;
  /** Keyboard key that toggles an input / holds a button (a–z or 0–9). */
  key?: string;
  /** Memories: address width in bits. */
  abits?: number;
  /** Memories and registers: data width in bits. */
  dbits?: number;
  /** ROM contents, one word per address. */
  data?: number[];
  /** Number input: current value. */
  num?: number;
  /** Registers and memories: one bus pin per group (address, data) instead of one pin per bit. */
  bus?: boolean;
}

export interface PinRef {
  part: string;
  pin: string;
}

export interface Wire {
  id: string;
  a: PinRef;
  b: PinRef;
  /** Position of the wire's middle segment (x or y, see geometry.bendAxis); automatic when absent. */
  bend?: number;
}

export interface Circuit {
  id: string;
  name: string;
  parts: Part[];
  wires: Wire[];
}

export interface Project {
  version: 1;
  main: Circuit;
  /** User-defined chips. Each is a circuit whose `in`/`out` parts form its interface. */
  chips: Circuit[];
}

export const MAIN_ID = 'main';
