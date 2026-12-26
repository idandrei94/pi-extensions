import { createHash } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resizeImage } from "@earendil-works/pi-coding-agent";
import type { HarnessConfig } from "./config.ts";
import { findImageErrorTrigger, isImageLimitError } from "./image-error.ts";
import {
  clearPendingImageError,
  hasPendingImageError,
  setPendingImageError,
  wasImageErrorCompactionCompleted,
} from "./image-error-state.ts";
import { deepSeekRequestImageDimensions } from "./image-grid.ts";

interface ImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

interface ImageLocation {
  messageIndex: number;
  blockIndex: number;
  messageKey: string;
  hash: string;
  key: string;
  block: ImageBlock;
}

interface ResizeCacheEntry {
  data: string;
  mimeType: string;
}

function isImageBlock(block: any): block is ImageBlock {
  return block && block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string";
}

function hashImage(block: ImageBlock): string {
  return createHash("sha256").update(block.mimeType).update(":").update(block.data).digest("hex");
}

function messageKeyFor(message: any, index: number): string {
  if (message.role === "user") return `user:${message.timestamp ?? index}`;
  if (message.role === "toolResult") return `toolResult:${message.toolCallId ?? index}`;
  if (message.role === "custom") return `custom:${message.customType ?? "custom"}:${message.timestamp ?? index}`;
  return `${message.role ?? "message"}:${message.timestamp ?? index}`;
}

function collectImages(messages: any[]): ImageLocation[] {
  const locations: ImageLocation[] = [];
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex];
    const content = message?.content;
    if (!Array.isArray(content)) continue;
    const messageKey = messageKeyFor(message, messageIndex);
    for (let blockIndex = 0; blockIndex < content.length; blockIndex++) {
      const block = content[blockIndex];
      if (!isImageBlock(block)) continue;
      const hash = hashImage(block);
      locations.push({
        messageIndex,
        blockIndex,
        messageKey,
        hash,
        key: `${messageKey}#${blockIndex}#${hash}`,
        block,
      });
    }
  }
  return locations;
}

function replaceWithPlaceholder(messages: any[], location: ImageLocation, budget: number): void {
  const content = messages[location.messageIndex].content;
  content[location.blockIndex] = {
    type: "text",
    text: `[image omitted: older image evicted to stay within the ${budget}-image context budget]`,
  };
}

