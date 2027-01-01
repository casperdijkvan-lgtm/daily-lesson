const RECENT = 20;
const main = $("app");
let lessons = [], at = 0, turns = 0, busy = 0, seeing;

const current = () => Math.round(main.scrollLeft / main.clientWidth);
const go = (i) => main.scrollTo({ left: i * main.clientWidth, behavior: "instant" });

// "Today", "Yesterday", "2 days ago", and before that the date.
function dayName(sent) {
  const ago = daysAgo(sent), d = new Date(sent);
  if (ago < 3) return ["Today", "Yesterday", "2 days ago"][Math.max(ago, 0)];
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year });
}

function showDay() {
  at = current();
  const lesson = lessons[Math.min(at, lessons.length - 1)], sent = lesson?.last_sent_at;
  $("day").hidden = !sent;
  $("date").textContent = sent ? dayName(sent) : "";
  // The dot stays while you read, and is gone when you come back to this lesson.
  $("new").hidden = !sent || lesson.seen_sent_at === sent;
  clearTimeout(seeing);
  if (!$("new").hidden) seeing = setTimeout(() => markSeen(lesson), 1000); // not when you only swipe past it
}

async function markSeen(lesson) {
  if (document.hidden) return;
  try {
    Object.assign(lesson, ok(await db.from("lesson_items").update({ seen_sent_at: lesson.last_sent_at }).eq("id", lesson.id).select("seen_sent_at").single()));
  } catch {} // no connection: it stays new until next time
}

function closeMenu() {
  const menu = main.querySelector(".menu:not([hidden])");
  if (!menu) return;
  menu.hidden = true;
  const more = menu.parentElement.querySelector(".more");
  more.setAttribute("aria-expanded", false);
  if (menu.contains(document.activeElement)) more.focus({ preventScroll: true });
}

function addPage(text, lesson) {
  const page = $("page").content.cloneNode(true).firstElementChild, el = (s) => page.querySelector(s);
  el(".text").textContent = text;
  main.append(page);
  if (!lesson) { for (const s of ["header", ".flagged", ".more", ".menu"]) el(s).remove(); return; }
  // A short text needs no title. The notification does the same (supabase/005_short.sql).
  if ([...text].length <= 100) el("h1").remove(); else el("h1").textContent = lesson.title;
  el(".category").textContent = lesson.category;
  el(".more").onclick = () => {
    const opening = el(".menu").hidden;
    closeMenu();
    el(".menu").hidden = !opening;
    el(".more").setAttribute("aria-expanded", opening);
  };
  el(".share").onclick = attempt(async () => { closeMenu(); say(""); await shareLesson(text, lesson.title); });
  // Flagged lessons are not sent; you keep, change or delete them on the edit page.
  const flag = el(".flag"), showFlag = () => {
    el(".flagged").toggleAttribute("hidden", !lesson.flagged_at);
    flag.querySelector("span").textContent = lesson.flagged_at ? "Remove flag" : "Flag";
  };
  showFlag();
  flag.onclick = attempt(async () => {
    closeMenu();
    flag.disabled = true;
    try {
      const flagged_at = lesson.flagged_at ? null : new Date().toISOString();
      Object.assign(lesson, ok(await db.from("lesson_items").update({ flagged_at }).eq("id", lesson.id).select("flagged_at").single()));
    } finally { flag.disabled = false; }
    showFlag();
    say(lesson.flagged_at ? "Flagged. You can deal with it on the edit page." : "Flag removed.");
  });
}

// The lessons that were sent last, with the newest at the right; swiping right goes back in time.
// With an id (from a notification) it opens at that lesson. A refresh only moves you
// when you are looking at the newest lesson and there is a newer one.
async function showLessons(id, refreshing) {
  const turn = ++turns;
  busy++;
  try {
    const q = () => db.from("lesson_items").select("id,title,text,category,last_sent_at,flagged_at,seen_sent_at");
    const list = (ok(await q().not("last_sent_at", "is", null).order("last_sent_at", { ascending: false }).limit(RECENT))).reverse();
    const older = (id) => id && !list.some((l) => l.id === id);
    // An old notification: that lesson comes before the recent ones.
    let last = !refreshing && older(id) ? ok(await q().eq("id", id)) : [];
    if (turn !== turns) return; // a newer request took over
    if (refreshing) {
      const here = current() < lessons.length - 1 ? lessons[current()] : undefined;
      id = here?.id;
      if (older(id)) last = [here];
    }
    const fresh = [...last, ...list], same = main.children.length && JSON.stringify(fresh) === JSON.stringify(lessons);
    if (refreshing && same) return showDay(); // it can be a day later by now
    if (!same) {
      lessons = fresh;
      main.replaceChildren();
      for (const l of lessons) addPage(l.text, l);
      if (!lessons.length) addPage("Your first lesson will appear here.");
    }
    const i = lessons.findIndex((l) => l.id === id);
    say(id && i < 0 ? "This lesson no longer exists." : "");
    go(i < 0 ? lessons.length - 1 : i);
    showDay();
  } finally {
    busy--;
  }
}

const linkedId = (url) => new URL(url).searchParams.get("l");

// The app stays open in the background for days: fetch the newest lessons when it comes back.
async function refresh() {
  if (document.hidden || busy) return;
  try { await showLessons(null, true); } catch {} // no connection yet: keep what is there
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
  navigator.serviceWorker.addEventListener("message", attempt((e) => showLessons(linkedId(e.data.url))));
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
  await showLessons(linkedId(location.href));
  main.addEventListener("scroll", () => {
    if (current() === at) return;
    closeMenu();
    say("");
    showDay();
  }, { passive: true });
  // pointerdown, because on an iPhone a tap on plain text gives no click.
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".more, .menu")) closeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
  document.addEventListener("visibilitychange", refresh);
  await setUpPush();
});
