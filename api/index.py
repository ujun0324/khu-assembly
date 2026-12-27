"""경희대 학생총회 API. 표준 라이브러리만 사용합니다.

GET  /api                 현재 상태 + 최근 응원
POST /api {action: ...}   cheer(누구나) / 그 외(관계자 비밀번호 필요)

저장소: KV_REST_API_URL 이 있으면 Upstash Redis, 없으면 data/store.json 파일.
"""
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import threading
import time
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
KST = timezone(timedelta(hours=9))
STATE, CHEERS = "khu:state", "khu:cheers"
SOS, SOS_STATUS, CHAT, CHAT_EDITS = "khu:sos", "khu:sos-status", "khu:chat", "khu:chat-edits"  # 관계자 전용. 학생용 응답에는 절대 넣지 않습니다.
STAGES = ("준비", "소집", "개회", "찬반 토론", "표결", "종료")
RESULTS = ("표결 전", "가결", "부결")
TALK, TALK_STATUS, MAX_TALKS = "khu:talk", "khu:talk-status", 300  # 발언 신청. 개인정보라 관계자에게만 보냅니다.
TALK_NAMES = ("자유발언", "찬반토론 발언")  # 관계자가 고르는 발언 신청의 이름
MAX_CHEER, KEEP_CHEERS, KEEP_SOS, KEEP_CHAT = 60, 1000, 1000, 200
ZONES = tuple("ABCDEFG")  # 선승관 좌석 구역(A, E: 1층 양옆 관람석, B~D: 1층 바닥, F, G: 2층). 학생이 응급 신고할 때 고릅니다.
# 단과대학과 소속 회원의 10%에 해당하는 인원. 인원은 관계자 화면의 개회 조건에서 바꿀 수 있습니다.
COLLEGES = (("공과대학", 349), ("국제대학", 70), ("생명과학대학", 105), ("소프트웨어융합대학", 120), ("예술·디자인대학", 202),
            ("외국어대학", 147), ("응용과학대학", 79), ("전자정보대학", 142), ("체육대학", 176))
GROUPS = len(COLLEGES) + 1  # 마지막 칸은 9개 단과대학에 속하지 않는 참석자입니다. 전체 인원에만 더합니다.
VOTES, CHOICES = "khu:votes", (("yes", "찬성"), ("no", "반대"), ("abstain", "기권"))  # 관계자마다 센 표. 관계자에게만 보냅니다.
SESSION_SECONDS, MAX_FAILS = 12 * 3600, 20

# 처음 켰을 때의 값. 이후에는 관계자 화면에서 바꾼 값이 우선합니다.
DEFAULTS = {
    **{"in:%d" % i: "0" for i in range(GROUPS)},
    **{"need:%d" % i: str(n) for i, (_, n) in enumerate(COLLEGES)},
    "adjust": "0",  # 전체 인원을 직접 고쳤을 때 단과대학별 합계와의 차이
    "quorum": "1415",
    "minColleges": "5",
    "stage": "준비",
    "place": "경희대학교 선승관",
    "mapUrl": "",
    "at": "2026-12-28 18:00",
    "youtube": "https://youtube.com/@khu_vou",
    "updatedAt": "2026-12-22 21:36",
    "cheersOpen": "1",
    "talkOpen": "1",
    "talkName": "자유발언",
    "agendas": "[]",
}
# Vercel 무료 요금제는 한 달 요청이 100만 건을 넘으면 멈출 수 있어, 배포했을 때는 학생 화면이 20초마다 확인합니다.
ON_VERCEL = any(os.environ.get(k) for k in ("VERCEL", "VERCEL_ENV", "VERCEL_REGION"))
POLL_SECONDS = min(120, max(3, int(os.environ.get("POLL_SECONDS") or (20 if ON_VERCEL else 5))))

BLOCKED = re.compile(
    r"시\s*발|씨\s*발|ㅅ\s*ㅂ|ㅆ\s*ㅂ|병\s*신|ㅂ\s*ㅅ|개\s*새\s*끼|좆|존\s*나|지\s*랄|느\s*금|니\s*애\s*미|보\s*지\b|자\s*지\b|fuck",
    re.I)
