(() => {
"use strict";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parse = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const vn = s => { if (!s) return ""; const [y, m, d] = String(s).split("-"); return d + "/" + m + "/" + y; };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const diff = s => Math.round((parse(s) - parse(today())) / 864e5);
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? s : "";
const DEF_TPL = "Phòng khám mắt xin chào {ten}. Anh/chị có lịch hẹn tái khám mắt ngày {ngay}. Mong anh/chị sắp xếp đến khám đúng hẹn. Nếu có thay đổi xin nhắn lại cho phòng khám. Xin cảm ơn!";

const cfg = window.APP_CONFIG;
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);

let user = null, clinic = null, patients = [], images = [], signup = false;

function toast(t) { const el = $("toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("on"), 2600); }
function ask(text) { return new Promise(r => { const d = $("dlg"); $("dlgText").textContent = text; const done = v => { d.close(); r(v); }; $("dlgYes").onclick = () => done(true); $("dlgNo").onclick = () => done(false); d.showModal(); }); }
function status(id, text, err) { const el = $(id); el.textContent = text || ""; el.className = "status" + (err ? " err" : ""); }
const errMsg = e => {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return "Email hoặc mật khẩu không đúng.";
  if (/Email not confirmed/i.test(m)) return "Email chưa được xác nhận. Vui lòng mở hộp thư và bấm link xác nhận.";
  if (/already registered/i.test(m)) return "Email này đã có tài khoản, hãy đăng nhập.";
  if (/rate limit/i.test(m)) return "Gửi email quá nhiều lần, thử lại sau ít phút.";
  if (/patients_clinic_pid/.test(m)) return "PID này đã có trong danh sách.";
  return m;
};

/* ---------- views ---------- */
const APP_VIEWS = ["remind", "add", "all", "set"];
function show(v) {
  for (const k of ["auth", "reset", "clinic", ...APP_VIEWS]) $("v" + k[0].toUpperCase() + k.slice(1)).hidden = k !== v;
  $("statsBox").hidden = !APP_VIEWS.includes(v);
  for (const b of document.querySelectorAll("nav button")) b.classList.toggle("on", b.dataset.v === v);
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => { show(b.dataset.v); if (b.dataset.v === "set") { loadMembers(); pushState().catch(() => {}); } });

/* ---------- auth ---------- */
$("authSwitch").addEventListener("click", e => {
  e.preventDefault(); signup = !signup;
  $("authTitle").textContent = signup ? "Đăng ký tài khoản" : "Đăng nhập";
  $("authBtn").textContent = signup ? "Đăng ký" : "Đăng nhập";
  $("authSwitch").textContent = signup ? "Đã có tài khoản? Đăng nhập" : "Chưa có tài khoản? Đăng ký";
  $("aPass").autocomplete = signup ? "new-password" : "current-password";
  status("authStatus", "");
});
$("authForm").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("aEmail").value.trim(), password = $("aPass").value;
  $("authBtn").disabled = true; status("authStatus", "Đang xử lý…");
  try {
    if (signup) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) throw error;
      if (!data.session) status("authStatus", "Đã tạo tài khoản. Vui lòng mở email " + email + " và bấm link xác nhận, sau đó đăng nhập.");
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) { status("authStatus", errMsg(err), true); }
  finally { $("authBtn").disabled = false; }
});
$("forgot").addEventListener("click", async e => {
  e.preventDefault();
  const email = $("aEmail").value.trim();
  if (!email) { status("authStatus", "Nhập email trước rồi bấm Quên mật khẩu.", true); return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  status("authStatus", error ? errMsg(error) : "Đã gửi email đặt lại mật khẩu tới " + email + ".", !!error);
});
$("resetForm").addEventListener("submit", async e => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $("rPass").value });
  if (error) status("resetStatus", errMsg(error), true); else { toast("Đã đổi mật khẩu"); route(); }
});
for (const el of document.querySelectorAll(".logout")) el.addEventListener("click", async e => { e.preventDefault(); await sb.auth.signOut(); });

