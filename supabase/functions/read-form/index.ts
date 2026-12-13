import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const PROMPT = `Ảnh là phiếu khám bệnh chuyên khoa mắt của một bệnh viện Việt Nam (có thể gồm nhiều ảnh của cùng một phiếu).
Hãy trích xuất và trả về DUY NHẤT một đối tượng JSON (không kèm giải thích, không markdown) với các khóa:
"name": họ tên bệnh nhân, viết hoa đúng như trên phiếu,
"dob": ngày sinh dạng YYYY-MM-DD,
"pid": mã số bệnh nhân (dãy số in dưới mã vạch ở góc trên bên phải),
"dx": nội dung chẩn đoán ở mục CHẨN ĐOÁN, giữ cả mã ICD-10 trong ngoặc,
"exam": ngày khám dạng YYYY-MM-DD,
"due": ngày hẹn khám lại dạng YYYY-MM-DD (dòng "Ngày hẹn khám lại"; nếu chỉ có "hẹn khám lại sau N ngày" thì cộng N ngày vào ngày khám),
"phone": số điện thoại nếu đầy đủ, nếu bị che bằng dấu * thì để chuỗi rỗng.
Ngày trên phiếu viết theo kiểu dd/mm/yyyy. Trường nào không thấy thì để chuỗi rỗng. Không đoán.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) return json({ error: "Chưa cài khóa AI (ANTHROPIC_API_KEY) trên máy chủ." }, 500);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return json({ error: "Chưa đăng nhập" }, 401);
  const { count } = await sb.from("clinic_members").select("clinic_id", { count: "exact", head: true }).eq("user_id", u.user.id);
  if (!count) return json({ error: "Tài khoản chưa thuộc phòng khám nào" }, 403);

  let body: { images?: string[] };
  try { body = await req.json(); } catch { return json({ error: "Dữ liệu gửi lên không hợp lệ" }, 400); }
  const imgs = (body.images ?? []).filter((s) => typeof s === "string").slice(0, 3);
  if (!imgs.length) return json({ error: "Chưa có ảnh" }, 400);
  if (imgs.some((s) => s.length > 6_000_000)) return json({ error: "Ảnh quá lớn" }, 413);

  const content = [
    ...imgs.map((d) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: d.replace(/^data:image\/\w+;base64,/, "") } })),
    { type: "text", text: PROMPT },
  ];
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("AI_MODEL") ?? "claude-sonnet-5-5", max_tokens: 1024, messages: [{ role: "user", content }] }),
  });
  if (!r.ok) {
    const t = await r.text();
    console.error("anthropic", r.status, t.slice(0, 500));
    return json({ error: r.status === 429 ? "AI đang bận, thử lại sau ít phút" : "AI không đọc được ảnh (lỗi " + r.status + ")" }, 502);
  }
  const out = await r.json();
  const text = (out.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return json({ error: "AI không trả về kết quả hợp lệ" }, 502);
  try { return json({ data: JSON.parse(m[0]) }); } catch { return json({ error: "AI không trả về kết quả hợp lệ" }, 502); }
});
