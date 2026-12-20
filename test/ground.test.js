// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { isGrounded, groundedOnly, numbersIn, unverifiedNumbers } from "../engine/ground.js";

const resume = `• Built Python and FastAPI integrations that cut manual intake work by 35%.
Led a team of 4 engineers. Processed 1,200 claims/day — don’t-miss SLAs.`;

test("exact quote is grounded", () => {
  assert.ok(isGrounded("Built Python and FastAPI integrations", resume));
});

test("case, curly quotes and bullets don't matter", () => {
  assert.ok(isGrounded("built python and fastapi INTEGRATIONS", resume));
  assert.ok(isGrounded("don't-miss SLAs", resume));
});

test("quote shortened with ... is grounded when every piece exists", () => {
  assert.ok(isGrounded("Built Python ... cut manual intake work", resume));
});

test("invented quote is rejected", () => {
  assert.equal(isGrounded("Led a team of 12 engineers", resume), false);
  assert.equal(isGrounded("Built Kubernetes operators", resume), false);
  assert.equal(isGrounded("", resume), false);
});

test("groundedOnly drops invented quotes and non-strings", () => {
  assert.deepEqual(groundedOnly(["Led a team of 4 engineers", "Won a Nobel prize", 42], resume), ["Led a team of 4 engineers"]);
  assert.deepEqual(groundedOnly(null, resume), []);
});

test("numbersIn skips placeholders and normalises commas", () => {
  assert.deepEqual(numbersIn("Saved 1,200 hours [your result: e.g. 30%] in 2024"), ["1200", "2024"]);
});

test("unverifiedNumbers flags only numbers not in the sources", () => {
  const improved = "I led 4 engineers, cut intake work by 35% and handled 1,200 claims, saving $50k [add your number].";
  assert.deepEqual(unverifiedNumbers(improved, resume), ["50"]);
});

test("numbers from the candidate's own answer count as known", () => {
  assert.deepEqual(unverifiedNumbers("We shipped in 6 weeks.", resume, "it took about 6 weeks"), []);
});

test("version names and product names are not amounts", () => {
  assert.deepEqual(numbersIn("Moved /v1 to /v2 on S3 with OAuth2, saving $50k and 10x faster."), ["50", "10"]);
});

test("HTTP status codes are skipped only in answers about an API", () => {
  const api = "POST /v1/items returns 201, a conflict returns 409, and it cut latency by 37%.";
  assert.deepEqual(unverifiedNumbers(api, resume), ["37"]);
  assert.deepEqual(unverifiedNumbers("I resolved 404 tickets in my first month.", resume), ["404"]);
});
