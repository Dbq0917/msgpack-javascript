import assert from "node:assert/strict";
import { decode, decodeArrayStream, decodeMulti, decodeMultiStream, encode, ExtData } from "../src/index.ts";

const SPECIAL_IDS = [123456789012345678n, 123456789012345679n, 123456789012345680n];

function makeRecords(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: index < SPECIAL_IDS.length ? SPECIAL_IDS[index] : 123456789000000000n + BigInt(index),
    dev: `a00${(index % 3) + 1}`,
    amt: 100000 + (index % 90000),
    st: index % 5,
    ts: 1797000000000 + index,
  }));
}

async function collect(stream) {
  const values = [];
  for await (const value of stream) {
    values.push(value);
  }
  return values;
}

function byteChunks(bytes, chunkSize) {
  return {
    async *[Symbol.asyncIterator]() {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        yield bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
      }
    },
  };
}

function hex(bytes) {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const failures = [];
let passed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL  ${name} -- ${error?.message ?? error}`);
  }
}

await check("500 records have zero ID merges and the 23503-byte packet stays under 28900", () => {
  const records = makeRecords(500);
  const packet = encode(records);
  assert.equal(packet.length, 23503);
  assert.ok(packet.length <= 28900);

  const decoded = decode(packet);
  assert.equal(decoded.length, 500);
  assert.equal(new Set(decoded.map((record) => record.id.toString())).size, 500);
  assert.deepEqual(
    decoded.slice(0, 3).map((record) => record.id),
    SPECIAL_IDS,
  );
  assert.ok(decoded.every((record) => typeof record.id === "bigint"));

  const stringPacket = encode(records.map((record) => ({ ...record, id: record.id.toString() })));
  assert.equal(stringPacket.length, 28503);
  assert.ok(stringPacket.length <= 28900);
});

await check("64-bit integer boundaries stay exact", () => {
  const input = [
    0n,
    100n,
    BigInt(Number.MAX_SAFE_INTEGER),
    BigInt(Number.MIN_SAFE_INTEGER),
    BigInt(Number.MAX_SAFE_INTEGER) + 1n,
    BigInt(Number.MIN_SAFE_INTEGER) - 1n,
    18446744073709551615n,
  ];
  const decoded = decode(encode(input));
  assert.deepEqual(decoded, [0, 100, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, input[4], input[5], input[6]]);
});

await check("200 legacy unknown-extension samples remain readable and decodable", () => {
  for (let index = 0; index < 200; index += 1) {
    const original = { sample: index, order: `ORD-${1000 + index}` };
    const payload = encode(original);
    const ext = decode(encode(new ExtData(index % 128, payload)));

    assert.ok(ext instanceof ExtData);
    const rendered = String(ext);
    assert.ok(!rendered.includes("[object Object]"), `sample ${index} rendered as ${rendered}`);
    assert.ok(rendered.includes(hex(payload)), `sample ${index} lost payload hex`);
    assert.deepEqual(decode(ext.data), original);
    assert.ok(!JSON.stringify(ext).includes("[object Object]"));
  }
});

function runLargeMemoryScenario() {
  const filler = encode({ pad: "x".repeat(64) });
  const extensions = [
    new ExtData(100, Uint8Array.from([1, 2, 3])),
    new ExtData(101, Uint8Array.from([4, 5, 6])),
    new ExtData(102, Uint8Array.from([7, 8, 9])),
  ].map((ext) => encode(ext));
  const targetBytes = 12 * 1024 * 1024;
  const chunks = [];
  let packetLength = 0;
  const extensionLength = extensions.reduce((sum, packet) => sum + packet.length, 0);

  while (packetLength + filler.length + extensionLength < targetBytes) {
    chunks.push(filler);
    packetLength += filler.length;
  }
  for (const packet of extensions) {
    chunks.push(packet);
    packetLength += packet.length;
  }

  const packet = new Uint8Array(packetLength);
  let offset = 0;
  for (const chunk of chunks) {
    packet.set(chunk, offset);
    offset += chunk.length;
  }

  const kept = [];
  let recordCount = 0;
  for (const value of decodeMulti(packet)) {
    recordCount += 1;
    if (value instanceof ExtData) {
      kept.push(value);
    }
  }
  return { packetLength, recordCount, kept };
}

await check("three small extension values do not pin the 12 MB packet buffer", () => {
  const result = runLargeMemoryScenario();
  global.gc?.();
  global.gc?.();
  const memory = process.memoryUsage();
  const pinnedBuffers = new Set(result.kept.map((ext) => ext.data.buffer));

  assert.equal(result.kept.length, 3);
  assert.equal(pinnedBuffers.size, 3);
  assert.ok(result.kept.every((ext) => ext.data.length === 3));
  assert.ok(result.kept.every((ext) => ext.data.buffer.byteLength === 3));
  assert.ok(memory.arrayBuffers < 4 * 1024 * 1024, `arrayBuffers=${memory.arrayBuffers}`);
  console.log(
    `       memory: packet=${(result.packetLength / 1048576).toFixed(2)} MiB, ` +
      `records=${result.recordCount}, arrayBuffers=${(memory.arrayBuffers / 1048576).toFixed(2)} MiB, ` +
      `rss=${(memory.rss / 1048576).toFixed(1)} MiB`,
  );
});

await check("50 array records survive every byte chunk size", async () => {
  const records = makeRecords(50);
  const packet = encode(records);
  for (const chunkSize of [1, 2, 3, 4, 7, 8, 16, 64, 1024]) {
    const decoded = await collect(decodeArrayStream(byteChunks(packet, chunkSize)));
    assert.equal(decoded.length, 50, `chunkSize=${chunkSize}`);
    assert.deepEqual(decoded, records, `chunkSize=${chunkSize}`);
  }
});

await check("reconnect after 30 records resumes the remaining 20 exactly once", async () => {
  const records = makeRecords(50);

  async function* segment(items, failAfter) {
    for (let index = 0; index < items.length; index += 1) {
      yield encode(items[index]);
      if (failAfter !== undefined && index + 1 === failAfter) {
        throw new Error("Insufficient data: network reset");
      }
    }
  }

  async function* source() {
    yield Uint8Array.from([0xdc, 0x00, 0x32]);
    try {
      yield* segment(records.slice(0, 30), 30);
      assert.fail("first segment should fail");
    } catch (error) {
      assert.match(error.message, /Insufficient data|network reset/);
    }
    yield* segment(records.slice(30));
  }

  const decoded = await collect(decodeArrayStream(source()));
  assert.equal(decoded.length, 50);
  assert.deepEqual(decoded, records);
  assert.equal(new Set(decoded.map((record) => record.id.toString())).size, 50);
});

await check("multi-object stream handles byte-level splits", async () => {
  const records = makeRecords(50);
  const packet = new Uint8Array(records.reduce((length, record) => length + encode(record).length, 0));
  let offset = 0;
  for (const record of records) {
    const encoded = encode(record);
    packet.set(encoded, offset);
    offset += encoded.length;
  }
  for (const chunkSize of [1, 3, 7, 64]) {
    const decoded = await collect(decodeMultiStream(byteChunks(packet, chunkSize)));
    assert.equal(decoded.length, 50);
    assert.deepEqual(decoded, records);
  }
});

if (failures.length > 0) {
  console.error(`\nACCEPTANCE FAILED: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nACCEPTANCE OK: ${passed} checks passed`);
