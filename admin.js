let lessons = [];

function render() {
  const term = $("search").value.trim().toLowerCase();
  const shown = lessons.filter((l) => l.text.toLowerCase().includes(term));
  $("count").textContent = `${lessons.filter((l) => l.active).length} of ${lessons.length} on`;
  $("list").replaceChildren(...shown.map(card));
}

function card(l) {
  const li = $("card").content.firstElementChild.cloneNode(true);
  const get = (c) => li.querySelector("." + c);
  li.classList.toggle("off", !l.active);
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
    get("input").value = l.text;
    get("input").style.height = Math.min(get("input").scrollHeight + 4, innerHeight * 0.6) + "px";
    get("input").focus();
  };
  get("cancel").onclick = render;
  get("save").onclick = attempt(async () => {
    const text = get("input").value.trim();
    if (!text) return say("A lesson can't be empty. Use Delete to remove it.");
    await change(l, { text });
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
  Object.assign(l, ok(await db.from("lesson_items").update(fields).eq("id", l.id).select("id,text,active").single()));
  render();
}

async function addLessons(texts) {
  const added = ok(await db.from("lesson_items").insert(texts.map((text) => ({ text }))).select("id,text,active"));
  lessons.unshift(...added);
  render();
  return added.length;
}

withLogin(async () => {
  lessons = ok(await db.from("lesson_items").select("id,text,active").order("created_at", { ascending: false }).order("id"));
  render();
  $("search").oninput = render;
  $("add").onsubmit = attempt(async (e) => {
    e.preventDefault();
    const texts = $("new").value.split(/^\s*---\s*$/m).map((t) => t.trim()).filter(Boolean);
    if (!texts.length) return;
    const n = await addLessons(texts);
    $("new").value = "";
    say(n === 1 ? "Lesson added." : `${n} lessons added.`);
  });
  $("send").onclick = attempt(async () => {
    const id = ok(await db.rpc("lesson_send_now"));
    say(id ? "Sent to your phone." : "There are no lessons switched on.");
  });
  $("signout").onclick = attempt(async () => { ok(await db.auth.signOut({ scope: "local" })); location.reload(); });
});