CONTACT = re.compile(r"https?:|www\.|\.(?:com|net|kr|io|me)\b|01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}|\S+@\S+\.\S+", re.I)


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status, self.message = status, message


class RedisStore:
    def __init__(self, url, token):
        self.url, self.token = url.rstrip("/") + "/pipeline", token

    def run(self, *cmds):
        req = urllib.request.Request(
            self.url, json.dumps([[str(a) for a in c] for c in cmds]).encode(),
            {"Authorization": "Bearer " + self.token, "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=5) as res:
            out = json.load(res)
        for item in out:
            if "error" in item:
                raise RuntimeError(item["error"])
        return [item.get("result") for item in out]


class FileStore:
    """Redis 명령 중 여기서 쓰는 것만 흉내 냅니다."""

    def __init__(self, path):
        self.path, self.lock, self.expiry = path, threading.Lock(), {}
        self.db = {}
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                self.db = json.load(f)

    def run(self, *cmds):
        with self.lock:
            out = [getattr(self, "_" + c[0].lower())(*c[1:]) for c in cmds]
            if any(c[0] in ("HSET", "HSETNX", "HINCRBY", "LPUSH", "LTRIM", "LREM", "DEL", "HDEL") for c in cmds):
                os.makedirs(os.path.dirname(self.path), exist_ok=True)
                tmp = self.path + ".tmp"
                saved = {k: v for k, v in self.db.items() if k not in self.expiry}
                with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
                    json.dump(saved, f, ensure_ascii=False)
                os.replace(tmp, self.path)
            return out

    def _hgetall(self, key):
        return [x for pair in self.db.get(key, {}).items() for x in pair]

    def _hset(self, key, *pairs):
        self.db.setdefault(key, {}).update(
            {pairs[i]: str(pairs[i + 1]) for i in range(0, len(pairs), 2)})

    def _hsetnx(self, key, field, value):
        self.db.setdefault(key, {}).setdefault(field, str(value))

    def _hincrby(self, key, field, n):
        h = self.db.setdefault(key, {})
        h[field] = str(int(h.get(field, 0)) + int(n))
        return int(h[field])

    def _lpush(self, key, value):
        self.db.setdefault(key, []).insert(0, value)

    def _ltrim(self, key, start, stop):
        self.db[key] = self.db.get(key, [])[start:stop + 1]

    def _lrange(self, key, start, stop):
        return self.db.get(key, [])[start:stop + 1]

    def _del(self, *keys):
        for key in keys:
            self.db.pop(key, None)
            self.expiry.pop(key, None)

    def _hdel(self, key, field):
        self.db.get(key, {}).pop(field, None)

    def _llen(self, key):
        return len(self.db.get(key, []))

    def _lrem(self, key, count, value):
        items = self.db.get(key, [])
        if value not in items:
            return 0
        items.remove(value)
        return 1

    def _sweep(self):
        now = time.time()
        for k in [k for k, t in self.expiry.items() if t < now]:
            self.expiry.pop(k)
            self.db.pop(k, None)

    def _get(self, key):
        self._sweep()
        return self.db.get(key)

    def _set(self, key, value, *options):
        self._sweep()
        if "NX" in options and key in self.db:
            return None
        self.db[key] = str(value)
        self.expiry[key] = time.time() + int(options[options.index("EX") + 1])
        return "OK"

    def _incr(self, key):
        self._sweep()
        self.db[key] = int(self.db.get(key, 0)) + 1
        self.expiry.setdefault(key, time.time() + 600)
        return self.db[key]

    def _expire(self, key, seconds):
        self.expiry[key] = time.time() + int(seconds)


class NoStore:
    """배포했지만 Redis를 아직 연결하지 않은 상태: 기본값만 보여 줍니다."""

    def run(self, *cmds):
        if all(c[0] in ("HGETALL", "LRANGE", "LLEN") for c in cmds):
            return [0 if c[0] == "LLEN" else [] for c in cmds]
        raise ApiError(503, "저장소가 연결되지 않았습니다. README의 3단계를 확인하세요.")


def make_store():
    url = os.environ.get("KV_REST_API_URL") or os.environ.get("UPSTASH_REDIS_REST_URL")
    token = os.environ.get("KV_REST_API_TOKEN") or os.environ.get("UPSTASH_REDIS_REST_TOKEN")
    if url and token:
        return RedisStore(url, token)
    return NoStore() if ON_VERCEL else FileStore(os.path.join(DATA, "store.json"))


def admin_key():
    key = os.environ.get("ADMIN_KEY")
    if key or ON_VERCEL:
        return key
    path = os.path.join(DATA, "admin-key.txt")
    if not os.path.exists(path):
        os.makedirs(DATA, exist_ok=True)
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT, 0o600), "w") as f:
            f.write(secrets.token_urlsafe(9))
    with open(path) as f:
        return f.read().strip()


