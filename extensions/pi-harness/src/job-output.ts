import { StringDecoder } from "node:string_decoder";

/** Truncate text to at most `maxBytes` UTF-8 bytes on a safe character boundary. */
export function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (maxBytes <= 0) return { text: "", truncated: text.length > 0 };
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { text, truncated: false };
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return { text: buf.subarray(0, end).toString("utf8"), truncated: true };
}

/**
 * Bounded stdout/stderr accumulator. Counts bytes, decodes UTF-8 across chunk
 * boundaries, and truncates on a safe boundary.
 */
export class BoundedOutput {
  stdout = "";
  stderr = "";
  truncated = false;
  private readonly decoders = {
    stdout: new StringDecoder("utf8"),
    stderr: new StringDecoder("utf8"),
  };
  private readonly maxBytes: number;

  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  append(stream: "stdout" | "stderr", chunk: Buffer): boolean {
    const used = Buffer.byteLength(this.stdout) + Buffer.byteLength(this.stderr);
    const remaining = this.maxBytes - used;
    if (remaining <= 0) {
      this.truncated = true;
      return false;
    }
    const text = this.decoders[stream].write(chunk);
    const { text: slice, truncated } = truncateUtf8(text, remaining);
    this[stream] += slice;
    if (truncated) this.truncated = true;
    return true;
  }
}
