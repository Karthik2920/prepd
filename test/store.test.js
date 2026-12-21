import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalize, readStore, writeStore, deleteStore, emptyStore, STORE_LIMITS } from "../engine/store.js";

const tmp = () => mkdtemp(join(tmpdir(), "prepd-store-"));

test("normalize drops unknown fields, caps text and keeps a valid active job", () => {
  const out = normalize({
    resume: { text: "x".repeat(50_000), evil: "<script>" },
    jobs: [{ id: "job-aaaaaa", title: "SWE", jd: "jd", hacker: true, interviews: [{ answers: ["a"], feedback: [{ average: 4 }] }] }],
    activeJobId: "nope", provider: "claude; rm -rf /", extra: 1,
  });
  assert.equal(out.resume.text.length, STORE_LIMITS.resume);
  assert.equal(out.resume.evil, undefined);
  assert.equal(out.extra, undefined);
  assert.equal(out.jobs[0].hacker, undefined);
  assert.equal(out.activeJobId, "job-aaaaaa"); // falls back to a job that exists
  assert.equal(out.provider, ""); // only a plain name is kept
  assert.deepEqual(out.jobs[0].interviews[0].feedback, [{ average: 4 }]);
});

test("normalize trims long lists and repairs bad ids and duplicates", () => {
  const jobs = Array.from({ length: 60 }, (_, i) => ({ id: `job-${String(i).padStart(4, "0")}`, jd: `jd ${i}` }));
  jobs.push({ id: "job-0059", jd: "duplicate" }, { id: "../../etc", jd: "bad id" });
  const out = normalize({ jobs });
  assert.ok(out.jobs.length <= STORE_LIMITS.jobs);
  assert.equal(out.jobs.filter((j) => j.id === "job-0059").length, 1);
  assert.ok(out.jobs.every((j) => /^[A-Za-z0-9-]+$/.test(j.id)));
  assert.deepEqual(normalize(null), emptyStore());
});

test("write then read gives the same data, and the file is private to this user", async () => {
  const dir = await tmp();
  const file = join(dir, "sub", "prepd.json");
  const data = { resume: { text: "Alex" }, jobs: [{ id: "job-123456", jd: "Platform role", chats: [{ messages: [{ role: "user", content: "hi" }] }] }] };
  await writeStore(file, data);
  const back = await readStore(file);
  assert.equal(back.resume.text, "Alex");
  assert.equal(back.jobs[0].chats[0].messages[0].content, "hi");
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await rm(dir, { recursive: true });
});

test("a missing file is a fresh start; a damaged one is kept as .broken, not thrown away", async () => {
  const dir = await tmp();
  const file = join(dir, "prepd.json");
  assert.deepEqual(await readStore(file), emptyStore());
  await writeFile(file, "{ not json");
  assert.deepEqual(await readStore(file), emptyStore());
  assert.equal(await readFile(`${file}.broken`, "utf8"), "{ not json");
  await deleteStore(file);
  await deleteStore(file); // deleting twice is fine
  await rm(dir, { recursive: true });
});
