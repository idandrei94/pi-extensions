export const CUSTOM_LABEL = "Type your own answer";
export const DONE_LABEL = "Done selecting";

export interface QuestionOptionLike {
  index: number;
  label: string;
}

/** Prefix option labels with their index so sentinel labels never collide. */
export function optionLabel(index: number, label: string): string {
  return `${index + 1}. ${label}`;
}

export function buildChoices(options: QuestionOptionLike[], includeDone: boolean): string[] {
  const choices = options.map((option) => optionLabel(option.index, option.label));
  choices.push(CUSTOM_LABEL);
  if (includeDone) choices.push(DONE_LABEL);
  return choices;
}

export function resolveChoice(options: QuestionOptionLike[], choice: string): QuestionOptionLike | null {
  return options.find((option) => optionLabel(option.index, option.label) === choice) ?? null;
}
