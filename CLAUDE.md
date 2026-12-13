Fieldbus Analyzer

A small analysis tool for CANopen networks. The user lists the messages on one CAN bus (or imports them from a CODESYS CANopen Manager export) and the tool shows bus load, where the CAN IDs sit across the default CANopen ranges, and the worst-case delay of every frame.

This file is background for coding agents. The user is an engineer learning CAN and CANopen in depth while building this, so favour clear code and comments that explain the reasoning over cleverness.

Who and what it is for
The user works with CODESYS-controlled machines: ifm controllers and I/O modules (for example a CR2042 I/O module), a Rexroth CAN valve, and CAN encoders. Bus planning means choosing PDO periods and keeping critical traffic at low IDs.
Typical use: look at an existing or planned CODESYS CANopen Manager configuration, see how loaded the bus is, and decide sample rates and priorities.
Plan, in order
Manual matrix (a draft exists, unpublished). Editable table of messages (name, CAN ID in hex, data bytes, period in ms), baud rate selector, summary and ID map. Calculations are specified below.
Import from the CODESYS CANopen Manager XML. Parse the file in the browser (the file must never be uploaded anywhere), fill the matrix, let the user edit every row afterwards.
Refinements the user may ask for: several buses side by side, SDO and boot-up traffic estimates, extended 29-bit IDs, comparing two configurations.

Step 2 works for an export of a whole CAN bus and for exports of single nodes (see "CODESYS export format").

Delivery format

A Windows desktop app, developed in WSL: Electron shell, React, TypeScript and Vite. No Python backend. It must work offline, and the built app has no network access (enforced by the content security policy in vite.config.ts). Keep the calculation functions pure and separate from React so they can be tested from Node.

electron/ is the window, src/ is the UI. npm start runs it with live reload, npm run build:win writes the Windows app to dist/.

The data model is network > manager > node > node objects (TPDO, RPDO, heartbeat producer, SYNC producer), in src/model/network.ts, tested with npm test. The network is the physical bus and the only place the baud rate is set. A manager belongs to one protocol; its type is CANopen or J1939, at most one of each per network. J1939 managers and ECUs exist (source address, no PDOs), but J1939 messages (PGNs) are not modelled yet. The CANopen manager is itself a node, and the PDOs it sends are derived from the RPDOs of its nodes. Load and delay are always per network, across all managers. An import whose baud rate differs from the network should be flagged as a misconfiguration. When the saved format changes, raise PROJECT_VERSION and convert older projects in readProject. Nodes can be set up from an EDS file by src/model/eds.ts. The files in data/eds are the user's common devices: they are built into the app and listed under Device in a node's Properties. Short names such as "CR2042 - I/O Module" come from the file name and type, with exceptions in data/eds/names.json. A node's type is read from the EDS and only shown. A manager's type (CANopen or J1939) is chosen by the user in a dropdown, because nothing else can tell it. In Properties, read-only information goes in a Details section at the top, with the inputs below it. Explorer shows this tree and Properties edits the selected item. The project is saved automatically in the app's local storage.

The Find field at the top of the Explorer (Ctrl+F, src/model/search.ts) looks for nodes, objects and signals on all networks, by description, device name, CODESYS variable or CAN ID. Opening a signal selects its PDO and marks the signal in Contents.

The calculations are in src/model/analysis.ts. The middle of the window has four tabs (src/components/main-panel.tsx):
Messages lists every message on the selected network.
ID map shows what is on the bus: the CANopen bands across the CAN ID range, and a line per message whose height is its share of the load. A band can be opened.
Timeline shows when it is on the bus: frames passing through one channel, and a lane per message. It is a simulation (src/model/timeline.ts) that follows the transmission types, and its assumptions are listed at the top of that file. The user called this view a work in progress. Its controls appear in the ribbon while the tab is open.
Frequency shows how often messages are sent (src/model/rates.ts): load by message rate, the worst jitter (from the worst-case delay, not from the simulation, where everything is in step), the hyperperiod, and the fastest signal a PDO can follow (Nyquist). It is about message rates. The electrical spectrum of the cable can't be derived from a configuration.
The bus load of the selected network (typical and worst case) is in one fixed row below the tabs, so it is visible on all of them. The warning about incomplete messages is there too.
These follow the user's three perspectives: what is on the bus, the time domain and the frequency domain. CAN IDs don't occupy bandwidth: the bus is shared by time, so load always comes from frame length and period, never from the width of an ID range.

