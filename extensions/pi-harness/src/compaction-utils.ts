/** Pure helpers for compaction message matching and goal objective extraction. */

function messageContentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content as any[]) {
    if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block?.type === "image") parts.push("[image]");
  }
  return parts.join("\n");
}

/** Compare messages by role, timestamp (when both present), and full content. */
export function sameMessage(a: any, b: any): boolean {
  if (!a || !b) return false;
  if (a.role !== b.role) return false;
  if (a.timestamp !== undefined && b.timestamp !== undefined && a.timestamp !== b.timestamp) return false;
  return messageContentText(a.content) === messageContentText(b.content);
}

/** Latest goal objective from goal-state entries; cleared by complete/dropped/clear. */
export function extractGoalObjective(branchEntries: any[]): string | undefined {
  let objective: string | undefined;
  for (const entry of branchEntries) {
    if (entry.type !== "custom" || entry.customType !== "goal-state") continue;
    const data = entry.data as any;
    const hasGoalKey = data && typeof data === "object" && "goal" in data;
    const goal = hasGoalKey ? data.goal : data;
    if (!goal) {
      objective = undefined;
      continue;
    }
    if (goal.objective && goal.status !== "complete" && goal.status !== "dropped") {
      objective = goal.objective;
    } else if (goal.status === "complete" || goal.status === "dropped") {
      objective = undefined;
    }
  }
  return objective;
}
