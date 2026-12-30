const FIELDS = "id,title,text,category,active";
let lessons = [];

function render() {
  const term = $("search").value.trim().toLowerCase();
  const shown = lessons.filter((l) => `${l.title}\n${l.category}\n${l.text}`.toLowerCase().includes(term));
  $("count").textContent = `${lessons.filter((l) => l.active).length} of ${lessons.length} on`;
  const names = [...new Set(lessons.map((l) => l.category))].sort((a, b) => a.localeCompare(b));
  $("categories").replaceChildren(...names.map((n) => new Option("", n)));
  $("list").replaceChildren(...shown.map(card));
}

function card(l) {
  const li = $("card").content.firstElementChild.cloneNode(true);
  const get = (c) => li.querySelector("." + c);
  li.classList.toggle("off", !l.active);
  get("category").textContent = l.category;
  get("title").textContent = l.title;
  get("body").textContent = l.text;
  get("active").checked = l.active;
  get("active").onchange = attempt(async (e) => {
    const active = e.target.checked;
    e.target.checked = l.active; // until the server confirms
    await change(l, { active });
  });
  get("edit").onclick = () => {
    get("view").hidden = true;
    get("editor").hidden = false;
    get("input-title").value = l.title;
    get("input").value = l.text;
    get("input-category").value = l.category;
    get("input").style.height = Math.min(get("input").scrollHeight + 4, innerHeight * 0.6) + "px";
    get("input").focus();
  };
  get("cancel").onclick = render;
  get("save").onclick = attempt(async () => {
    const title = get("input-title").value.trim();
    if (!title) return say("A lesson needs a title.");
    const text = get("input").value.trim();
    if (!text) return say("A lesson can't be empty. Use Delete to remove it.");
    const category = get("input-category").value.trim();
    if (!category) return say("A lesson needs a category.");
    await change(l, { title, text, category });
    say("Saved.");
  });
  get("delete").onclick = attempt(async () => {
    if (!confirm("Delete this lesson? This can't be undone.")) return;
    ok(await db.from("lesson_items").delete().eq("id", l.id));
    lessons = lessons.filter((x) => x !== l);
    render();
    say("Deleted.");
  });
  return li;
}

async function change(l, fields) {
  Object.assign(l, ok(await db.from("lesson_items").update(fields).eq("id", l.id).select(FIELDS).single()));
  render();
}

async function addLessons(items) {
  const added = ok(await db.from("lesson_items").insert(items).select(FIELDS));
  lessons.unshift(...added);
  render();
  return added.length;
}

withLogin(async () => {
  lessons = ok(await db.from("lesson_items").select(FIELDS).order("created_at", { ascending: false }).order("id"));
  render();
  $("search").oninput = render;
  $("add").onsubmit = attempt(async (e) => {
    e.preventDefault();
    const texts = $("new").value.split(/^\s*---\s*$/m).map((t) => t.trim()).filter(Boolean);
    if (!texts.length) return;
    const category = $("category").value.trim();
    if (!category) return say("Choose a category first.");
    const items = texts.map((t) => {
      const [title, ...rest] = t.split("\n");
      return { title: title.trim(), text: rest.join("\n").trim(), category };
    });
    const bad = items.find((i) => !i.text || i.title.length > 100);
    if (bad) return say(`${bad.text ? "Title is longer than 100 characters" : "No lesson below the title"}: “${bad.title.slice(0, 40)}”`);
    const n = await addLessons(items);
    $("new").value = "";
    say(n === 1 ? "Lesson added." : `${n} lessons added.`);
  });
  $("send").onclick = attempt(async () => {
    const id = ok(await db.rpc("lesson_send_now"));
    say(id ? "Sent to your phone." : "There are no lessons switched on.");
  });
  const minutes = (t) => t.split(":")[0] * 60 + +t.split(":")[1];
  $("times").onsubmit = attempt(async (e) => {
    e.preventDefault();
    const from = $("from").value, until = $("until").value, n = +$("per-day").value, room = minutes(until) - minutes(from);
    if (room <= 0) return say("The end time must be later than the start time.");
    if (room < 15 * Math.max(n, 1)) return say("Too little time: every lesson needs at least 15 minutes.");
    ok(await db.rpc("lesson_save_times", { p_from: from, p_until: until, p_per_day: n }));
    say(n ? "Saved. This applies from today." : "Saved. You won't get lessons until you change this.");
  });
  $("signout").onclick = attempt(async () => { ok(await db.auth.signOut({ scope: "local" })); location.reload(); });
  const times = ok(await db.rpc("lesson_times"));
  $("from").value = times.from;
  $("until").value = times.until;
  $("per-day").value = times.per_day;
});
