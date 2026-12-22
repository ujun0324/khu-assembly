const $ = (id) => document.getElementById(id);
const num = (n) => n.toLocaleString("ko-KR");
const int = (v) => { v = v.replace(/[,\s]/g, ""); return v === "" ? null : /^\d+$/.test(v) ? Number(v) : NaN; };
sessionStorage.removeItem("khu-name"); // 예전에 저장된 이름을 지웁니다. 이름은 서버의 로그인 정보에서만 가져옵니다.
let name = "", tab = "sos";
let token = sessionStorage.getItem("khu-token") || "", state = null, sending = false, msgTimer = 0;

function say(text) {
  $("msg").textContent = text; $("msg").hidden = false;
  clearTimeout(msgTimer); msgTimer = setTimeout(() => ($("msg").hidden = true), 4000);
}
let asked = 0, answered = 0, adds = 0;
async function call(action, extra = {}) {
  let res, data; const order = ++asked, adding = action === "add", alone = !sending, before = adds;
  try {
    res = await fetch("/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...extra, action, token }), signal: AbortSignal.timeout(10000) });
    data = await res.json();
  } catch { throw new Error("연결이 끊겼습니다. 현재 숫자를 확인한 뒤 다시 입력하세요."); }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  if (adding) { op = null; adds++; if (state) state.count = data.count; } // 저장된 인원은 이제 서버의 숫자에 들어 있습니다.
  // 인원을 저장하는 동안 오간 다른 답은 저장 전의 숫자일 수 있어, 인원만 지금 값을 유지합니다.
  else if (state && !(alone && before === adds && !sending)) data.count = state.count;
  if (order < answered) { draw(); return data; } // 먼저 물어본 답이 늦게 오면 버립니다.
  answered = order; state = data;
  draw();
  return data;
}
const act = (done, ...args) => call(...args).then(() => { say(done); return true; }, (e) => { say(e.message); return false; });

// 내용이 바뀐 곳만 다시 그려서, 누르는 도중에 버튼이 사라지지 않게 합니다.
const drawn = {};
function fill(id, data, make) {
  const now = JSON.stringify(data);
  if (drawn[id] === now) return;
  drawn[id] = now;
  $(id).replaceChildren(...make());
}

function badge(id, label, count, what) {
  const tabButton = $("t-" + id), mark = tabButton.querySelector(".badge");
  mark.hidden = !count;
  mark.textContent = count > 99 ? "99+" : count;
  tabButton.setAttribute("aria-label", count ? `${label}, ${what} ${count}` : label);
}

/* 응급 신고 */
const title = document.title;
// 소리 없이 화면 알림만 띄웁니다. 같은 신고는 한 번만 알립니다.
const canNotify = "Notification" in window && "serviceWorker" in navigator;
let notified = new Set(JSON.parse(sessionStorage.getItem("khu-notified") || "[]"));
function showNotify() {
  const now = canNotify ? Notification.permission : "none";
  $("notifyOn").hidden = now !== "default";
  $("notifyNote").hidden = now === "default";
  $("notifyNote").textContent = now === "granted" ? "새 응급 신고가 오면 소리 없이 알림이 뜹니다. 이 화면을 닫지 말고 열어 두세요."
    : now === "denied" ? "알림이 꺼져 있습니다. 브라우저 설정에서 이 사이트의 알림을 허용하세요."
    : "이 기기에서는 화면 밖 알림을 쓸 수 없습니다. 이 화면을 켜 두고 확인하세요.";
}
$("notifyOn").onclick = async () => { await Notification.requestPermission(); showNotify(); };
const worker = canNotify ? navigator.serviceWorker.register("/sw.js").catch(() => null) : null;
async function notify(fresh) {
  const news = fresh.filter((r) => !notified.has(r.id));
  if (!news.length) return;
  news.forEach((r) => notified.add(r.id));
  sessionStorage.setItem("khu-notified", JSON.stringify([...notified]));
  if (!canNotify || Notification.permission !== "granted") return;
  const w = await worker;
  for (const r of news.slice(0, 3)) {
    const head = "응급 신고: " + spot(r), options = { body: r.what || "관계자 화면에서 확인하세요.", tag: r.id, icon: "/khu-seal.png", silent: true, requireInteraction: true };
    if (w) await w.showNotification(head, options);
    else new Notification(head, options).onclick = () => focus();
  }
}

const spot = (r) => [r.zone && r.zone + "구역", r.place].filter(Boolean).join(", ");
function sosCard(r) {
  const box = document.createElement("div"); box.className = "sos " + r.status;
  const add = (tag, text) => { const n = document.createElement(tag); n.textContent = text; box.append(n); return n; };
  add("strong", spot(r));
  if (r.what || r.detail) add("p", [r.what, r.detail].filter(Boolean).join(". "));
  add("p", `${r.at.slice(5)} 신고` + (r.status === "new" ? "" : `, ${r.statusAt.slice(11)} ${r.statusBy} ${r.status === "seen" ? "확인" : "처리 완료"}`)).className = "sub";
  const button = (label, status, done, cls) => {
    const b = add("button", label); b.className = cls || "";
    b.onclick = () => act(done, "sosStatus", { id: r.id, status });
  };
  if (r.status === "new") button("확인했습니다. 지금 갑니다", "seen", "신고자 화면에 확인했다고 표시됩니다.", "main");
  if (r.status === "seen") button("처리 완료", "done", "처리 완료로 옮겼습니다.");
  if (r.status === "done") button("다시 진행 중으로", "seen", "진행 중으로 되돌렸습니다.");
  return box;
}
$("sosClear").onclick = async () => {
  const n = state.sos.filter((r) => r.status === "done").length;
  if (await ask("처리 완료 내역을 삭제할까요?", `처리 완료된 신고 ${n}건이 지워집니다. 새 신고와 대응 중인 신고는 남습니다. 되돌릴 수 없습니다.`)) act("처리 완료 내역을 삭제했습니다.", "sosClear");
};
function drawSos() {
  const fresh = state.sos.filter((r) => r.status === "new"), seen = state.sos.filter((r) => r.status === "seen");
  const old = state.sos.filter((r) => r.status === "done");
  badge("sos", "위급", fresh.length, "확인할 신고");
  $("t-sos").classList.toggle("urgent", fresh.length > 0);
  $("sosJump").hidden = !fresh.length || tab === "sos";
  $("sosJump").textContent = `새 응급 신고 ${fresh.length}건 확인하기`;
  $("sosBox").classList.toggle("calm", !fresh.length && !seen.length);
  $("sosBox").classList.toggle("alarm", fresh.length > 0);
  $("sosTitle").textContent = fresh.length ? `응급 신고 ${fresh.length}건, 확인이 필요합니다`
    : seen.length ? `응급 신고 ${seen.length}건 대응 중` : "새 응급 신고가 없습니다";
  fill("sosActive", [fresh, seen], () => [...fresh, ...seen].map(sosCard));
  $("sosOld").hidden = !old.length;
  $("sosOld").querySelector("summary").textContent = `처리 완료 ${old.length}건`;
  fill("sosDone", old, () => old.map(sosCard));
  document.title = fresh.length ? `(응급 ${fresh.length}건) ${title}` : title;
  notify(fresh).catch(() => {});
}

/* 발언 신청: 맨 위가 지금 차례이고, 완료하면 다음 순번이 올라옵니다. */
let turnedAt = 0;
const node = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text, className: cls || "" });
async function turn(t, status) {
  if (status === "done") turnedAt = Date.now();
  await act(status === "done" ? `${t.no}번 ${t.name} 님 발언을 완료했습니다.` : `${t.no}번 ${t.name} 님을 대기로 되돌렸습니다.`, "talkStatus", { id: t.id, status });
}
// 이름을 바꾸기 전에 신청한 사람은 무엇으로 신청했는지 함께 보여 줍니다.
const about = (t) => `${t.dept} ${t.number}학번${(t.kind || "자유발언") === state.talkName ? "" : `, ${t.kind || "자유발언"} 신청`}`;
function turnRow(t) {
  const row = node("div", "", "turn"), body = node("div", "");
  body.append(node("strong", t.name), node("p", about(t), "sub"));
  row.append(node("b", `${t.no}번`), body);
  if (t.status === "done") {
    const back = node("button", "되돌리기"); back.onclick = () => turn(t, "wait"); row.append(back);
  }
  return row;
}
function drawTalks() {
  const wait = state.talks.filter((t) => t.status === "wait"), done = state.talks.filter((t) => t.status === "done").reverse();
  const [now, ...next] = wait;
  badge("talk", "발언", wait.length, "대기");
  fill("talkNames", state.talkName, () => state.talkNames.map((n) => pickButton(n + " 신청", n === state.talkName, () => n !== state.talkName && renameTalk(n))));
  fill("talkNow", [now || null, state.talkName], () => {
    if (!now) return [node("h2", "기다리는 신청이 없습니다")];
    const b = node("button", "발언 완료");
    b.onclick = () => { b.disabled = true; turn(now, "done").finally(() => (b.disabled = false)); };
    // 두 번 눌러서 다음 사람까지 완료되는 일을 막습니다.
    if (Date.now() - turnedAt < 1500) { b.disabled = true; setTimeout(() => (b.disabled = false), 1500); }
    return [node("h2", `지금 차례, ${now.no}번`), node("p", now.name, "who"), node("p", about(now), "info"), b];
  });
  $("talkCount").textContent = next.length ? `다음 순서 ${next.length}명` : "다음 순서 없음";
  fill("talkWait", [next, state.talkName], () => next.map(turnRow));
  $("talkDoneBox").hidden = !done.length;
  $("talkDoneBox").querySelector("summary").textContent = `발언 완료 ${done.length}명`;
  fill("talkDone", [done, state.talkName], () => done.map(turnRow));
  $("talkToggle").textContent = state.talkOpen ? "신청 받기 멈추기" : "신청 다시 받기";
  $("talkClear").hidden = !state.talks.length;
}
async function renameTalk(n) {
  const wait = state.talks.filter((t) => t.status === "wait").length;
  if (wait && !(await ask(`${n} 신청으로 바꿀까요?`, `아직 발언하지 않은 신청 ${wait}명은 순서에 그대로 남습니다. 무엇으로 신청했는지는 이름 밑에 표시됩니다.`, "바꾸기"))) return;
  act(`${n} 신청으로 바꿨습니다.`, "talkName", { name: n });
}
$("talkToggle").onclick = () => act(state.talkOpen ? `${state.talkName} 신청을 멈췄습니다.` : `${state.talkName} 신청을 다시 받습니다.`, "talkOpen", { open: !state.talkOpen });
$("talkClear").onclick = async () => await ask("신청 정보를 모두 삭제할까요?", `발언 신청 ${state.talks.length}건의 이름, 학과, 학번이 지워집니다. 되돌릴 수 없습니다.`) && act("신청 정보를 모두 삭제했습니다.", "talkClear");

