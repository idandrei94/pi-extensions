import * as fs from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const INBOX_ENV = "PI_HARNESS_SUBAGENT_INBOX";
const POLL_MS = 500;

/**
 * Child-side inbox for the parent subagent runner. When the parent writes a
 * wrap-up message to the inbox file, the child injects it as a steering user
 * message so the subagent can finish within its hard timeout.
 */
export function registerSubagentInbox(pi: ExtensionAPI): void {
  const inboxPath = process.env[INBOX_ENV];
  if (!inboxPath) return;

  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;

  const poll = () => {
    if (busy) return;
    busy = true;
    fs.readFile(inboxPath, "utf8", (error, content) => {
      busy = false;
      if (error) return;
      const text = content.trim();
      if (!text) return;
      fs.unlink(inboxPath, () => {});
      try {
        pi.sendUserMessage(text, { deliverAs: "steer" });
      } catch {
        // The session may already be shutting down.
      }
    });
  };

  timer = setInterval(poll, POLL_MS);
  pi.on("session_shutdown", () => {
    if (timer) clearInterval(timer);
  });
}
