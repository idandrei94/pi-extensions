import * as fs from "node:fs";
import * as path from "node:path";
import {
  CustomEditor,
  getAgentDir,
  getSettingsListTheme,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  Input,
  Key,
  matchesKey,
  SettingsList,
  Spacer,
  Text,
  type SettingItem,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import { DEFAULT_CONFIG, type HarnessConfig } from "./config.ts";
import { sanitizeLine } from "./terminal-text.ts";
import { getPath, maskApiKey, setPath } from "./settings-core.ts";
import { addPendingImage, pendingImageIds, pendingPreviewLines, readClipboardImage, syncPendingImages, tokenFor } from "./image-paste.ts";
import { expandMarkerAt } from "./paste-expand.ts";
import { addHistoryEntry, extractHistoryFromSession, isInternalNudge, loadHistory, saveHistory, setHistoryAgentDir } from "./prompt-history.ts";
import { wrapSubmit } from "./submit-intercept.ts";

type SettingKind = "string" | "number" | "boolean" | "enum" | "list";

interface SettingDef {
  id: string;
  category: string;
  label: string;
  description: string;
  kind: SettingKind;
  values?: string[];
  min?: number;
  max?: number;
  integer?: boolean;
  defaultValue: unknown;
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

const SETTING_DEFS: SettingDef[] = [
  // Provider
  {
    id: "harness.provider.baseUrl",
    category: "Provider",
    label: "Base URL",
    description: "StrixFold OpenAI-compatible endpoint",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.provider.baseUrl,
  },
  {
    id: "harness.provider.wireModelId",
    category: "Provider",
    label: "Wire model id",
    description: "Model id sent to StrixFold",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.provider.wireModelId,
  },
  {
    id: "harness.provider.apiKey",
    category: "Provider",
    label: "API key",
    description: "Literal, $ENV, or !command; unset sends sentinel N/A",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.provider.apiKey,
  },
  {
    id: "harness.provider.mainModelId",
    category: "Provider",
    label: "Main model id",
    description: "Local catalog id for the main model",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.provider.mainModelId,
  },
  {
    id: "harness.provider.subagentModelId",
    category: "Provider",
    label: "Subagent model id",
    description: "Local catalog id for the 400k subagent model",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.provider.subagentModelId,
  },
  {
    id: "harness.provider.mainContextWindow",
    category: "Provider",
    label: "Main context window",
    description: "Context window tokens for the main model",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.provider.mainContextWindow,
  },
  {
    id: "harness.provider.mainMaxTokens",
    category: "Provider",
    label: "Main max output",
    description: "Max output tokens for the main model",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.provider.mainMaxTokens,
  },
  {
    id: "harness.provider.subagentContextWindow",
    category: "Provider",
    label: "Subagent context window",
    description: "Context window tokens for subagents",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.provider.subagentContextWindow,
  },
  {
    id: "harness.provider.subagentMaxTokens",
    category: "Provider",
    label: "Subagent max output",
    description: "Max output tokens for subagents",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.provider.subagentMaxTokens,
  },
  {
    id: "harness.provider.sampling.temperature",
    category: "Provider",
    label: "Temperature",
    description: "Sampling temperature for tool turns",
    kind: "number",
    min: 0,
    max: 2,
    defaultValue: DEFAULT_CONFIG.provider.sampling.temperature,
  },
  {
    id: "harness.provider.sampling.top_k",
    category: "Provider",
    label: "Top-k",
    description: "Top-k sampling for tool turns",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.provider.sampling.top_k,
  },

  // Subagents
  {
    id: "harness.subagents.maxConcurrency",
    category: "Subagents",
    label: "Max concurrency",
    description: "Maximum subagents running at once; extras queue",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.subagents.maxConcurrency,
  },
  {
    id: "harness.subagents.maxParallelTasks",
    category: "Subagents",
    label: "Max parallel tasks",
    description: "Maximum tasks accepted in one parallel task call",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.subagents.maxParallelTasks,
  },
  {
    id: "harness.subagents.healthCheckIntervalMs",
    category: "Subagents",
    label: "Health check interval ms",
    description: "Wake the session to check a running subagent this often",
    kind: "number",
    integer: true,
    min: 1000,
    defaultValue: DEFAULT_CONFIG.subagents.healthCheckIntervalMs,
  },
  {
    id: "harness.subagents.hardTimeoutMs",
    category: "Subagents",
    label: "Hard timeout ms",
    description: "Kill a subagent that runs longer than this",
    kind: "number",
    integer: true,
    min: 1000,
    defaultValue: DEFAULT_CONFIG.subagents.hardTimeoutMs,
  },
  {
    id: "harness.subagents.allowProjectAgents",
    category: "Subagents",
    label: "Allow project agents",
    description: "Allow .pi/agents when the project is explicitly trusted",
    kind: "boolean",
    defaultValue: DEFAULT_CONFIG.subagents.allowProjectAgents,
  },
  {
    id: "harness.subagents.defaultModel",
    category: "Subagents",
    label: "Default model",
    description: "Fallback model for agents without a model field",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.subagents.defaultModel,
  },
  {
    id: "harness.subagents.defaultThinking",
    category: "Subagents",
    label: "Default thinking",
    description: "Fallback thinking level for agents without a thinking field",
    kind: "enum",
    values: THINKING_LEVELS,
    defaultValue: DEFAULT_CONFIG.subagents.defaultThinking,
  },

  // Jobs
  {
    id: "harness.jobs.maxConcurrency",
    category: "Jobs",
    label: "Max concurrent jobs",
    description: "Maximum background jobs running at once; extras queue",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.jobs.maxConcurrency,
  },
  {
    id: "harness.jobs.healthCheckIntervalMs",
    category: "Jobs",
    label: "Health check interval ms",
    description: "Wake the session to check a running job this often",
    kind: "number",
    integer: true,
    min: 1000,
    defaultValue: DEFAULT_CONFIG.jobs.healthCheckIntervalMs,
  },
  {
    id: "harness.jobs.hardTimeoutMs",
    category: "Jobs",
    label: "Hard timeout ms",
    description: "Kill a job that runs longer than this",
    kind: "number",
    integer: true,
    min: 1000,
    defaultValue: DEFAULT_CONFIG.jobs.hardTimeoutMs,
  },
  {
    id: "harness.jobs.maxOutputBytes",
    category: "Jobs",
    label: "Max output bytes",
    description: "Cap on captured stdout/stderr per job",
    kind: "number",
    integer: true,
    min: 1024,
    defaultValue: DEFAULT_CONFIG.jobs.maxOutputBytes,
  },

  // Images
  {
    id: "harness.images.budget",
    category: "Images",
    label: "Image budget",
    description: "Maximum images kept in one provider request",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.budget,
  },
  {
    id: "harness.images.evictionStepPercent",
    category: "Images",
    label: "Eviction step %",
    description: "Percent of budget dropped per eviction step",
    kind: "number",
    integer: true,
    min: 1,
    max: 100,
    defaultValue: DEFAULT_CONFIG.images.evictionStepPercent,
  },
  {
    id: "harness.images.maxImagesPerPrompt",
    category: "Images",
    label: "Max images per prompt",
    description: "Instruction shown to the model about loading images at once",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.maxImagesPerPrompt,
  },
  {
    id: "harness.images.targetBytes",
    category: "Images",
    label: "Target bytes",
    description: "Maximum encoded image payload bytes",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.targetBytes,
  },
  {
    id: "harness.images.jpegQuality",
    category: "Images",
    label: "JPEG quality",
    description: "JPEG quality for resized images",
    kind: "number",
    integer: true,
    min: 1,
    max: 100,
    defaultValue: DEFAULT_CONFIG.images.jpegQuality,
  },
  {
    id: "harness.images.resizeCacheSize",
    category: "Images",
    label: "Resize cache size",
    description: "LRU entries for resized image bytes",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.resizeCacheSize,
  },
  {
    id: "harness.images.maxTokensPerImage",
    category: "Images",
    label: "Max tokens per image",
    description: "DeepSeek grid token cap per image",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.maxTokensPerImage,
  },
  {
    id: "harness.images.minPixels",
    category: "Images",
    label: "Min pixels",
    description: "DeepSeek grid pixel floor (544x544 default)",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.minPixels,
  },
  {
    id: "harness.images.patchSize",
    category: "Images",
    label: "Patch size",
    description: "DeepSeek image patch edge in pixels",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.patchSize,
  },
  {
    id: "harness.images.downsample",
    category: "Images",
    label: "Downsample",
    description: "Per-axis patch-to-token downsample ratio",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.images.downsample,
  },

  // Goal
  {
    id: "harness.goal.maxStalls",
    category: "Goal",
    label: "Max stalls",
    description: "Consecutive rounds without tool activity before pausing",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.goal.maxStalls,
  },
  {
    id: "harness.goal.maxObjective",
    category: "Goal",
    label: "Max objective chars",
    description: "Maximum goal objective length",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.goal.maxObjective,
  },
  {
    id: "harness.goal.continuationDelayMs",
    category: "Goal",
    label: "Continuation delay ms",
    description: "Delay before sending a goal continuation",
    kind: "number",
    integer: true,
    min: 0,
    defaultValue: DEFAULT_CONFIG.goal.continuationDelayMs,
  },

  // Loop guard
  {
    id: "harness.loopGuard.enabled",
    category: "Loop guard",
    label: "Enabled",
    description: "Detect and nudge thinking loops during active goals",
    kind: "boolean",
    defaultValue: DEFAULT_CONFIG.loopGuard.enabled,
  },
  {
    id: "harness.loopGuard.windowSteps",
    category: "Loop guard",
    label: "Window steps",
    description: "Number of recent assistant steps to analyze",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.windowSteps,
  },
  {
    id: "harness.loopGuard.minSteps",
    category: "Loop guard",
    label: "Min steps",
    description: "Minimum steps before a review can run",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.minSteps,
  },
  {
    id: "harness.loopGuard.staticThreshold",
    category: "Loop guard",
    label: "Static threshold",
    description: "Suspicion score that triggers an LLM review (0-1)",
    kind: "number",
    min: 0,
    max: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.staticThreshold,
  },
  {
    id: "harness.loopGuard.backstopRounds",
    category: "Loop guard",
    label: "Backstop rounds",
    description: "Run an LLM review every N goal rounds even without static suspicion",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.backstopRounds,
  },
  {
    id: "harness.loopGuard.cooldownSteps",
    category: "Loop guard",
    label: "Cooldown steps",
    description: "Minimum steps between loop reviews",
    kind: "number",
    integer: true,
    min: 0,
    defaultValue: DEFAULT_CONFIG.loopGuard.cooldownSteps,
  },
  {
    id: "harness.loopGuard.llmModel",
    category: "Loop guard",
    label: "Reviewer model",
    description: "Provider/model id for the loop review call",
    kind: "string",
    defaultValue: DEFAULT_CONFIG.loopGuard.llmModel,
  },
  {
    id: "harness.loopGuard.llmMaxTokens",
    category: "Loop guard",
    label: "Reviewer max tokens",
    description: "Max output tokens for the loop review",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.llmMaxTokens,
  },
  {
    id: "harness.loopGuard.llmTimeoutMs",
    category: "Loop guard",
    label: "Reviewer timeout ms",
    description: "Timeout for the loop review call",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.llmTimeoutMs,
  },
  {
    id: "harness.loopGuard.thinkingLoop.enabled",
    category: "Loop guard",
    label: "Thinking loop enabled",
    description: "Detect repeated thinking during a single turn",
    kind: "boolean",
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.enabled,
  },
  {
    id: "harness.loopGuard.thinkingLoop.sampleEveryChars",
    category: "Loop guard",
    label: "Thinking sample every chars",
    description: "Characters of thinking between samples",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.sampleEveryChars,
  },
  {
    id: "harness.loopGuard.thinkingLoop.windowWords",
    category: "Loop guard",
    label: "Thinking window words",
    description: "Words in the rolling thinking window",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.windowWords,
  },
  {
    id: "harness.loopGuard.thinkingLoop.ngramSize",
    category: "Loop guard",
    label: "Thinking n-gram size",
    description: "n-gram size for the repeat-rate signal",
    kind: "number",
    integer: true,
    min: 2,
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.ngramSize,
  },
  {
    id: "harness.loopGuard.thinkingLoop.threshold",
    category: "Loop guard",
    label: "Thinking threshold",
    description: "Loop likelihood a sample must reach (0-1)",
    kind: "number",
    min: 0,
    max: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.threshold,
  },
  {
    id: "harness.loopGuard.thinkingLoop.sustainedSamples",
    category: "Loop guard",
    label: "Thinking sustained samples",
    description: "Consecutive over-threshold samples before nudging",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.sustainedSamples,
  },
  {
    id: "harness.loopGuard.thinkingLoop.cooldownSamples",
    category: "Loop guard",
    label: "Thinking cooldown samples",
    description: "Samples to wait after a thinking nudge",
    kind: "number",
    integer: true,
    min: 0,
    defaultValue: DEFAULT_CONFIG.loopGuard.thinkingLoop.cooldownSamples,
  },

  // Compaction
  {
    id: "harness.compaction.methodOrder",
    category: "Compaction",
    label: "Method order",
    description: "Comma-separated compaction methods (handoff, soft)",
    kind: "list",
    defaultValue: DEFAULT_CONFIG.compaction.methodOrder,
  },
  {
    id: "harness.compaction.maxSummaryTokens",
    category: "Compaction",
    label: "Handoff max tokens",
    description: "Max output tokens for handoff compaction",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.compaction.maxSummaryTokens,
  },
  {
    id: "harness.compaction.softMaxSummaryTokens",
    category: "Compaction",
    label: "Soft max tokens",
    description: "Max output tokens for soft compaction",
    kind: "number",
    integer: true,
    min: 1,
    defaultValue: DEFAULT_CONFIG.compaction.softMaxSummaryTokens,
  },

  // Metrics
  {
    id: "harness.metrics.enabled",
    category: "Metrics",
    label: "Enabled",
    description: "Show metrics footer status and /metrics report",
    kind: "boolean",
    defaultValue: DEFAULT_CONFIG.metrics.enabled,
  },

  // Pi settings
  {
    id: "defaultProjectTrust",
    category: "Pi settings",
    label: "Default project trust",
    description: "Fallback project trust decision (never, ask, always)",
    kind: "enum",
    values: ["never", "ask", "always"],
    defaultValue: "never",
  },
  {
    id: "defaultThinkingLevel",
    category: "Pi settings",
    label: "Default thinking level",
    description: "Startup thinking level for new sessions",
    kind: "enum",
    values: THINKING_LEVELS,
    defaultValue: "high",
  },
  {
    id: "compaction.reserveTokens",
    category: "Pi settings",
    label: "Compaction reserve tokens",
    description: "Pi auto-compaction reserve below the context window",
    kind: "number",
    integer: true,
    min: 0,
    defaultValue: 131072,
  },
  {
    id: "compaction.keepRecentTokens",
    category: "Pi settings",
    label: "Compaction keep recent tokens",
    description: "Recent tokens kept verbatim by Pi compaction",
    kind: "number",
    integer: true,
    min: 0,
    defaultValue: 40000,
  },
  {
    id: "images.autoResize",
    category: "Pi settings",
    label: "Pi image auto-resize",
    description: "Pi admission resize; keep false so the harness resizes at the provider boundary",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "defaultTools",
    category: "Pi settings",
    label: "Default tools",
    description: "Comma-separated built-in tools enabled at startup",
    kind: "list",
    defaultValue: ["read", "bash", "edit", "write", "grep", "find", "ls"],
  },
];

const DEF_BY_ID = new Map(SETTING_DEFS.map((def) => [def.id, def]));

function settingsFilePath(): string {
  return path.join(getAgentDir(), "settings.json");
}

function readSettingsFileResult(): { settings: Record<string, any>; error?: string } {
  try {
    const file = settingsFilePath();
    if (!fs.existsSync(file)) return { settings: {} };
    const parsed = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { settings: {}, error: "settings.json is not a JSON object." };
    }
    return { settings: parsed };
  } catch (error) {
    return {
      settings: {},
      error: `settings.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function readSettingsFile(): Record<string, any> {
  return readSettingsFileResult().settings;
}

function writeSettingsFile(settings: Record<string, any>): boolean {
  const file = settingsFilePath();
  if (fs.existsSync(file)) {
    try {
      JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      // Never overwrite an unparseable settings.json; back it up and refuse.
      try {
        fs.copyFileSync(file, `${file}.bak`);
      } catch {}
      return false;
    }
  }
  try {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

function formatValue(value: any, def: SettingDef): string {
  if (def.kind === "list") {
    if (Array.isArray(value)) return value.join(", ");
    return String(value ?? "");
  }
  if (def.kind === "boolean") return value ? "true" : "false";
  if (value === null || value === undefined) return "";
  return String(value);
}

function parseValue(def: SettingDef, raw: string): any {
  const text = raw.trim();
  if (def.kind === "boolean") return text === "true";
  if (def.kind === "enum") return text;
  if (def.kind === "number") return Number(text);
  if (def.kind === "list") {
    return text
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return text;
}

function validateValue(def: SettingDef, raw: string): string | undefined {
  const text = raw.trim();
  if (def.kind === "number") {
    if (text === "") return "Value is required";
    const value = Number(text);
    if (!Number.isFinite(value)) return "Must be a number";
    if (def.integer && !Number.isInteger(value)) return "Must be an integer";
    if (def.min !== undefined && value < def.min) return `Must be >= ${def.min}`;
    if (def.max !== undefined && value > def.max) return `Must be <= ${def.max}`;
    return undefined;
  }
  if (def.kind === "list") {
    if (text === "") return "Enter at least one value";
    return undefined;
  }
  if (def.kind === "enum") {
    if (!def.values?.includes(text)) return `Must be one of: ${def.values?.join(", ")}`;
    return undefined;
  }
  if (def.kind === "boolean") {
    if (text !== "true" && text !== "false") return "Must be true or false";
    return undefined;
  }
  return undefined;
}

function currentValueFor(settings: Record<string, any>, def: SettingDef): string {
  const value = getPath(settings, def.id);
  return formatValue(value === undefined ? def.defaultValue : value, def);
}

function displayValueFor(settings: Record<string, any>, def: SettingDef): string {
  if (def.id === "harness.provider.apiKey") return maskApiKey(currentValueFor(settings, def));
  return sanitizeLine(currentValueFor(settings, def));
}

class TextInputSubmenu extends Container {
  private readonly input: Input;
  private readonly errorText: Text;
  private readonly def: SettingDef;
  private readonly onDone: (value: string) => void;
  private readonly onCancel: () => void;
  private readonly theme: any;

  constructor(
    def: SettingDef,
    currentValue: string,
    theme: any,
    onDone: (value: string) => void,
    onCancel: () => void,
  ) {
    super();
    this.def = def;
    this.onDone = onDone;
    this.onCancel = onCancel;
    this.theme = theme;
    this.addChild(new Text(theme.bold(theme.fg("accent", def.label)), 0, 0));
    if (def.description) {
      this.addChild(new Spacer(1));
      this.addChild(new Text(theme.fg("muted", def.description), 0, 0));
    }
    this.addChild(new Spacer(1));
    this.input = new Input();
    this.input.setValue(currentValue);
    this.addChild(this.input);
    this.errorText = new Text("", 0, 0);
    this.addChild(this.errorText);
    this.addChild(new Spacer(1));
    this.addChild(new Text(theme.fg("dim", "Enter to save · Esc to cancel"), 0, 0));
    this.input.onSubmit = (value: string) => {
      const error = validateValue(def, value);
      if (error) {
        this.errorText.setText(theme.fg("error", error));
        return;
      }
      this.onDone(formatValue(parseValue(def, value), def));
    };
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape)) {
      this.onCancel();
      return;
    }
    this.input.handleInput(data);
  }
}

class HarnessSettingsComponent extends Container {
  private readonly settingsList: SettingsList;
  private settings: Record<string, any>;
  private readonly onClose: (result: { changed: boolean; action: "close" | "builtin" }) => void;
  private readonly onError: (message: string) => void;
  private changed = false;

  constructor(
    settings: Record<string, any>,
    theme: any,
    onClose: (result: { changed: boolean; action: "close" | "builtin" }) => void,
    onError: (message: string) => void = () => {},
  ) {
    super();
    this.settings = settings;
    this.onClose = onClose;
    this.onError = onError;

    const items: SettingItem[] = SETTING_DEFS.map((def) => {
      const currentValue = displayValueFor(settings, def);
      if (def.kind === "boolean") {
        return {
          id: def.id,
          label: `${def.category}: ${def.label}`,
          description: def.description,
          currentValue,
          values: ["false", "true"],
        };
      }
      if (def.kind === "enum") {
        return {
          id: def.id,
          label: `${def.category}: ${def.label}`,
          description: def.description,
          currentValue,
          values: def.values ?? [],
        };
      }
      return {
        id: def.id,
        label: `${def.category}: ${def.label}`,
        description: def.description,
        currentValue,
        submenu: (value: string, done: (selectedValue?: string) => void) =>
          new TextInputSubmenu(
            def,
            value,
            theme,
            (selected) => done(selected),
            () => done(),
          ),
      };
    });

    items.push({
      id: "__builtin__",
      label: "Open Pi built-in settings",
      description: "Pi's own settings menu (model, theme, thinking, etc.)",
      currentValue: "press Enter",
      values: ["open"],
    });
    items.push({
      id: "__done__",
      label: "Done",
      description: "Close the menu and reload if anything changed",
      currentValue: "press Enter",
      values: ["done"],
    });

    this.addChild(new Text(theme.bold(theme.fg("accent", "Harness settings")), 0, 0));
    this.addChild(new Spacer(1));
    this.settingsList = new SettingsList(
      items,
      Math.min(items.length, 14),
      getSettingsListTheme(),
      (id, newValue) => this.handleChange(id, newValue),
      () => this.onClose({ changed: this.changed, action: "close" }),
      { enableSearch: true },
    );
    this.addChild(this.settingsList);
    this.addChild(new Spacer(1));
    this.addChild(
      new Text(
        theme.fg("dim", "↑↓ navigate · Enter edit/cycle · Esc close · type to search · changes save to settings.json"),
        0,
        0,
      ),
    );
  }

  get capturesViewportInput(): boolean {
    return this.settingsList.capturesViewportInput;
  }

  handleInput(data: string): void {
    this.settingsList.handleInput(data);
  }

  private handleChange(id: string, newValue: string): void {
    if (id === "__builtin__") {
      this.onClose({ changed: this.changed, action: "builtin" });
      return;
    }
    if (id === "__done__") {
      this.onClose({ changed: this.changed, action: "close" });
      return;
    }
    const def = DEF_BY_ID.get(id);
    if (!def) return;
    const error = validateValue(def, newValue);
    if (error) return;
    const parsed = parseValue(def, newValue);
    // Re-read and merge the single change so concurrent Pi writes are not lost.
    const fresh = readSettingsFile();
    if (!setPath(fresh, def.id, parsed)) {
      this.onError(`Cannot set ${def.id}: an intermediate value is not an object.`);
      return;
    }
    if (writeSettingsFile(fresh)) {
      this.settings = fresh;
      this.changed = true;
    } else {
      this.onError("settings.json could not be written; change was not saved.");
    }
  }
}

const BUILTIN_SLASH_COMMANDS = new Set([
  "settings",
  "model",
  "tree",
  "thinking",
  "scoped-models",
  "export",
  "import",
  "share",
  "bug",
  "copy",
  "name",
  "session",
  "changelog",
  "hotkeys",
  "fork",
  "clone",
  "trust",
  "login",
  "logout",
  "new",
  "compact",
  "resume",
  "reload",
  "quit",
]);

class HarnessEditor extends CustomEditor {
  private submitImpl?: (text: string) => void;
  private builtInSubmit?: ((text: string) => void) | undefined;
  private readonly openSettings: () => void;
  private readonly getCommandNames: () => string[];
  private readonly ctx: any;
  private lastPreviewKey = "";
  private submitting = false;

  constructor(
    tui: any,
    theme: any,
    keybindings: any,
    openSettings: () => void,
    getCommandNames: () => string[],
    ctx: any,
  ) {
    super(tui, theme, keybindings);
    this.openSettings = openSettings;
    this.getCommandNames = getCommandNames;
    this.ctx = ctx;
    // Take over clipboard image paste: attach the image to the prompt instead
    // of inserting a temp file path, and show a tiny preview above the editor.
    this.onPasteImage = () => {
      void this.handleImagePaste();
    };
    // Editor declares onSubmit as a class field, which would shadow a
    // prototype accessor. Define the accessor on the instance so Pi's
    // `newEditor.onSubmit = builtInHandler` assignment is intercepted.
    Object.defineProperty(this, "onSubmit", {
      configurable: true,
      enumerable: true,
      get: () => this.submitImpl,
      set: (fn: ((text: string) => void) | undefined) => {
        this.builtInSubmit = fn;
        this.submitImpl = wrapSubmit(
          fn,
          this.openSettings,
          () => this.setText(""),
          (text) => this.recordHistory(text),
        );
      },
    });
  }

  getBuiltInSubmit(): ((text: string) => void) | undefined {
    return this.builtInSubmit;
  }

  recordHistory(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    const current = this.getHistory();
    const next = addHistoryEntry(current, trimmed);
    if (next.length === current.length && next.every((item, index) => item === current[index])) return;
    this.setHistory(next);
    saveHistory(next);
  }

  recordHistoryFromMessage(content: unknown): void {
    if (typeof content === "string") {
      this.recordHistory(content);
      return;
    }
    if (!Array.isArray(content)) return;
    const text = content
      .map((block: any) => (block?.type === "text" && typeof block.text === "string" ? block.text : ""))
      .filter(Boolean)
      .join("\n");
    if (text.trim() && !isInternalNudge(text)) this.recordHistory(text);
  }

  private getHistory(): string[] {
    return (this as any).history ?? [];
  }

  private setHistory(entries: string[]): void {
    (this as any).history = [...entries];
    (this as any).historyIndex = -1;
    (this as any).historyDraft = null;
  }

  private isCommand(text: string): boolean {
    if (!text.startsWith("/")) return false;
    const name = text.slice(1).split(/\s/, 1)[0];
    if (!name) return false;
    if (BUILTIN_SLASH_COMMANDS.has(name)) return true;
    return this.getCommandNames().includes(name);
  }

  private async handleImagePaste(): Promise<void> {
    const image = await readClipboardImage();
    if (!image) return;
    const entry = addPendingImage(image);
    this.insertTextAtCursor?.(tokenFor(entry.id));
    this.updatePreview();
  }

  private updatePreview(): void {
    // On submit the editor clears its text before the input hook runs, so do
    // not drop pending images here; the hook clears them after attaching.
    if (!this.submitting) syncPendingImages(this.getText());
    const key = pendingImageIds().join(",");
    if (key === this.lastPreviewKey) return;
    this.lastPreviewKey = key;
    if (!this.ctx?.hasUI) return;
    const lines = pendingPreviewLines();
    this.ctx.ui.setWidget("image-preview", lines.length ? lines : undefined, { placement: "aboveEditor" });
  }

  handleInput(data: string): void {
    // Windows Terminal sends an empty bracketed paste for ctrl+v when the
    // clipboard holds an image (not text). Treat that as a clipboard image paste.
    if (data === "\x1b[200~\x1b[201~") {
      void this.handleImagePaste();
      return;
    }
    // Record commands and bash commands before Pi clears the editor or runs
    // its own submit handler. Pi's built-in submit path does not add these to
    // editor history.
    const keybindings = (this as any).keybindings;
    const isSubmit = keybindings?.matches?.(data, "tui.input.submit");
    if (isSubmit) {
      const text = this.getText().trim();
      if (text && (this.isCommand(text) || text.startsWith("!"))) {
        this.recordHistory(text);
      }
    }
    if (isSubmit) this.submitting = true;
    super.handleInput(data);
    this.updatePreview();
    if (isSubmit) this.submitting = false;
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const result = super.handleMouse(event);
    if (!result || event.type !== "click" || event.button !== "left") return result;
    // The base editor snaps the cursor to the marker start when a click lands
    // on a paste marker. Ignore clicks on the border rows, which leave the
    // cursor where it was.
    const visibleLineCount = Number((this as any).renderedVisibleLineCount ?? 0);
    if (event.y <= 0 || event.y > visibleLineCount) return result;
    if (this.expandMarkerAtCursor()) return { handled: true, focus: true };
    return result;
  }

  /** Absolute offset of the cursor in the editor text. */
  private cursorOffset(): number {
    const self = this as any;
    const lines: string[] = self.state?.lines ?? [];
    const cursorLine = Number(self.state?.cursorLine ?? 0);
    const cursorCol = Number(self.state?.cursorCol ?? 0);
    let offset = 0;
    for (let i = 0; i < cursorLine; i++) offset += (lines[i]?.length ?? 0) + 1;
    return offset + cursorCol;
  }

  /**
   * Expand the paste marker under the cursor into its content. The editor's
   * paste registry is private, so this reads it through the instance and
   * restores the remaining pastes after setText clears them.
   */
  private expandMarkerAtCursor(): boolean {
    const self = this as any;
    const pastes: Map<number, string> | undefined = self.pastes;
    if (!pastes || pastes.size === 0) return false;
    const expansion = expandMarkerAt(this.getText(), pastes, Number(self.pasteCounter ?? 0), this.cursorOffset());
    if (!expansion) return false;
    // setText pushes an undo snapshot and clears the paste registry.
    this.setText(expansion.text);
    self.pastes = expansion.pastes;
    self.pasteCounter = expansion.pasteCounter;
    self.state.cursorLine = expansion.cursorLine;
    self.state.cursorCol = expansion.cursorCol;
    self.invalidate?.();
    this.updatePreview();
    this.tui.requestRender();
    return true;
  }
}

async function openHarnessSettingsTui(
  ctx: any,
): Promise<{ changed: boolean; action: "close" | "builtin" } | null> {
  const { settings, error } = readSettingsFileResult();
  if (error) ctx.ui.notify(error, "warning");
  return await ctx.ui.custom(
    (_tui: any, theme: any, _kb: any, done: (result: any) => void) =>
      new HarnessSettingsComponent(
        settings,
        theme,
        (result) => done(result),
        (message) => ctx.ui.notify(message, "error"),
      ),
  );
}

async function openHarnessSettingsRpc(pi: ExtensionAPI, ctx: any): Promise<void> {
  const { settings, error: readError } = readSettingsFileResult();
  if (readError) ctx.ui.notify(readError, "warning");
  let changed = false;
  const categories = Array.from(new Set(SETTING_DEFS.map((def) => def.category)));
  while (true) {
    const category = await ctx.ui.select("Harness settings", [...categories, "Done"]);
    if (!category || category === "Done") break;
    const defs = SETTING_DEFS.filter((def) => def.category === category);
    const labels = defs.map((def) => `${def.label}: ${displayValueFor(settings, def)}`);
    const choice = await ctx.ui.select(`${category} settings`, [...labels, "Back"]);
    if (!choice || choice === "Back") continue;
    const def = defs[labels.indexOf(choice)];
    if (!def) continue;

    let raw: string | undefined;
    if (def.kind === "boolean") {
      raw = await ctx.ui.select(def.label, ["false", "true"]);
    } else if (def.kind === "enum") {
      raw = await ctx.ui.select(def.label, def.values ?? []);
    } else {
      raw = await ctx.ui.input(def.label, currentValueFor(settings, def));
    }
    if (raw === undefined) continue;
    const error = validateValue(def, raw);
    if (error) {
      ctx.ui.notify(error, "error");
      continue;
    }
    setPath(settings, def.id, parseValue(def, raw));
    if (writeSettingsFile(settings)) {
      changed = true;
    } else {
      ctx.ui.notify("settings.json is not valid JSON; change was not saved.", "error");
    }
  }
  if (changed) await reloadHarness(pi, ctx);
}

async function reloadHarness(pi: ExtensionAPI, ctx: any): Promise<void> {
  if (typeof ctx.reload === "function") {
    await ctx.reload();
    return;
  }
  if (ctx.isIdle()) {
    pi.sendUserMessage("/harness-reload", { expandPromptTemplates: true });
  } else {
    ctx.ui.notify("Settings saved. Run /reload after the current turn to apply them.", "info");
  }
}

export function registerSettingsMenu(pi: ExtensionAPI, _config: HarnessConfig) {
  let currentEditor: HarnessEditor | undefined;
  let settingsCommandRegistered = false;

  const seedHistory = (ctx: any) => {
    if (!currentEditor) return;
    setHistoryAgentDir(getAgentDir());
    const stored = loadHistory();
    const branch = ctx.sessionManager?.getBranch?.() ?? ctx.sessionManager?.getEntries?.() ?? [];
    const sessionEntries = extractHistoryFromSession(branch);
    // Oldest first so the most recent entries end up at the front.
    let merged = stored;
    for (const entry of sessionEntries) merged = addHistoryEntry(merged, entry);
    (currentEditor as any).history = [...merged];
    (currentEditor as any).historyIndex = -1;
    (currentEditor as any).historyDraft = null;
    saveHistory(merged);
  };

  pi.on("message_end", async (event, ctx) => {
    if (ctx.mode !== "tui" || !currentEditor) return;
    const message = event.message as any;
    if (message?.role === "user") {
      currentEditor.recordHistoryFromMessage(message.content);
    } else if (message?.role === "bashExecution") {
      const command = typeof message.command === "string" ? message.command.trim() : "";
      if (command) currentEditor.recordHistoryFromMessage(message.excludeFromContext ? `!!${command}` : `!${command}`);
    }
  });

  pi.on("session_start", async (_event, ctx) => {
    if (ctx.mode !== "tui") {
      // In TUI mode the built-in /settings command exists; our editor wrapper
      // intercepts it instead. In RPC/print/json modes register the extension
      // command so /settings still opens the harness menu.
      if (!settingsCommandRegistered) {
        settingsCommandRegistered = true;
        pi.registerCommand("settings", {
          description: "Open harness settings menu",
          handler: async (_args, commandCtx) => {
            await openMenu(commandCtx);
          },
        });
      }
      return;
    }
    if (!ctx.hasUI) return;
    ctx.ui.setEditorComponent((tui, theme, keybindings) => {
      currentEditor = new HarnessEditor(
        tui,
        theme,
        keybindings,
        async () => {
          if (!ctx.isIdle()) {
            ctx.ui.notify("Wait for the current turn to finish before opening settings.", "warning");
            return;
          }
          const result = await openHarnessSettingsTui(ctx);
          if (!result) return;
          if (result.action === "builtin") {
            if (result.changed) {
              ctx.ui.notify("Harness settings saved; run /reload to apply them.", "info");
            }
            currentEditor?.getBuiltInSubmit()?.("/settings");
            return;
          }
          if (result.changed) await reloadHarness(pi, ctx);
        },
        () => pi.getCommands().map((command) => command.name),
        ctx,
      );
      seedHistory(ctx);
      return currentEditor;
    });
  });

  const openMenu = async (ctx: any) => {
    if (typeof ctx.isIdle === "function" && !ctx.isIdle()) {
      ctx.ui.notify("Wait for the current response to finish before changing settings.", "warning");
      return;
    }
    if (ctx.mode === "tui" && ctx.hasUI) {
      const result = await openHarnessSettingsTui(ctx);
      if (!result) return;
      if (result.action === "builtin") {
        if (result.changed) ctx.ui.notify("Harness settings saved; run /reload to apply them.", "info");
        currentEditor?.getBuiltInSubmit()?.("/settings");
        return;
      }
      if (result.changed) await reloadHarness(pi, ctx);
      return;
    }
    if (!ctx.hasUI) {
      ctx.ui.notify("Settings menu requires TUI or RPC mode.", "warning");
      return;
    }
    await openHarnessSettingsRpc(pi, ctx);
  };

  pi.registerCommand("harness-settings", {
    description: "Open harness settings menu",
    handler: async (_args, ctx) => {
      await openMenu(ctx);
    },
  });

  pi.registerCommand("harness-reload", {
    description: "Reload Pi extensions after changing harness settings",
    handler: async (_args, ctx) => {
      await ctx.reload();
    },
  });
}