store = make_store()

# 관계자 여러 명이 계속 확인해도 저장소를 매번 읽지 않도록 2초 동안 같은 결과를 나눠 씁니다.
_recent, _changes = {}, [0]


def recent(name, read, fresh=False):
    hit = _recent.get(name)
    if hit and not fresh and time.monotonic() - hit[0] < 2:
        return hit[1]
    before, value = _changes[0], read()
    if before == _changes[0]:
        _recent[name] = (time.monotonic(), value)
    return value


def changed():
    _changes[0] += 1
    _recent.clear()


def find_recent(name, read, wanted):
    # 방금 등록한 것은 잠깐 보관한 결과에 없을 수 있으므로, 없으면 새로 읽습니다.
    for fresh in (False, True):
        items = recent(name, read, fresh)
        for item in items:
            if item["id"] == wanted:
                return item, items
    return None, items


def now_kst():
    return datetime.now(KST).strftime("%Y-%m-%d %H:%M")


def read_state(limit=40):
    flat, raw, total = store.run(
        ("HGETALL", STATE), ("LRANGE", CHEERS, 0, limit - 1), ("LLEN", CHEERS))
    flat = flat or []
    s = {**DEFAULTS, **dict(zip(flat[::2], flat[1::2]))}
    agendas = json.loads(s["agendas"])
    for i, a in enumerate(agendas):
        a.setdefault("id", "old%d" % i)
    # 표 수는 관계자가 가결이나 부결을 고른 안건만 보냅니다. 그 뒤에 고친 표는 바로 반영됩니다.
    votes = read_votes() if any(a["result"] != RESULTS[0] for a in agendas) else {}
    for a in agendas:
        ballots = votes.get(a["id"], {}).values() if a["result"] != RESULTS[0] else ()
        a.update({f: sum(b[f] for b in ballots) if ballots else None for f, _ in CHOICES})
    counts = [max(0, int(s["in:%d" % i])) for i in range(GROUPS)]
    return {
        "count": max(0, sum(counts) + int(s["adjust"])), "counts": counts, "adjust": int(s["adjust"]), "updatedAt": s["updatedAt"],
        "colleges": [{"name": name, "need": int(s["need:%d" % i])} for i, (name, _) in enumerate(COLLEGES)],
        "quorum": int(s["quorum"]), "minColleges": int(s["minColleges"]), "stage": s["stage"],
        "place": s["place"], "mapUrl": s["mapUrl"], "at": s["at"], "youtube": s["youtube"],
        "cheersOpen": s["cheersOpen"] == "1", "talkOpen": s["talkOpen"] == "1", "talkName": s["talkName"],
        "agendas": agendas, "poll": POLL_SECONDS,
        "cheers": [json.loads(c) for c in raw or []], "cheersTotal": total or 0,
    }


def whole(value, low, high, label):
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ApiError(400, "%s: %s~%s 사이의 숫자를 입력하세요." % (label, format(low, ","), format(high, ",")))
    return value


def text(value, limit, label, required=True):
    value = value if isinstance(value, str) else ""
    # 깨진 글자, 제어 문자, 글자 방향을 뒤집는 문자는 화면이나 저장을 망가뜨릴 수 있어 지웁니다. (U+200D는 이모지에 필요)
    value = "".join(c for c in unicodedata.normalize("NFC", re.sub(r"\s+", " ", value))
                    if c == "\u200d" or unicodedata.category(c) not in ("Cc", "Cf", "Cs")).strip()
    if required and not value:
        raise ApiError(400, "%s 내용을 입력하세요." % label)
    if len(value) > limit:
        raise ApiError(400, "%s: %d자까지 쓸 수 있습니다." % (label, limit))
    return value


