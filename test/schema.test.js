import { test } from "node:test";
import assert from "node:assert/strict";
import { strictSchema, exampleFromSchema, validate } from "../engine/schema.js";
import { FEEDBACK_SCHEMA, QUESTIONS_SCHEMA } from "../engine/prompts.js";

test("strictSchema locks every object, including nested ones", () => {
  const s = strictSchema(FEEDBACK_SCHEMA);
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.scores.additionalProperties, false);
  assert.deepEqual(s.properties.scores.required, ["relevance", "structure", "specificity", "role_fit", "credibility", "standout"]);
  assert.equal(s.properties.drill.additionalProperties, false);
  assert.equal(FEEDBACK_SCHEMA.additionalProperties, undefined); // the original is not changed
});

test("the mock example always passes validation", () => {
  for (const schema of [FEEDBACK_SCHEMA, QUESTIONS_SCHEMA]) {
    assert.deepEqual(validate(exampleFromSchema(schema), schema), []);
  }
});

test("validate catches the mistakes code would trip over", () => {
  const good = exampleFromSchema(FEEDBACK_SCHEMA);
  const bad = { ...good, scores: { ...good.scores, structure: 9, relevance: "4" } };
  delete bad.verdict;
  const problems = validate(bad, FEEDBACK_SCHEMA);
  assert.ok(problems.includes("$.verdict is missing"));
  assert.ok(problems.includes("$.scores.structure is above 5"));
  assert.ok(problems.includes("$.scores.relevance should be a integer"));
});
