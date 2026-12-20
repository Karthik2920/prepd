import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractResumeText, detectFormat } from "../engine/extract/resume-file.js";
import { checkJobUrl, extractJobPosting, fetchJobPosting, canonicalJobUrl, needsBrowser, readJobFromPage } from "../engine/extract/job-page.js";

const fixture = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const LINE = "Fixed a login bug affecting 300 users by adding input validation and a regression test.";

// ---------- resume files ----------
for (const [file, format] of [["resume.pdf", "pdf"], ["resume.docx", "docx"], ["resume.doc", "doc"]]) {
  test(`reads the resume text out of a ${format} file`, async () => {
    const out = await extractResumeText({ name: file, bytes: fixture(file) });
    assert.equal(out.format, format);
    assert.ok(out.text.startsWith("Alex Morgan"), out.text.slice(0, 40));
    assert.ok(out.text.replace(/\s+/g, " ").includes(LINE));
  });
}

test("file type comes from the content, not the name", async () => {
  const out = await extractResumeText({ name: "resume.doc", bytes: fixture("resume.pdf") });
  assert.equal(out.format, "pdf");
  assert.equal(detectFormat(new TextEncoder().encode("plain resume text\nline two")), "txt");
});

test("a scanned PDF with no text gets a clear message", async () => {
  await assert.rejects(extractResumeText({ name: "scan.pdf", bytes: fixture("scanned.pdf") }), (err) => err.code === "bad_input" && /scanned/.test(err.message));
});

test("unknown and oversized files are refused", async () => {
  await assert.rejects(extractResumeText({ name: "x.bin", bytes: new Uint8Array([0, 1, 2, 3, 0, 255, 254, 0]) }), { code: "bad_input" });
  await assert.rejects(extractResumeText({ name: "big.pdf", bytes: new Uint8Array(11 * 1024 * 1024) }), /over 10 MB/);
});

// ---------- job links ----------
test("only public web links are allowed", () => {
  assert.equal(checkJobUrl("https://boards.greenhouse.io/acme/jobs/1").hostname, "boards.greenhouse.io");
  for (const bad of ["file:///etc/passwd", "http://localhost:3000", "http://192.168.1.1/admin", "http://10.0.0.5", "http://[::1]/", "http://router", "not a link"]) {
    assert.throws(() => checkJobUrl(bad), { code: "bad_input" }, bad);
  }
});

const DESC = "<p>Build internal APIs.</p><ul><li>Python or another backend language</li><li>REST API design</li></ul>" + "<p>We value clear communication and testing.</p>".repeat(8);

test("structured JobPosting data is preferred: exact title, company and description", () => {
  const html = `<html><head><title>Careers</title>
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"x"},
      {"@type":"JobPosting","title":"Software Engineer I","hiringOrganization":{"@type":"Organization","name":"Northwind Labs"},
       "description":${JSON.stringify(DESC)}}]}</script></head>
    <body><nav>Home Jobs About</nav><main>Apply now</main></body></html>`;
  const out = extractJobPosting(html);
  assert.equal(out.source, "structured");
  assert.ok(out.text.startsWith("Software Engineer I at Northwind Labs"));
  assert.ok(out.text.includes("- Python or another backend language"));
  assert.ok(!out.text.includes("Home Jobs About"));
});

test("without structured data, the page's main text is used and menus are dropped", () => {
  const html = `<html><head><title>Engineer</title><script>track()</script></head><body>
    <nav>Home Jobs</nav><main><h1>Platform Engineer</h1>${DESC}</main><footer>© Acme</footer></body></html>`;
  const out = extractJobPosting(html);
  assert.equal(out.source, "page");
  assert.ok(out.text.startsWith("Platform Engineer"));
  assert.ok(!/track\(\)|Home Jobs|© Acme/.test(out.text));
});

