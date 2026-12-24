/**
 * StrixFold rejects a request whose history carries more images than
 * --vision-max-images. The server message is:
 *
 *   image input: the request carries N images (its earlier turns' included),
 *   more than the M image this server takes in one request (--vision-max-images)
 *
 * Any later request that still includes that message is rejected again, so the
 * error-triggering message must be excluded from the compacted context.
 */

const IMAGE_LIMIT_PATTERNS = [
  /image input:.*images?.*more than/i,
  /--vision-max-images/i,
  /too many images/i,
  /image(?:s)?\s+(?:count|limit).*exceed/i,
  /maximum (?:number of )?images/i,
];

export function isImageLimitError(message: string | undefined): boolean {
  if (!message) return false;
  return IMAGE_LIMIT_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Pi only runs overflow recovery for error messages matching its overflow
 * patterns. Append a harmless overflow phrase so Pi compacts and retries; our
 * compaction hook then removes the poisoned message.
 */
export function withOverflowHint(message: string): string {
  if (/exceeds the context window/i.test(message)) return message;
  return `${message} (image limit exceeded; exceeds the context window)`;
}

export function stripOverflowHint(message: string): string {
  return message.replace(/ \(image limit exceeded; exceeds the context window\)$/, "");
}

export interface ImageErrorTrigger {
  errorAssistantEntryId: string;
  triggerEntryId: string;
  triggerMessage: any;
  triggerIndex: number;
}

function messageHasImages(message: any): boolean {
  const content = message?.content;
  if (!Array.isArray(content)) return false;
  return content.some((block: any) => block?.type === "image");
}

/**
 * Find the last image-limit error assistant entry and the message that
 * triggered it (the nearest earlier message carrying images, or the nearest
 * earlier user message).
 */
export function findImageErrorTrigger(branchEntries: any[]): ImageErrorTrigger | undefined {
  let errorIndex = -1;
  for (let i = branchEntries.length - 1; i >= 0; i--) {
    const entry = branchEntries[i];
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message?.role === "assistant" && message.stopReason === "error" && isImageLimitError(message.errorMessage)) {
      errorIndex = i;
      break;
    }
  }
  if (errorIndex < 0) return undefined;
  for (let i = errorIndex - 1; i >= 0; i--) {
    const entry = branchEntries[i];
    if (entry.type !== "message") continue;
    if (messageHasImages(entry.message)) {
      return {
        errorAssistantEntryId: branchEntries[errorIndex].id,
        triggerEntryId: entry.id,
        triggerMessage: entry.message,
        triggerIndex: i,
      };
    }
  }
  for (let i = errorIndex - 1; i >= 0; i--) {
    const entry = branchEntries[i];
    if (entry.type === "message" && entry.message?.role === "user") {
      return {
        errorAssistantEntryId: branchEntries[errorIndex].id,
        triggerEntryId: entry.id,
        triggerMessage: entry.message,
        triggerIndex: i,
      };
    }
  }
  return undefined;
}
