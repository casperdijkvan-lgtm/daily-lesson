function show(text, { id, title, category } = {}) {
  $("text").textContent = text;
  $("head").hidden = !id;
  $("title").textContent = title;
  $("category").textContent = category;
  $("text").classList.toggle("short", text.length < 160);
  $("share").hidden = $("delete").hidden = !id;
  $("share").onclick = attempt(async () => { say(""); await shareLesson(text, title); });
  $("delete").onclick = attempt(async () => {
    if (!confirm("Delete this lesson? This can't be undone.")) return;
    ok(await db.from("lesson_items").delete().eq("id", id));
    say("");
    if ($("text").textContent === text) show("Lesson deleted."); // unless a new lesson was opened meanwhile
  });
}

async function showLesson(url) {
  const id = new URL(url).searchParams.get("l");
  const q = db.from("lesson_items").select("id,title,text,category");
  // Without a link: the lesson that was sent last.
  const [lesson] = ok(await (id ? q.eq("id", id) : q.not("last_sent_at", "is", null).order("last_sent_at", { ascending: false }).limit(1)));
  show(lesson?.text ?? (id ? "This lesson no longer exists." : "Your first lesson will appear here."), lesson);
  scrollTo(0, 0);
}

const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const keyBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function saveDevice(sub) {
  const { endpoint, keys } = sub.toJSON();
  ok(await db.from("lesson_devices").upsert({ endpoint, p256dh: keys.p256dh, auth: keys.auth }, { onConflict: "user_id,endpoint" }));
}

async function setUpPush() {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.register("sw.js");
  navigator.serviceWorker.addEventListener("message", attempt((e) => showLesson(e.data.url)));
  if (!("PushManager" in window) || !("Notification" in window)) { $("install").hidden = false; return; }

  const key = ok(await db.rpc("lesson_public_key"));
  if (!key) return say("Notifications are not set up on the server yet.");
  let sub = await reg.pushManager.getSubscription();
  if (sub && b64u(sub.options.applicationServerKey) === key) return saveDevice(sub);

  $("allow").hidden = false;
  $("allow").onclick = attempt(async () => {
    if (await Notification.requestPermission() !== "granted") return say("Notifications are not allowed. You can change this in Settings.");
    if (sub) { await sub.unsubscribe(); sub = null; } // made with an older key
    await saveDevice(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    $("allow").hidden = true;
    say("Notifications are on.");
  });
}

withLogin(async () => {
  await showLesson(location.href);
  await setUpPush();
});
