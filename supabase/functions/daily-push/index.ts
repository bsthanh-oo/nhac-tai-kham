import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

// Gửi thông báo đẩy "hôm nay có bệnh nhân hẹn tái khám".
// - action "daily" (mặc định): do pg_cron gọi lúc 7h00 giờ VN, cần header x-cron-secret.
// - action "init": tạo khóa VAPID nếu chưa có, cần header x-cron-secret.
// - action "test": người dùng đã đăng nhập tự gửi thử cho thiết bị của mình.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const APP_URL = "https://bsthanh-oo.github.io/nhac-tai-kham/";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const vnToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

async function settings(): Promise<Record<string, string>> {
  const { data, error } = await admin.rpc("push_get_settings");
  if (error) throw error;
  return data ?? {};
}
async function ensureVapid(s: Record<string, string>) {
  if (s.vapid_public && s.vapid_private) return s;
  const k = webpush.generateVAPIDKeys();
  await admin.rpc("push_set_setting", { k: "vapid_public", v: k.publicKey });
  await admin.rpc("push_set_setting", { k: "vapid_private", v: k.privateKey });
  return { ...s, vapid_public: k.publicKey, vapid_private: k.privateKey };
}
type Sub = { id: string; endpoint: string; p256dh: string; auth: string };
async function sendTo(subs: Sub[], payload: unknown) {
  let ok = 0, gone = 0, fail = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 6 * 3600, urgency: "high" });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { gone++; await admin.from("push_subscriptions").delete().eq("id", s.id); }
      else { fail++; console.error("push fail", code, String((e as Error).message).slice(0, 200)); }
    }
  }
  return { ok, gone, fail };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body: { action?: string } = {};
  try { body = await req.json(); } catch { /* empty */ }
  const action = body.action ?? "daily";

  let s = await settings();
  const cronOk = !!s.cron_secret && req.headers.get("x-cron-secret") === s.cron_secret;

  if (action === "test") {
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: u } = await userClient.auth.getUser();
    if (!u?.user) return json({ error: "Chưa đăng nhập" }, 401);
    s = await ensureVapid(s);
    webpush.setVapidDetails(APP_URL, s.vapid_public, s.vapid_private);
    const { data: subs } = await admin.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", u.user.id);
    if (!subs?.length) return json({ error: "Thiết bị này chưa bật thông báo" }, 400);
    const r = await sendTo(subs, { title: "Thông báo thử", body: "Thông báo đã hoạt động. Mỗi sáng 7h00 bạn sẽ nhận danh sách bệnh nhân hẹn tái khám hôm đó.", url: APP_URL });
    return json(r);
  }

  if (!cronOk) return json({ error: "Forbidden" }, 403);
  s = await ensureVapid(s);
  if (action === "init") return json({ vapid_public: s.vapid_public });

  webpush.setVapidDetails(APP_URL, s.vapid_public, s.vapid_private);
  const day = vnToday();
  const { data: due, error } = await admin.rpc("push_due_today", { d: day });
  if (error) return json({ error: error.message }, 500);
  const total = { users: 0, ok: 0, gone: 0, fail: 0 };
  for (const row of due ?? []) {
    const { data: subs } = await admin.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", row.user_id);
    if (!subs?.length) continue;
    total.users++;
    const names: string[] = row.names ?? [];
    const more = Number(row.n) - names.length;
    const r = await sendTo(subs, {
      title: `Hôm nay có ${row.n} bệnh nhân hẹn tái khám`,
      body: names.join(", ") + (more > 0 ? ` và ${more} người khác` : ""),
      url: APP_URL,
      tag: "tai-kham-" + day,
    });
    total.ok += r.ok; total.gone += r.gone; total.fail += r.fail;
  }
  console.log("daily-push", day, JSON.stringify(total));
  return json({ day, ...total });
});
