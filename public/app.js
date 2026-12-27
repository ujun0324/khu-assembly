const $ = (id) => document.getElementById(id);
const num = (n) => n.toLocaleString("ko-KR");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const STEPS = ["준비", "소집", "개회", "찬반 토론", "표결", "종료"];
const STATUS = { 준비: "총회 준비 중", 소집: "모이는 중", 개회: "총회 진행 중", "찬반 토론": "찬반 토론 중", 표결: "표결 진행 중", 종료: "총회 종료" };
const POLL = 5000; // 서버가 간격(poll)을 알려 주기 전까지의 값

let last = null;
const wait = () => (last && last.poll ? last.poll * 1000 : POLL);

const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};

/* ---------- 선승관: 불빛 하나가 한 명, 전체 불빛의 수가 개회 정족수 ---------- */
const canvas = $("seats");
const ctx = canvas.getContext("2d");
let plan = null, quorum = 0, shown = 0, target = 0, frame = 0, rings = [], started = false;

// 새로고침해도 불빛마다 같은 색이 나오도록 정해진 순서로 섞습니다.
const scatter = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
function arrange(width, ratio, quorum) {
  const { box } = HALL, k = width / box.w, size = Math.min(9, HALL.gap(quorum) * 0.36) * k;
  let id = 0;
  const lights = HALL.seats(quorum).map(({ x, y }) => ({ x: (x - box.x) * k, y: (y - box.y) * k, warm: scatter(++id) < 0.6 }));
  const g = Math.max(8, Math.ceil(size * 7 * ratio));
  const glow = document.createElement("canvas");
  glow.width = glow.height = g;
  const paint = glow.getContext("2d"), fade = paint.createRadialGradient(g / 2, g / 2, 0, g / 2, g / 2, g / 2);
  fade.addColorStop(0, "rgba(255,176,72,.5)"); fade.addColorStop(1, "rgba(255,150,50,0)");
  paint.fillStyle = fade; paint.fillRect(0, 0, g, g);
  return { k, lights, size, glow, height: box.h * k, shapes: HALL.names.map((_, i) => new Path2D(HALL.shape(i))) };
}

function layoutLights() {
  const width = canvas.clientWidth;
  if (!width || !quorum) return;
  const ratio = Math.min(devicePixelRatio || 1, 3);
  plan = arrange(width, ratio, quorum);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(plan.height * ratio);
  canvas.style.height = plan.height + "px";
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawLights();
}

function paintLights(c, { k, lights, size, glow, shapes }, count, shine = 1) {
  const { box } = HALL, line = (d) => c.stroke(new Path2D(d));
  c.save(); c.scale(k, k); c.translate(-box.x, -box.y); c.lineWidth = 1.6 / k ** 0.5; c.lineJoin = c.lineCap = "round";
  c.strokeStyle = "rgba(255,223,227,.4)"; c.fillStyle = "rgba(66,4,12,.55)";
  c.fill(new Path2D(HALL.outline)); line(HALL.outline);
  c.fillStyle = "#430410"; c.strokeStyle = "rgba(255,223,227,.25)";
  for (const shape of shapes) { c.fill(shape); c.stroke(shape); }
  c.fillStyle = "#7d1422"; c.strokeStyle = "rgba(255,223,227,.55)"; c.fill(new Path2D(HALL.stagePath)); line(HALL.stagePath);
  c.restore();
  const dots = (list, color, r) => {
    c.fillStyle = color;
    c.beginPath();
    for (const d of list) { c.moveTo(d.x + r, d.y); c.arc(d.x, d.y, r, 0, 7); }
    c.fill();
  };
  const on = lights.slice(0, count);
  dots(lights.slice(count), "rgba(255,226,222,.26)", size * 0.8);
  if (shine < 1) dots(on, "#c98a3c", size * 1.75); // 큰 이미지에서도 불빛 사이가 금빛으로 이어지게
  c.globalCompositeOperation = "lighter"; c.globalAlpha = shine;
  const w = size * 7;
  if (on.length <= 6000) for (const d of on) c.drawImage(glow, d.x - w / 2, d.y - w / 2, w, w);
  c.globalCompositeOperation = "source-over"; c.globalAlpha = 1;
  dots(on.filter((d) => d.warm), "#ffd58a", size);
  dots(on.filter((d) => !d.warm), "#fff6e2", size);
}

