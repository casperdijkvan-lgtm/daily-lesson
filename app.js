// Public connection details; row level security in the database protects the lessons.
const db = supabase.createClient("https://xbnjqbavbibxccfrywhi.supabase.co", "sb_publishable_VZ_VVHKhzjrsCg7_nxXjYA_tdqYki-S");
const $ = (id) => document.getElementById(id);
const say = (t) => { $("status").textContent = t; };
const ok = ({ data, error }) => { if (error) throw error; return data; };
const daysAgo = (d) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
const attempt = (fn) => async (...a) => {
  try { await fn(...a); } catch (e) { say("Did not work: " + e.message); }
};

// Shows the login form until there is a session, then runs start() once.
async function withLogin(start) {
  const open = attempt(async () => { $("login").hidden = true; $("app").hidden = false; await start(); });
  const { data } = await db.auth.getSession();
  if (data.session) return open();
  $("login").hidden = false;
  $("login").onsubmit = attempt(async (e) => {
    e.preventDefault();
    say("");
    ok(await db.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value }));
    $("password").value = "";
    await open();
  });
}
