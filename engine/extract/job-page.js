// Fetch a job posting from a link and pull out its description.
// First choice: the structured "JobPosting" data most job sites embed for Google Jobs
// (exact title, company and description). Fallback: the page's main text.
import { parse } from "node-html-parser";
import { AiError } from "../errors.js";
import { tidyText } from "./resume-file.js";

const MAX_HTML_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 12_000;

// Only real web links. Nothing on this computer or the local network: a pasted link
// should never be able to make Prepd poke at your router or other machines.
export function checkJobUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || "").trim());
  } catch {
    throw new AiError("bad_input", "That doesn't look like a link. It should start with https://");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new AiError("bad_input", "Only web links (https://…) can be fetched.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const local =
    host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host) || !host.includes(".") && !host.includes(":");
  if (local) throw new AiError("bad_input", "Prepd only fetches public job pages, not addresses on your computer or network.");
  return url;
}

// Sites that only show postings to signed-in people, and block automated reads.
// For these, Prepd opens the posting in its own browser window so the user can sign in.
const LOGIN_SITES = [/(^|\.)linkedin\.com$/, /(^|\.)glassdoor\.[a-z.]+$/];
export function needsBrowser(url) {
  const host = new URL(url).hostname.toLowerCase();
  return LOGIN_SITES.some((re) => re.test(host));
}

// LinkedIn links come in many shapes (search results with ?currentJobId=, /jobs/view/<id>,
// collections). They all point at one job: go straight to that job's own page.
export function canonicalJobUrl(raw) {
  const url = new URL(raw);
  if (/(^|\.)linkedin\.com$/.test(url.hostname)) {
    const id = url.searchParams.get("currentJobId") || (url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/) || [])[1];
    if (id && /^\d+$/.test(id)) return `https://www.linkedin.com/jobs/view/${id}/`;
  }
  return url.href;
}

// Where the big job sites put the description, when a page has no structured data.
const SITE_SELECTORS = [
  "#job-details", ".jobs-description__content", ".jobs-box__html-content", ".show-more-less-html__markup", // LinkedIn
  "#jobDescriptionText",                                         // Indeed
  '[data-automation-id="jobPostingDescription"]',                 // Workday
  ".jobDescriptionContent", '[class*="JobDetails_jobDescription"]', // Glassdoor
  '[class*="job-description"]', '[class*="jobDescription"]', '[id*="job-description"]',
];
const TITLE_SELECTORS = [".job-details-jobs-unified-top-card__job-title", ".top-card-layout__title", '[data-automation-id="jobPostingHeader"]', "h1"];
const COMPANY_SELECTORS = [".job-details-jobs-unified-top-card__company-name", ".topcard__org-name-link", '[data-testid="inlineHeader-companyName"]'];

