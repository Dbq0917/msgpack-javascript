// Integer Utility

export const UINT32_MAX = 0xffff_ffff;

// DataView extension to handle int64 / uint64,
// where the actual range is 53-bits integer (a.k.a. safe integer)

export function setUint64(view: DataView, offset: number, value: number): void {
  const high = value / 0x1_0000_0000;
  const low = value; // high bits are truncated by DataView
  view.setUint32(offset, high);
  view.setUint32(offset + 4, low);
}

export function setInt64(view: DataView, offset: number, value: number): void {
  const high = Math.floor(value / 0x1_0000_0000);
  const low = value; // high bits are truncated by DataView
  view.setUint32(offset, high);
  view.setUint32(offset + 4, low);
}

export function getInt64(view: DataView, offset: number): number {
  const high = view.getInt32(offset);
  const low = view.getUint32(offset + 4);
  return high * 0x1_0000_0000 + low;
}

export function getUint64(view: DataView, offset: number): number {
  const high = view.getUint32(offset);
  const low = view.getUint32(offset + 4);
  return high * 0x1_0000_0000 + low;
}

export function getInt64Lossless(view: DataView, offset: number): number | bigint {
  const high = view.getInt32(offset);
  const low = view.getUint32(offset + 4);

  // Safe signed integers occupy [-2^53 + 1, 2^53 - 1]. The boundary value
  // -2^53 has high === -0x200000 and low === 0; -2^53 + 1 has low === 1.
  const isSafeRange =
    high >= -0x200000 &&
    high <= 0x1fffff &&
    !(high === -0x200000 && low === 0);

  if (isSafeRange) {
    return high * 0x1_0000_0000 + low;
  }
  return view.getBigInt64(offset);
}

export function getUint64Lossless(view: DataView, offset: number): number | bigint {
  const high = view.getUint32(offset);
  const low = view.getUint32(offset + 4);

  if (high <= 0x1fffff) {
    return high * 0x1_0000_0000 + low;
  }
  return view.getBigUint64(offset);
}