/* ---------- clinic ---------- */
async function loadClinic() {
  const { data, error } = await sb.from("clinic_members").select("role, clinics(id,name,invite_code,msg_template)").eq("user_id", user.id).order("joined_at").limit(1);
  if (error) throw error;
  clinic = data?.[0] ? { ...data[0].clinics, role: data[0].role } : null;
}
$("createForm").addEventListener("submit", async e => {
  e.preventDefault();
  const { error } = await sb.rpc("create_clinic", { p_name: $("cName").value });
  if (error) status("clinicStatus", errMsg(error), true); else route();
});
$("joinForm").addEventListener("submit", async e => {
  e.preventDefault();
  const { error } = await sb.rpc("join_clinic", { p_code: $("jCode").value });
  if (error) status("clinicStatus", errMsg(error), true); else route();
});
async function loadMembers() {
  if (!clinic) return;
  $("inviteCode").textContent = clinic.invite_code;
  $("tpl").value = clinic.msg_template || DEF_TPL;
  $("meEmail").textContent = "Đang đăng nhập: " + (user.email || "");
  const { data } = await sb.from("clinic_members").select("user_id,role,email").eq("clinic_id", clinic.id).order("joined_at");
  $("members").innerHTML = (data || []).map(m => `<div class="mem" data-u="${esc(m.user_id)}"><span>${esc(m.email || "Thành viên")}${m.role === "owner" ? " <small>(quản lý)</small>" : ""}</span>${clinic.role === "owner" && m.role !== "owner" ? '<button class="btn" data-a="kick">Xóa</button>' : ""}</div>`).join("") || "<p class=note>Chưa có thành viên</p>";
}
$("members").addEventListener("click", async e => {
  const b = e.target.closest("[data-a=kick]"); if (!b) return;
  const row = b.closest(".mem");
  if (!await ask("Xóa " + row.querySelector("span").textContent + " khỏi phòng khám?")) return;
  const { error } = await sb.from("clinic_members").delete().eq("clinic_id", clinic.id).eq("user_id", row.dataset.u);
  if (error) toast(errMsg(error)); else loadMembers();
});
$("copyInvite").addEventListener("click", async () => {
  const t = `Mời anh/chị dùng app nhắc tái khám của ${clinic.name}.\n1. Mở ${location.origin + location.pathname}\n2. Đăng ký tài khoản bằng email\n3. Nhập mã mời: ${clinic.invite_code}`;
  try { await navigator.clipboard.writeText(t); toast("Đã chép lời mời"); } catch { toast("Mã mời: " + clinic.invite_code); }
});
$("saveTpl").addEventListener("click", async () => {
  const v = $("tpl").value.trim() || DEF_TPL;
  if (clinic.role !== "owner") { toast("Chỉ người quản lý phòng khám sửa được mẫu tin"); return; }
  const { error } = await sb.from("clinics").update({ msg_template: v }).eq("id", clinic.id);
  if (error) toast(errMsg(error)); else { clinic.msg_template = v; toast("Đã lưu mẫu tin"); }
});

/* ---------- patients ---------- */
async function loadPatients() {
  const { data, error } = await sb.from("patients").select("*").eq("clinic_id", clinic.id).order("due", { ascending: true }).limit(5000);
  if (error) { toast(errMsg(error)); return; }
  patients = data || []; render();
}
const phoneDigits = p => String(p || "").replace(/\D/g, "");
const msg = p => (clinic.msg_template || DEF_TPL).replaceAll("{ten}", p.name || "").replaceAll("{ngay}", vn(p.due)).replaceAll("{chandoan}", p.dx || "");

