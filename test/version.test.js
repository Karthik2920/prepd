import { test } from "node:test";
import assert from "node:assert/strict";
import { isNewer, versionIn } from "../engine/version.js";
test("only a really newer version counts", () => {
  assert.equal(isNewer("1.0.10", "1.0.9"), true); assert.equal(isNewer("2.0.0", "1.9.9"), true);
  for (const v of ["1.0.9", "1.0.8", "0.9.99", "", "latest", "1.0"]) assert.equal(isNewer(v, "1.0.9"), false);
});
test("a page that isn't a version is ignored", () => {
  assert.equal(versionIn('{"version":"1.0.2"}'), "1.0.2");
  for (const t of ["<html>", "null", "{}", '{"version":"<b>9.9.9"}', '{"version":5}']) assert.equal(versionIn(t), "");
});
