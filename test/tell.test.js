import { test } from "node:test";
import assert from "node:assert/strict";
import { storyIdeas, shapeStory } from "../engine/tell.js";
import { stepsCovered, matchStories } from "../engine/stories.js";
import { normalize } from "../engine/store.js";
import { SAMPLE_RESUME, SAMPLE_JD } from "../engine/sample.js";

const provider = "mock";
const first = { question: "What happened?", said: "Users could not log in. I found a missing check. I added a test." };

test("ideas come from real resume lines, and told ones aren't offered again", async () => {
  const { ideas } = await storyIdeas({ resume: SAMPLE_RESUME, jd: SAMPLE_JD, provider });
  assert.equal(ideas.length, 3);
  assert.ok(ideas.every((i) => SAMPLE_RESUME.includes(i.line)));
  const again = await storyIdeas({ resume: SAMPLE_RESUME, jd: SAMPLE_JD, have: [ideas[0].line], provider });
  assert.ok(!again.ideas.some((i) => i.line === ideas[0].line));
  await assert.rejects(storyIdeas({ resume: "", provider }), { code: "bad_input" });
});

test("it asks for what's missing, then stops asking", async () => {
  const a = await shapeStory({ parts: [first], provider });
  assert.ok(a.missing);
  assert.equal((await shapeStory({ parts: [first], done: true, provider })).missing, "");
  const b = await shapeStory({ parts: [first, { question: a.missing, said: "Logins worked again." }], provider });
  assert.equal(b.missing, "");
  assert.ok(b.steps.length >= 2 && b.steps.every((s) => `${first.said} Logins worked again.`.includes(s.quote)));
  await assert.rejects(shapeStory({ parts: [{ question: "x", said: " " }], provider }), { code: "bad_input" });
});

test("practising from memory: a step counts when its words come up", () => {
  const steps = [{ words: "Login bug", quote: "users could not log in" }, { words: "Added a test", quote: "I added a test" }];
  assert.deepEqual(stepsCovered(steps, "There was this login bug that hit everyone"), [true, false]);
  assert.deepEqual(stepsCovered(null, "x"), []);
});

test("a story's uses help it match, and steps are cleaned on save", () => {
  const s = { id: "s-123456", title: "Login", text: "users", tags: [], uses: ["a hard problem"] };
  assert.equal(matchStories("Tell me about a hard problem you solved", [], [s]).length, 1);
  const out = normalize({ stories: [{ ...s, steps: [{ words: "a", quote: "b", evil: 1 }, null, "x"], seed: "line" }] }).stories[0];
  assert.deepEqual(out.steps, [{ words: "a", quote: "b" }]);
  assert.equal(out.seed, "line");
  assert.deepEqual(normalize({ stories: [{ id: "old-123456", title: "Old", text: "kept", tags: ["pitch"] }] }).stories[0].text, "kept"); // saved before this version
});
