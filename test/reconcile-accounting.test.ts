import assert from "assert";
import { decode, decodeArrayStream, decodeMultiStream, encode, ExtData } from "../src/index.ts";

type ReconcileRecord = {
  id: bigint;
  dev: string;
  amt: number;
  st: number;
  ts: number;
};

const SPECIAL_IDS = [123456789012345678n, 123456789012345679n, 123456789012345680n];

function makeReconcileRecords(count: number): Array<ReconcileRecord> {
  return Array.from({ length: count }, (_, index) => ({
    id: index < SPECIAL_IDS.length ? SPECIAL_IDS[index]! : 123456789000000000n + BigInt(index),
    dev: `a00${(index % 3) + 1}`,
    amt: 100000 + (index % 90000),
    st: index % 5,
    ts: 1797000000000 + index,
  }));
}

async function collectAsync<T>(stream: AsyncIterable<T>): Promise<Array<T>> {
  const values: Array<T> = [];
  for await (const value of stream) {
    values.push(value);
  }
  return values;
}

function byteChunks(bytes: Uint8Array, chunkSize: number): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator]() {
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        yield bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
      }
    },
  };
}

describe("cold-start reconciliation contracts", () => {
  it("keeps adjacent 64-bit order IDs exact by default", () => {
    const records = makeReconcileRecords(500);
    const packet = encode(records);

    assert.equal(packet.length, 23503);
    assert.ok(packet.length <= 28900);

    const decoded = decode(packet) as Array<ReconcileRecord>;
    assert.equal(decoded.length, 500);
    assert.equal(new Set(decoded.map((record) => record.id.toString())).size, 500);
    assert.deepStrictEqual(
      decoded.slice(0, 3).map((record) => record.id),
      SPECIAL_IDS,
    );
    assert.ok(decoded.every((record) => typeof record.id === "bigint"));
  });

  it("returns safe integers as numbers and out-of-safe int64 values as bigint", () => {
    const input = [
      0n,
      100n,
      BigInt(Number.MAX_SAFE_INTEGER),
      BigInt(Number.MIN_SAFE_INTEGER),
      BigInt(Number.MAX_SAFE_INTEGER) + 1n,
      BigInt(Number.MIN_SAFE_INTEGER) - 1n,
      18446744073709551615n,
    ];

    const decoded = decode(encode(input)) as Array<number | bigint>;
    assert.deepStrictEqual(decoded, [
      0,
      100,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      BigInt(Number.MAX_SAFE_INTEGER) + 1n,
      BigInt(Number.MIN_SAFE_INTEGER) - 1n,
      18446744073709551615n,
    ]);
    assert.strictEqual(decoded[0], 0);
    assert.strictEqual(decoded[1], 100);
    assert.strictEqual(decoded[2], Number.MAX_SAFE_INTEGER);
    assert.strictEqual(decoded[3], Number.MIN_SAFE_INTEGER);
    assert.strictEqual(typeof decoded[4], "bigint");
    assert.strictEqual(typeof decoded[5], "bigint");
    assert.strictEqual(typeof decoded[6], "bigint");
  });

  it("still supports fixed bigint64 mode for small bigints", () => {
    const packet = encode(0n, { useBigInt64: true });
    assert.equal(packet[0], 0xcf);
    const value = decode(packet, { useBigInt64: true });
    assert.strictEqual(value, 0n);
  });

  it("renders unknown extensions without [object Object] and preserves payload bytes", () => {
    const samples = Array.from({ length: 200 }, (_, index) => {
      const original = { sample: index, order: `ORD-${1000 + index}` };
      const payload = encode(original);
      const packet = encode(new ExtData(index % 128, payload));
      const ext = decode(packet) as ExtData;

      assert.ok(ext instanceof ExtData);
      const rendered = String(ext);
      assert.ok(!rendered.includes("[object Object]"));
      assert.ok(rendered.includes(`type=${index % 128}`));
      assert.ok(
        rendered.includes(
          Array.from(payload)
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join(""),
        ),
      );
      const extData = ext.data;
      assert.ok(extData instanceof Uint8Array);
      assert.deepStrictEqual(decode(extData), original);
      assert.ok(!JSON.stringify(ext).includes("[object Object]"));
      return ext;
    });

    assert.equal(samples.length, 200);
  });

  it("detaches small unknown extension views from a large backing buffer", () => {
    const backing = new Uint8Array(1024 * 1024);
    const extensionPacket = encode(new ExtData(200 % 128, Uint8Array.from([1, 2, 3])));
    const offset = 4096;
    backing.set(extensionPacket, offset);
    const packetView = backing.subarray(offset, offset + extensionPacket.length);

    const ext = decode(packetView) as ExtData;
    assert.ok(ext instanceof ExtData);
    assert.ok(ext.data instanceof Uint8Array);
    assert.equal(ext.data.length, 3);
    assert.equal(ext.data.buffer.byteLength, 3);
    assert.notStrictEqual(ext.data.buffer, backing.buffer);
    assert.deepStrictEqual(Array.from(ext.data), [1, 2, 3]);
  });

  it("decodes a 50-item array stream byte-by-byte without losing or merging items", async () => {
    const records = makeReconcileRecords(50);
    const packet = encode(records);

    for (const chunkSize of [1, 2, 3, 4, 7, 8, 16, 64, 1024]) {
      const decoded = await collectAsync(decodeArrayStream(byteChunks(packet, chunkSize)));
      assert.equal(decoded.length, 50, `chunkSize=${chunkSize}`);
      assert.deepStrictEqual(decoded, records, `chunkSize=${chunkSize}`);
    }
  });

  it("decodes concatenated multi-object streams split at arbitrary bytes", async () => {
    const records = makeReconcileRecords(50);
    const packet = new Uint8Array(records.reduce((length, record) => length + encode(record).length, 0));
    let offset = 0;
    for (const record of records) {
      const encoded = encode(record);
      packet.set(encoded, offset);
      offset += encoded.length;
    }

    for (const chunkSize of [1, 3, 7, 64]) {
      const decoded = await collectAsync(decodeMultiStream(byteChunks(packet, chunkSize)));
      assert.equal(decoded.length, 50, `chunkSize=${chunkSize}`);
      assert.deepStrictEqual(decoded, records, `chunkSize=${chunkSize}`);
    }
  });

  it("resumes a reconnecting stream after 30 complete records without duplicates", async () => {
    const records = makeReconcileRecords(50);

    async function* recordSegment(items: Array<ReconcileRecord>, failAfter?: number): AsyncGenerator<Uint8Array> {
      for (let index = 0; index < items.length; index++) {
        yield encode(items[index]!);
        if (failAfter !== undefined && index + 1 === failAfter) {
          throw new Error("network reset");
        }
      }
    }

    async function* reconnectingSource(): AsyncGenerator<Uint8Array> {
      yield Uint8Array.from([0xdc, 0x00, 0x32]);
      try {
        yield* recordSegment(records.slice(0, 30), 30);
        assert.fail("first segment should disconnect");
      } catch (error) {
        assert.match((error as Error).message, /network reset/);
      }
      yield* recordSegment(records.slice(30));
    }

    const decoded = await collectAsync(decodeArrayStream(reconnectingSource()));
    assert.equal(decoded.length, 50);
    assert.deepStrictEqual(decoded, records);
    assert.equal(new Set(decoded.map((record) => record.id.toString())).size, 50);
  });

  it("rejects an incomplete array header after the source ends", async () => {
    const source: AsyncIterable<Uint8Array> = {
      async *[Symbol.asyncIterator]() {
        yield Uint8Array.from([0xdc]);
      },
    };

    await assert.rejects(collectAsync(decodeArrayStream(source)), /Insufficient data in parsing array/);
  });

  it("rejects trailing bytes after all array items are received", async () => {
    const packet = encode([1, 2, 3]);
    const withTrailingByte = new Uint8Array(packet.length + 1);
    withTrailingByte.set(packet);
    withTrailingByte[packet.length] = 0x01;

    await assert.rejects(
      collectAsync(decodeArrayStream(byteChunks(withTrailingByte, 2))),
      /Extra \d+ of \d+ byte\(s\) found/,
    );
  });
});
