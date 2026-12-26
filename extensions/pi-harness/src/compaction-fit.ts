/**
 * Drop parts from the middle of a serialized conversation so the original
 * request (first part) and the most recent messages survive.
 */
export function dropMiddleParts(
  parts: string[],
  inputBudget: number,
  estimateTokens: (text: string) => number,
): { parts: string[]; omitted: number } {
  let total = parts.reduce((sum, part) => sum + estimateTokens(part), 0);
  let omitted = 0;
  while (total > inputBudget && parts.length > 1) {
    const index = parts.length > 2 ? 1 : parts.length - 1;
    const [removed] = parts.splice(index, 1);
    total -= estimateTokens(removed ?? "");
    omitted++;
  }
  return { parts, omitted };
}