test("fetching a posting returns the text and where it came from", async () => {
  const html = `<main><h1>Platform Engineer</h1>${DESC}</main>`;
  const out = await fetchJobPosting("https://jobs.example.com/123", async (href) => {
    const r = new Response(html, { headers: { "content-type": "text/html" } });
    Object.defineProperty(r, "url", { value: href });
    return r;
  });
  assert.equal(out.host, "jobs.example.com");
  assert.ok(out.text.includes("REST API design"));
});

test("login walls and errors say to open the link and paste", async () => {
  const wall = async () => new Response("<main>Sign in to see this job. Join now.</main>", { headers: { "content-type": "text/html" } });
  await assert.rejects(fetchJobPosting("https://careers.example.com/jobs/1", wall), (err) => err.code === "not_readable" && /paste it here/.test(err.message));
  const forbidden = async () => new Response("no", { status: 403 });
  await assert.rejects(fetchJobPosting("https://example.com/job", forbidden), { code: "not_readable" });
});

test("a redirect to a local address is refused", async () => {
  const sneaky = async () => {
    const r = new Response(`<main>${DESC}</main>`, { headers: { "content-type": "text/html" } });
    Object.defineProperty(r, "url", { value: "http://192.168.1.1/admin" });
    return r;
  };
  await assert.rejects(fetchJobPosting("https://short.link/x", sneaky), { code: "bad_input" });
});

// ---------- sites that need the user's own sign-in ----------
test("every shape of LinkedIn link leads to that job's own page", () => {
  const want = "https://www.linkedin.com/jobs/view/4503393231/";
  assert.equal(canonicalJobUrl("https://www.linkedin.com/jobs/search-results/?currentJobId=4503393231&eBP=CwEAAA"), want);
  assert.equal(canonicalJobUrl("https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4503393231"), want);
  assert.equal(canonicalJobUrl("https://www.linkedin.com/jobs/view/software-engineer-at-acme-4503393231?trk=x"), want);
  assert.equal(canonicalJobUrl("https://jobs.lever.co/acme/123"), "https://jobs.lever.co/acme/123"); // others untouched
});

test("LinkedIn isn't fetched in the background: it goes to Prepd's browser", async () => {
  assert.equal(needsBrowser(new URL("https://www.linkedin.com/jobs/view/1/")), true);
  assert.equal(needsBrowser(new URL("https://boards.greenhouse.io/x")), false);
  let called = false;
  await assert.rejects(fetchJobPosting("https://www.linkedin.com/jobs/view/1/", async () => { called = true; }), { code: "needs_browser" });
  assert.equal(called, false); // no request was made
});

test("reads the description from a signed-in LinkedIn job page", () => {
  const html = `<html><body><nav>Home My Network Jobs</nav>
    <h1 class="job-details-jobs-unified-top-card__job-title">Platform Engineer</h1>
    <div class="job-details-jobs-unified-top-card__company-name">Northwind Labs</div>
    <div id="job-details"><h2>About the job</h2>${DESC}</div>
    <aside>People also viewed</aside></body></html>`;
  const out = readJobFromPage(html, "https://www.linkedin.com/jobs/view/1/");
  assert.equal(out.source, "site");
  assert.equal(out.host, "www.linkedin.com");
  assert.ok(out.text.startsWith("Platform Engineer at Northwind Labs"));
  assert.ok(out.text.includes("- REST API design") && !out.text.includes("People also viewed"));
});

test("an Indeed page is read from its description box", () => {
  const out = extractJobPosting(`<h1>Data Analyst</h1><div id="jobDescriptionText">${DESC}</div><footer>Cookies</footer>`);
  assert.equal(out.source, "site");
  assert.ok(out.text.startsWith("Data Analyst") && !out.text.includes("Cookies"));
});

test("a sign-in page in Prepd's browser says what to do next", () => {
  assert.throws(() => readJobFromPage("<main>Sign in to LinkedIn. Join now.</main>", "https://www.linkedin.com/login"), (e) => e.code === "not_readable" && /Sign in if asked/.test(e.message));
});
