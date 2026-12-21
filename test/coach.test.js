import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeFit, generateQuestions, followUp, getFeedback, chat, matchScore } from "../engine/coach.js";
import { SAMPLE_RESUME as resume, SAMPLE_JD as jd } from "../engine/sample.js";
import { isGrounded } from "../engine/ground.js";

// A pretend AI that always returns `answer`, and remembers the prompt it was sent.
const fakeAi = (answer) => ({ seen: null, async ask(args) { this.seen = args; return answer; } });

test("match score is computed by code: must-haves count double, partial counts half", () => {
  assert.equal(matchScore([
    { importance: "must_have", status: "met" },      // 2 of 2
    { importance: "must_have", status: "partial" },  // 1 of 2
    { importance: "nice_to_have", status: "missing" }, // 0 of 1
  ]), 60); // 3 of 5
  assert.equal(matchScore([]), null);
});

test("fit: invented requirements are removed and 'met' without real proof becomes 'partial'", async () => {
  const ai = fakeAi({
    input_ok: true, input_problem: "", summary: "Good fit.",
    requirements: [
      { requirement: "Experience designing and building REST APIs", importance: "must_have", status: "met",
        evidence: ["Wrote REST API endpoints in Flask"], advice: "a" },
      { requirement: "Working knowledge of SQL and relational databases", importance: "must_have", status: "met",
        evidence: ["Managed a 2TB Oracle cluster"], advice: "b" },          // invented proof
      { requirement: "10 years of Rust", importance: "must_have", status: "missing", evidence: [], advice: "c" }, // not in JD
    ],
    talking_points: [
      { point: "APIs", why: "REST", evidence: ["Wrote REST API endpoints in Flask"] },
      { point: "Made up", why: "x", evidence: ["Led a team of 40"] },        // no real proof: dropped
    ],
  });
  const out = await analyzeFit({ resume, jd, provider: ai });
  assert.equal(out.requirements.length, 2);
  assert.equal(out.removed, 1);
  assert.equal(out.requirements[1].status, "partial");
  assert.equal(out.requirements[1].downgraded, true);
  assert.deepEqual(out.counts, { met: 1, partial: 1, missing: 0 });
  assert.equal(out.match_score, 75);
  assert.equal(out.talking_points.length, 1);
});

test("questions: invented evidence and JD links are removed, count is respected", async () => {
  const q = (n) => ({ question: `Q${n}`, kind: "behavioral", testing: "t",
    jd_link: n === 1 ? "Clear written and verbal communication" : "Must love ping-pong",
    evidence: ["Ran weekly lab sessions for 25 students", "Won a Turing Award"],
    outline: [{ label: "Situation", cue: "TA role, 25 students a week" }, { label: "Result", cue: "pass rate up 30%" }],
    keywords: ["written and verbal communication", "synergy"] });
  const ai = fakeAi({ input_ok: true, input_problem: "", role_title: "Software Engineer I", questions: [q(1), q(2), q(3), q(4)] });
  const out = await generateQuestions({ resume, jd, count: 3, provider: ai });
  assert.equal(out.questions.length, 3);
  assert.equal(out.questions[0].jd_link, "Clear written and verbal communication");
  assert.equal(out.questions[1].jd_link, "");
  assert.deepEqual(out.questions[0].evidence, ["Ran weekly lab sessions for 25 students"]);
  // Hints: the cue with an invented number ("30%") is dropped; keywords must come from the job.
  assert.deepEqual(out.questions[0].outline, [{ label: "Situation", cue: "TA role, 25 students a week" }]);
  assert.deepEqual(out.questions[0].keywords, ["written and verbal communication"]);
});

test("questions: input that isn't a resume is reported, not turned into questions", async () => {
  const ai = fakeAi({ input_ok: false, input_problem: "That looks like a recipe.", role_title: "", questions: [] });
  const out = await generateQuestions({ resume: "2 eggs, flour", jd, provider: ai });
  assert.equal(out.input_ok, false);
  assert.equal(out.input_problem, "That looks like a recipe.");
});

test("feedback: flags invented numbers, keeps placeholders, averages scores", async () => {
  const ai = fakeAi({
    scores: { relevance: 4, structure: 3, specificity: 2, role_fit: 3 }, verdict: "OK.",
    strengths: ["Clear"], gaps: ["Vague"],
    improved_answer: "I fixed a login bug affecting 300 users, which cut support tickets by 85%. [your result, e.g. time saved 20%]",
    used_evidence: ["Fixed a login bug affecting 300 users", "Rebuilt the payments system"],
  });
  const out = await getFeedback({ resume, jd, question: "A bug you fixed?", answer: "I fixed a login bug.", provider: ai });
  assert.equal(out.average, 3);
  assert.deepEqual(out.unverified_numbers, ["85"]);      // 300 is in the resume; 20 is inside a placeholder
  assert.deepEqual(out.placeholders, ["[your result, e.g. time saved 20%]"]);
  assert.deepEqual(out.used_evidence, ["Fixed a login bug affecting 300 users"]);
});

