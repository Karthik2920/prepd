import { test } from "node:test";
import assert from "node:assert/strict";
import { keywordsOf, matchStories } from "../engine/stories.js";
import { normalize } from "../engine/store.js";

const stories = [
  { id: "s-login", title: "Login bug at Brightline", text: "300 users were locked out. I traced missing input validation and added a regression test. Tickets dropped.", tags: ["debugging", "ownership"] },
  { id: "s-routes", title: "Route matching service", text: "Built a Python service matching delivery routes to drivers; scheduling time fell 40%.", tags: ["python", "impact"] },
  { id: "s-ta", title: "Teaching assistant", text: "Ran weekly labs for 25 students and rewrote unclear lab instructions.", tags: ["communication", "mentoring"] },
];

test("keywords skip filler words and fold simple plurals", () => {
  assert.deepEqual([...keywordsOf("Tell me about a time you fixed bugs for users")], ["fixed", "bug", "user"]);
  assert.deepEqual([...keywordsOf("status process analysis")], ["status", "process", "analysis"]);
  assert.deepEqual([...keywordsOf("APIs Kubernetes")], ["api", "kubernetes"]);
});

test("the right story comes first, with the words that matched", () => {
  const m = matchStories("Tell me about a time you fixed a bug that affected users.", ["debugging", "regression test"], stories);
  assert.equal(m[0].id, "s-login");
  assert.ok(m[0].shared.includes("bug") || m[0].shared.includes("debugging"));
  assert.equal(matchStories("How do you explain technical ideas to beginners?", ["communication", "mentoring"], stories)[0].id, "s-ta");
});

test("one shared word is not a match, and no stories means no matches", () => {
  assert.deepEqual(matchStories("Why do you want to work in Python?", [], stories.slice(2)), []);
  assert.deepEqual(matchStories("Anything at all", [], []), []);
});

test("saved stories are cleaned like everything else", () => {
  const out = normalize({ stories: [{ id: "story-123456", title: "x".repeat(500), text: "t", tags: ["a", 5, "b".repeat(90)], evil: 1 }, null] });
  assert.equal(out.stories.length, 1);
  assert.equal(out.stories[0].title.length, 120);
  assert.deepEqual(out.stories[0].tags, ["a", "b".repeat(30)]);
  assert.equal(out.stories[0].evil, undefined);
});
