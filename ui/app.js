// The window's code. It can only reach the engine through window.rehearse (see preload.cjs).
// All text from the AI is shown with textContent, never as HTML, so it can't inject markup or scripts.
const $ = (sel) => document.querySelector(sel);

// Make an element with text content and an optional class.
function el(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Call the engine; throw a normal Error (with .code) if it failed.
async function call(name, input) {
  const r = await window.rehearse[name](input);
  if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
  return r.data;
}

// ---------- AI connections ----------
async function loadProviders() {
  const list = $("#providers");
  const select = $("#provider");
  list.replaceChildren(el("li", "Checking…", "muted"));
  const providers = await call("detectProviders");

  list.replaceChildren(...providers.map((p) => {
    const ready = p.installed && p.signedIn;
    const li = el("li");
    const name = el("span", `${p.label}`, "name");
    if (p.id !== "mock") name.append(el("span", ` via ${p.via}`, "muted"));
    const status = ready ? "Ready" : p.installed ? "Not signed in" : "Not installed";
    li.append(name, el("span", status, `chip ${ready ? "ok" : "warn"}`));
    if (!ready && p.setup) li.append(el("p", p.setup, "muted setup"));
    return li;
  }));

  const ready = providers.filter((p) => p.installed && p.signedIn);
  select.replaceChildren(...ready.map((p) => {
    const opt = el("option", p.label);
    opt.value = p.id;
    return opt;
  }));
  $("#run-sample").disabled = ready.length === 0;
}

// ---------- Sample fit analysis ----------
const STATUS_ICON = { met: "✅", partial: "🟡", missing: "❌" };

async function runSample() {
  const box = $("#result");
  const button = $("#run-sample");
  const provider = $("#provider").value;
  button.disabled = true;
  box.dataset.state = "busy";
  box.replaceChildren(el("p", provider === "mock" ? "Analysing…" : "Analysing… real AI takes about 15 seconds.", "muted"));
  try {
    const { resume, jd } = await call("sample");
    const fit = await call("analyzeFit", { resume, jd, provider });
    if (!fit.input_ok) {
      box.replaceChildren(el("p", fit.input_problem, "warn-text"));
    } else {
      const score = el("p", "", "score");
      score.append(el("strong", `${fit.match_score}%`), ` match · ${fit.counts.met} met · ${fit.counts.partial} partial · ${fit.counts.missing} missing`);
      const list = el("ul", "", "reqs");
      for (const r of fit.requirements) {
        const li = el("li", `${STATUS_ICON[r.status]} ${r.requirement}`);
        if (r.evidence[0]) li.append(el("span", `“${r.evidence[0]}”`, "proof"));
        list.append(li);
      }
      box.replaceChildren(score, el("p", fit.summary), list);
    }
  } catch (err) {
    box.replaceChildren(el("p", err.message, "warn-text"));
  } finally {
    box.dataset.state = "done";
    button.disabled = false;
  }
}

$("#refresh").addEventListener("click", loadProviders);
$("#run-sample").addEventListener("click", runSample);
loadProviders().catch((err) => $("#providers").replaceChildren(el("li", err.message, "warn-text")));