test("feedback: an empty answer never reaches the AI", async () => {
  const ai = fakeAi({});
  await assert.rejects(getFeedback({ resume, jd, question: "Q?", answer: "   ", provider: ai }), { code: "bad_input" });
  assert.equal(ai.seen, null);
});

test("long inputs are capped before they reach the AI", async () => {
  const ai = fakeAi({ reply: "hi", follow_ups: [] });
  await chat({ resume: "x".repeat(50_000), jd, messages: [{ role: "user", content: "hello" }], provider: ai });
  assert.ok(ai.seen.prompt.length < 25_000);
});

test("chat: keeps recent turns and needs the last message to be the user's", async () => {
  const ai = fakeAi({ reply: " Sure. ", follow_ups: [] });
  const many = Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
  const out = await chat({ resume, jd, messages: many, provider: ai });
  assert.equal(out.reply, "Sure.");
  assert.ok(!ai.seen.prompt.includes("Candidate: m0\n") && ai.seen.prompt.includes("Candidate: m14"));
  await assert.rejects(chat({ resume, jd, messages: [{ role: "assistant", content: "hi" }], provider: ai }), { code: "bad_input" });
});

test("chat: flags numbers nobody gave it and tidies follow-ups", async () => {
  const ai = fakeAi({
    reply: "Say you cut load time by 65% for 300 users, then mention your 5 years.",
    follow_ups: ["  Make it shorter? ", "", "Add a result", "One more", "Too many"],
  });
  const out = await chat({ resume, jd, messages: [{ role: "user", content: "I have 5 years of Python." }], provider: ai });
  assert.deepEqual(out.unverified_numbers, ["65"]); // 300 is in the resume, 5 was typed by the user
  assert.deepEqual(out.follow_ups, ["Make it shorter?", "Add a result", "One more"]);
});

test("mock mode builds realistic output whose quotes pass the grounding guard", async () => {
  const fit = await analyzeFit({ resume, jd, provider: "mock" });
  assert.equal(fit.removed, 0);
  assert.ok(fit.match_score > 0 && fit.match_score <= 100);
  const qs = await generateQuestions({ resume, jd, type: "mixed", count: 5, provider: "mock" });
  assert.equal(qs.questions.length, 5);
  for (const q of qs.questions) {
    assert.ok(q.evidence.length && q.jd_link);
    assert.ok(isGrounded(q.evidence[0], resume));
  }
});

test("follow-up: kept only when it quotes the candidate's own words", async () => {
  const answer = "I fixed a login bug that locked out users, and the tickets went down.";
  const real = await followUp({ resume, jd, question: "Tell me about a bug.", answer,
    provider: fakeAi({ needed: true, about: "the tickets went down", follow_up: " By how much, and how did you measure it? " }) });
  assert.deepEqual(real, { needed: true, follow_up: "By how much, and how did you measure it?", about: "the tickets went down" });
  // About something they never said: dropped.
  const invented = await followUp({ resume, jd, question: "Tell me about a bug.", answer,
    provider: fakeAi({ needed: true, about: "migrated the database to Postgres", follow_up: "Why Postgres?" }) });
  assert.equal(invented.needed, false);
  const notNeeded = await followUp({ resume, jd, question: "q", answer, provider: fakeAi({ needed: false, about: "", follow_up: "" }) });
  assert.equal(notNeeded.needed, false);
});

test("feedback: the follow-up exchange is sent and its facts count as the candidate's own", async () => {
  const ai = fakeAi({ scores: { relevance: 4, structure: 4, specificity: 4, role_fit: 4 }, verdict: "Good.", strengths: [], gaps: [],
    improved_answer: "Tickets dropped by 35% after my fix.", used_evidence: [] });
  const out = await getFeedback({ resume, jd, question: "Tell me about a bug.", answer: "I fixed a login bug.",
    followUp: "How did you measure it?", followAnswer: "Support tickets dropped by 35% the next week.", provider: ai });
  assert.ok(ai.seen.prompt.includes("<follow_up>") && ai.seen.prompt.includes("<follow_up_answer>"));
  assert.deepEqual(out.unverified_numbers, []); // 35 came from the follow-up answer
});