A PDO has an optional period entered by the user (periodMs), which goes before anything the settings say. It is an estimate for planning, not a CANopen setting, and an import never overwrites it. The manager's own sending is not in the configuration, so the period of an RPDO it sends is always marked as assumed. Emergency, NMT, TIME, SDO and J1939 messages are not in the sums yet.

Domain rules the code must follow
Frame size, standard 11-bit ID
Typical bits per frame: 8*n + 47 (n = data bytes, includes the 3-bit intermission). An 8-byte frame is 111 bits.
Worst case with maximum bit stuffing: typical + floor((34 + 8*n - 1) / 4). An 8-byte frame is 135 bits.
Bit time in ms is 1000 / baud with baud in bit/s.
Load
Per message: bits * (1000 / period_ms) / baud. Sum for the bus.
Report typical load and worst-case load. Planning guide: under 50% is healthy, 50 to 70% is busy, above 70% is overloaded. Shown as a marker on a scale in four colors (blue to 30%, green to 50%, yellow to 70%, red above), without the words healthy, busy and overloaded: the user had those removed. The word is only in the tooltip.
Worst-case delay (response-time analysis, no jitter)
Delay is the time from a frame being queued to its last bit sent. A lower ID has higher priority.
For frame i, with C = worst-case frame time, tau = one bit time:
Blocking B = the largest C among lower-priority frames (higher ID), because a frame already on the wire cannot be interrupted.
Iterate w = B + sum over higher-priority j of ceil((w + tau) / T_j) * C_j until it stops changing. Delay = w + C_i.
Treat other frames with the same ID as higher priority (conservative) and flag the duplicate.
If the iteration does not settle (for example above 100% load), report the delay as unbounded.
A frame is late when its delay exceeds its period.
Default CANopen COB-IDs (11-bit, node IDs 1 to 127)
CAN ID	Message
0x000	NMT command
0x080	SYNC
0x080 + node	Emergency
0x100	TIME
0x180 + node	TPDO1
0x200 + node	RPDO1
0x280 + node	TPDO2
0x300 + node	RPDO2
0x380 + node	TPDO3
0x400 + node	RPDO3
0x480 + node	TPDO4
0x500 + node	RPDO4
0x580 + node	SDO response
0x600 + node	SDO request
0x700 + node	Heartbeat and boot-up
0x7E4 / 0x7E5	LSS

Bands are 0x80 (128) IDs wide, so the function code is id >> 7 and the node is id & 0x7F. PDO COB-IDs can be reassigned, so a PDO is not always in its default band.

TPDO and RPDO are named from the device's point of view. One frame on the bus is a TPDO of the sender and an RPDO of each listener. Count each COB-ID once.

Object Dictionary entries relevant to the import
0x1400+n RPDO and 0x1800+n TPDO communication parameters. Sub-index 01 is the COB-ID (bit 31 set means the PDO is disabled), 02 the transmission type, 03 the inhibit time (units of 100 microseconds), 05 the event timer (ms).
0x1600+n RPDO and 0x1A00+n TPDO mapping. Sub-index 00 is the entry count. Each entry is 32 bits: index (16) | sub-index (8) | length in bits (8). Data bytes = sum of entry lengths / 8, at most 8.
0x1017 heartbeat producer time (ms). 0x1006 SYNC cycle period (microseconds). 0x1005 SYNC COB-ID.
Transmission type: 0 to 240 are SYNC-based, 254 and 255 are event-driven.
Where the period comes from in an import

The configuration does not say how often an on-change value really changes. Use this order, and let the user override any value:

Cyclic or event-timer PDO: the event timer.
SYNC-based PDO: the SYNC cycle times the SYNC multiple.
On-change with no timer: the inhibit time as the fastest possible rate, flagged as an assumption.
Heartbeat: the producer time.