function getImageDimensions(bytes: Buffer, mimeType: string): { width: number; height: number } | undefined {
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
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          offset++;
          continue;
        }
        let marker = bytes[offset + 1];
        while (marker === 0xff) {
          offset++;
          marker = bytes[offset + 1];
        }
        if (marker === 0xd8 || marker === 0xd9) {
          offset += 2;
          continue;
        }
        const length = bytes.readUInt16BE(offset + 2);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
        }
        offset += 2 + length;
      }
    } else if (mime === "image/webp") {
      if (bytes.length >= 30 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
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

function base64Bytes(data: string): number {
  return Math.floor((data.length * 3) / 4);
}

export interface ImageTransform {
  transform(messages: any[]): Promise<void>;
  /** Number of images that would remain in a request after eviction. */
  effectiveImageCount(messages: any[]): number;
}

export function registerImages(pi: ExtensionAPI, config: HarnessConfig): ImageTransform {
  const budget = config.images.budget;
  const step = Math.max(1, Math.floor((budget * config.images.evictionStepPercent) / 100));
  const evictedKeys = new Set<string>();
  const resizeCache = new Map<string, ResizeCacheEntry>();
  const cacheLimit = Math.max(1, config.images.resizeCacheSize);

  const cacheGet = (hash: string): ResizeCacheEntry | undefined => {
    const entry = resizeCache.get(hash);
    if (!entry) return undefined;
    resizeCache.delete(hash);
    resizeCache.set(hash, entry);
    return entry;
  };

  const cacheSet = (hash: string, entry: ResizeCacheEntry) => {
    resizeCache.set(hash, entry);
    while (resizeCache.size > cacheLimit) {
      const oldest = resizeCache.keys().next().value;
      if (oldest === undefined) break;
      resizeCache.delete(oldest);
    }
  };

  const preprocessImage = async (block: ImageBlock, hash: string): Promise<ImageBlock> => {
    const cached = cacheGet(hash);
    if (cached) return { type: "image", data: cached.data, mimeType: cached.mimeType };

    let bytes: Buffer;
    try {
      bytes = Buffer.from(block.data, "base64");
    } catch {
      return block;
    }
    const dimensions = getImageDimensions(bytes, block.mimeType);
    const encodedBytes = base64Bytes(block.data);
    const needsFormatConversion = block.mimeType.toLowerCase().split(";")[0].trim() === "image/gif";
    const needsByteResize = encodedBytes > config.images.targetBytes;

    if (!dimensions) {
      if (!needsByteResize && !needsFormatConversion) return block;
      try {
        const resized = await resizeImage(bytes, block.mimeType, {
          maxWidth: 4096,
          maxHeight: 4096,
          maxBytes: config.images.targetBytes,
          jpegQuality: config.images.jpegQuality,
        });
        if (!resized) return block;
        const entry = { data: resized.data, mimeType: resized.mimeType };
        cacheSet(hash, entry);
        return { type: "image", ...entry };
      } catch {
        return block;
      }
    }

    const target = deepSeekRequestImageDimensions(dimensions.width, dimensions.height, {
      maxTokens: config.images.maxTokensPerImage,
      minPixels: config.images.minPixels,
      patchSize: config.images.patchSize,
      downsample: config.images.downsample,
    });
    if (!target.resized && !needsByteResize && !needsFormatConversion) return block;

    try {
      const resized = await resizeImage(bytes, block.mimeType, {
        maxWidth: target.width,
        maxHeight: target.height,
        maxBytes: config.images.targetBytes,
        jpegQuality: config.images.jpegQuality,
      });
      if (!resized) return block;
      if (!resized.wasResized && !needsByteResize && !needsFormatConversion) return block;
      let finalResized = resized;
      if (needsFormatConversion && finalResized.mimeType.toLowerCase().startsWith("image/gif")) {
        // resizeImage short-circuits small GIFs; shrink one pixel to force a re-encode.
        const forced = await resizeImage(bytes, block.mimeType, {
          maxWidth: Math.max(1, target.width - 1),
          maxHeight: Math.max(1, target.height - 1),
          maxBytes: config.images.targetBytes,
          jpegQuality: config.images.jpegQuality,
        });
        if (forced && !forced.mimeType.toLowerCase().startsWith("image/gif")) {
          finalResized = forced;
        }
      }
      const entry = { data: finalResized.data, mimeType: finalResized.mimeType };
      cacheSet(hash, entry);
      return { type: "image", ...entry };
    } catch {
      // Fall back to the original bytes; StrixFold still processes them server-side.
      return block;
    }
  };

  const evictLatestImageMessage = (ctx: any) => {
    const branch = ctx.sessionManager.getBranch?.() ?? [];
    for (let i = branch.length - 1; i >= 0; i--) {
      const entry = branch[i];
      if (entry.type !== "message") continue;
      const message = entry.message;
      const content = message?.content;
      if (!Array.isArray(content)) continue;
      let found = false;
      const messageKey = messageKeyFor(message, i);
      for (let blockIndex = 0; blockIndex < content.length; blockIndex++) {
        const block = content[blockIndex];
        if (!isImageBlock(block)) continue;
        const hash = hashImage(block);
        evictedKeys.add(`${messageKey}#${blockIndex}#${hash}`);
        found = true;
      }
      if (found) return;
    }
  };

  pi.on("session_start", async () => {
    evictedKeys.clear();
    clearPendingImageError();
  });

  pi.on("session_compact", async () => {
    evictedKeys.clear();
  });

  pi.on("session_tree", async () => {
    evictedKeys.clear();
    clearPendingImageError();
  });

  const planEviction = (locations: ImageLocation[]) => {
    const alreadyEvicted: ImageLocation[] = [];
    const candidates: ImageLocation[] = [];
    for (const location of locations) {
      if (evictedKeys.has(location.key)) alreadyEvicted.push(location);
      else candidates.push(location);
    }
    const newlyEvicted: ImageLocation[] = [];
    let remaining = candidates.length;
    let cursor = 0;
    while (remaining > budget && cursor < candidates.length) {
      const dropCount = Math.min(step, remaining - budget + step - 1, candidates.length - cursor);
      for (let i = 0; i < dropCount && cursor < candidates.length; i++, cursor++) {
        newlyEvicted.push(candidates[cursor]);
        remaining--;
      }
    }
    return { alreadyEvicted, newlyEvicted, remaining };
  };

  const transformMessages = async (messages: any[]): Promise<void> => {
    // 1. Keep already-evicted images dropped (cache-aware: prefix stays stable).
    const plan = planEviction(collectImages(messages));
    for (const location of plan.alreadyEvicted) {
      replaceWithPlaceholder(messages, location, budget);
    }

    // 2. If still over budget, evict the oldest images in steps.
    for (const location of plan.newlyEvicted) {
      evictedKeys.add(location.key);
      replaceWithPlaceholder(messages, location, budget);
    }

    // 3. DeepSeek grid preprocessing for the images that remain.
    const locations = collectImages(messages);
    for (const location of locations) {
      const processed = await preprocessImage(location.block, location.hash);
      if (processed.data !== location.block.data || processed.mimeType !== location.block.mimeType) {
        messages[location.messageIndex].content[location.blockIndex] = processed;
      }
    }
  };

  const effectiveImageCount = (messages: any[]): number => {
    return planEviction(collectImages(messages)).remaining;
  };

  pi.on("context", async (event) => {
    const messages = event.messages as any[];
    await transformMessages(messages);
    return { messages };
  });

  pi.on("message_end", async (event, ctx) => {
    if (event.message.role !== "assistant") return;
    const message = event.message as any;
    if (message.stopReason !== "error" || !isImageLimitError(message.errorMessage)) return;
    setPendingImageError();
    evictLatestImageMessage(ctx);
    if (ctx.hasUI) {
      ctx.ui.notify(
        "StrixFold rejected the request for too many images. Compacting context and excluding the error-triggering message.",
        "warning",
      );
    }
    // Do not append the fake overflow hint to the persisted error message; the
    // agent_before_settle fallback handles compaction instead.
  });

  // Fallback when Pi's overflow compaction cannot prepare a cut point (for
  // example a fresh session whose only message is the poisoned image prompt).
  pi.on("agent_before_settle", async (event, ctx) => {
    if (!hasPendingImageError() || wasImageErrorCompactionCompleted()) return;
    const branch = ctx.sessionManager.getBranch?.() ?? [];
    const trigger = findImageErrorTrigger(branch);
    if (!trigger) return;
    const nextEntry = branch[trigger.triggerIndex + 1];
    const firstKeptEntryId = nextEntry?.id ?? trigger.errorAssistantEntryId;
    clearPendingImageError();
    return {
      entries: [
        ...event.entries,
        {
          type: "compaction" as const,
          summary:
            "The previous request was rejected for exceeding the image limit; its message was excluded from context. Continue from the remaining conversation.",
          firstKeptEntryId,
          details: { readFiles: [], modifiedFiles: [], method: "image-error-fallback" },
        },
        // Omit the error assistant message too so the projection ends on the
        // compaction summary and the boundary can continue.
        {
          type: "context_edit" as const,
          targetId: trigger.errorAssistantEntryId,
          replacement: null,
        },
      ],
      continue: true,
    };
  });

  return { transform: transformMessages, effectiveImageCount };
}
