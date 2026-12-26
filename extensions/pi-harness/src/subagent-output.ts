/** Pure helpers for extracting and substituting subagent output. */

export interface OutputMessage {
  role?: string;
  content?: any;
}

/** Concatenate every text part of the last assistant message. */
export function getFinalOutput(messages: OutputMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role === "assistant" && Array.isArray(msg.content)) {
      const texts = msg.content
        .filter((part: any) => part?.type === "text" && typeof part.text === "string")
        .map((part: any) => part.text)
        .filter(Boolean);
      if (texts.length > 0) return texts.join("\n");
    }
  }
  return "";
}

/** Replace `{previous}` without letting `$` patterns in the output expand. */
export function substitutePrevious(task: string, previousOutput: string): string {
  return task.replace(/\{previous\}/g, () => previousOutput);
}
