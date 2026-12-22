"""배포용 폴더 khu-assembly 와 학생회-전달용.zip 을 새로 만듭니다: python3 make_deploy.py

사이트에 필요한 파일만 담고, 이름, 이메일, 비밀번호가 섞여 있으면 만들지 않고 멈춥니다.
"""
import getpass
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "khu-assembly")
PUBLIC = os.path.join(ROOT, "public")
FILES = {name: os.path.join(PUBLIC, name) for name in sorted(os.listdir(PUBLIC)) if not name.startswith(".")}
FILES["api/index.py"] = os.path.join(ROOT, "api", "index.py")
FILES["vercel.json"] = os.path.join(ROOT, "vercel.json")


def private_words(messages=True):
    words = {getpass.getuser(), os.path.expanduser("~")}
    # 맥에 등록된 이름, git 이름과 이메일
    for command in (["id", "-F"], ["git", "config", "--global", "user.name"], ["git", "config", "--global", "user.email"]):
        try:
            words.add(subprocess.run(command, capture_output=True, text=True).stdout.strip())
        except OSError:
            pass
    data = os.path.join(ROOT, "data")
    for name in os.listdir(data) if os.path.isdir(data) else []:
        with open(os.path.join(data, name), encoding="utf-8") as f:
            raw = f.read()
        if name == "admin-key.txt":
            words.add(raw.strip())
        elif messages and name.endswith(".json"):
            db = json.loads(raw)
            for key in ("khu:chat", "khu:talk"):
                words.update(json.loads(item)["name"] for item in db.get(key, []))
            for key in ("khu:sos-status", "khu:talk-status"):
                words.update(v.split("|")[2] for v in db.get(key, {}).values())
    return {w for w in words if len(w) >= 2}


words, found = private_words(), []
for name, path in FILES.items():
    with open(path, "rb") as f:
        raw = f.read()
    found += [name for w in words if w.lower().encode() in raw.lower()]
    found += [name for m in re.findall(rb"[\w.+-]+@[\w-]+\.(?:com|net|kr|org)\b", raw)]
README = os.path.join(ROOT, "README.md")  # 비밀번호나 이메일이 섞이지 않았는지 안내서도 검사합니다.
with open(README, encoding="utf-8") as f:
    guide = f.read()
found += ["README.md" for w in private_words(messages=False) if w.lower() in guide.lower()]
found += ["README.md" for m in re.findall(r"[\w.+-]+@[\w-]+\.(?:com|net|kr|org)\b", guide)]
if found:
    sys.exit("개인정보가 들어 있어 만들지 않았습니다: " + ", ".join(sorted(set(found))))

shutil.rmtree(OUT, ignore_errors=True)
for name, path in FILES.items():
    target = os.path.join(OUT, name)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    shutil.copyfile(path, target)
print("khu-assembly 폴더를 만들었습니다. 파일 %d개, 개인정보 없음." % len(FILES))
with zipfile.ZipFile(os.path.join(ROOT, "학생회-전달용.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    z.write(README, "README.md")
    for name in FILES:
        z.write(os.path.join(OUT, name), "khu-assembly/" + name)
print("학생회-전달용.zip 을 만들었습니다.")
