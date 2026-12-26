/** Pure image dimension parsing for PNG, GIF, JPEG, and WebP. */

export function getImageDimensions(
  bytes: Buffer,
  mimeType: string,
): { width: number; height: number } | undefined {
  const mime = mimeType.toLowerCase().split(";")[0].trim();
  try {
    if (mime === "image/png") {
      if (bytes.length >= 24 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
        return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
      }
    } else if (mime === "image/gif") {
      if (bytes.length >= 10 && bytes.subarray(0, 3).toString("ascii") === "GIF") {
        return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
      }
    } else if (mime === "image/jpeg" || mime === "image/jpg") {
      let offset = 2;
      while (offset + 1 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          offset++;
          continue;
        }
        let marker = bytes[offset + 1];
        while (marker === 0xff) {
          offset++;
          marker = bytes[offset + 1];
        }
        // Standalone markers have no length field.
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        if (offset + 4 > bytes.length) break;
        const length = bytes.readUInt16BE(offset + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (offset + 9 > bytes.length) break;
          return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
        }
        offset += 2 + length;
      }
    } else if (mime === "image/webp") {
      if (
        bytes.length >= 30 &&
        bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
        bytes.subarray(8, 12).toString("ascii") === "WEBP"
      ) {
        const chunk = bytes.subarray(12, 16).toString("ascii");
        if (chunk === "VP8X") {
          const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
          const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
          return { width, height };
        }
        if (chunk === "VP8 ") {
          return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
        }
        if (chunk === "VP8L" && bytes.length >= 25) {
          const bits = bytes.readUInt32LE(21);
          const width = (bits & 0x3fff) + 1;
          const height = ((bits >> 14) & 0x3fff) + 1;
          return { width, height };
        }
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}