// 브라우저 기본 확인창은 막히는 곳이 있어 페이지 안에 직접 띄웁니다.
function ask(title, detail, yesLabel = "삭제") {
  $("askYes").textContent = yesLabel;
  $("askTitle").textContent = title; $("askText").textContent = detail;
  return new Promise((resolve) => {
    let yes = false;
    $("askYes").onclick = () => { yes = true; $("ask").close(); };
    $("askNo").onclick = () => $("ask").close();
    $("ask").onclose = () => resolve(yes);
    $("ask").showModal(); $("askNo").focus();
  });
}

/* 하단 탭과 소통창 */
function openTab(next) {
  tab = next;
  for (const t of ["set", "vote", "sos", "talk", "chat"]) {
    $("tab-" + t).hidden = t !== tab;
    $("t-" + t).setAttribute("aria-selected", t === tab);
  }
  if (state) { drawSos(); drawChat(); }
  scrollTo(0, tab === "chat" ? document.body.scrollHeight : 0);
}
for (const t of ["set", "vote", "sos", "talk", "chat"]) $("t-" + t).onclick = () => openTab(t);
$("sosJump").onclick = () => openTab("sos");

let readChat = new Set(JSON.parse(sessionStorage.getItem("khu-chat-read-ids") || "[]")), editing = null;
function drawChat() {
  const list = state.chat;
  const nearEnd = innerHeight + scrollY > document.body.scrollHeight - 160;
  const before = drawn.chat;
  if (editing && !list.some((m) => m.id === editing)) setEditing(null);
  fill("chat", list, () => list.length ? list.map((m) => {
    const mine = m.name === state.me, box = document.createElement("div"); box.className = "talk" + (mine ? " mine" : "");
    const who = document.createElement("small"), p = document.createElement("p");
    who.textContent = `${m.name} ${m.zone ? m.zone + "구역 " : ""}${m.at.slice(11)}${m.edited ? " 수정됨" : ""}`; p.textContent = m.text;
    box.append(who, p);
    if (mine) {
      const tools = document.createElement("div"); tools.className = "tools";
      for (const [label, run] of [["수정", () => setEditing(m)], ["삭제", () => removeChat(m)]]) {
        const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.onclick = run;
        b.setAttribute("aria-label", `${label}: ${m.text}`); tools.append(b);
      }
      box.append(tools);
    }
    return box;
  }) : [Object.assign(document.createElement("p"), { className: "sub", textContent: "아직 메시지가 없습니다. 첫 메시지를 보내 보세요." })]);
  if (tab === "chat") {
    readChat = new Set(list.map((m) => m.id));
    sessionStorage.setItem("khu-chat-read-ids", JSON.stringify([...readChat]));
    if (nearEnd && before !== drawn.chat) scrollTo(0, document.body.scrollHeight);
  }
  badge("chat", "소통", list.filter((m) => m.name !== state.me && !readChat.has(m.id)).length, "안 읽은 메시지");
}
function setEditing(m) {
  editing = m && m.id;
  $("editBar").hidden = !m;
  $("chatSend").textContent = m ? "수정하기" : "보내기";
  $("chatText").value = m ? m.text : "";
  if (m) $("chatText").focus();
}
$("editCancel").onclick = () => setEditing(null);
async function removeChat(m) {
  if (!(await ask("이 메시지를 삭제할까요?", `${m.text}\n\n되돌릴 수 없습니다.`))) return;
  try { await call("chatDelete", { id: m.id }); say("메시지를 지웠습니다."); }
  catch (err) { say(err.message); }
}
$("chatForm").onsubmit = async (e) => {
  e.preventDefault();
  const input = $("chatText"), button = $("chatSend"), text = input.value.trim(), id = editing;
  if (!text || button.disabled) return;
  button.disabled = true;
  try {
    if (id) { await call("chatEdit", { id, text }); setEditing(null); }
    else { await call("chat", { text }); input.value = ""; scrollTo(0, document.body.scrollHeight); }
  } catch (err) { say(err.message); }
  button.disabled = false; input.focus();
};
$("leave").onclick = async () => {
  if (op || queue) return say("아직 저장하지 못한 인원이 있습니다. 저장된 뒤에 나가세요.");
  try { await fetch("/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "logout", token }), signal: AbortSignal.timeout(5000) }); } catch {}
  for (const k of ["khu-token", "khu-chat-read-ids", "khu-notified", "khu-queue", "khu-zone", "khu-ballot"]) sessionStorage.removeItem(k);
  location.reload();
};

function draw() {
  drawCount();
  drawSos();
  drawTalks();
  drawChat();
  drawVote();
  fill("stages", state.stage, () => ["준비", "소집", "개회", "찬반 토론", "표결", "종료"].map((s) => {
    const b = document.createElement("button");
    b.textContent = s; b.setAttribute("aria-pressed", s === state.stage);
    b.onclick = () => s !== state.stage && act(`단계를 ${s}(으)로 바꿨습니다.`, "stage", { stage: s });
    return b;
  }));
  $("toggle").textContent = state.cheersOpen ? "응원 등록 멈추기" : "응원 등록 다시 열기";
  fill("cheers", state.cheers, () => state.cheers.map((c) => {
    const row = document.createElement("div"); row.className = "cheer";
    const t = document.createElement("span"); t.textContent = c.text;
    const b = document.createElement("button"); b.textContent = "삭제";
    b.onclick = async () => await ask("이 응원을 삭제할까요?", `${c.text}\n\n되돌릴 수 없습니다.`) && act("응원을 삭제했습니다.", "deleteCheer", { id: c.id });
    row.append(t, b); return row;
  }));
}
function fillForms() {
  $("place").value = state.place; $("mapUrl").value = state.mapUrl; $("at").value = state.at.replace(" ", "T");
  $("quorum").value = state.quorum; $("youtube").value = state.youtube;
}
function agendaRow(a) {
  const box = document.createElement("div"); box.className = "agenda"; if (a.id) box.dataset.id = a.id;
  const label = document.createElement("label"), title = document.createElement("textarea"), del = document.createElement("button");
  title.rows = 2; title.maxLength = 200; title.value = a.title; title.oninput = () => (agendaEdited = true);
  label.append("안건 이름", title);
  del.textContent = "이 안건 빼기"; del.style.marginTop = "10px";
  del.onclick = async () => {
    if (!a.id) return box.remove(); // 아직 저장하지 않은 새 안건
    if (!(await ask("이 안건을 뺄까요?", `${a.title}\n\n${state.votes[a.id] ? "이 안건에서 센 표도 함께 지워집니다. " : ""}학생 화면에서도 바로 사라지고 되돌릴 수 없습니다.`, "빼기"))) return;
    del.disabled = true;
    try {
      await call("get"); // 그사이 다른 관계자가 추가한 안건이 지워지지 않게 최신 목록에서 뺍니다.
      await call("agendas", { agendas: state.agendas.filter((x) => x.id !== a.id).map(({ id, title }) => ({ id, title })) });
      box.remove(); say("안건을 뺐습니다."); // 다른 안건에 쓰던 내용은 그대로 둡니다.
    } catch (e) { del.disabled = false; say(e.message); }
  };
  box.append(label, del);
  return box;
}

/* ---------- 표결: 구역마다 센 표를 더해 안건 결과를 만듭니다 ---------- */
const CHOICES = [["yes", "찬성"], ["no", "반대"], ["abstain", "기권"]];
let zone = sessionStorage.getItem("khu-zone"), agendaId = null, voting = false, agendaEdited = false;
let drafts = JSON.parse(sessionStorage.getItem("khu-ballot") || "{}"); // 아직 적용하지 않은 표. 새로고침해도 남습니다.
const agenda = () => state.agendas.find((a) => a.id === agendaId);
const saved = () => (state.votes[agendaId] || {})[zone];
const draftKey = () => agendaId + "|" + zone;
const ballot = () => drafts[draftKey()] || saved() || { yes: 0, no: 0, abstain: 0 };
const nth = () => state.agendas.findIndex((a) => a.id === agendaId) + 1 + "호";
const sumOf = (b) => b.yes + b.no + b.abstain;
const svg = (tag, attrs, text) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text != null) n.textContent = text;
  return n;
};
function pickButton(text, on, pick, label) {
  const b = node("button", text); b.type = "button"; b.setAttribute("aria-pressed", on); b.onclick = pick;
  if (label) b.setAttribute("aria-label", label);
  return b;
}
function setDraft(field, value) {
  const now = ballot(), next = { yes: now.yes, no: now.no, abstain: now.abstain, [field]: Math.max(0, Math.min(10000, value)) }, old = saved();
  if (CHOICES.every(([f]) => next[f] === (old ? old[f] : 0))) delete drafts[draftKey()];
  else drafts[draftKey()] = next;
  sessionStorage.setItem("khu-ballot", JSON.stringify(drafts));
  drawVote();
}
$("ballot").replaceChildren(...CHOICES.map(([f, name]) => {
  const row = node("div", null, "choice"), label = node("label", name), input = node("input");
  input.id = "v-" + f; label.htmlFor = input.id; input.inputMode = "numeric"; input.autocomplete = "off";
  input.oninput = () => { const n = int(input.value); if (Number.isNaN(n)) { input.value = ballot()[f]; say("숫자만 입력하세요."); } else setDraft(f, n || 0); };
  input.onfocus = () => input.select();
  input.onblur = () => drawVote();
  row.append(label, input, ...[-1, 1, 5, 10].map((n) => {
    const b = node("button", (n > 0 ? "+" : "−") + Math.abs(n)); b.type = "button"; b.setAttribute("aria-label", `${name} ${n > 0 ? "더하기" : "빼기"} ${Math.abs(n)}`);
    b.onclick = () => setDraft(f, ballot()[f] + n);
    return b;
  }));
  return row;
}));
function drawVote() {
  if (!agendaEdited) fill("agendas", state.agendas.map((a) => [a.id, a.title]), () => state.agendas.map(agendaRow));
  if (agendaId && !agenda()) { agendaId = null; say("보고 있던 안건이 지워졌습니다."); }
  // 지워진 안건의 적지 않은 표는 버립니다.
  for (const k of Object.keys(drafts)) if (!state.agendas.some((a) => a.id === k.split("|")[0])) delete drafts[k];
  badge("vote", "표결", Object.keys(drafts).length, "아직 적용하지 않은 표");
  $("voteEmpty").hidden = !!state.agendas.length;
  $("voteList").hidden = $("agendaEdit").hidden = !!agendaId; $("voteBox").hidden = !agendaId;
  fill("agendaPick", state.agendas.map((x) => [x.id, x.title, x.result, Object.keys(state.votes[x.id] || {}).sort(), state.zones.some((z) => drafts[x.id + "|" + z])]), () => state.agendas.map((x, i) => {
    const b = node("button", null, "pick"), counted = Object.keys(state.votes[x.id] || {}).length; b.type = "button";
    const waiting = state.zones.some((z) => drafts[x.id + "|" + z]) ? "적용하지 않은 표가 있습니다" : counted ? `${state.zones.length}개 구역 중 ${counted}개 구역 적용` : "아직 표를 세지 않음";
    b.append(node("b", i + 1 + "호"), node("span", x.title, "name"), node("span", x.result, "state " + ({ 가결: "passed", 부결: "failed" }[x.result] || "")), node("small", waiting));
    b.onclick = () => openAgenda(x.id);
    return b;
  }));
  if (!agendaId) return;
  const a = agenda(), votes = state.votes[agendaId] || {}, mine = saved(), draft = drafts[draftKey()], now = ballot();
  $("agendaName").textContent = `${nth()} ${a.title}`;
  fill("zonePick", zone, () => state.zones.map((z) => pickButton(z, z === zone, () => pickZone(z), z + "구역")));
  $("zoneNote").textContent = !zone ? "아래 도면을 보고 내가 맡은 구역을 고르세요. 입구 쪽이 A구역입니다."
    : mine ? `${mine.at.slice(11)}에 ${mine.by}님이 적용한 표가 있습니다.` : `${zone}구역은 아직 적용한 표가 없습니다.`;
  $("ballot").hidden = !zone;
  for (const [f] of CHOICES) { const input = $("v-" + f); if (document.activeElement !== input || int(input.value) !== now[f] && input.value !== "") input.value = now[f]; }
  // 한 표도 없는 구역도 0표로 적용할 수 있어야 집계가 끝났는지 알 수 있습니다.
  $("voteApply").disabled = voting || !zone || (!draft && !!mine);
  $("voteApply").textContent = voting ? "적용하는 중" : !zone ? "담당 구역을 먼저 고르세요" : !draft && mine ? `${zone}구역 적용됨` : `${zone}구역 ${num(sumOf(now))}표 적용하기`;

  const list = Object.values(votes), sum = Object.fromEntries(CHOICES.map(([f]) => [f, list.reduce((s, b) => s + b[f], 0)]));
  const missing = state.zones.filter((z) => !votes[z]), all = sumOf(sum);
  $("sumTitle").textContent = `${nth()} 안건 집계`;
  $("sums").replaceChildren(...CHOICES.map(([f, name]) => { const d = node("div", name); d.append(node("b", num(sum[f]))); return d; }));
  $("sumNote").textContent = `모두 ${num(all)}표, 참석 인원 ${num(state.count)}명. ` + (all > state.count ? "표가 참석 인원보다 많으니 다시 확인하세요." : missing.length ? `${missing.join(", ")}구역은 아직 적용하지 않았습니다.` : "모든 구역이 적용했습니다.");
  const { box, stage, gate } = THEATRE;
  $("map").setAttribute("viewBox", `${box.x - 6} ${box.y} ${box.w + 12} ${box.h}`);
  $("map").replaceChildren(
    ...state.zones.map((z, i) => {
      const p = svg("path", { d: THEATRE.shape(i), fill: votes[z] ? "#c98a3c" : "rgba(66,4,12,.45)", class: z === zone ? "mine" : "" });
      p.onclick = () => pickZone(z);
      return p;
    }),
    svg("circle", { cx: stage.x, cy: stage.y, r: stage.r }), svg("text", { x: stage.x, y: stage.y + 14, class: "cap" }, "무대"),
    svg("text", { x: gate.x, y: gate.y + 14, class: "cap" }, "입구"),
    ...state.zones.flatMap((z, i) => {
      const [x, y] = THEATRE.label(i);
      return [svg("text", { x, y: y - 8 }, z), svg("text", { x, y: y + 46, class: votes[z] ? "" : "cap" }, votes[z] ? num(sumOf(votes[z])) + "표" : "대기")];
    }));
  $("zoneList").replaceChildren(...state.zones.map((z) => {
    const li = node("li"), b = votes[z];
    li.append(node("b", z + "구역"), node("span", b ? CHOICES.map(([f, name]) => `${name} ${num(b[f])}`).join(", ") : "아직 적용하지 않음"));
    return li;
  }));

  $("results").replaceChildren(...["표결 전", "가결", "부결"].map((r) => { const b = pickButton(r, r === a.result, () => r !== a.result && setResult(r)); b.disabled = voting; return b; }));
  $("voteNote").textContent = a.result === "표결 전" ? "가결이나 부결을 고르면 결과와 표 수가 학생 화면에 바로 나갑니다. 그 전에는 표 수가 보이지 않습니다."
    : `학생 화면에 ${a.result}로 나와 있습니다. 표를 고쳐서 적용하면 학생 화면에도 바로 반영됩니다.`;
  $("voteClear").disabled = voting || !list.length;
}
// 안건을 누르면 표 세기 화면이 뜨고, 안건 목록으로를 누르면 돌아옵니다.
function openAgenda(id) {
  const from = agendaId; agendaId = id;
  if (id && state.myZone) zone = state.myZone; // 안건을 열 때마다 내 담당 구역부터 보여 줍니다.
  drawVote(); scrollTo(0, 0);
  if (id) $("agendaName").focus({ preventScroll: true });
  else $("agendaPick").children[state.agendas.findIndex((x) => x.id === from)]?.focus();
}
$("voteBack").onclick = () => openAgenda(null);
function pickZone(z) { zone = z; sessionStorage.setItem("khu-zone", z); drawVote(); }
async function voteCall(done, ...args) {
  if (voting) return false;
  voting = true; drawVote();
  const ok = await act(done, ...args);
  voting = false; drawVote();
  return ok;
}
$("voteApply").onclick = async () => {
  const { yes, no, abstain } = ballot(), key = draftKey(), old = saved();
  // 세는 동안 다른 관계자가 같은 구역에 먼저 적용했다면 덮어쓰기 전에 물어봅니다.
  if (old && old.by !== state.me && !(await ask(`${zone}구역 표를 바꿀까요?`, `${old.by}님이 ${old.at.slice(11)}에 적용한 찬성 ${num(old.yes)}, 반대 ${num(old.no)}, 기권 ${num(old.abstain)}을 지우고 찬성 ${num(yes)}, 반대 ${num(no)}, 기권 ${num(abstain)}으로 바꿉니다.`, "바꾸기"))) return;
  if (await voteCall(`${nth()} 안건 ${zone}구역의 표를 적용했습니다.`, "vote", { id: agendaId, zone, yes, no, abstain })) {
    const d = drafts[key];
    if (d && d.yes === yes && d.no === no && d.abstain === abstain) delete drafts[key];
    sessionStorage.setItem("khu-ballot", JSON.stringify(drafts)); drawVote();
  }
};
async function setResult(result) {
  const a = agenda(), votes = state.votes[a.id] || {}, missing = state.zones.filter((z) => !votes[z]), back = result === "표결 전";
  const text = back ? "학생 화면에서 결과와 표 수가 사라집니다."
    : `${CHOICES.map(([f, name]) => `${name} ${num(Object.values(votes).reduce((s, b) => s + b[f], 0))}`).join(", ")}\n${missing.length ? `\n${missing.join(", ")}구역은 아직 적용하지 않았습니다.` : ""}\n학생 화면에 바로 나갑니다.`;
  if (await ask(`${nth()} 안건을 ${back ? "표결 전으로 되돌릴까요" : result + "로 발표할까요"}?`, text, back ? "되돌리기" : result + "로 발표하기"))
    voteCall(back ? "표결 전으로 되돌렸습니다." : `${result}로 발표했습니다.`, "voteResult", { id: a.id, result });
}
$("voteClear").onclick = async () => {
  if (await ask(`${nth()} 안건의 표를 모두 지울까요?`, "모든 구역에서 적용한 표가 지워지고 되돌릴 수 없습니다. 학생 화면에 나온 표 수도 함께 사라집니다.", "모두 지우기"))
    voteCall("이 안건의 표를 모두 지웠습니다.", "voteClear", { id: agendaId });
};
/* ---------- 인원 추가: 누르는 즉시 더합니다 ---------- */
// queue: 아직 보내지 않은 인원, op: 보냈지만 저장됐는지 모르는 인원. 새로고침해도 남습니다.
let { queue, op } = JSON.parse(sessionStorage.getItem("khu-queue") || '{"queue":0,"op":null}'), lost = false;
const total = () => Math.max(0, state.count + queue + (op ? op.n : 0));
function drawCount() {
  sessionStorage.setItem("khu-queue", JSON.stringify({ queue, op }));
  const count = total(), left = state.quorum - count, waiting = queue + (op ? op.n : 0);
  $("count").textContent = num(count);
  $("meter").style.width = Math.min(100, (count / state.quorum) * 100) + "%";
  $("sub").textContent = `정족수 ${num(state.quorum)}명, ${left > 0 ? num(left) + "명 남음" : "충족"}. ${state.updatedAt.slice(11)} 입력`;
  const stuck = lost && !!(op || queue);
  $("saved").classList.toggle("wait", stuck);
  $("saved").textContent = stuck ? `연결이 끊겨 ${waiting > 0 ? "+" : "−"}${num(Math.abs(waiting))}명을 아직 저장하지 못했습니다. 연결되면 자동으로 저장하니 이 화면을 닫지 마세요.`
    : "누르면 전체 인원과 학생 화면에 바로 더해집니다.";
  badge("set", "설정", stuck ? Math.abs(waiting) : 0, "아직 저장하지 못한 인원");
}
async function flush() {
  if (sending || !(op || queue)) return;
  // 보내는 동안 누른 인원은 모아서 다음에 한 번에 보냅니다.
  // 결과를 모른 채 연결이 끊기면 같은 번호(op)로 다시 보내 두 번 더해지지 않게 합니다.
  if (!op) {
    const n = Math.max(-1000, Math.min(1000, queue));
    op = { n, op: [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("") };
    queue -= n;
  }
  sending = true; drawCount();
  try { await call("add", op); lost = false; $("offline").hidden = true; }
  catch (e) {
    if (e.status === 401) { sessionStorage.removeItem("khu-token"); return location.reload(); } // 다시 로그인하면 남은 인원을 이어서 저장합니다.
    if (e.status === 400) { op = null; say(e.message); }
    else { lost = true; setTimeout(flush, 3000); }
  }
  sending = false; drawCount();
  if (!lost) flush();
}
document.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => {
  const n = Math.max(Number(b.dataset.n), -total()); // 0명 아래로는 내려가지 않습니다.
  if (!n) return;
  queue += n; drawCount(); flush();
}));
$("setForm").onsubmit = async (e) => {
  e.preventDefault();
  const n = int($("exact").value);
  if (n === null || Number.isNaN(n)) return say("숫자만 입력하세요.");
  if (op || queue) return say("추가한 인원을 저장하는 중입니다. 잠시 뒤 다시 누르세요.");
  if (!(await ask(`참석 인원을 ${num(n)}명으로 바꿀까요?`, `지금 ${num(state.count)}명을 지우고 이 숫자로 바꿉니다. 다른 관계자가 추가한 인원도 함께 덮어씁니다. 학생 화면에도 바로 나갑니다.`, "바꾸기"))) return;
  if (await act(`참석 인원을 ${num(n)}명으로 바꿨습니다.`, "set", { n })) $("exact").value = "";
};
$("info").onsubmit = (e) => {
  e.preventDefault();
  act("총회 정보를 저장했습니다.", "info", { place: $("place").value, mapUrl: $("mapUrl").value.trim(), at: $("at").value.replace("T", " ").slice(0, 16), quorum: int($("quorum").value), youtube: $("youtube").value.trim() });
};
$("addAgenda").onclick = () => { agendaEdited = true; $("agendas").append(agendaRow({ title: "" })); };
$("saveAgendas").onclick = async () => {
  const agendas = [...$("agendas").children].map((box) => ({ id: box.dataset.id, title: box.querySelector("textarea").value }));
  const gone = state.agendas.filter((a) => state.votes[a.id] && !agendas.some((x) => x.id === a.id));
  if (gone.length && !(await ask("안건을 뺄까요?", `${gone.map((a) => a.title).join("\n")}\n\n이 안건에서 센 표도 함께 지워지고 되돌릴 수 없습니다.`, "빼기"))) return;
  if (await act("안건을 저장했습니다.", "agendas", { agendas })) { agendaEdited = false; delete drawn.agendas; drawVote(); }
};
$("toggle").onclick = () => act(state.cheersOpen ? "응원 등록을 멈췄습니다." : "응원 등록을 다시 열었습니다.", "cheersOpen", { open: !state.cheersOpen });