Mark every assumed value in the UI so it is clear which numbers came from the file and which were filled in. SDO traffic and the PLC's own send timing are not in the file, so they must be user-entered estimates.

CODESYS export format

Seen in PLCopenXML exports (root <project>) from CODESYS V3.5 SP16: four of one slave each, and data/export/CAN export.xml with two CAN buses. Read by src/model/codesys.ts.

A device is a <Device> whose <Connector> has interface "Common.CANopen" and role "child". Settings are <Parameter> elements with numeric ParameterId: index << 12 for an object, plus 0x10000000 and sub-index << 4 for one sub-index. PDO communication and mapping are structs with named <Element>s. Numbers are decimal or 16#hex. ParameterId + 1 of a PDO is its generic COB-ID, such as '$NODEID+16#180'.
The device's <ObjectId> is stable between exports, so it tells a re-import from a duplicate. The version text sometimes names the EDS file.
Every device sits in a <configuration>, which also holds the devices below it. A CAN bus offers "Common.CANbus", and is imported as one network. A manager is a child on "Common.CANbus" and offers "Common.CANopen" or "Common.J1939".
The I/O mapping: a PDO mapping entry holds the device's name for the item in <Name>, and ParameterId + 1 is its I/O channel: <Description> is the text the user typed in CODESYS, <Mapping> the variable. Bits are <Element>s whose name ends in _N, with the description in desc. Channels that are off are missing. Read into items on the PDO and shown in the Contents panel below Properties, which is there only while a PDO is selected, with the position as byte or byte.bit. An EDS gives only the device's names. Names made automatically from the contents were tried and dropped: a PDO is shown by its number and the name the user typed, if any.
Bus: parameter 0 is the baud rate in kbit/s. CANopen Manager (on its Common.CANbus connector): 0x120 node ID, 0x101 SYNC enabled, 0x100 SYNC cycle in microseconds, 0x102 SYNC COB-ID, 0x111 heartbeat enabled, 0x110 heartbeat ms. It also has TIME settings (0x122, 0x123), which are not read.
J1939 ECU: parameter 0 is the preferred address, 2 is TRUE for the controller itself. Its PGs are in sections "Tx PGs" and "Rx PGs", with PGN, length, priority, destination, transmission mode and CycleTimeFactor. These are not imported yet. The meaning of TransmissionMode and the cycle time that CycleTimeFactor multiplies are not in the file.
Importing the same bus again (same ObjectId) updates the network. Names are kept, and so are nodes missing from the export. A manager exported without its bus is refused, because the baud rate would be missing.
An export of a single slave has no manager, baud rate or real SYNC cycle. A CommCyclePeriod with download="false" is not sent to the device.
InhibitTime is the raw value in steps of 100 microseconds, confirmed by the user: 100 on node 88 is 10 ms.
Importing a node whose node ID is already in use adds it anyway and flags both, because a duplicate is what the user wants to find.

Ribbon (src/config/ribbon.ts), Home: Protocol (CAN or Modbus, shown as their logos without a label) comes first, and the next two sections, what can be added, follow from it. Then Project, with what both have in common: CODESYS import (with the cubes of the CODESYS logo as its icon), Delete, Undo, Redo. The protocol follows the selected network, and choosing one goes back to what was last selected there. Keep the labels short: with the Timeline section open, all of it must fit in a 1200 px window without wrapping.

Modbus TCP

