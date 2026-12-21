import { test } from "node:test";
import assert from "node:assert/strict";
import { atsCheck } from "../engine/ats.js";

test("ATS check finds the job's key terms in the resume, missing must-haves first", () => {
  const out = atsCheck("Built REST APIs in Python with PostgreSQL. Wrote automated tests.", [
    { requirement: "Experience designing and building REST APIs", importance: "must_have" },
    { requirement: "Working knowledge of SQL and relational databases", importance: "must_have" },
    { requirement: "Familiarity with Kubernetes", importance: "nice_to_have" },
  ]);
  const terms = Object.fromEntries(out.terms.map((t) => [t.term, t.found]));
  assert.equal(terms.rest, true);
  assert.equal(terms.api, true); // "APIs" -> "api" on both sides
  assert.equal(terms.sql, false);
  assert.equal(terms.kubernetes, false);
  assert.equal(terms.designing, undefined); // verbs are not keywords
  assert.equal(terms.experience, undefined); // generic words are not keywords
  assert.deepEqual(out.terms[0], { term: "sql", must: true, found: false }); // missing must-haves lead
  assert.equal(out.percent, Math.round((out.found / out.total) * 100));
});

test("everyday words from long job lines are not counted as keywords", () => {
  const out = atsCheck("Python", [{ requirement: "0-2 years of professional software engineering experience, internships count", importance: "must_have" }]);
  assert.deepEqual(out.terms.map((t) => t.term).sort(), ["engineering", "software"]);
});
