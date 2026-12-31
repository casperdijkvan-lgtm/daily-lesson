const FIELDS = "id,title,text,category,active,created_at,last_sent_at,flagged_at";
const VIEWS = {
  all: ["All lessons", () => true],
  flagged: ["Flagged", (l) => l.flagged_at],
  waiting: ["Not sent yet", (l) => l.active && !l.last_sent_at],
  sent: ["Sent", (l) => l.last_sent_at],
  off: ["Switched off", (l) => !l.active],
};
const SORTS = {
  created: (a, b) => b.created_at.localeCompare(a.created_at),
  sent: (a, b) => (b.last_sent_at ?? "").localeCompare(a.last_sent_at ?? ""),
  title: (a, b) => a.title.localeCompare(b.title),
  long: (a, b) => b.text.length - a.text.length,
};
let lessons = [], times, devices = 0;
let view = "overview"; // or a key of VIEWS, or "in:<category>"
let open = null; // the lesson in the editor, or "new"
const wide = matchMedia("(min-width: 900px)"); // list and lesson side by side
let scrolled = 0; // where the list was on the phone before a lesson covered it

// An iPad also calls itself a Mac, but it has a touch screen.
document.body.classList.toggle("mac", /^Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2);

function el(tag, props, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function when(iso) {
  const d = new Date(iso), ago = daysAgo(d), time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (ago < 2) return `${ago === 1 ? "yesterday" : "today"} ${time}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
const categories = () => [...new Set(lessons.map((l) => l.category))].sort((a, b) => a.localeCompare(b));
const inView = (v) => lessons.filter(v.startsWith("in:") ? (l) => l.category === v.slice(3) : VIEWS[v][1]);

function shown() {
  const term = $("search").value.trim().toLowerCase();
  return inView(view).filter((l) => `${l.title}\n${l.category}\n${l.text}`.toLowerCase().includes(term)).sort(SORTS[$("sort").value]);
}

// ── Drawing ─────────────────────────────────────────────────────────────────
function render() {
  $("app").dataset.view = view === "overview" ? "overview" : "list";
  $("app").toggleAttribute("data-open", !!open);
  const link = (v, name) => {
    const b = el("button", { type: "button", onclick: () => go(v) }, el("span", {}, name));
    if (v !== "overview") b.append(el("span", {}, String(inView(v).length)));
    if (v === view) b.setAttribute("aria-current", "page");
    return b;
  };
  $("views").replaceChildren(link("overview", "Overview"), ...Object.keys(VIEWS).map((v) => link(v, VIEWS[v][0])),
    el("h2", {}, "Categories"), ...categories().map((c) => link("in:" + c, c)));
  pickCategory();
  if (view === "overview") renderOverview(); else renderList();
}

function renderOverview() {
  const n = times.per_day, waiting = inView("waiting").length, off = inView("off").length;
  const days = Math.ceil(waiting / n);
  const stat = (name, value, note) => el("div", { className: "panel" }, el("dt", {}, name), el("dd", {}, String(value)), el("dd", {}, note));
  const flagged = inView("flagged").length;
  $("stats").replaceChildren(
    ...flagged ? [el("div", { className: "panel flagged" }, el("dt", {}, count(flagged, "flagged lesson")),
      el("dd", {}, el("button", { type: "button", className: "pill plain", onclick: () => { go("flagged"); if (wide.matches) show(shown()[0]); } }, "Review")))] : [],
    stat("Sent today", lessons.filter((l) => l.last_sent_at && daysAgo(l.last_sent_at) === 0).length,
      n ? `${n} a day, ${times.from}–${times.until}` : "Notifications are off"),
    stat("Not sent yet", waiting, !waiting ? "Every lesson has had its turn" : n ? `About ${count(days, "day")} at ${n} a day` : "Notifications are off"),
    stat("Lessons", lessons.length, off ? `${off} switched off` : "All switched on"),
    stat("Devices", devices, devices ? "Receiving notifications" : "Open the app on your iPhone to allow notifications"));

  $("bars").replaceChildren(...categories().map((c) => {
    const all = inView("in:" + c), sent = all.filter((l) => l.last_sent_at).length;
    const fill = el("i");
    fill.style.width = `${(sent / all.length) * 100}%`;
    fill.style.minWidth = sent ? "6px" : "0";
    return el("button", { type: "button", onclick: () => go("in:" + c) }, el("span", {}, c), el("span", {}, `${sent} of ${all.length} sent`), el("span", { className: "track" }, fill));
  }));

  const recent = inView("sent").sort(SORTS.sent).slice(0, 5);
  $("recent").replaceChildren(...recent.map((l) => item(l, () => { go("sent"); show(l); })));
  if (!recent.length) $("recent").append(el("li", { className: "soft", style: "padding: 0 10px 10px" }, "Nothing sent yet."));
}

function renderList() {
  const list = shown(), all = inView(view).length, focused = $("list").contains(document.activeElement);
  $("count").textContent = list.length === all ? count(all, "lesson") : `${list.length} of ${count(all, "lesson")}`;
  $("list").replaceChildren(...list.map((l) => item(l, () => show(l))));
  if (!list.length) $("list").append(el("li", { className: "none" }, $("search").value ? "No lessons found." : "Nothing here."));
  if (focused) $("list").querySelector("[aria-current]")?.focus({ preventScroll: true });
}

function item(l, onclick) {
  const b = el("button", { type: "button", className: l.active ? "item" : "item off", onclick }, el("b", {}, l.title), el("span", { className: "body" }, l.text),
    el("span", { className: "meta" }, `${l.category} · ${l.last_sent_at ? "Sent " + when(l.last_sent_at) : "Not sent yet"}${l.active ? "" : " · Off"}${l.flagged_at ? " · Flagged" : ""}`));
  b.dataset.id = l.id;
  if (l === open) b.setAttribute("aria-current", "true");
  return el("li", {}, b);
}

// ── Editor ──────────────────────────────────────────────────────────────────
const NEW = " new"; // can't be a real category: those never start with a space
function category() {
  if ($("category").value !== NEW) return $("category").value.trim();
  const name = $("category-name").value.trim();
  return categories().find((c) => c.toLowerCase() === name.toLowerCase()) ?? name;
}
// Fills the menu with the categories there are now, and chooses one (or keeps what was chosen).
function pickCategory(c = $("category").value) {
  $("category").replaceChildren(new Option("Choose a category", ""), ...categories().map((c) => new Option(c, c)), new Option("New category…", NEW));
  $("category").value = c;
  if ($("category").selectedIndex < 0) $("category").value = "";
  if (c !== NEW) $("category-name").value = "";
  $("new-category").hidden = c !== NEW;
}
const values = () => ({ title: $("title").value.trim(), text: $("text").value.trim(), category: category() });
function changed() {
  if (!open) return false;
  const v = values();
  if (open === "new") return !!(v.title || v.text || $("texts").value.trim());
  return ["title", "text", "category"].some((k) => v[k] !== open[k].trim());
}
const mayLeave = () => !changed() || confirm("Discard your changes?");

function go(v) {
  if (!mayLeave()) return;
  const bySent = (v) => v === "sent" || v === "flagged";
  if (bySent(v) || bySent(view)) $("sort").value = bySent(v) ? "sent" : "created";
  view = v;
  $("search").value = "";
  edit(null);
  $("list").scrollTop = 0;
  scrollTo(0, 0);
}

function show(l) {
  if (l === open || !mayLeave()) return false;
  if (l === "new" && view === "overview") view = "all";
  edit(l);
  return true;
}

// Fills the editor with a lesson, with nothing for "new", or closes it for null.
function edit(l) {
  if (!open) scrolled = scrollY;
  const wasOpen = open;
  open = l;
  const isNew = l === "new";
  $("editor").hidden = !l;
  $("nothing").hidden = !!l;
  $("switch").hidden = $("facts").hidden = $("delete").hidden = isNew;
  $("several").hidden = !isNew;
  several(false);
  $("texts").value = "";
  $("title").value = l?.title ?? "";
  $("text").value = l?.text ?? "";
  pickCategory(l?.category ?? (view.startsWith("in:") ? view.slice(3) : ""));
  $("flag").hidden = true;
  if (l && !isNew) facts();
  render();
  for (const t of [$("text"), $("texts")]) { t.style.height = ""; grow(t); }
  saveButton();
  $("detail").scrollTop = 0;
  if (l) scrollTo(0, 0); else if (wasOpen) scrollTo(0, scrolled);
}

function facts() {
  $("active").checked = open.active;
  $("flag").hidden = !open.flagged_at;
  if (open.flagged_at) $("flagged").textContent = `Flagged ${when(open.flagged_at)}.`;
  const rows = [["Last sent", open.last_sent_at ? when(open.last_sent_at) : "not yet"], ["Added", when(open.created_at)], ["Length", count(open.text.trim().split(/\s+/).length, "word")]];
  $("facts").replaceChildren(...rows.flatMap(([a, b]) => [el("dt", {}, a), el("dd", {}, b)]));
}

const grow = (t) => { if (t.scrollHeight > t.clientHeight) t.style.height = t.scrollHeight + 4 + "px"; };

function several(on) {
  $("many").hidden = !on;
  $("one").hidden = on;
  $("several").textContent = on ? "Add just one" : "Add several at once";
  saveButton();
}

const parse = () => $("texts").value.split(/^\s*---\s*$/m).map((t) => t.trim()).filter(Boolean).map((t) => {
  const [title, ...rest] = t.split("\n");
  return { title: title.trim(), text: rest.join("\n").trim() };
});

function saveButton() {
  const n = $("many").hidden ? 1 : parse().length;
  $("save").textContent = open !== "new" ? (open?.flagged_at ? "Save and remove flag" : "Save") : n === 1 ? "Add lesson" : `Add ${count(n, "lesson")}`;
  $("save").disabled = !changed();
  $("keep").disabled = changed();
}

async function save() {
  const { category, ...one } = values();
  const items = $("many").hidden ? [one] : parse();
  if (!items.length) return;
  for (const { title, text } of items) {
    if (!title || !text) return say(items.length > 1 || !$("many").hidden ? `No lesson below the title “${title.slice(0, 40)}”.` : "A lesson needs a title and a text.");
    if (title.length > 100) return say(`This title is longer than 100 characters: “${title.slice(0, 40)}…”`);
  }
  if (!category) {
    const isNew = $("category").value === NEW;
    $(isNew ? "category-name" : "category").focus();
    return say(isNew ? "Give the new category a name." : "Choose a category first.");
  }
  const target = open;
  if (target !== "new") {
    const store = async (more) => {
      await change(target, { ...one, category, ...more });
      if (open === target) pickCategory(category);
    };
    if (target.flagged_at) return handle(target, "Saved.", () => store({ flagged_at: null }));
    await store();
    return say("Saved.");
  }
  const added = ok(await db.from("lesson_items").insert(items.map((i) => ({ ...i, category }))).select(FIELDS));
  lessons.unshift(...added);
  if (open === "new") {
    edit("new"); // empty again, ready for the next one
    pickCategory(category);
  } else render();
  say(added.length === 1 ? "Lesson added." : `${added.length} lessons added.`);
}

async function change(l, fields) {
  Object.assign(l, ok(await db.from("lesson_items").update(fields).eq("id", l.id).select(FIELDS).single()));
  render();
  if (open === l) { facts(); saveButton(); }
}

async function remove(l) {
  ok(await db.from("lesson_items").delete().eq("id", l.id));
  lessons = lessons.filter((x) => x !== l);
  if (open === l) edit(null); else render();
}

// Deals with a flagged lesson. In the list of flagged lessons the next one opens by itself.
async function handle(l, done, work) {
  const list = shown(), at = list.indexOf(l), next = list[at + 1] ?? list[at - 1] ?? null;
  await work();
  if (view === "flagged" && (open === l || !open)) edit(next);
  const left = inView("flagged").length;
  say(`${done} ${left ? `${count(left, "flagged lesson")} left.` : "No flagged lessons left."}`);
}

// ── Notification times ──────────────────────────────────────────────────────
const timesForm = () => ({ from: $("from").value, until: $("until").value, per_day: +$("per-day").value });
const timesChanged = () => { const t = timesForm(); return Object.keys(t).some((k) => t[k] !== times[k]); };
const minutes = (t) => t.split(":")[0] * 60 + +t.split(":")[1];

async function saveTimes() {
  const t = timesForm(), room = minutes(t.until) - minutes(t.from);
  if (room <= 0) return say("The end time must be later than the start time.");
  if (room < 15 * Math.max(t.per_day, 1)) return say("Too little time: every lesson needs at least 15 minutes.");
  ok(await db.rpc("lesson_save_times", { p_from: t.from, p_until: t.until, p_per_day: t.per_day }));
  times = t;
  render();
  say(t.per_day ? "Saved. This applies from today." : "Saved. You won't get lessons until you change this.");
}

async function sendNow() {
  const id = ok(await db.rpc("lesson_send_now"));
  if (!id) return say("There are no lessons to send.");
  const l = lessons.find((l) => l.id === id);
  if (l) l.last_sent_at = new Date().toISOString();
  render();
  say(l ? `Sent: “${l.title}”` : "Sent to your phone.");
}

// ── Start ───────────────────────────────────────────────────────────────────
async function load(mayApply = () => true) {
  const [list, t, d] = (await Promise.all([
    db.from("lesson_items").select(FIELDS).order("created_at", { ascending: false }).order("id"),
    db.rpc("lesson_times"),
    db.from("lesson_devices").select("id"),
  ])).map(ok);
  if (!mayApply()) return;
  lessons = list;
  times = t;
  devices = d.length;
  $("from").value = t.from;
  $("until").value = t.until;
  $("per-day").value = t.per_day;
  if (open && open !== "new") {
    open = lessons.find((l) => l.id === open.id) ?? null;
    if (!open) return edit(null);
    for (const k of ["title", "text"]) $(k).value = open[k];
    pickCategory(open.category);
    facts();
    saveButton();
  }
  render();
}

// Arrow keys walk through the list as it is shown.
function step(by) {
  const list = shown(), at = list.indexOf(open), next = list[at < 0 ? 0 : at + by];
  if (!next || !show(next)) return;
  const b = $("list").querySelector("[aria-current]");
  b.focus({ preventScroll: true });
  b.scrollIntoView({ block: "nearest" });
}

function create() {
  if (show("new") || open === "new") $("title").focus();
}

function onKey(e) {
  if ((e.metaKey || e.ctrlKey) && e.key === "s" && open) { e.preventDefault(); if (changed()) $("editor").requestSubmit(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "Escape" && open) { e.preventDefault(); if (mayLeave()) edit(null); return; }
  const typing = e.target.closest("input, textarea, select"), arrow = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (arrow && view !== "overview" && (!typing || typing === $("search"))) { e.preventDefault(); step(arrow); return; }
  if (typing) return;
  if (e.key === "n") { e.preventDefault(); create(); }
  if (e.key === "/") { e.preventDefault(); if (view === "overview") go("all"); $("search").focus(); }
}

withLogin(async () => {
  await load();
  $("search").oninput = $("sort").onchange = renderList;
  $("create").onclick = create;
  $("close").onclick = () => { if (mayLeave()) edit(null); };
  $("several").onclick = () => several($("many").hidden);
  $("editor").oninput = (e) => { if (e.target.matches("textarea")) grow(e.target); saveButton(); };
  $("category").onchange = () => {
    pickCategory();
    if ($("category").value === NEW) $("category-name").focus();
  };
  $("editor").onsubmit = attempt(async (e) => { e.preventDefault(); await save(); });
  $("active").onchange = attempt(async () => {
    const l = open, active = $("active").checked;
    $("active").checked = l.active; // until the server confirms
    await change(l, { active });
  });
  $("delete").onclick = attempt(async () => {
    const l = open;
    if (!confirm(`Delete “${l.title}”? This can't be undone.`)) return;
    if (l.flagged_at) return handle(l, "Deleted.", () => remove(l));
    await remove(l);
    say("Deleted.");
  });
  $("keep").onclick = attempt(async () => { const l = open; await handle(l, "Flag removed.", () => change(l, { flagged_at: null })); });
  $("times").onsubmit = attempt(async (e) => { e.preventDefault(); await saveTimes(); });
  $("send").onclick = attempt(sendNow);
  $("signout").onclick = attempt(async () => { ok(await db.auth.signOut({ scope: "local" })); location.reload(); });
  addEventListener("keydown", onKey);
  addEventListener("beforeunload", (e) => { if (changed()) e.preventDefault(); });
  // The page can stay open for days: fetch what changed when you come back to it.
  document.addEventListener("visibilitychange", () => {
    const idle = () => !document.hidden && !changed() && !timesChanged();
    if (idle()) load(idle).catch(() => {}); // no connection yet: keep what is there
  });
});

let fade;
new MutationObserver(() => {
  clearTimeout(fade);
  if ($("status").textContent) fade = setTimeout(() => say(""), 5000);
}).observe($("status"), { childList: true });
