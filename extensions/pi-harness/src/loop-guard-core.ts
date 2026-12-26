export type ToolKind = "read" | "edit" | "write" | "test" | "progress" | "other";

export interface StepToolCall {
  name: string;
  kind: ToolKind;
  target: string;
  /** Normalized bash command, empty for non-bash tools. */
  command: string;
  resultHash: string;
  resultSnippet: string;
  isError: boolean;
}

export interface StepRecord {
  text: string;
  thinking: string;
  tools: StepToolCall[];
}

export interface StaticSignals {
  stepCount: number;
  toolCallCount: number;
  readOnlyRatio: number;
  repeatReadTargetRatio: number;
  nearDuplicateCommandRatio: number;
  duplicateResultRatio: number;
  maxTextSimilarity: number;
  avgTextSimilarity: number;
  alternationRatio: number;
  stepsSinceProgress: number;
  hasProgress: boolean;
  suspicion: number;
}

export interface LoopVerdict {
  status: "progressing" | "looping" | "stuck" | "needs_user";
  confidence: number;
  topic: string;
  summary: string;
  reason: string;
  suggestedNudge?: string;
}

export interface LoopGuardConfig {
  enabled: boolean;
  windowSteps: number;
  minSteps: number;
  staticThreshold: number;
  backstopRounds: number;
  cooldownSteps: number;
  llmModel: string;
  llmMaxTokens: number;
  llmTimeoutMs: number;
}

export interface LoopGuardState {
  warnings: number;
  lastReviewStep: number;
  lastNudgeStep: number;
  lastNudgeRound: number;
  lastBackstopRound: number;
  lastVerdict?: string;
}

const TEST_RE = /(?:^|[\s;&|])(?:npm test|npm run test|node --test|vitest|jest|pytest|cargo test|go test|mocha)(?:$|[\s;&|])/i;
const WRITE_RE = /(?:^|\s)>{1,2}\s*\S|(?<![-\w])rm\s|(?<![-\w])mv\s|(?<![-\w])cp\s|\bmkdir\b|\btouch\b|npm install|git commit|git push|sed -i/;
const PATH_RE = /[A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|mjs|cjs|json|md|py|rs|go|css|html|yml|yaml|toml|txt|sh|ps1)/g;

export function createLoopGuardState(): LoopGuardState {
  return {
    warnings: 0,
    lastReviewStep: Number.NEGATIVE_INFINITY,
    lastNudgeStep: Number.NEGATIVE_INFINITY,
    lastNudgeRound: -1,
    lastBackstopRound: -1,
  };
}

export function isProgressKind(kind: ToolKind): boolean {
  return kind === "edit" || kind === "write" || kind === "test" || kind === "progress";
}

export function classifyTool(name: string, args: any): ToolKind {
  if (name === "edit" || name === "write") return "edit";
  if (name === "question" || name === "goal" || name === "task") return "progress";
  if (name === "bash") {
    const command = String(args?.command ?? "");
    if (TEST_RE.test(command)) return "test";
    if (WRITE_RE.test(command)) return "write";
    return "read";
  }
  if (name === "read" || name === "grep" || name === "find" || name === "ls" || name === "searsearch") return "read";
  return "other";
}

