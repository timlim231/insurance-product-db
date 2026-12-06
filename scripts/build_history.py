"""把保發中心匯出的歷史商品（data/history/tii-*.json）整理成 docs/history.json。

每家公司一個檔：{"company": "206", "rows": [[名稱, 商品編號, 銷售日(民國), 停售日(民國)], ...]}
同一張商品的「(第N次部分變更)」等版本合併成一筆。
"""
import json, re, pathlib, sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from build import tags  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent

# 保發中心公司代碼 → App 公司 id（已合併或已退場的公司用自己的 id）
TII = {
    "201": "twfhc", "202": "taiwanlife", "203": "pcalife", "204": "cathay", "205": "kgi",
    "206": "nanshan", "208": "shinkong", "209": "fubon", "211": "mli", "216": "fglife",
    "217": "hontai", "218": "allianz", "220": "post", "221": "firstlife", "222": "tcblife",
    "256": "chubb", "257": "aia", "261": "yuanta", "264": "transglobe", "267": "cardif",
    "270": "chubb", "255": "taishin", "207": "kuohua", "210": "kuopao", "212": "chaoyang",
    "215": "singfor", "252": "ing", "254": "ctbclife", "258": "manulife", "262": "pcalife2",
    "271": "hsbc", "272": "zurich",
}
VERSION = re.compile(r"\(第[一二三四五六七八九十\d]+次部[分份]?變更\)|\(第[一二三四五六七八九十\d]+次修正\)")


def roc(s):
    m = re.match(r"(\d{2,3})/(\d{2})/(\d{2})", s or "")
    return f"{int(m.group(1)) + 1911:04d}-{m.group(2)}-{m.group(3)}" if m else None


def main():
    out = []
    for f in sorted((ROOT / "data" / "history").glob("tii-*.json")):
        d = json.loads(f.read_text())
        co = TII.get(d["company"], "tii" + d["company"])
        groups = {}
        for name, pid, sale, stop in d["rows"]:
            base = VERSION.sub("", name.replace("（", "(").replace("）", ")")).strip()
            g = groups.setdefault(base, {"sale": [], "stop": [], "ids": [], "open": False})
            g["ids"].append(pid)
            if roc(sale): g["sale"].append(roc(sale))
            if roc(stop): g["stop"].append(roc(stop))
            else: g["open"] = True
        for base, g in groups.items():
            out.append({
                "id": f"{co}|{base}", "company": co, "name": base, "code": "",
                "tii": sorted(g["ids"])[-1], "versions": len(g["ids"]),
                "tags": tags(base), "isBaseline": True,
                "firstSeen": min(g["sale"]) if g["sale"] else "1900-01-01",
                "stoppedAt": None if g["open"] else (max(g["stop"]) if g["stop"] else None),
                "src": "tii",
            })
        print(f.name, len(d["rows"]), "筆 →", sum(1 for o in out if o["company"] == co), "張商品")
    # 精簡格式：[公司序號, 名稱, 起售YYYYMM, 停售YYYYMM或"", 版本數]，標籤由 App 端依名稱計算
    cos = sorted({o["company"] for o in out})
    ym = lambda d: d[:7].replace("-", "") if d and d > "1900" else ""
    rows = [[cos.index(o["company"]), o["name"], ym(o["firstSeen"]), ym(o["stoppedAt"]) if o["stoppedAt"] else "", o["versions"]] for o in out]
    (ROOT / "docs" / "history.json").write_text(json.dumps({"c": cos, "p": rows}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print("history.json", len(out))


if __name__ == "__main__":
    main()