function card(p, cls) {
  const d = diff(p.due), ph = phoneDigits(p.phone);
  const when = d < 0 ? `Quá ${-d} ngày` : d === 0 ? "Hôm nay" : `Còn ${d} ngày`;
  return `<div class="card ${cls}" data-id="${esc(p.id)}">
<div class="top"><div><div class="name">${esc(p.name)}</div>
<div class="meta">PID ${esc(p.pid || "—")}${p.dob ? " · SN " + esc(vn(p.dob)) : ""}${ph ? " · " + esc(p.phone) : " · chưa có SĐT"}</div></div>
<div class="due">${esc(vn(p.due))}<small>${when}</small></div></div>
<div class="dx">${esc(p.dx || "")}</div>
${p.reminded_at ? `<div class="tag">Đã nhắc ngày ${esc(vn(p.reminded_at))}</div>` : ""}
<div class="acts" style="margin-top:8px">
${ph ? `<a class="btn pri" href="tel:${ph}">Gọi</a><a class="btn zalo" href="https://zalo.me/${ph}" target="_blank" rel="noopener" data-a="zalo">Zalo</a>` : `<button class="btn" data-a="edit">Thêm SĐT</button>`}
<button class="btn" data-a="copy">Chép tin nhắn</button>
<button class="btn" data-a="reminded">${p.reminded_at ? "Bỏ đánh dấu nhắc" : "Đã nhắc"}</button>
<button class="btn" data-a="done">Đã tái khám</button>
</div></div>`;
}
function render() {
  const act = patients.filter(p => !p.done_at && p.due);
  const late = act.filter(p => diff(p.due) < 0), tod = act.filter(p => diff(p.due) === 0), wk = act.filter(p => diff(p.due) > 0 && diff(p.due) <= 7), later = act.filter(p => diff(p.due) > 7);
  $("sLate").textContent = late.length; $("sToday").textContent = tod.length; $("sWeek").textContent = wk.length;
  const grp = (t, list, cls, hc) => list.length ? `<h2 class="${hc || ""}">${t} <span class="n">${list.length}</span></h2>` + list.map(p => card(p, cls)).join("") : "";
  $("remindList").innerHTML = act.length
    ? grp("Quá hẹn, chưa quay lại", late, "late", "late") + grp("Hẹn hôm nay", tod, "today") + grp("Trong 7 ngày tới", wk, "") + grp("Sau 7 ngày", later, "")
    : `<p class="empty">Chưa có lịch hẹn nào.<br>Bấm "Thêm từ phiếu" để chụp phiếu khám đầu tiên.</p>`;
  renderAll();
}
function renderAll() {
  const q = $("q").value.trim().toLowerCase();
  const list = patients.filter(p => !q || [p.name, p.pid, p.phone].some(x => String(x || "").toLowerCase().includes(q))).sort((a, b) => String(a.name).localeCompare(String(b.name), "vi"));
  $("allList").innerHTML = list.length ? list.map(p => `<div class="card" data-id="${esc(p.id)}"><div class="top"><div><div class="name">${esc(p.name)}</div>
<div class="meta">PID ${esc(p.pid || "—")} · ${p.phone ? esc(p.phone) : "chưa có SĐT"}</div></div>
<div class="due">${esc(vn(p.due))}<small>${p.done_at ? "Đã tái khám" : "Ngày hẹn"}</small></div></div>
<div class="dx">${esc(p.dx || "")}</div>
<div class="acts"><button class="btn" data-a="edit">Sửa / hẹn lần mới</button><button class="btn" data-a="del">Xóa</button></div></div>`).join("") : '<p class="empty">Không có bệnh nhân nào.</p>';
}
$("q").addEventListener("input", renderAll);

async function update(id, fields) {
  const { data, error } = await sb.from("patients").update(fields).eq("id", id).select().single();
  if (error) { toast(errMsg(error)); return; }
  patients = patients.map(p => p.id === id ? data : p); render();
}
async function onAct(e) {
  const b = e.target.closest("[data-a]"); if (!b) return;
  const p = patients.find(x => x.id === b.closest(".card")?.dataset.id); if (!p) return;
  const a = b.dataset.a;
  if (a === "copy" || a === "zalo") { try { await navigator.clipboard.writeText(msg(p)); toast(a === "zalo" ? "Đã chép tin nhắn, dán vào Zalo" : "Đã chép tin nhắn"); } catch { if (a === "copy") toast("Không chép được"); } }
  if (a === "reminded") update(p.id, { reminded_at: p.reminded_at ? null : today() });
  if (a === "done" && await ask(`Đánh dấu ${p.name} đã đến tái khám?`)) { update(p.id, { done_at: today() }); toast("Đã cập nhật"); }
  if (a === "edit") { fill(p); show("add"); }
  if (a === "del" && await ask(`Xóa hồ sơ ${p.name}?`)) {
    const { error } = await sb.from("patients").delete().eq("id", p.id);
    if (error) toast(errMsg(error)); else { patients = patients.filter(x => x.id !== p.id); render(); }
  }
}
$("remindList").addEventListener("click", onAct); $("allList").addEventListener("click", onAct);

