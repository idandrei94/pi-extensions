import { createHash } from "node:crypto";

/** Stable hash of an image block's mime type and data. */
export function hashImage(block: { mimeType: string; data: string }): string {
  return createHash("sha256").update(block.mimeType).update(":").update(block.data).digest("hex");
}

function contentHash(content: unknown): string {
  return createHash("sha256").update(JSON.stringify(content ?? "")).digest("hex").slice(0, 16);
}

/**
 * Stable message key. Never falls back to the array index: the branch array and
 * the messages array have different indices, so an index fallback makes eviction
 * keys miss. Content hash is used when there is no timestamp or toolCallId.
 */
export function messageKeyFor(message: any, _index: number): string {
  const ts = message?.timestamp;
  if (message?.role === "user") {
    return ts !== undefined ? `user:${ts}` : `user:h${contentHash(message.content)}`;
  }
  if (message?.role === "toolResult") {
    return message.toolCallId !== undefined
      ? `toolResult:${message.toolCallId}`
      : `toolResult:h${contentHash(message.content)}`;
  }
  if (message?.role === "custom") {
    const type = message.customType ?? "custom";
    return ts !== undefined ? `custom:${type}:${ts}` : `custom:${type}:h${contentHash(message.content)}`;
  }
  const role = message?.role ?? "message";
  return ts !== undefined ? `${role}:${ts}` : `${role}:h${contentHash(message.content)}`;
}