def limit(kind, who, most, message, seconds=60):
    # 먼저 세고 나서 검사해야 동시에 많이 보내도 빠져나가지 못합니다.
    slot = "khu:rl:%s:%s:%d" % (kind, who, time.time() // seconds)
    if int(store.run(("SET", slot, 0, "EX", seconds * 2, "NX"), ("INCR", slot))[1]) > most:
        raise ApiError(429, message)


def post_cheer(body, who):
    msg = text(body.get("text"), MAX_CHEER, "응원")
    if not re.search(r"\w", msg) and len(msg) < 2:
        raise ApiError(400, "응원 내용을 조금 더 써 주세요.")
    if BLOCKED.search(msg):
        raise ApiError(400, "욕설은 올릴 수 없습니다. 표현을 바꿔 주세요.")
    if CONTACT.search(msg):
        raise ApiError(400, "링크와 연락처는 올릴 수 없습니다.")
    if not read_state(1)["cheersOpen"]:
        raise ApiError(403, "지금은 응원 등록을 잠시 멈췄습니다.")
    # 교내 와이파이는 여러 명이 IP 하나를 함께 쓰므로 넉넉하게 제한합니다.
    limit("cheer", who, 60, "응원이 한꺼번에 몰렸습니다. 1분 뒤에 다시 남겨 주세요.")
    cheer = {"id": secrets.token_hex(6), "text": msg, "at": now_kst()}
    store.run(("LPUSH", CHEERS, json.dumps(cheer, ensure_ascii=False)),
              ("LTRIM", CHEERS, 0, KEEP_CHEERS - 1))
    return cheer


def post_sos(body, who):
    # 구역은 골라도 되고 안 골라도 됩니다. 이상한 값이 와도 신고는 막지 않습니다.
    report = {"id": secrets.token_hex(12), "at": now_kst(),
              "zone": body.get("zone") if body.get("zone") in ZONES else "",
              "place": text(body.get("place"), 100, "위치"),
              "what": text(body.get("what"), 40, "상황", required=False),
              "detail": text(body.get("detail"), 200, "더 알릴 내용", required=False)}
    limit("sos", who, 20, "신고가 한꺼번에 몰려 보내지 못했습니다.")
    store.run(("LPUSH", SOS, json.dumps(report, ensure_ascii=False)),
              ("LTRIM", SOS, 0, KEEP_SOS - 1))
    return {"id": report["id"], "at": report["at"]}


def check_id(body, message):
    # 형식이 틀린 id는 저장소를 읽기 전에 돌려보냅니다.
    if not isinstance(body.get("id"), str) or not re.fullmatch(r"[0-9a-f]{24}", body["id"]):
        raise ApiError(404, message)


def read_sos():
    raw, flat = store.run(("LRANGE", SOS, 0, KEEP_SOS - 1), ("HGETALL", SOS_STATUS))
    flat = flat or []
    status = dict(zip(flat[::2], flat[1::2]))
    out = []
    for item in raw or []:
        r = json.loads(item)
        r["status"], r["statusAt"], r["statusBy"] = (status.get(r["id"], "new") + "||").split("|")[:3]
        out.append(r)
    return out


def sos_status(body):
    check_id(body, "신고를 찾을 수 없습니다.")
    # 신고자는 추측할 수 없는 id로 자기 신고의 확인 여부만 볼 수 있습니다.
    r, _ = find_recent("sos", read_sos, body["id"])
    if r:
        return {"status": r["status"], "statusAt": r["statusAt"]}
    raise ApiError(404, "신고를 찾을 수 없습니다.")


def read_talks():
    raw, flat = store.run(("LRANGE", TALK, 0, MAX_TALKS - 1), ("HGETALL", TALK_STATUS))
    flat = flat or []
    status = dict(zip(flat[::2], flat[1::2]))
    out = []
    for item in raw or []:
        t = json.loads(item)
        t["status"], t["statusAt"], t["statusBy"] = (status.get(t["id"], "wait") + "||").split("|")[:3]
        out.append(t)
    return sorted(out, key=lambda t: t["no"])


def post_talk(body, who):
    name = text(body.get("name"), 20, "이름")
    dept = text(body.get("dept"), 40, "학과")
    number = str(body.get("number", "")).strip()
    if not re.fullmatch(r"[0-9]{2}", number):
        raise ApiError(400, "학번은 23처럼 숫자 2자리로 입력하세요.")
    if body.get("agree") is not True:
        raise ApiError(400, "개인정보 이용에 동의해야 신청할 수 있습니다.")
    now = read_state(1)
    if not now["talkOpen"]:
        raise ApiError(403, "지금은 %s 신청을 받지 않습니다." % now["talkName"])
    limit("talk", who, 30, "신청이 한꺼번에 몰렸습니다. 1분 뒤에 다시 신청해 주세요.")
    talks = read_talks()
    if len(talks) >= MAX_TALKS:
        raise ApiError(403, "%s 신청이 마감되었습니다." % now["talkName"])
    if any((t["name"], t["dept"], t["number"], t["status"]) == (name, dept, number, "wait") for t in talks):
        raise ApiError(409, "이미 신청하셨습니다. 순서를 기다려 주세요.")
    talk = {"id": secrets.token_hex(12), "no": store.run(("HINCRBY", STATE, "talkNo", 1))[0],
            "at": now_kst(), "name": name, "dept": dept, "number": number, "kind": now["talkName"]}
    store.run(("LPUSH", TALK, json.dumps(talk, ensure_ascii=False)))
    changed()
    return talk_status(talk)


def talk_status(body):
    check_id(body, "신청을 찾을 수 없습니다.")
    t, talks = find_recent("talks", read_talks, body["id"])
    if t:
        ahead = sum(1 for o in talks if o["status"] == "wait" and o["no"] < t["no"])
        return {"id": t["id"], "no": t["no"], "status": t["status"], "ahead": ahead}
    raise ApiError(404, "신청을 찾을 수 없습니다.")


def session_key(body):
    key = admin_key()
    if not key:
        raise ApiError(503, "ADMIN_KEY 환경 변수가 없습니다. 배포 설정에서 추가하세요.")
    # 저장소에는 출입증의 지문만 둡니다. 비밀번호를 바꾸면 지문도 달라져 모두 로그아웃됩니다.
    token = str(body.get("token") or "").encode("utf-8", "replace")
    return "khu:session:" + hmac.new(key.encode(), token, hashlib.sha256).hexdigest()


def check_session(session):
    # 로그인한 관계자는 누가 비밀번호를 계속 틀려도 막히지 않습니다. 이름은 로그인할 때 정한 것만 씁니다.
    staff = store.run(("GET", session))[0]
    if not staff:
        raise ApiError(401, "다시 로그인하세요.")
    return staff


def login(body, who):
    token = secrets.token_urlsafe(32)
    session = session_key({"token": token})
    name = text(body.get("name"), 20, "이름")
    slot = "khu:fail:" + who
    tries = int(store.run(("SET", slot, 0, "EX", 600, "NX"), ("INCR", slot))[1])
    if tries > MAX_FAILS:
        raise ApiError(429, "비밀번호를 여러 번 틀렸습니다. 10분 뒤에 다시 시도하세요.")
    if not hmac.compare_digest(str(body.get("key", "")).encode("utf-8", "replace"), admin_key().encode()):
        raise ApiError(401, "비밀번호가 맞지 않습니다.")
    store.run(("DEL", slot), ("SET", session, name, "EX", SESSION_SECONDS))
    return {**admin("get", {}, name), "token": token}


def read_chat():
    raw, flat = store.run(("LRANGE", CHAT, 0, KEEP_CHAT - 1), ("HGETALL", CHAT_EDITS))
    flat = flat or []
    edits = dict(zip(flat[::2], flat[1::2]))
    out = []
    for item in reversed(raw or []):
        m = json.loads(item)
        if m["id"] in edits:
            m.update(text=edits[m["id"]], edited=True)
        out.append(m)
    return out


def own_message(body, staff):
    # 화면에서 버튼을 숨기는 것과 별개로, 남의 메시지는 서버에서도 막습니다.
    for raw in store.run(("LRANGE", CHAT, 0, KEEP_CHAT - 1))[0] or []:
        m = json.loads(raw)
        if m["id"] == body.get("id"):
            if m["name"] != staff:
                raise ApiError(403, "내가 쓴 메시지만 고치거나 지울 수 있습니다.")
            return m["id"], raw
    raise ApiError(404, "이미 지워진 메시지입니다.")


def read_votes():
    flat = store.run(("HGETALL", VOTES))[0] or []
    votes = {}
    for key, value in zip(flat[::2], flat[1::2]):
        agenda, _, name = key.partition("|")
        votes.setdefault(agenda, {})[name] = json.loads(value)
    return votes


def find_agenda(body):
    agendas = read_state(1)["agendas"]
    for a in agendas:
        if a["id"] == body.get("id"):
            return a, agendas
    raise ApiError(404, "지워진 안건입니다. 안건을 다시 고르세요.")


def everything():
    return {**read_state(200), "talkNames": list(TALK_NAMES), "votes": read_votes(), "sos": read_sos(), "talks": read_talks(), "chat": read_chat()}


def clear_votes(agenda):
    names = read_votes().get(agenda, {})
    if names:
        store.run(*[("HDEL", VOTES, "%s|%s" % (agenda, name)) for name in names])


def admin(action, body, staff):
    if action == "get":
        return {**recent("all", everything), "me": staff}
    save = {}
    if action == "add":
        # adds: {"단과대학 번호": 더할 인원}. 여러 단과대학을 한 번에 보낼 수 있습니다.
        adds = body.get("adds")
        if not isinstance(adds, dict) or not adds or not set(adds) <= {str(i) for i in range(GROUPS)}:
            raise ApiError(400, "단과대학을 고르세요.")
        adds = {i: whole(n, -1000, 1000, "인원") for i, n in adds.items()}
        # 연결이 끊겨 같은 적용을 다시 보내도 두 번 더해지지 않습니다.
        op = body.get("op")
        if op is not None and not (isinstance(op, str) and re.fullmatch(r"[0-9a-f]{32}", op)):
            raise ApiError(400, "요청 형식이 올바르지 않습니다.")
        if op is None or store.run(("SET", "khu:add:" + op, 1, "EX", 6 * 3600, "NX"))[0]:
            totals = store.run(*[("HINCRBY", STATE, "in:" + i, n) for i, n in adds.items()])
            below = [("HINCRBY", STATE, "in:" + i, -t) for i, t in zip(adds, totals) if t < 0]
            if below:
                store.run(*below)
            save = {"updatedAt": now_kst()}
    elif action == "set":
        # 전체 인원만 고칩니다. 단과대학별 인원은 그대로 두고, 0명으로 고칠 때만 모두 0명으로 돌립니다.
        n = whole(body.get("n"), 0, 50000, "전체 참석 인원")
        save = {"adjust": n - sum(read_state(1)["counts"]) if n else 0, "updatedAt": now_kst()}
        if not n:
            save.update({"in:%d" % i: 0 for i in range(GROUPS)})
    elif action == "rule":
        needs = body.get("needs")
        if not isinstance(needs, list) or len(needs) != len(COLLEGES):
            raise ApiError(400, "단과대학별 기준 인원을 모두 입력하세요.")
        save = {"quorum": whole(body.get("quorum"), 1, 20000, "전체 정족수"),
                "minColleges": whole(body.get("minColleges"), 0, len(COLLEGES), "필요한 단과대학 수"),
                **{"need:%d" % i: whole(n, 1, 20000, COLLEGES[i][0]) for i, n in enumerate(needs)}}
    elif action == "stage":
        if body.get("stage") not in STAGES:
            raise ApiError(400, "없는 단계입니다.")
        save = {"stage": body["stage"]}
    elif action == "info":
        at = body.get("at")
        try:
            datetime.strptime(at, "%Y-%m-%d %H:%M")
        except (TypeError, ValueError):
            raise ApiError(400, "총회 시각을 입력하세요.")
        youtube = text(body.get("youtube"), 300, "유튜브 주소", required=False)
        if youtube and not re.match(r"https://(www\.|m\.)?(youtube\.com|youtu\.be)/", youtube):
            raise ApiError(400, "유튜브 주소는 https://www.youtube.com/ 또는 https://youtu.be/ 로 시작해야 합니다.")
        map_url = text(body.get("mapUrl"), 1000, "네이버 지도 주소", required=False)
        if map_url and not re.match(r"https://((m\.)?map\.naver\.com|naver\.me)/", map_url):
            raise ApiError(400, "지도 주소는 https://map.naver.com/ 또는 https://naver.me/ 로 시작해야 합니다.")
        save = {"place": text(body.get("place"), 80, "장소"), "mapUrl": map_url, "at": at, "youtube": youtube}
    elif action == "agendas":
        items = body.get("agendas")
        if not isinstance(items, list) or len(items) > 10 or not all(isinstance(a, dict) for a in items):
            raise ApiError(400, "안건은 10건까지 등록할 수 있습니다.")
        # 여기서는 안건 이름만 바꿉니다. 이미 정한 표결 결과는 그대로 둡니다.
        old = {a["id"]: a for a in read_state(1)["agendas"]}
        clean = []
        for a in items:
            known = old.pop(a["id"], None) if isinstance(a.get("id"), str) else None
            row = known or {"id": secrets.token_hex(6), "result": RESULTS[0], "yes": None, "no": None, "abstain": None}
            clean.append({**row, "title": text(a.get("title"), 200, "안건")})
        save = {"agendas": json.dumps(clean, ensure_ascii=False)}
        for gone in old:
            clear_votes(gone)
    elif action == "vote":
        # 관계자 이름마다 따로 저장해 더하므로 여러 명이 동시에 적용해도 서로 덮어쓰지 않습니다.
        agenda, _ = find_agenda(body)
        ballot = {f: whole(body.get(f), 0, 10000, label) for f, label in CHOICES}
        store.run(("HSET", VOTES, "%s|%s" % (agenda["id"], staff),
                   json.dumps({**ballot, "at": now_kst()})))
    elif action == "voteClear":
        agenda, _ = find_agenda(body)
        clear_votes(agenda["id"])
    elif action == "voteResult":
        if body.get("result") not in RESULTS:
            raise ApiError(400, "안건 결과를 선택하세요.")
        agenda, agendas = find_agenda(body)
        agenda["result"] = body["result"]
        save = {"agendas": json.dumps(agendas, ensure_ascii=False)}
    elif action == "cheersOpen":
        save = {"cheersOpen": "1" if body.get("open") else "0"}
    elif action == "deleteCheer":
        for raw in store.run(("LRANGE", CHEERS, 0, KEEP_CHEERS - 1))[0]:
            if json.loads(raw)["id"] == body.get("id"):
                store.run(("LREM", CHEERS, 1, raw))
    elif action == "sosStatus":
        if body.get("status") not in ("seen", "done", "new"):
            raise ApiError(400, "없는 상태입니다.")
        if not any(r["id"] == body.get("id") for r in read_sos()):
            raise ApiError(404, "신고를 찾을 수 없습니다.")
        store.run(("HSET", SOS_STATUS, body["id"], "|".join((body["status"], now_kst(), staff.replace("|", " ")))))
    elif action == "sosClear":
        # 처리 완료된 신고만 지웁니다. 새 신고와 대응 중인 신고는 남깁니다.
        done = {r["id"] for r in read_sos() if r["status"] == "done"}
        for raw in store.run(("LRANGE", SOS, 0, KEEP_SOS - 1))[0] or []:
            rid = json.loads(raw)["id"]
            if rid in done:
                store.run(("LREM", SOS, 1, raw), ("HDEL", SOS_STATUS, rid))
    elif action == "talkStatus":
        if body.get("status") not in ("wait", "done"):
            raise ApiError(400, "없는 상태입니다.")
        if not any(t["id"] == body.get("id") for t in read_talks()):
            raise ApiError(404, "신청을 찾을 수 없습니다.")
        store.run(("HSET", TALK_STATUS, body["id"], "|".join((body["status"], now_kst(), staff.replace("|", " ")))))
    elif action == "talkName":
        if body.get("name") not in TALK_NAMES:
            raise ApiError(400, "발언 신청 이름을 고르세요.")
        save = {"talkName": body["name"]}
    elif action == "talkOpen":
        save = {"talkOpen": "1" if body.get("open") else "0"}
    elif action == "talkClear":
        store.run(("DEL", TALK, TALK_STATUS))
        save = {"talkNo": 0}
    elif action == "chat":
        message = {"id": secrets.token_hex(6), "at": now_kst(), "name": staff,
                   "text": text(body.get("text"), 300, "메시지")}
        store.run(("LPUSH", CHAT, json.dumps(message, ensure_ascii=False)), ("LTRIM", CHAT, 0, KEEP_CHAT - 1))
    elif action == "chatEdit":
        message = text(body.get("text"), 300, "메시지")
        store.run(("HSET", CHAT_EDITS, own_message(body, staff)[0], message))
    elif action == "chatDelete":
        mid, raw = own_message(body, staff)
        store.run(("LREM", CHAT, 1, raw), ("HDEL", CHAT_EDITS, mid))
    else:
        raise ApiError(400, "없는 요청입니다.")
    if save:
        store.run(("HSET", STATE, *[x for pair in save.items() for x in pair]))
    return {**everything(), "me": staff}


class handler(BaseHTTPRequestHandler):
    server_version, sys_version = "khu", ""
    changes = False

    def reply(self, status, data, cache="no-store"):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def who(self):
        ip = self.client_address[0]
        if ON_VERCEL:
            ip = self.headers.get("x-forwarded-for", ip).split(",")[0].strip()
        try:
            # IPv6는 한 사람이 주소를 수없이 바꿀 수 있어 앞부분(/64)이 같으면 한 사람으로 셉니다.
            if ipaddress.ip_address(ip).version == 6:
                ip = str(ipaddress.ip_network(ip + "/64", strict=False))
        except ValueError:
            pass
        return hmac.new((admin_key() or "").encode(), ip.encode(), hashlib.sha256).hexdigest()[:16]

    def guarded(self, work, cache="no-store"):
        try:
            self.reply(200, work(), cache)
        except ApiError as e:
            self.reply(e.status, {"error": e.message})
        except Exception as e:
            print("API error:", repr(e), flush=True)
            self.reply(500, {"error": "서버에 저장하지 못했습니다. 잠시 뒤 다시 시도하세요."})

    def do_GET(self):
        # CDN이 2초 동안 같은 응답을 나눠 주므로 접속자가 몰려도 저장소 부담이 적습니다.
        self.guarded(read_state, "public, max-age=0, s-maxage=2, stale-while-revalidate=5")

    def do_POST(self):
        def work():
            # 다른 사이트가 방문자의 브라우저를 시켜 몰래 보내는 요청을 막습니다.
            if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json" \
                    or self.headers.get("Sec-Fetch-Site", "same-origin") not in ("same-origin", "none"):
                self.close_connection = True
                raise ApiError(403, "허용되지 않는 요청입니다.")
            try:
                size = int(self.headers.get("Content-Length") or 0)
                if not 0 < size <= 20000:
                    raise ValueError
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict):
                    raise ValueError
            except (ValueError, RecursionError):
                raise ApiError(400, "요청 형식이 올바르지 않습니다.")
            action = body.get("action")
            self.changes = action not in ("get", "login", "logout", "sosCheck", "talkCheck")
            if action == "cheer":
                return post_cheer(body, self.who())
            if action == "sos":
                return post_sos(body, self.who())
            if action == "sosCheck":
                return sos_status(body)
            if action == "talk":
                return post_talk(body, self.who())
            if action == "talkCheck":
                return talk_status(body)
            if action == "login":
                return login(body, self.who())
            session = session_key(body)
            staff = check_session(session)
            if action == "logout":
                store.run(("DEL", session))
                return {}
            return admin(action, body, staff)

        def work_and_refresh():
            try:
                return work()
            finally:
                if self.changes:
                    changed()
        self.guarded(work_and_refresh)