// HTML (a fragment or a page) to readable text, keeping line breaks for blocks and list items.
export function htmlToText(html) {
  const root = parse(String(html || ""), { blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  for (const li of root.querySelectorAll("li")) li.insertAdjacentHTML("afterbegin", "- ");
  for (const br of root.querySelectorAll("br")) br.replaceWith("\n");
  for (const block of root.querySelectorAll("p,div,li,h1,h2,h3,h4,h5,h6,section,article,ul,ol,tr")) block.insertAdjacentHTML("afterend", "\n");
  return tidyText(decodeEntities(root.textContent));
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

// Find a JobPosting object anywhere in the page's JSON-LD blocks.
function findJobPosting(root) {
  const isJob = (o) => o && typeof o === "object" && [].concat(o["@type"] || []).includes("JobPosting");
  const visit = (o) => {
    if (!o || typeof o !== "object") return null;
    if (isJob(o)) return o;
    for (const v of Array.isArray(o) ? o : Object.values(o)) {
      const hit = visit(v);
      if (hit) return hit;
    }
    return null;
  };
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const hit = visit(JSON.parse(s.textContent));
      if (hit) return hit;
    } catch {
      // a broken JSON-LD block: try the next one
    }
  }
  return null;
}

// Pure function (no network), so it's easy to test: page HTML in, posting out.
export function extractJobPosting(html) {
  const root = parse(String(html || ""));
  const job = findJobPosting(root);
  if (job && job.description) {
    const title = String(job.title || "").trim();
    const org = job.hiringOrganization;
    const company = String((org && (org.name || org)) || "").trim();
    // The description is usually HTML, sometimes HTML that was escaped once more.
    let desc = String(job.description);
    if (/&lt;\w+/.test(desc)) desc = decodeEntities(desc);
    const heading = [title, company && `at ${company}`].filter(Boolean).join(" ");
    return { source: "structured", title, company, text: tidyText(`${heading}\n\n${htmlToText(desc)}`) };
  }

  // Next: a known job site's description box.
  const first = (sels) => sels.map((q) => root.querySelector(q)).find((n) => n && n.textContent.trim());
  const box = first(SITE_SELECTORS);
  if (box && box.textContent.trim().length > 200) {
    const title = tidyText(first(TITLE_SELECTORS)?.textContent || "");
    const company = tidyText(first(COMPANY_SELECTORS)?.textContent || "");
    const heading = [title, company && `at ${company}`].filter(Boolean).join(" ");
    return { source: "site", title, company, text: tidyText(`${heading}\n\n${htmlToText(box.innerHTML)}`) };
  }

  // Fallback: the main readable part of the page, without menus, footers and scripts.
  for (const junk of root.querySelectorAll("script,style,noscript,svg,nav,header,footer,form,iframe,button,aside,[aria-hidden=true]")) junk.remove();
  const main = root.querySelector("main") || root.querySelector("article") || root.querySelector('[role="main"]') || root.querySelector("body") || root;
  const title = tidyText(root.querySelector("title")?.textContent || "");
  return { source: "page", title, company: "", text: htmlToText(main.innerHTML) };
}

// A page that is mostly "sign in" / "enable JavaScript" didn't give us the posting.
function looksBlocked(text) {
  if (text.length < 300) return true;
  const head = text.slice(0, 1500).toLowerCase();
  return text.length < 1200 && /(sign in|log in|join now|enable javascript|verify you are human|access denied|captcha)/.test(head);
}

// For a page the user has open in Prepd's browser: same extraction, same "is this really a job?" check.
export function readJobFromPage(html, pageUrl) {
  const posting = extractJobPosting(html);
  if (looksBlocked(posting.text)) {
    throw new AiError("not_readable", "No job description on this page yet. Sign in if asked, open the job itself, then try again.");
  }
  const limit = 8_000;
  const host = new URL(pageUrl).hostname;
  return { ...posting, text: posting.text.slice(0, limit), truncated: posting.text.length > limit, url: pageUrl, host };
}

// fetchImpl: Electron's net.fetch in the app (uses the system's network settings), a fake in tests.
export async function fetchJobPosting(rawUrl, fetchImpl = fetch) {
  const url = checkJobUrl(rawUrl);
  if (needsBrowser(url)) {
    throw new AiError("needs_browser", `${url.hostname.replace(/^www\./, "")} only shows jobs to signed-in people, so Prepd will open it in its own browser window.`);
  }
  const blocked = () => new AiError("not_readable", `${url.hostname} didn't let Prepd read this posting (it may need a login). Open the link, copy the job description, and paste it here.`);

  let res;
  try {
    res = await fetchImpl(url.href, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
  } catch (err) {
    const timedOut = err && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new AiError(timedOut ? "timeout" : "not_readable", timedOut ? `${url.hostname} took too long to respond.` : `Prepd couldn't reach ${url.hostname}. Check the link, or paste the description instead.`, String(err && err.message));
  }
  // Redirects can lead anywhere: check the final address too.
  if (res.url) checkJobUrl(res.url);
  if (!res.ok) throw blocked();
  if (!/html|xml/i.test(res.headers.get("content-type") || "text/html")) throw new AiError("not_readable", "That link isn't a web page. Paste the description instead.");

  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_HTML_BYTES) { await reader.cancel(); break; } // enough: postings are small
    chunks.push(value);
  }
  const html = new TextDecoder("utf-8").decode(Buffer.concat(chunks));

  const posting = extractJobPosting(html);
  if (looksBlocked(posting.text)) throw blocked();
  const limit = 8_000;
  return { ...posting, text: posting.text.slice(0, limit), truncated: posting.text.length > limit, url: res.url || url.href, host: new URL(res.url || url.href).hostname };
}