$("exportCsv").addEventListener("click", () => {
  const cols = [["name", "Họ tên"], ["dob", "Ngày sinh"], ["pid", "PID"], ["dx", "Chẩn đoán"], ["exam", "Ngày khám"], ["due", "Ngày hẹn"], ["phone", "SĐT"], ["reminded_at", "Đã nhắc"], ["done_at", "Đã tái khám"], ["note", "Ghi chú"]];
  const q = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const csv = "﻿" + [cols.map(c => q(c[1])).join(","), ...patients.map(p => cols.map(c => q(p[c[0]])).join(","))].join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "benh-nhan-" + today() + ".csv"; a.click();
});

/* ---------- form ---------- */
const F = ["Id", "Name", "Dob", "Pid", "Dx", "Exam", "Due", "Phone", "Note"], K = ["id", "name", "dob", "pid", "dx", "exam", "due", "phone", "note"];
function fill(p) { F.forEach((f, i) => { $("f" + f).value = p[K[i]] || ""; $("f" + f).classList.remove("ai"); }); }
function clearForm() { fill({ exam: today() }); images = []; $("thumbs").innerHTML = ""; $("readAi").hidden = true; status("aiStatus", ""); }
$("clear").addEventListener("click", clearForm);
$("quick").innerHTML = [["1 tuần", 7], ["10 ngày", 10], ["2 tuần", 14], ["1 tháng", 30], ["3 tháng", 91], ["6 tháng", 182]].map(([t, n]) => `<button type="button" data-n="${n}">${t}</button>`).join("");
$("quick").addEventListener("click", e => { const n = e.target.dataset.n; if (n) $("fDue").value = addDays($("fExam").value || today(), +n); });
$("form").addEventListener("submit", async e => {
  e.preventDefault();
  const v = {}; F.forEach((f, i) => v[K[i]] = $("f" + f).value.trim() || null);
  const id = v.id; delete v.id;
  const old = id ? patients.find(p => p.id === id) : (v.pid ? patients.find(p => p.pid === v.pid) : null);
  if (old && old.due !== v.due) { v.done_at = null; v.reminded_at = null; }
  $("save").disabled = true;
  const res = old ? await sb.from("patients").update(v).eq("id", old.id) : await sb.from("patients").insert({ ...v, clinic_id: clinic.id });
  $("save").disabled = false;
  if (res.error) { toast(errMsg(res.error)); return; }
  toast(old ? "Đã cập nhật hồ sơ" : "Đã lưu bệnh nhân"); clearForm(); await loadPatients(); show("remind");
});

/* ---------- photo + AI ---------- */
$("pick").addEventListener("click", () => $("file").click());
function shrink(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
      res(c.toDataURL("image/jpeg", 0.88));
    };
    img.onerror = () => rej(new Error("Không mở được ảnh"));
    img.src = URL.createObjectURL(file);
  });
}
$("file").addEventListener("change", async e => {
  const fs = [...e.target.files].slice(0, 2); e.target.value = ""; if (!fs.length) return;
  status("aiStatus", "Đang xử lý ảnh…");
  try { images = await Promise.all(fs.map(shrink)); } catch (err) { status("aiStatus", err.message, true); return; }
  $("thumbs").innerHTML = ""; for (const src of images) { const i = document.createElement("img"); i.src = src; i.alt = "Ảnh phiếu khám"; $("thumbs").append(i); }
  readAi();
});
async function readAi() {
  if (!images.length) return;
  $("readAi").hidden = true; status("aiStatus", "AI đang đọc phiếu… (khoảng 5 đến 15 giây)");
  try {
    const { data, error } = await sb.functions.invoke("read-form", { body: { images: images.map(s => s.split(",")[1]) } });
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); }
    const v = data?.data || {};
    const keep = { id: $("fId").value, phone: $("fPhone").value, note: $("fNote").value };
    fill({ ...keep, name: v.name, dob: validDate(v.dob), pid: v.pid ? String(v.pid) : "", dx: v.dx, exam: validDate(v.exam) || today(), due: validDate(v.due), phone: keep.phone || v.phone });
    for (const f of ["Name", "Dob", "Pid", "Dx", "Due"]) $("f" + f).classList.add("ai");
    let t = "Đã điền xong. Vui lòng kiểm tra lại và nhập số điện thoại trước khi lưu.";
    const dup = v.pid && patients.find(p => p.pid === String(v.pid));
    if (dup) { $("fId").value = dup.id; $("fPhone").value = $("fPhone").value || dup.phone || ""; t += " Bệnh nhân này đã có trong danh sách, lưu sẽ cập nhật lịch hẹn mới."; }
    status("aiStatus", t);
  } catch (err) { status("aiStatus", "Không đọc được: " + errMsg(err) + " Có thể nhập tay bên dưới.", true); }
  $("readAi").hidden = false;
}
$("readAi").addEventListener("click", readAi);


