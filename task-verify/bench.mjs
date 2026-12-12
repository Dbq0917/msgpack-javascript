import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { decode, encode } from "../src/index.ts";

const strict = process.argv.includes("--strict");
const fullRecords = process.argv.includes("--full");
const count = Number(process.env.N || 800_000);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function summarize(values) {
  return {
    min: Number(Math.min(...values).toFixed(1)),
    median: Number(median(values).toFixed(1)),
    max: Number(Math.max(...values).toFixed(1)),
    samples: values.map((value) => Number(value.toFixed(1))),
  };
}

function measure(label, operation, rounds = 9) {
  operation();
  operation();
  const values = [];
  for (let round = 0; round < rounds; round += 1) {
    global.gc?.();
    const started = performance.now();
    operation();
    values.push(performance.now() - started);
  }
  const summary = summarize(values);
  console.log(`${label}: ${JSON.stringify(summary)}`);
  return summary;
}

function makeIdRecords(n) {
  return Array.from({ length: n }, (_, index) => 123456789000000000n + BigInt(index));
}

function makeFullRecords(n) {
  const special = [123456789012345678n, 123456789012345679n, 123456789012345680n];
  return Array.from({ length: n }, (_, index) => ({
    id: index < 3 ? special[index] : 123456789000000000n + BigInt(index),
    dev: `a00${(index % 3) + 1}`,
    amt: 100000 + (index % 90000),
    st: index % 5,
    ts: 1797000000000 + index,
  }));
}

const data = fullRecords ? makeFullRecords(count) : makeIdRecords(count);
const packet = encode(data);
console.log(
  `workload=${fullRecords ? "five-field records" : "bigint order IDs"} count=${count} bytes=${packet.length}`,
);

const decodeOnly = measure("decode-only", () => decode(packet));
const encodeDecode = measure("encode+decode", () => decode(encode(data)));

if (strict) {
  assert.ok(encodeDecode.median <= 390, `encode+decode median ${encodeDecode.median}ms exceeds 390ms`);
  console.log("BENCH OK: performance thresholds passed");
}
