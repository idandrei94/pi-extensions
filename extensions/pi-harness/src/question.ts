import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { sanitizeLine } from "./terminal-text.ts";
import { buildChoices, CUSTOM_LABEL, DONE_LABEL, resolveChoice } from "./question-core.ts";

interface QuestionOption {
  label: string;
  description?: string;
}

interface QuestionPrompt {
  question: string;
  header?: string;
  options: QuestionOption[];
  multiple?: boolean;
}

interface QuestionDetails {
  questions: QuestionPrompt[];
  answers: string[][];
}

const OptionSchema = Type.Object({
  label: Type.String({ description: "Display text (1-5 words, concise)" }),
  description: Type.Optional(Type.String({ description: "Explanation of choice" })),
});

const QuestionPromptSchema = Type.Object({
  question: Type.String({ description: "Complete question" }),
  header: Type.Optional(Type.String({ description: "Very short label (max 30 chars)" })),
  options: Type.Array(OptionSchema, { description: "Available choices" }),
  multiple: Type.Optional(Type.Boolean({ description: "Allow selecting multiple choices" })),
});

const QuestionParams = Type.Object({
  questions: Type.Array(QuestionPromptSchema, {
    minItems: 1,
    description: "Questions to ask",
  }),
});

async function askOne(ctx: any, prompt: QuestionPrompt, signal?: AbortSignal): Promise<string[]> {
  const opts = signal ? { signal } : undefined;
  if (!prompt.options || prompt.options.length === 0) {
    const answer = await ctx.ui.input(prompt.header || "Question", prompt.question, opts);
    return answer?.trim() ? [answer.trim()] : [];
  }

  const indexed = prompt.options.map((o, index) => ({ index, label: o.label }));

  if (!prompt.multiple) {
    const choices = buildChoices(indexed, false);
    const choice = await ctx.ui.select(prompt.question, choices, opts);
    if (choice === undefined) return [];
    if (choice === CUSTOM_LABEL) {
      const custom = await ctx.ui.input("Your answer", prompt.question, opts);
      return custom?.trim() ? [custom.trim()] : [];
    }
    const resolved = resolveChoice(indexed, choice);
    return resolved ? [resolved.label] : [];
  }

  const selected: string[] = [];
  let remaining = [...indexed];
  while (true) {
    const choices = buildChoices(remaining, true);
    const title = selected.length > 0 ? `${prompt.question} (selected: ${selected.join(", ")})` : prompt.question;
    const choice = await ctx.ui.select(title, choices, opts);
    if (choice === undefined || choice === DONE_LABEL) break;
    if (choice === CUSTOM_LABEL) {
      const custom = await ctx.ui.input("Your answer", prompt.question, opts);
      if (custom?.trim()) selected.push(custom.trim());
      continue;
    }
    const resolved = resolveChoice(remaining, choice);
    if (resolved) {
      selected.push(resolved.label);
      remaining = remaining.filter((option) => option.index !== resolved.index);
    }
  }
  return selected;
}

export function registerQuestion(pi: ExtensionAPI) {
  pi.registerTool({
    name: "question",
    label: "Question",
    description: `Use this tool when you need to ask the user questions during execution. This allows you to:
1. Gather user preferences or requirements
2. Clarify ambiguous instructions
3. Get decisions on implementation choices as you work
4. Offer choices to the user about what direction to take.

Usage notes:
- A "Type your own answer" option is added automatically; don't include a separate option for free-form answers
- Set multiple: true to allow selecting more than one option
- If you recommend a specific option, make that the first option in the list and add "(Recommended)" at the end of the label`,
    promptSnippet: "Ask the user clarifying questions with options",
    promptGuidelines: [
      "Use question for clarifications: ask before guessing when requirements are ambiguous, a decision is needed, or user preferences matter.",
    ],
    parameters: QuestionParams,
    executionMode: "sequential",
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const questions = params.questions as QuestionPrompt[];
      if (!ctx.hasUI) {
        return {
          content: [{ type: "text", text: "Error: UI not available (running in non-interactive mode)" }],
          details: { questions, answers: questions.map(() => []) } as QuestionDetails,
        };
      }

      const answers: string[][] = [];
      for (const prompt of questions) {
        if (signal?.aborted) {
          answers.push([]);
          continue;
        }
        answers.push(await askOne(ctx, prompt, signal));
      }

      const formatted = questions
        .map((q, i) => `"${q.question}"="${answers[i]?.length ? answers[i].join(", ") : "Unanswered"}"`)
        .join(", ");
      return {
        content: [
          {
            type: "text",
            text: `User has answered your questions: ${formatted}. You can now continue with the user's answers in mind.`,
          },
        ],
        details: { questions, answers } as QuestionDetails,
      };
    },
    renderCall(args, theme) {
      const questions = Array.isArray(args.questions) ? args.questions : [];
      const first = sanitizeLine(questions[0]?.question ?? "...");
      const extra = questions.length > 1 ? ` (+${questions.length - 1})` : "";
      return new Text(theme.fg("toolTitle", theme.bold("question ")) + theme.fg("muted", first + extra), 0, 0);
    },
    renderResult(result, _options, theme) {
      const details = result.details as QuestionDetails | undefined;
      if (!details) {
        const text = result.content[0];
        return new Text(text?.type === "text" ? sanitizeLine(text.text) : "", 0, 0);
      }
      const lines = details.questions.map((q, i) => {
        const answer = details.answers[i]?.length ? details.answers[i].join(", ") : "(unanswered)";
        return `${theme.fg("muted", sanitizeLine(q.header || q.question))}: ${theme.fg("accent", sanitizeLine(answer))}`;
      });
      return new Text(lines.join("\n"), 0, 0);
    },
  });
}