A project holds CAN networks and Modbus networks (src/model/modbus.ts): network (the Ethernet adapter) > server (a "ModbusTCP Slave Device" in CODESYS, where the controller is the server) > area (holding or input registers) > register. The app was called CAN Bus Analyzer before this.
The main panel has three tabs for Modbus. Registers is the table. Register map (src/components/register-map-panel.tsx, worked out by mapRows in modbus.ts) shows what is where: ten registers per row, a block per value as wide as its size, the elements of an array of structs in two shades, and spare and unused registers apart. Spare goes by the name (Spare, Reserved, Unused, Dummy), which is an assumption. Overlapping values are drawn above each other, long empty stretches are taken together, and a line marks where the next request starts. Timeline (src/components/modbus-timeline-panel.tsx, calculated in src/model/exchange.ts, with its assumptions at the top) shows how data waits for the PLC task and then for the poll, from the controller to the client only. Bus load means little on Ethernet, so it is not shown. How often the client polls is in no export, so the user enters it.
What comes from CODESYS is read-only, except the names of the network and server. Networks, slaves, tables and registers can also be added by hand, and then everything can be edited. An import keeps slaves added by hand. Areas are in the Explorer, registers only in the table and in Find.
Two exports are needed, in any order when picked together. The device export (data/export/Modbus export.xml): the adapter offers "Common.Ethernet" (parameter 0 is the IP address), the slave has device type 115, with parameter 3 and 4 the number of holding and input registers, 6 the port, 20 the start addresses, and 1000 and 2000 the two tables with the variable in <Mapping>. The program export (data/export/Project export.xml): data types and global variables.
The registers are mapped to a plain array of words. Its meaning is in the struct beside it, found by name: LaptopRaw goes with Laptop. src/model/program.ts works out the position of each member, with pack_mode, strings (length + 1 bytes), nested structs and arrays.
Comments in the structs start with the word position. A position that differs from the calculated one is flagged, and so is a struct that isn't the size of its table, because the user's TransferRegisters function then copies nothing.
A 32-bit or 64-bit value has its lowest word first, because it is copied from the memory of a little-endian controller. This is an assumption about the controller.
Limits per request, from the MODBUS Application Protocol V1.1b3: 125 registers to read, 123 to write. A table that takes more than one request is flagged: the limit is for reading input registers, and for writing holding registers.
Not done: Modbus masters and their slaves (the export has a master without slaves), Modbus RTU, coils and discrete inputs, and scaling and units.
The user's laptop polls every 20 ms, and the PLC task that handles it runs every 20 ms. Both are entered on the slave and give the worst data age (their sum): from a value changing to the client having it. The Pick Test samples take longer, because SampleBatcher sends them in batches of 16, taken every 5 ms, and waits for the laptop to confirm a batch before the next. Sample time and batch size are entered on the slave too. With these numbers a sample is 25 to 100 ms old when the laptop gets it. If a batch can't be sent as often as it fills up, samples are lost, and that is flagged.

Still open
How J1939 messages (PGNs) are modelled, and where their period comes from.
Verification

Check the calculations from Node before showing anything:

Frame bits (typical / max): 0 bytes 47 / 55, 1 byte 55 / 65, 2 bytes 63 / 75, 4 bytes 79 / 95, 8 bytes 111 / 135.
Two 8-byte frames at 500 kbit/s, ID 0x100 every 10 ms and ID 0x200 every 100 ms: each has a worst delay of 0.54 ms (0.27 ms blocking or interference plus 0.27 ms own transmission).
A message with an ID used twice must be flagged. A row with an invalid ID, bytes or period must be excluded from the sums and marked incomplete.
UI conventions
Neutral greys with one blue for data. The selected message in a chart has a lighter shade of the CAN logo's green (--color-highlight), chosen by the user. Status colors (green, amber, red) only for state, and always with an icon and a word, never color alone.
Layout and styling follow the user's Farm Manager desktop app (../farm-manager/apps/desktop), which was inspired by clipx ENGINEER: menu bar as title bar, ribbon, resizable panels, status bar. Colors and fonts are in src/theme/tokens.css.
IBM Plex Sans (bundled) for text, monospace for IDs. Light and dark themes both designed.
Charts: thin bars, hairline gridlines, tooltip on hover and keyboard focus, and a table that holds every value shown in a chart.
The ribbon is the one row of controls above the content. Filters and settings apply to everything below.
Copy is plain and direct. No marketing language.
Show only the value. Do not add descriptions to values or under fields: "500 kbit/s", not "500 kbit/s, set on the network". If an explanation is really needed, make it a tooltip. Validation errors and warnings are still shown.
Out of scope

Live bus capture and anything that talks to hardware.

Working with the user

Answer what is asked. Do not add caveats the user did not ask about. When a number or rule comes from the CANopen standard, say which one, and when it is an assumption, say so.