function drawLights(now = 0) {
  if (!plan) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  paintLights(ctx, plan, shown);
  for (const { d, at } of rings) {
    const t = (now - at) / 1000;
    if (t <= 0 || t >= 1) continue;
    ctx.strokeStyle = `rgba(255,232,190,${(1 - t) * 0.8})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(d.x, d.y, plan.size + t * 24, 0, 7); ctx.stroke();
  }
}

function moveTo(count) {
  if (started && count === target) return;
  const first = !started;
  target = count; started = true;
  cancelAnimationFrame(frame);
  const from = shown, start = performance.now();
  const show = (value, now) => {
    shown = value;
    $("count").textContent = num(value);
    $("count").classList.toggle("long", value > 999);
    drawLights(now);
  };
  rings = [];
  if (calm.matches || document.hidden) return show(count);
  // 새로 켜진 불빛에 물결이 한 번 퍼집니다.
  if (!first && plan && count > from) rings = plan.lights.slice(from, count).slice(-4).map((d, i) => ({ d, at: start + 500 + i * 160 }));
  const end = rings.length ? 2100 : 1100;
  const tick = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / 1100));
    show(Math.round(from + (count - from) * (1 - (1 - t) ** 3)), now);
    if (now - start < end) frame = requestAnimationFrame(tick);
    else rings = [];
  };
  frame = requestAnimationFrame(tick);
}

/* ---------- 화면 그리기 ---------- */
// 개회까지 무엇이 얼마나 남았는지. [글, 강조]의 목록이고 인스타 이미지에서도 씁니다.
function remainParts({ people, colleges, open }) {
  if (open) return [["개회 조건을 모두 "], ["채웠습니다", true]];
  if (people && colleges) return [["개회까지 "], [`${num(people)}명`, true], [", "], [`단과대학 ${colleges}곳`, true], [" 남았습니다"]];
  return [["개회까지 "], [people ? `${num(people)}명` : `단과대학 ${colleges}곳`, true], [" 남았습니다"]];
}
function drawColleges(s, now) {
  $("collegeTotal").replaceChildren(el("b", `${num(now.count)}명`), ` / ${num(s.quorum)}명`);
  $("collegeMet").replaceChildren(el("b", `${now.reached}곳`), ` / ${s.minColleges}곳`);
  $("ruleTotal").classList.toggle("met", !now.people); $("ruleCollege").classList.toggle("met", !now.colleges);
  $("colleges").replaceChildren(...s.colleges.map((c, i) => {
    const li = el("li", null, now.met[i] ? "met" : ""), bar = el("span", null, "bar"), fill = el("i"), n = el("span", null, "n");
    fill.style.width = Math.min(100, (s.counts[i] / c.need) * 100) + "%"; bar.append(fill);
    n.append(el("b", num(s.counts[i])), ` / ${num(c.need)}명`);
    li.append(el("span", c.name, "name"), n, bar);
    if (now.met[i]) li.append(el("span", "기준 충족", "sr"));
    return li;
  }));
  const other = s.counts[s.colleges.length];
  $("collegeNote").textContent = `${s.colleges.length}개 단과대학 중 ${s.minColleges}곳 이상에서 소속 회원의 10% 이상이 참석하고, 전체 ${num(s.quorum)}명을 채워야 개회합니다.`
    + (other ? ` 그 밖의 소속 ${num(other)}명도 전체 인원에 들어 있습니다.` : "");
}

function formatTime(at) {
  const [y, mo, d, h, mi] = at.split(/\D/).map(Number);
  const day = "일월화수목금토"[new Date(y, mo - 1, d).getDay()];
  const hour = `${h < 12 ? "오전" : "오후"} ${h % 12 || 12}시`;
  return `${mo}월 ${d}일 ${day}요일 ${hour}${mi ? ` ${mi}분` : ""}`;
}

function render(s) {
  $("status").textContent = STATUS[s.stage];
  $("liveDot").classList.toggle("off", ["준비", "종료"].includes(s.stage));

  if (quorum !== s.quorum) { quorum = s.quorum; layoutLights(); }
  moveTo(s.count);
  const now = opening(s);
  $("remain").replaceChildren(...remainParts(now).map(([t, strong]) => (strong ? el("b", t) : t)));
  drawColleges(s, now);
  const percent = Math.floor((s.count / s.quorum) * 1000) / 10;
  $("percent").textContent = percent + "%";
  $("basis").textContent = `불빛 하나가 한 명입니다.${s.updatedAt ? ` ${s.updatedAt.slice(11)} 기준` : ""}`;
  canvas.setAttribute("aria-label", `선승관 불빛 ${num(s.quorum)}개 중 ${num(Math.min(s.count, s.quorum))}개가 켜짐`);

  $("place").textContent = s.place;
  $("map").href = s.mapUrl || "https://map.naver.com/p/search/" + encodeURIComponent(s.place);
  $("time").textContent = formatTime(s.at);
  $("youtube").hidden = !s.youtube;
  if (s.youtube) $("youtube").href = s.youtube;

  const at = STEPS.indexOf(s.stage);
  $("steps").replaceChildren(...STEPS.map((name, i) => {
    const li = el("li", name, i < at ? "done" : i === at ? "now" : "");
    if (i === at) li.setAttribute("aria-current", "step");
    return li;
  }));
  $("agendas").replaceChildren(...s.agendas.map((a, i) => {
    const li = el("li");
    li.append(el("b", `${i + 1}호`), el("p", a.title, "title"),
      el("span", a.result, "result " + ({ 가결: "passed", 부결: "failed" }[a.result] || "")));
    const votes = [["찬성", a.yes], ["반대", a.no], ["기권", a.abstain]].filter(([, n]) => n != null);
    if (votes.length) {
      const row = el("p", null, "votes");
      for (const [k, n] of votes) { const v = el("span", k + " "); v.append(el("strong", num(n))); row.append(v); }
      li.append(row);
    }
    return li;
  }));
  setCheers(s);
  drawTalk(s.talkOpen);
  $("shareStory").disabled = false;
}

/* ---------- 응원 ---------- */
let mine = [], cheerKey = null;

function setCheers(s) {
  // 방금 남긴 글은 서버 목록에 나타날 때까지 앞에 붙여 둡니다.
  const known = new Set(s.cheers.map((c) => c.id));
  mine = mine.filter((c) => !known.has(c.id) && Date.now() - c.sent < 15000);
  const list = [...mine, ...s.cheers];
  const key = list.map((c) => c.id).join();
  if (key === cheerKey) return;
  cheerKey = key;

  drawTicker(list);
}

function drawTicker(list) {
  const box = $("ticker");
  if (!list.length) return box.replaceChildren(el("p", "첫 응원을 남기면 여기에 흐릅니다", "ticker-empty"));
  const row = el("ul");
  const add = () => row.append(...list.map((c) => el("li", c.text)));
  add();
  const track = el("div", null, "track"); // 두 줄을 한 덩어리로 움직여야 사이가 벌어지지 않습니다.
  track.append(row);
  box.replaceChildren(track);
  if (!calm.matches) {
    const once = row.scrollWidth;
    for (let n = Math.ceil(box.clientWidth / once); n > 1; n--) add();
  }
  track.style.animationDuration = row.scrollWidth / 55 + "s";
  const copy = row.cloneNode(true);
  copy.setAttribute("aria-hidden", "true");
  track.append(copy);
}

$("cheerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("cheerText"), button = e.target.querySelector("button"), note = $("cheerNote");
  const text = input.value.trim();
  if (!text) { note.textContent = "응원 내용을 먼저 써 주세요."; return input.focus(); }
  button.disabled = true;
  try {
    const res = await fetch("/api", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cheer", text }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    mine.unshift({ ...data, sent: Date.now() });
    if (last) setCheers(last);
    input.value = "";
    note.textContent = "응원을 남겼습니다.";
    setTimeout(() => { if (note.textContent === "응원을 남겼습니다.") note.textContent = ""; }, 4000);
  } catch (err) {
    note.textContent = err instanceof TypeError || err instanceof SyntaxError
      ? "연결이 끊겨 남기지 못했습니다. 다시 눌러 주세요." : err.message;
  }
  button.disabled = false;
});

/* ---------- 응급 신고 ---------- */
const CALL = " 119에 전화하거나 가까운 관계자에게 바로 알려 주세요.";
let sent = JSON.parse(sessionStorage.getItem("khu-sos") || "null"), sosTimer = 0;

async function api(body) {
  const res = await fetch("/api", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

function drawSos() {
  const seen = sent && sent.status && sent.status !== "new";
  $("sosForm").hidden = !!sent;
  $("sosSent").hidden = !sent;
  $("sosOpen").className = "sos-open" + (seen ? " seen" : sent ? " waiting" : "");
  $("sosLabel").textContent = seen ? "관계자가 신고를 확인했습니다" : sent ? "신고를 보냈습니다. 확인을 기다리는 중" : "응급상황 신고";
  if (!sent) return;
  $("sosState").textContent = seen
    ? `관계자가 ${sent.statusAt.slice(11)}에 신고를 확인했습니다.`
    : "신고를 보냈습니다. 관계자가 아직 확인하지 않았습니다.";
  $("sosMore").textContent = `신고한 위치: ${[sent.zone && sent.zone + "구역", sent.place].filter(Boolean).join(", ")}.` + (seen ? "" : " 급하면 기다리지 말고" + CALL);
}

async function checkSos() {
  clearTimeout(sosTimer);
  if (!sent || (sent.status && sent.status !== "new")) return;
  const id = sent.id;
  try {
    const now = await api({ action: "sosCheck", id });
    if (!sent || sent.id !== id) return;
    Object.assign(sent, now);
    sessionStorage.setItem("khu-sos", JSON.stringify(sent));
    drawSos();
  } catch {}
  sosTimer = setTimeout(checkSos, 5000);
}

// 구역 이름을 몰라도 고를 수 있게 신고 창에 작은 도면을 보여 줍니다.
const sosZone = () => $("sosForm").querySelector("[name=zone]:checked").value;
function drawSosMap() {
  const { box, stage } = HALL, now = sosZone();
  const svg = (tag, attrs, text) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text) n.textContent = text;
    return n;
  };
  $("sosMap").setAttribute("viewBox", `${box.x - 6} ${box.y} ${box.w + 12} ${box.h}`);
  $("sosMap").replaceChildren(svg("path", { d: HALL.outline, class: "wall" }), svg("path", { d: HALL.stagePath, class: "stage" }),
    svg("text", { x: stage.x, y: stage.y + 20, class: "cap" }, "무대"), svg("text", { x: 500, y: 200, class: "cap" }, "2층"), svg("text", { x: 500, y: 361, class: "cap" }, "1층"),
    ...HALL.names.flatMap((z, i) => {
      const cls = z === now ? "on" : "", shape = svg("path", { d: HALL.shape(i), class: cls }), [x, y] = HALL.label(i);
      shape.onclick = () => { $("sosForm").querySelector(`[name=zone][value=${z}]`).checked = true; drawSosMap(); };
      return [shape, svg("text", { x, y: y + 26, class: cls }, z)];
    }));
}
$("sosForm").addEventListener("change", drawSosMap);
$("sosOpen").onclick = () => { drawSosMap(); $("sos").showModal(); };
$("sosClose").onclick = () => $("sos").close();
$("sosAgain").onclick = () => {
  sent = null;
  sessionStorage.removeItem("khu-sos");
  $("sosForm").reset();
  drawSosMap(); drawSos();
  $("sosForm").querySelector("[name=zone]:checked").focus();
};
$("sosForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const place = $("sosPlace").value.trim(), zone = sosZone(), button = e.target.querySelector(".send"), error = $("sosError");
  error.textContent = "";
  if (!place) { error.textContent = "위치를 적어 주세요. 대략이라도 괜찮습니다."; return $("sosPlace").focus(); }
  button.disabled = true;
  button.textContent = "보내는 중";
  try {
    const what = e.target.querySelector("[name=what]:checked");
    const res = await api({ action: "sos", zone, place, what: what ? what.value : "", detail: $("sosDetail").value });
    sent = { ...res, zone, place };
    sessionStorage.setItem("khu-sos", JSON.stringify(sent));
    drawSos();
    checkSos();
  } catch (err) {
    error.textContent = (err.status && err.status !== 500 ? err.message : "신고를 보내지 못했습니다.") + CALL;
  }
  button.disabled = false;
  button.textContent = "관계자에게 신고하기";
});
drawSos();
checkSos();

/* ---------- 자유발언 신청 ---------- */
// 휴대폰에는 신청 번호만 남기고 이름과 학번은 저장하지 않습니다.
let talk = JSON.parse(localStorage.getItem("khu-talk") || "null"), talkOpen = true, talkTimer = 0;

function setTalk(next) {
  talk = next;
  if (talk) localStorage.setItem("khu-talk", JSON.stringify(talk));
  else localStorage.removeItem("khu-talk");
  drawTalk(talkOpen);
}
function drawTalk(open) {
  talkOpen = open;
  const title = (last && last.talkName) || "자유발언"; // 관계자가 고른 이름
  $("talkTitle").textContent = title + " 신청"; $("talkSend").textContent = title + " 신청하기";
  $("talkClosed").textContent = `지금은 ${title} 신청을 받지 않습니다.`;
  $("talkForm").hidden = !!talk || !open;
  $("talkClosed").hidden = !!talk || open;
  $("talkSent").hidden = !talk;
  if (!talk) return;
  const done = talk.status === "done";
  $("talkState").textContent = done ? "발언을 마쳤습니다"
    : talk.ahead ? `${talk.no}번으로 신청했습니다. 앞에 ${num(talk.ahead)}명 있습니다` : `${talk.no}번, 맨 앞 순서입니다`;
  $("talkMore").textContent = done ? "발언해 주셔서 고맙습니다."
    : talk.ahead ? "순서가 바뀌면 이 화면에 바로 나옵니다." : "관계자의 안내를 따라 주세요.";
  $("talkAgain").hidden = !done || !open;
}
async function checkTalk() {
  clearTimeout(talkTimer);
  if (!talk || document.hidden) return;
  const id = talk.id;
  try {
    const now = await api({ action: "talkCheck", id });
    if (talk && talk.id === id) setTalk(now);
  } catch (err) {
    if (err.status === 404 && talk && talk.id === id) setTalk(null);
  }
  talkTimer = setTimeout(checkTalk, wait());
}
$("talkAgain").onclick = () => { setTalk(null); $("talkName").focus(); };
$("talkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.target.querySelector("button"), error = $("talkError");
  const need = [["talkName", "이름을 입력하세요."], ["talkDept", "학과를 입력하세요."], ["talkNumber", "학번을 입력하세요."]].find(([id]) => !$(id).value.trim());
  error.textContent = need ? need[1] : $("talkAgree").checked ? "" : "개인정보 이용에 동의해야 신청할 수 있습니다.";
  if (!error.textContent && !/^\d{2}$/.test($("talkNumber").value.trim())) {
    error.textContent = "학번은 23처럼 숫자 2자리로 입력하세요.";
    return $("talkNumber").focus();
  }
  if (error.textContent) return $(need ? need[0] : "talkAgree").focus();
  button.disabled = true;
  try {
    const res = await api({ action: "talk", name: $("talkName").value, dept: $("talkDept").value, number: $("talkNumber").value, agree: true });
    e.target.reset();
    setTalk(res);
    talkTimer = setTimeout(checkTalk, wait());
  } catch (err) {
    error.textContent = err.status ? err.message : "연결이 끊겨 신청하지 못했습니다. 다시 눌러 주세요.";
  }
  button.disabled = false;
});
document.addEventListener("visibilitychange", checkTalk);
checkTalk();

/* ---------- 공유 ---------- */
const picture = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });

// 인스타 스토리 크기(1080x1920). 위아래는 인스타 버튼에 가려지므로 비워 둡니다.
async function makeStory(s) {
  const W = 1080, H = 1920, mid = W / 2, serif = "Hahmlet, serif", sans = '"Pretendard Variable", sans-serif';
  const now = opening(s), percent = Math.floor((s.count / s.quorum) * 1000) / 10 + "%";
  const words = "경희대학교 학생총회 명 참석 개회까지 조건을 모두 단과대학 곳 남았습니다 채웠습니다 기준 충족 이상 0123456789,.%:" + STATUS[s.stage] + s.place + formatTime(s.at);
  const [large] = await Promise.all([picture("khu-seal-large.webp"),
    document.fonts.load(`800 90px ${serif}`, words), document.fonts.load(`700 40px ${sans}`, words)]);
  const board = document.createElement("canvas"); board.width = W; board.height = H;
  const c = board.getContext("2d");
  const back = c.createRadialGradient(mid, 960, 80, mid, 960, 1150);
  back.addColorStop(0, "#861523"); back.addColorStop(0.6, "#5e0712"); back.addColorStop(1, "#38030a");
  c.fillStyle = back; c.fillRect(0, 0, W, H);
  c.globalAlpha = 0.1; const bw = 1500, bh = (bw * 827) / 1242; c.drawImage(large, mid - bw / 2, 960 - bh / 2, bw, bh); c.globalAlpha = 1;

  c.textAlign = "center"; c.textBaseline = "alphabetic";
  const write = (text, y, font, color = "#fff", spacing = "0px", max = 920, x = mid) => {
    c.font = font; c.fillStyle = color; if ("letterSpacing" in c) c.letterSpacing = spacing;
    c.fillText(text, x, y, max);
  };
  c.font = `700 36px ${sans}`;
  const pill = c.measureText(STATUS[s.stage]).width + 72;
  c.strokeStyle = "rgba(255,223,227,.55)"; c.lineWidth = 2; c.beginPath(); c.roundRect(mid - pill / 2, 268, pill, 70, 35); c.stroke();
  write(STATUS[s.stage], 316, `700 36px ${sans}`);
  c.drawImage(large, mid - 440, 366, 150, 100);
  write("경희대학교 학생총회", 444, `800 78px ${serif}`, "#fff", "-3px", 700, mid + 84);

  const wide = 720, top = 505, fan = arrange(wide, 1, s.quorum), { box, stage } = HALL;
  const at = (x, y) => [mid - wide / 2 + (x - box.x) * fan.k, top + (y - box.y) * fan.k];
  c.save(); c.translate(mid - wide / 2, top); paintLights(c, fan, s.count, 0.22); c.restore();
  const [sx, sy] = at(stage.x, stage.y);
  write(num(s.count), sy + 20, `800 112px ${serif}`, "#fff", "-6px", 380, sx);
  write(`명 참석  ${percent}`, sy + 68, `700 36px ${sans}`, "#ffd479", "0px", 380, sx);
  const under = top + fan.height + 74, parts = remainParts(now);
  c.font = `800 54px ${sans}`; if ("letterSpacing" in c) c.letterSpacing = "-1px";
  let x = mid - parts.reduce((sum, [t]) => sum + c.measureText(t).width, 0) / 2;
  c.textAlign = "left"; for (const [t, strong] of parts) { c.fillStyle = strong ? "#ffd479" : "#fff"; c.fillText(t, x, under); x += c.measureText(t).width; } c.textAlign = "center";
  write(`기준을 채운 단과대학 ${now.reached}곳 (${s.minColleges}곳 이상 필요)`, under + 62, `600 36px ${sans}`);
  write(formatTime(s.at), under + 128, `600 36px ${sans}`);
  write(s.place, under + 178, `600 36px ${sans}`);
  if (s.updatedAt) write(`${s.updatedAt.slice(5, 10).replace("-", ".")} ${s.updatedAt.slice(11)} 기준`, under + 226, `500 30px ${sans}`, "#f3c3ca");
  return new Promise((ok, fail) => board.toBlob((b) => (b ? ok(b) : fail(new Error("이미지를 만들지 못했습니다."))), "image/png"));
}

let storyFile = null, storyUrl = "";
$("shareStory").onclick = async () => {
  const button = $("shareStory");
  if (!last || button.disabled) return;
  button.disabled = true; $("shareNote").textContent = "이미지를 만드는 중입니다.";
  try {
    const blob = await makeStory(last);
    storyFile = new File([blob], "khu-assembly.png", { type: "image/png" });
    URL.revokeObjectURL(storyUrl); storyUrl = URL.createObjectURL(blob);
    $("storyImage").src = $("storySave").href = storyUrl;
    const can = !!navigator.canShare && navigator.canShare({ files: [storyFile] });
    $("storyShare").hidden = !can;
    $("storyHelp").textContent = can ? "버튼을 누르고 Instagram을 고른 뒤 스토리를 선택하세요."
      : "이미지를 저장한 뒤 인스타그램 스토리에서 불러오세요. 저장되지 않으면 이미지를 길게 누르세요.";
    $("shareNote").textContent = "";
    $("story").showModal();
  } catch { $("shareNote").textContent = "이미지를 만들지 못했습니다. 다시 눌러 주세요."; }
  button.disabled = false;
};
$("storyShare").onclick = async () => {
  try { await navigator.share({ files: [storyFile] }); $("story").close(); }
  catch (e) { if (e.name !== "AbortError") $("storyHelp").textContent = "공유 창을 열지 못했습니다. 이미지를 저장해서 올려 주세요."; }
};
$("storyClose").onclick = () => $("story").close();
$("shareLink").onclick = async () => {
  const url = location.origin + "/", note = $("shareNote");
  note.textContent = "";
  if (navigator.share) {
    try { return await navigator.share({ title: document.title, text: "경희대학교 학생총회 참석 인원을 실시간으로 확인하세요.", url }); }
    catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(url); note.textContent = "주소를 복사했습니다. 원하는 곳에 붙여 넣으세요."; }
  catch { note.textContent = "이 주소를 복사해 공유하세요: " + url; }
};

/* ---------- 5초마다 새로 받기 ---------- */
let timer = 0;
async function poll() {
  clearTimeout(timer);
  try {
    const res = await fetch("/api", { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw 0;
    last = await res.json();
    render(last);
  } catch {
    $("status").textContent = "다시 연결하는 중";
    $("liveDot").classList.add("off");
  }
  clearTimeout(timer);
  if (!document.hidden) timer = setTimeout(poll, wait() * (0.9 + Math.random() * 0.2));
}
document.addEventListener("visibilitychange", () => (document.hidden ? clearTimeout(timer) : poll()));
let lastWidth = 0;
new ResizeObserver(() => {
  if (canvas.clientWidth !== lastWidth) { lastWidth = canvas.clientWidth; layoutLights(); cheerKey = null; if (last) setCheers(last); }
}).observe($("hall"));
poll();
