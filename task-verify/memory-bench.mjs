import assert from "node:assert/strict";
import { decodeMulti, encode, ExtData } from "../src/index.ts";

const targetMiB = Number(process.env.MEMORY_PACKET_MIB || 12);

function buildPacket() {
  const filler = encode({ pad: "x".repeat(64) });
  const extensions = [
    new ExtData(100, Uint8Array.from([1, 2, 3])),
    new ExtData(101, Uint8Array.from([4, 5, 6])),
    new ExtData(102, Uint8Array.from([7, 8, 9])),
  ].map((ext) => encode(ext));
  const targetBytes = targetMiB * 1024 * 1024;
  const chunks = [];
  let length = 0;
  const extensionLength = extensions.reduce((sum, packet) => sum + packet.length, 0);

  while (length + filler.length + extensionLength < targetBytes) {
    chunks.push(filler);
    length += filler.length;
  }
  for (const packet of extensions) {
    chunks.push(packet);
    length += packet.length;
  }

  const packet = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    packet.set(chunk, offset);
    offset += chunk.length;
  }
  return packet;
}

function runOnce() {
  const packet = buildPacket();
  const kept = [];
  let records = 0;
  for (const value of decodeMulti(packet)) {
    records += 1;
    if (value instanceof ExtData) {
      kept.push(value);
    }
  }
  return { bytes: packet.length, records, kept };
}

const result = runOnce();
global.gc?.();
global.gc?.();
const memory = process.memoryUsage();
const status = await import("node:fs").then((fs) => fs.readFileSync("/proc/self/status", "utf8"));
const vmHwm = Number((status.match(/^VmHWM:\s+(\d+)\s+kB/m) || [])[1] || 0);
const pinnedBytes = result.kept.reduce((sum, ext) => sum + ext.data.buffer.byteLength, 0);

console.log(
  JSON.stringify(
    {
      packetMiB: +(result.bytes / 1048576).toFixed(2),
      records: result.records,
      keptExtensions: result.kept.length,
      pinnedBufferBytes: pinnedBytes,
      arrayBuffersMiB: +(memory.arrayBuffers / 1048576).toFixed(2),
      rssMiB: +(memory.rss / 1048576).toFixed(1),
      vmHwmMiB: +(vmHwm / 1024).toFixed(1),
    },
    null,
    2,
  ),
);

assert.equal(result.kept.length, 3);
assert.ok(pinnedBytes <= 9, `small values should own 9 bytes, pinned ${pinnedBytes}`);
assert.ok(memory.arrayBuffers < 5 * 1024 * 1024, `arrayBuffers ${memory.arrayBuffers}`);
if (process.argv.includes("--strict")) {
  assert.ok(vmHwm < 220 * 1024, `VmHWM too high: ${vmHwm} kB`);
}
console.log("MEMORY BENCH OK: the 12 MiB packet buffer is not retained by the three small values");
