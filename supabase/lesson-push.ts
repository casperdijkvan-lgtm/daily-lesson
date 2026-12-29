// Edge Function "lesson-push": encrypts one lesson and hands it to Apple's push service.
// Called by the database only (header x-lesson-token). "Verify JWT" is off for that reason.
const APP = "https://casperdijkvan-lgtm.github.io/daily-lesson/";
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytes = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p]));

async function rpc(name: string, args: unknown) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${name}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : await res.json();
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

// RFC 8291 (aes128gcm)
async function encrypt(p256dh: string, auth: string, payload: string) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const phone = bytes(p256dh);
  const phoneKey = await crypto.subtle.importKey("raw", phone, curve, false, []);
  const mine = await crypto.subtle.generateKey(curve, true, ["deriveBits"]) as CryptoKeyPair;
  const minePub = new Uint8Array(await crypto.subtle.exportKey("raw", mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: phoneKey }, mine.privateKey, 256));
  const ikm = await hkdf(bytes(auth), shared, join(enc.encode("WebPush: info\0"), phone, minePub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, join(enc.encode(payload), new Uint8Array([2])));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), minePub, new Uint8Array(sealed));
}

// RFC 8292
async function vapid(endpoint: string, pub: string, priv: JsonWebKey) {
  const alg = { name: "ECDSA", namedCurve: "P-256" };
  const key = await crypto.subtle.importKey("jwk", { ...priv, key_ops: ["sign"] }, alg, false, ["sign"]);
  const part = (o: unknown) => b64u(enc.encode(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP };
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${pub}`;
}

Deno.serve(async (req: Request) => {
  try {
    const token = req.headers.get("x-lesson-token");
    if (req.method !== "POST" || !token) return new Response("Not allowed", { status: 401 });
    const { user = null, lesson = null } = await req.json();
    const job = await rpc("lesson_job", { p_token: token, p_user: user, p_lesson: lesson });
    if (!job) return new Response("Not allowed", { status: 401 });

    if (!job.vapid_public) {
      const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
      await rpc("lesson_save_keys", {
        p_public: b64u(await crypto.subtle.exportKey("raw", pair.publicKey)),
        p_private: await crypto.subtle.exportKey("jwk", pair.privateKey),
      });
      return Response.json({ keys: "created" });
    }
    if (!job.text) return Response.json({ sent: [] });

    const chars = [...job.text];
    const payload = JSON.stringify({
      web_push: 8030,
      notification: {
        title: job.title,
        body: chars.length > 300 ? chars.slice(0, 299).join("").trimEnd() + "…" : job.text,
        navigate: `${APP}?l=${lesson}`,
      },
    });
    const sent = await Promise.all(job.devices.map(async (d: { id: string; endpoint: string; p256dh: string; auth: string }) => {
      const res = await fetch(d.endpoint, {
        method: "POST",
        headers: {
          Authorization: await vapid(d.endpoint, job.vapid_public, job.vapid_private),
          "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
          TTL: "3600", Urgency: "high",
        },
        body: await encrypt(d.p256dh, d.auth, payload),
      });
      if (res.status === 404 || res.status === 410) await rpc("lesson_drop_device", { p_id: d.id });
      return { status: res.status, detail: res.ok ? "" : await res.text() };
    }));
    return Response.json({ sent });
  } catch (e) {
    console.error(e);
    return new Response("Failed", { status: 500 });
  }
});