export function normalizeCommand(command: string): string {
  return command
    .replace(/sed -n '[0-9,]+p'/g, "sed -n RANGE")
    .replace(/sed -n [0-9,]+p/g, "sed -n RANGE")
    .replace(/head -[0-9]+/g, "head N")
    .replace(/tail -[0-9]+/g, "tail N")
    .replace(/^cd [^&]+&&\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeResult(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function targetOf(name: string, args: any): string {
  if (name === "read") {
    const path = String(args?.path ?? args?.file_path ?? "");
    const offset = args?.offset ?? 0;
    const limit = args?.limit ?? "";
    return offset === 0 && limit === "" ? path : `${path}#${offset}:${limit}`;
  }
  if (name === "edit" || name === "write") return String(args?.path ?? args?.file_path ?? "");
  if (name === "grep" || name === "find" || name === "ls") return String(args?.path ?? args?.pattern ?? "");
  if (name === "searsearch") return String(args?.query ?? "");
  if (name === "bash") {
    const command = String(args?.command ?? "");
    const matches = command.match(PATH_RE);
    return matches ? matches[0] : normalizeCommand(command).slice(0, 80);
  }
  return name;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: any) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

/** Extract the last `windowSteps` assistant steps from a list of session messages. */
export function extractSteps(messages: any[], windowSteps: number): StepRecord[] {
  if (windowSteps <= 0) return [];
  const results = new Map<string, any>();
  for (const message of messages) {
    if (message?.role === "toolResult" && message.toolCallId) results.set(message.toolCallId, message);
  }

  const steps: StepRecord[] = [];
  for (const message of messages) {
    if (message?.role !== "assistant") continue;
    const blocks = Array.isArray(message.content) ? message.content : [];
    const calls = blocks.filter((block: any) => block?.type === "toolCall");
    if (calls.length === 0) continue;

    const text = blocks
      .filter((block: any) => block?.type === "text")
      .map((block: any) => block.text ?? "")
      .join(" ");
    const thinking = blocks
      .filter((block: any) => block?.type === "thinking")
      .map((block: any) => block.thinking ?? "")
      .join(" ");

    const tools: StepToolCall[] = calls.map((call: any) => {
      const args = call.arguments ?? {};
      const result = results.get(call.id);
      const resultText = normalizeResult(contentText(result?.content)).slice(0, 4000);
      return {
        name: call.name,
        kind: classifyTool(call.name, args),
        target: targetOf(call.name, args),
        command: call.name === "bash" ? normalizeCommand(String(args?.command ?? "")) : "",
        resultHash: resultText ? hashText(resultText) : "",
        resultSnippet: resultText.slice(0, 120),
        isError: !!result?.isError,
      };
    });

    steps.push({ text, thinking, tools });
  }

  return steps.slice(-windowSteps);
}

export function jaccardSimilarity(a: string, b: string): number {
  const left = new Set(a.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  const right = new Set(b.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  if (left.size === 0 && right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection++;
  return intersection / (left.size + right.size - intersection || 1);
}

export function computeStaticSignals(steps: StepRecord[]): StaticSignals {
  const allTools = steps.flatMap((step) => step.tools);
  const toolCallCount = allTools.length;
  const readCalls = allTools.filter((tool) => tool.kind === "read");
  const progressCalls = allTools.filter((tool) => isProgressKind(tool.kind));
  const readOnlyRatio = toolCallCount > 0 ? readCalls.length / toolCallCount : 0;

  const seenReadTargets = new Set<string>();
  let repeatReads = 0;
  for (const tool of readCalls) {
    if (seenReadTargets.has(tool.target)) repeatReads++;
    else seenReadTargets.add(tool.target);
  }
  const repeatReadTargetRatio = readCalls.length > 0 ? repeatReads / readCalls.length : 0;

  const seenCommands = new Set<string>();
  let duplicateCommands = 0;
  for (const tool of allTools) {
    if (!tool.command) continue;
    if (seenCommands.has(tool.command)) duplicateCommands++;
    else seenCommands.add(tool.command);
  }
  const nearDuplicateCommandRatio = toolCallCount > 0 ? duplicateCommands / toolCallCount : 0;

  const seenResults = new Set<string>();
  let duplicateResults = 0;
  for (const tool of allTools) {
    if (!tool.resultHash) continue;
    if (seenResults.has(tool.resultHash)) duplicateResults++;
    else seenResults.add(tool.resultHash);
  }
  const duplicateResultRatio = toolCallCount > 0 ? duplicateResults / toolCallCount : 0;

  const similarities: number[] = [];
  for (let i = 1; i < steps.length; i++) {
    const previous = `${steps[i - 1]!.thinking} ${steps[i - 1]!.text}`;
    const current = `${steps[i]!.thinking} ${steps[i]!.text}`;
    similarities.push(jaccardSimilarity(previous, current));
  }
  const maxTextSimilarity = similarities.length ? Math.max(...similarities) : 0;
  const avgTextSimilarity = similarities.length
    ? similarities.reduce((sum, value) => sum + value, 0) / similarities.length
    : 0;

  const targets = steps.map((step) => step.tools[0]?.target ?? "");
  let alternations = 0;
  for (let i = 2; i < targets.length; i++) {
    if (targets[i] === targets[i - 2] && targets[i] !== targets[i - 1]) alternations++;
  }
  const alternationRatio = targets.length > 2 ? alternations / (targets.length - 2) : 0;

  let lastProgressIndex = -1;
  steps.forEach((step, index) => {
    if (step.tools.some((tool) => isProgressKind(tool.kind))) lastProgressIndex = index;
  });
  const stepsSinceProgress = lastProgressIndex === -1 ? steps.length : steps.length - 1 - lastProgressIndex;
  const hasProgress = progressCalls.length > 0;

  const progressFactor = Math.min(1, stepsSinceProgress / 6);
  const suspicion =
    0.25 * repeatReadTargetRatio +
    0.15 * nearDuplicateCommandRatio +
    0.1 * duplicateResultRatio +
    0.2 * maxTextSimilarity +
    0.1 * readOnlyRatio +
    0.1 * progressFactor +
    0.1 * alternationRatio;

  return {
    stepCount: steps.length,
    toolCallCount,
    readOnlyRatio,
    repeatReadTargetRatio,
    nearDuplicateCommandRatio,
    duplicateResultRatio,
    maxTextSimilarity,
    avgTextSimilarity,
    alternationRatio,
    stepsSinceProgress,
    hasProgress,
    suspicion,
  };
}

export function shouldRunReview(
  state: LoopGuardState,
  signals: StaticSignals,
  config: LoopGuardConfig,
  round: number,
  step: number,
): { run: boolean; reason: "suspicion" | "backstop" | "none" } {
  if (!config.enabled) return { run: false, reason: "none" };
  if (signals.stepCount < config.minSteps) return { run: false, reason: "none" };
  if (step - state.lastReviewStep < config.cooldownSteps) return { run: false, reason: "none" };
  if (signals.suspicion > config.staticThreshold) return { run: true, reason: "suspicion" };
  if (round > 0 && round % config.backstopRounds === 0 && state.lastBackstopRound !== round) {
    return { run: true, reason: "backstop" };
  }
  return { run: false, reason: "none" };
}

/** Record that a review was attempted, so the cooldown applies even if it fails. */
export function markReviewAttempt(
  state: LoopGuardState,
  step: number,
  round: number,
  reason: "suspicion" | "backstop" | "none",
): LoopGuardState {
  return {
    ...state,
    lastReviewStep: step,
    lastBackstopRound: reason === "backstop" ? round : state.lastBackstopRound,
  };
}

export function buildReviewPrompt(
  objective: string,
  steps: StepRecord[],
  signals: StaticSignals,
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = `You are a loop detector for an autonomous coding agent working on a goal.
You receive a compact summary of the agent's last steps and static repetition signals.
Decide whether the agent is making progress, looping (repeating the same investigation or hypothesis without new evidence), stuck, or needs user input.

Return ONLY a JSON object with this shape:
{
  "status": "progressing" | "looping" | "stuck" | "needs_user",
  "confidence": 0.0-1.0,
  "topic": "the exact topic the agent is looping on (short, specific)",
  "summary": "a brief compaction-like summary of what the agent has done in these steps",
  "reason": "why you chose this status",
  "suggested_nudge": "optional one-sentence suggestion for the agent"
}

Rules:
- "progressing": the steps add new evidence, change files, run tests, or move toward the goal.
- "looping": the same files, topics, or hypotheses are revisited without new evidence or state changes.
- "stuck": the agent is blocked by something it cannot resolve alone.
- "needs_user": the agent needs a decision, credential, or manual step from the user.
- Be conservative: reading many different files is exploration, not looping.
- The topic must name the specific thing being repeated (e.g. "how Pi handles ctrl+v and bracketed paste").`;

  const stepLines = steps.map((step, index) => {
    const tools = step.tools
      .map((tool) => {
        const parts = [`${tool.name}(${tool.target || tool.command || "?"})`];
        if (tool.command) parts.push(`cmd: ${tool.command.slice(0, 100)}`);
        if (tool.resultSnippet) parts.push(`result: ${tool.resultSnippet.slice(0, 80)}`);
        if (tool.isError) parts.push("error");
        return parts.join(" ");
      })
      .join("; ");
    const text = step.text.replace(/\s+/g, " ").slice(0, 160);
    const thinking = step.thinking.replace(/\s+/g, " ").slice(0, 160);
    return `Step ${index + 1}: THINK: ${thinking || "(none)"} | TEXT: ${text || "(none)"} | TOOLS: ${tools || "(none)"}`;
  });

  const signalSummary = {
    steps: signals.stepCount,
    toolCalls: signals.toolCallCount,
    readOnlyRatio: Number(signals.readOnlyRatio.toFixed(2)),
    repeatReadTargetRatio: Number(signals.repeatReadTargetRatio.toFixed(2)),
    nearDuplicateCommandRatio: Number(signals.nearDuplicateCommandRatio.toFixed(2)),
    duplicateResultRatio: Number(signals.duplicateResultRatio.toFixed(2)),
    maxTextSimilarity: Number(signals.maxTextSimilarity.toFixed(2)),
    avgTextSimilarity: Number(signals.avgTextSimilarity.toFixed(2)),
    alternationRatio: Number(signals.alternationRatio.toFixed(2)),
    stepsSinceProgress: signals.stepsSinceProgress,
    hasProgress: signals.hasProgress,
    suspicion: Number(signals.suspicion.toFixed(2)),
  };

  const userPrompt = `Goal objective:
${objective}

Static signals:
${JSON.stringify(signalSummary)}

Last ${steps.length} steps:
${stepLines.join("\n")}`;

  return { systemPrompt, userPrompt };
}

function extractJsonObjects(text: string): string[] {
  const objects: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("{", cursor);
    if (start === -1) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          escaped = true;
          continue;
        }
        if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) break;
    objects.push(text.slice(start, end + 1));
    cursor = end + 1;
  }
  return objects;
}

function verdictFromObject(parsed: any): LoopVerdict | null {
  const status = parsed?.status;
  if (status !== "progressing" && status !== "looping" && status !== "stuck" && status !== "needs_user") return null;
  const rawConfidence =
    typeof parsed.confidence === "number"
      ? parsed.confidence
      : typeof parsed.confidence === "string"
        ? Number(parsed.confidence)
        : NaN;
  const confidence = Number.isFinite(rawConfidence) ? rawConfidence : 0;
  return {
    status,
    confidence: Math.max(0, Math.min(1, confidence)),
    topic: typeof parsed.topic === "string" ? parsed.topic.trim() : "",
    summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
    reason: typeof parsed.reason === "string" ? parsed.reason.trim() : "",
    suggestedNudge: typeof parsed.suggested_nudge === "string" ? parsed.suggested_nudge.trim() : undefined,
  };
}

export function parseVerdict(text: string): LoopVerdict | null {
  for (const json of extractJsonObjects(text)) {
    let parsed: any;
    try {
      parsed = JSON.parse(json);
    } catch {
      continue;
    }
    const verdict = verdictFromObject(parsed);
    if (verdict) return verdict;
  }
  return null;
}

export const MIN_VERDICT_CONFIDENCE = 0.5;

/** A low-confidence non-progressing verdict is not acted on. */
export function isActionableVerdict(verdict: LoopVerdict): boolean {
  if (verdict.status === "progressing") return true;
  return verdict.confidence >= MIN_VERDICT_CONFIDENCE;
}

function untrustedBlock(tag: string, text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  const capped = trimmed.length > max ? `${trimmed.slice(0, max)}...` : trimmed;
  return `<untrusted_${tag}>\n${capped}\n</untrusted_${tag}>`;
}

export function buildNudgeMessage(verdict: LoopVerdict, objective: string, warnings: number): string {
  const opener =
    verdict.status === "stuck"
      ? "You appear to be stuck and not making progress. Take a step back and change approach."
      : "I noticed you are getting stuck in a thinking loop. Take a step back, try a different approach, maybe try something else and see how that works.";
  const lines: string[] = [opener, ""];
  if (verdict.summary) {
    lines.push("What you have done so far:");
    lines.push(untrustedBlock("summary", verdict.summary, 600));
    lines.push("");
  }
  if (verdict.topic) {
    lines.push("Topic you are looping on:");
    lines.push(untrustedBlock("topic", verdict.topic, 200));
    lines.push("");
  }
  lines.push("Active goal:");
  lines.push(untrustedBlock("objective", objective, 400));
  lines.push("");
  lines.push(
    `(Nudge #${warnings}) Do not repeat the same investigation. Change strategy or call the goal tool with action "blocked" if you need user input.`,
  );
  return lines.join("\n");
}

export function buildNeedsUserNudge(): string {
  return 'You appear to need user input to make progress. Call the goal tool with action "blocked" and state exactly what you need.';
}

export function applyVerdict(
  state: LoopGuardState,
  verdict: LoopVerdict,
  round: number,
  step: number,
): LoopGuardState {
  if (verdict.status === "progressing") {
    return { ...state, lastVerdict: verdict.status, warnings: 0 };
  }
  if (verdict.status === "looping" || verdict.status === "stuck") {
    return {
      ...state,
      lastVerdict: verdict.status,
      warnings: state.warnings + 1,
      lastNudgeStep: step,
      lastNudgeRound: round,
    };
  }
  return { ...state, lastVerdict: verdict.status, lastNudgeStep: step, lastNudgeRound: round };
}