// 다른 탭을 보고 있어도 응급 신고를 받도록 계속 확인합니다.
// 다른 창을 보는 동안 브라우저가 확인을 늦추지 않도록 별도 작업(tick.js)이 5초마다 깨웁니다.
let checking = false;
async function check() {
  // 인원 저장이 막혀 있어도 응급 신고 확인은 멈추지 않습니다.
  if ((sending && !lost) || voting || checking) return;
  checking = true;
  try { await call("get"); $("offline").hidden = true; }
  catch (e) {
    if (e.status === 401) { sessionStorage.removeItem("khu-token"); return location.reload(); }
    $("offline").hidden = false;
  }
  checking = false;
}
const watch = () => { new Worker("/tick.js").onmessage = check; };
async function enter(key, picked) {
  try {
    if (key == null) await call("get");
    else token = (await call("login", { name, key, zone: picked.value })).token;
    $("key").value = ""; name = state.me;
    sessionStorage.setItem("khu-token", token);
    $("myName").textContent = name + (state.myZone ? ` ${state.myZone}구역` : ""); $("me").hidden = false;
    fillForms(); $("login").hidden = true; $("panel").hidden = false;
    showNotify();
    watch(); flush();
  } catch (e) {
    if (e.status === 401) { sessionStorage.removeItem("khu-token"); token = ""; }
    say(e.message);
  }
}
$("login").onsubmit = (e) => { e.preventDefault();
  name = $("name").value.replace(/\s+/g, " ").trim(); 
  if (!name) { say("이름을 입력하세요."); return $("name").focus(); }
  const picked = $("login").querySelector("[name=zone]:checked");
  if (!picked) return say("담당 구역을 고르세요. 없으면 담당 구역 없음을 누르세요.");
  enter($("key").value.trim(), picked);
};
if (token) enter();
