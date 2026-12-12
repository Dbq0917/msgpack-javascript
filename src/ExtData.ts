/**
 * ExtData is used to handle Extension Types that are not registered to ExtensionCodec.
 */
export class ExtData {
  readonly type: number;
  readonly data: Uint8Array | ((pos: number) => Uint8Array);

  constructor(type: number, data: Uint8Array | ((pos: number) => Uint8Array)) {
    this.type = type;
    this.data = data;
  }

  private resolveData(): Uint8Array | null {
    if (typeof this.data === "function") {
      try {
        return this.data(0);
      } catch {
        return null;
      }
    }
    return this.data;
  }

  private static toHex(data: Uint8Array, limit = data.length): string {
    const count = Math.min(data.length, limit);
    let hex = "";
    for (let i = 0; i < count; i++) {
      hex += data[i]!.toString(16).padStart(2, "0");
    }
    return data.length > count ? `${hex}…` : hex;
  }

  /**
   * Makes unregistered extension values readable in lists and logs instead of
   * falling back to `[object Object]`. The full payload remains available via
   * {@link ExtData.data}.
   */
  public toString(): string {
    const data = this.resolveData();
    if (data === null) {
      return `ExtData(type=${this.type})`;
    }
    return `ExtData(type=${this.type}, length=${data.length}, hex=${ExtData.toHex(data, 64)})`;
  }

  public toJSON(): { type: number; data: string } {
    const data = this.resolveData();
    return {
      type: this.type,
      data: data === null ? "" : ExtData.toHex(data),
    };
  }

  public [Symbol.toPrimitive](hint: string): string | number {
    return hint === "number" ? Number.NaN : this.toString();
  }
}
