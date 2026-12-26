/**
 * Pure cut-point planning for image-limit overflow compaction.
 *
 * Pi keeps entries from `firstKeptEntryId` onward and summarizes entries before
 * it. When the image-limit trigger sits inside the kept range, the cut must move
 * past the error entry, and the messages between the old cut and the new cut
 * must be added to the summary instead of silently dropped.
 */

export interface ImageErrorCutTrigger {
  triggerIndex: number;
  errorAssistantEntryId?: string;
  triggerMessage: any;
}

export interface ImageErrorCutPlan {
  firstKeptEntryId: string;
  droppedMessages: any[];
}

export function planImageErrorCut(
  branchEntries: any[],
  originalFirstKeptEntryId: string,
  trigger: ImageErrorCutTrigger,
): ImageErrorCutPlan {
  const cutIndex = branchEntries.findIndex((entry) => entry?.id === originalFirstKeptEntryId);
  const effectiveCut = cutIndex >= 0 ? cutIndex : branchEntries.length;
  const errorIndex = trigger.errorAssistantEntryId
    ? branchEntries.findIndex((entry) => entry?.id === trigger.errorAssistantEntryId)
    : -1;

  if (trigger.triggerIndex >= effectiveCut) {
    const newCutIndex = errorIndex >= 0 ? errorIndex + 1 : trigger.triggerIndex + 1;
    const droppedMessages: any[] = [];
    for (let i = effectiveCut; i < newCutIndex; i++) {
      const entry = branchEntries[i];
      if (
        entry?.type === "message" &&
        entry.message &&
        entry.message !== trigger.triggerMessage &&
        entry.id !== trigger.errorAssistantEntryId
      ) {
        droppedMessages.push(entry.message);
      }
    }
    return {
      firstKeptEntryId: branchEntries[newCutIndex]?.id ?? originalFirstKeptEntryId,
      droppedMessages,
    };
  }

  return { firstKeptEntryId: originalFirstKeptEntryId, droppedMessages: [] };
}

/**
 * Boundary for the image-error fallback compaction: the entry after the error
 * assistant entry (which is deleted), or the error assistant entry itself when
 * the error is the last entry. The error entry is deleted by a `context_edit`
 * that follows the compaction, so the kept range ends up empty and the
 * error-triggering message is excluded from context.
 */
export function firstKeptAfterError(
  branchEntries: any[],
  trigger: { triggerIndex: number; triggerEntryId?: string; errorAssistantEntryId?: string },
): string | undefined {
  const errorIndex = trigger.errorAssistantEntryId
    ? branchEntries.findIndex((entry) => entry?.id === trigger.errorAssistantEntryId)
    : -1;
  const afterError = errorIndex >= 0 ? branchEntries[errorIndex + 1] : undefined;
  return afterError?.id ?? trigger.errorAssistantEntryId ?? trigger.triggerEntryId;
}
