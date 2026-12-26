import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CUSTOM_LABEL,
  DONE_LABEL,
  buildChoices,
  resolveChoice,
  optionLabel,
} from "../extensions/pi-harness/src/question-core.ts";

test("sentinel labels do not collide with real options", () => {
  const options = [
    { index: 0, label: DONE_LABEL },
    { index: 1, label: CUSTOM_LABEL },
  ];
  const choices = buildChoices(options, true);
  assert.equal(choices.filter((c) => c === DONE_LABEL).length, 1);
  assert.equal(choices.filter((c) => c === CUSTOM_LABEL).length, 1);
  assert.equal(choices[0], optionLabel(0, DONE_LABEL));
});

test("resolveChoice maps prefixed labels back to the original option", () => {
  const options = [
    { index: 0, label: "Done selecting" },
    { index: 1, label: "Done selecting" },
  ];
  const choices = buildChoices(options, true);
  assert.equal(resolveChoice(options, choices[0]).index, 0);
  assert.equal(resolveChoice(options, choices[1]).index, 1);
  assert.equal(resolveChoice(options, DONE_LABEL), null);
});
