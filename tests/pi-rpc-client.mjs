import { spawn } from "node:child_process";
import * as readline from "node:readline";

export class PiRpcClient {
  constructor({ command, args, cwd, env, onUiRequest }) {
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.env = env;
    this.onUiRequest = onUiRequest;
    this.frames = [];
    this.stderrText = "";
    this.responseWaiters = new Map();
    this.frameWaiters = [];
    this.nextId = 0;
    this.proc = null;
    this.rl = null;
  }

  async start(timeoutMs = 60000) {
    this.proc = spawn(this.command, this.args, {
      cwd: this.cwd,
      env: this.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stderr.on("data", (chunk) => {
      this.stderrText += chunk.toString();
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let frame;
      try {
        frame = JSON.parse(trimmed);
      } catch {
        console.error("non-json stdout:", trimmed.slice(0, 300));
        return;
      }
      this.#onFrame(frame);
    });
    // RPC mode has no ready frame; get_state confirms the process is responding.
    const state = await this.send({ id: "startup-state", type: "get_state" }, timeoutMs);
    if (!state.success) throw new Error(`get_state failed: ${JSON.stringify(state)}`);
    return this;
  }

  #onFrame(frame) {
    this.frames.push(frame);
    if (frame.type === "response" && frame.id) {
      const waiter = this.responseWaiters.get(frame.id);
      if (waiter) {
        this.responseWaiters.delete(frame.id);
        waiter(frame);
      }
    }
    if (frame.type === "extension_ui_request") {
      this.#handleUiRequest(frame);
    }
    for (let i = this.frameWaiters.length - 1; i >= 0; i--) {
      const waiter = this.frameWaiters[i];
      if (waiter.predicate(frame)) {
        this.frameWaiters.splice(i, 1);
        waiter.resolve(frame);
      }
    }
  }

  #handleUiRequest(frame) {
    const dialog = ["select", "confirm", "input", "editor"].includes(frame.method);
    if (!dialog) return;
    let response;
    if (this.onUiRequest) {
      response = this.onUiRequest(frame);
    }
    if (response === undefined) response = { cancelled: true };
    this.proc.stdin.write(`${JSON.stringify({ type: "extension_ui_response", id: frame.id, ...response })}\n`);
  }

  waitForFrame(predicate, timeoutMs = 240000, fromIndex = 0) {
    for (let i = fromIndex; i < this.frames.length; i++) {
      if (predicate(this.frames[i])) return Promise.resolve(this.frames[i]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout waiting for frame")), timeoutMs);
      this.frameWaiters.push({
        predicate,
        resolve: (frame) => {
          clearTimeout(timer);
          resolve(frame);
        },
      });
    });
  }

  send(command, timeoutMs = 120000) {
    const id = command.id ?? `req-${++this.nextId}`;
    const payload = { ...command, id };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.responseWaiters.delete(id);
        reject(new Error(`timeout waiting for response ${id}`));
      }, timeoutMs);
      this.responseWaiters.set(id, (frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  async promptAndSettle(message, options = {}) {
    const mark = this.frames.length;
    const id = options.id ?? `prompt-${++this.nextId}`;
    const response = await this.send(
      { id, type: "prompt", message, ...(options.images ? { images: options.images } : {}) },
      options.timeoutMs ?? 120000,
    );
    if (!response.success) throw new Error(`prompt failed: ${JSON.stringify(response)}`);
    if (response.data?.disposition === "handled") {
      return { response, frames: this.frames.slice(mark) };
    }
    await this.waitForFrame((frame) => frame.type === "agent_settled", options.timeoutMs ?? 300000, mark);
    return { response, frames: this.frames.slice(mark) };
  }

  framesSince(index) {
    return this.frames.slice(index);
  }

  async close() {
    if (!this.proc) return;
    try {
      this.proc.stdin.end();
    } catch {}
    await new Promise((resolve) => this.proc.on("exit", resolve));
    this.rl?.close();
  }
}

export function assistantTexts(frames) {
  const out = [];
  for (const frame of frames) {
    if (frame.type === "message_end" && frame.message?.role === "assistant") {
      const content = frame.message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === "text" && typeof block.text === "string") out.push(block.text);
        }
      } else if (typeof content === "string") {
        out.push(content);
      }
    }
  }
  return out;
}

export function assistantUsages(frames) {
  const out = [];
  for (const frame of frames) {
    if (frame.type === "message_end" && frame.message?.role === "assistant" && frame.message.usage) {
      out.push(frame.message.usage);
    }
  }
  return out;
}

export function toolEvents(frames, toolName) {
  return frames.filter((frame) => {
    if (!frame.type?.startsWith("tool_execution_")) return false;
    if (toolName && frame.toolName !== toolName) return false;
    return true;
  });
}

export function uiRequests(frames) {
  return frames.filter((frame) => frame.type === "extension_ui_request");
}