/* ---------- push notifications ---------- */
let swReg = null;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(r => { swReg = r; }).catch(() => {});
const b64ToBytes = b => { const p = "=".repeat((4 - b.length % 4) % 4); const r = atob((b + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, c => c.charCodeAt(0)); };
async function pushState() {
  const on = $("pushOn"), test = $("pushTest"), off = $("pushOff");
  test.hidden = off.hidden = true; on.hidden = false;
  if (!pushSupported()) {
    on.hidden = true;
    status("pushStatus", isIOS && !standalone()
      ? "Trên iPhone: bấm nút Chia sẻ của Safari, chọn \"Thêm vào MH chính\", rồi mở webapp từ biểu tượng mới trên màn hình chính và quay lại đây để bật."
      : "Trình duyệt này không hỗ trợ thông báo. Hãy dùng Chrome (Android) hoặc Safari (iPhone, iOS 16.4 trở lên).", true);
    return;
  }
  if (Notification.permission === "denied") { status("pushStatus", "Thông báo đang bị chặn. Vào cài đặt của trình duyệt hoặc điện thoại, cho phép thông báo cho trang này rồi thử lại.", true); return; }
  const reg = swReg || await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub && Notification.permission === "granted") { on.hidden = true; test.hidden = off.hidden = false; status("pushStatus", "Đã bật thông báo trên máy này."); }
  else status("pushStatus", "");
}
$("pushOn").addEventListener("click", async () => {
  try {
    status("pushStatus", "Đang bật…");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { pushState(); return; }
    const { data: key, error } = await sb.rpc("get_vapid_public_key");
    if (error || !key) throw new Error("Máy chủ chưa sẵn sàng gửi thông báo");
    const reg = swReg || await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    const j = sub.toJSON();
    await sb.from("push_subscriptions").delete().eq("endpoint", j.endpoint);
    const { error: e2 } = await sb.from("push_subscriptions").insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200) });
    if (e2) throw e2;
    toast("Đã bật thông báo"); pushState();
  } catch (err) { status("pushStatus", "Không bật được: " + errMsg(err), true); }
});
$("pushTest").addEventListener("click", async () => {
  status("pushStatus", "Đang gửi thử…");
  const { data, error } = await sb.functions.invoke("daily-push", { body: { action: "test" } });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} status("pushStatus", "Gửi thử lỗi: " + m, true); return; }
  status("pushStatus", data?.ok ? "Đã gửi. Thông báo sẽ hiện trong vài giây." : "Không gửi được, hãy tắt rồi bật lại thông báo.", !data?.ok);
});
$("pushOff").addEventListener("click", async () => {
  const reg = swReg || await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) { await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
  toast("Đã tắt thông báo trên máy này"); pushState();
});

/* ---------- routing ---------- */
let recovering = false;
async function route() {
  const { data: { session } } = await sb.auth.getSession();
  user = session?.user || null;
  $("clinicName").textContent = "";
  if (recovering && user) { show("reset"); return; }
  if (!user) { show("auth"); return; }
  try { await loadClinic(); } catch (e) { toast(errMsg(e)); return; }
  if (!clinic) { show("clinic"); return; }
  $("clinicName").textContent = clinic.name;
  clearForm(); show("remind"); await loadPatients();
}
let lastUid;
sb.auth.onAuthStateChange((ev, session) => {
  if (ev === "PASSWORD_RECOVERY") { recovering = true; show("reset"); return; }
  if (ev === "USER_UPDATED") recovering = false;
  const uid = session?.user?.id || null;
  if (uid !== lastUid) { lastUid = uid; setTimeout(route, 0); }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && clinic) loadPatients(); });
setInterval(() => { if (!document.hidden && clinic && !$("vRemind").hidden) render(); }, 60000);
})();
