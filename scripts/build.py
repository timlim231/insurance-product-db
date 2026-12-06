"""解析 data/raw/ 下的揭露檔，與既有 data/products.json 比對，標記新商品 / 停售，輸出給 App 用。

用法：python scripts/build.py
"""
import json, re, datetime, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "docs" / "products.json"      # GitHub Pages 由 docs/ 發佈
STATE = ROOT / "data" / "products.json"    # 完整歷史（含停售）
TODAY = datetime.date.today().isoformat()

companies = json.loads((ROOT / "config" / "companies.json").read_text())["companies"]

CODE = re.compile(r"^[A-Z][A-Z0-9]{1,11}$|^[0-9]{1,3}[A-Z][A-Z0-9]{0,9}$")
PRODUCT_WORD = re.compile(r"保險|附約|附加條款|批註條款|壽險|年金")
NOISE = re.compile(r"^(壽險|健康險|意外險|傷害險|年金險|投資型)[-－]|商品名稱|中文名稱|英文名稱|代表年齡|費用率|頁次|^無$")


VARIANT = re.compile(r"\((含)?(集體投保彙繳保件|高保額保件|集體彙繳件|彙繳件)[^()]*\)")


def clean(s):
    s = re.sub(r"\s+", "", s or "").replace("（", "(").replace("）", ")")
    return VARIANT.sub("", s)


def is_code(s):
    s = clean(s).upper()
    return bool(CODE.match(s)) and not s.isdigit()


def from_tables(pdf):
    rows = []
    for page in pdf.pages:
        for table in page.extract_tables() or []:
            for row in table:
                cells = [clean(x) for x in row if x]
                if not cells:
                    continue
                names = [x for x in cells if PRODUCT_WORD.search(x) and not NOISE.search(x)]
                codes = [x.upper() for x in cells if is_code(x)]
                if names:
                    rows.append((max(names, key=len), codes[0] if codes else ""))
    return rows


LINE = re.compile(r"(.{4,80}?(?:保險|附約|條款|壽險)[^\s]{0,30})\s+([A-Z][A-Z0-9]{1,11})\b")


def from_text(text):
    # 合併被換行切開的商品名稱：把行尾非代碼的中文行接到下一行
    text = re.sub(r"(?<=[一-鿿（(])\n(?=[一-鿿）)])", "", text)
    return [(clean(m.group(1)), m.group(2)) for m in LINE.finditer(text)]


NAME_OK = re.compile(r"^[^：:%％≦≧<>=，。；]{5,70}?(保險|附約|條款|壽險|年金|保單)(\([^()]{1,20}\)|（[^（）]{1,20}）|[甲乙丙丁]型|[A-Z]型|\d{2,3})*$")


def parse(path):
    if path.suffix == ".pdf":
        import pdfplumber
        with pdfplumber.open(path) as pdf:
            rows = from_tables(pdf)
            if len(rows) < 5:
                rows = from_text("\n".join(p.extract_text() or "" for p in pdf.pages))
    else:
        rows = from_text(path.read_text())
    out, seen = [], set()
    for name, code in rows:
        m = re.match(r"^(.+?)\(([A-Z][A-Z0-9/]{2,11})\)$", name)
        if m and not code:
            name, code = m.group(1), m.group(2)
        if len(name) < 4 or NOISE.search(name) or not NAME_OK.match(name):
            continue
        if name in seen:
            prev = next(o for o in out if o["name"] == name)
            if code and (not prev["code"] or (prev["code"][0].isdigit() and not code[0].isdigit())):
                prev["code"] = code
            continue
        seen.add(name)
        out.append({"name": name, "code": code})
    return out


TAGS = [
    ("重大傷病", r"重大傷病"), ("重大疾病", r"重大疾病|重疾"), ("特定傷病", r"特定傷病"),
    ("癌症", r"癌|防癌"), ("實支實付", r"實支|醫療費用"), ("住院", r"住院|日額"),
    ("手術", r"手術"), ("醫療", r"醫療"), ("長照", r"長期照顧|長照|照護|看護"),
    ("失能", r"失能|殘廢"), ("傷害", r"傷害|意外"), ("壽險", r"壽險"),
    ("年金", r"年金"), ("利變", r"利率變動"), ("外幣", r"外幣|美元|澳幣|人民幣"),
    ("投資型", r"變額|萬能|投資"), ("微型", r"微型"), ("小額終老", r"小額"),
    ("終身", r"終身"), ("定期", r"定期(?!給付)"), ("一年期", r"一年"), ("養老", r"養老|還本"),
    ("豁免", r"豁免"), ("附約", r"附約|附加條款"), ("批註", r"批註"),
]


def tags(name):
    return [t for t, rx in TAGS if re.search(rx, name)]


def main():
    state = json.loads(STATE.read_text()) if STATE.exists() else {"products": {}, "companies": {}}
    prods, comp_state = state["products"], state["companies"]
    for c in companies:
        files = sorted(RAW.glob(f"{c['id']}-*"))
        if not files:
            continue
        items, keys = [], set()
        for f in files:
            for it in parse(f):
                k = it["name"]
                if k not in keys:
                    keys.add(k); items.append(it)
        if len(items) < 5:            # 解析失敗時不要把整家誤判成停售
            print(f"{c['id']}: 只解析出 {len(items)} 筆，跳過")
            continue
        first_run = c["id"] not in comp_state
        current = set()
        for it in items:
            pid = f"{c['id']}|{it['name']}"
            current.add(pid)
            p = prods.get(pid)
            if p is None:
                prods[pid] = {
                    "id": pid, "company": c["id"], "name": it["name"], "code": it["code"],
                    "tags": tags(it["name"]), "firstSeen": TODAY, "isBaseline": first_run,
                    "stoppedAt": None,
                }
            else:
                p.update(name=it["name"], tags=tags(it["name"]))
                if p["stoppedAt"]:
                    p["stoppedAt"] = None          # 重新上架
        for pid, p in prods.items():
            if p["company"] == c["id"] and pid not in current and not p["stoppedAt"]:
                p["stoppedAt"] = TODAY
        comp_state[c["id"]] = {"updated": TODAY, "count": len(current)}
        print(f"{c['id']}: {len(current)} 筆現售")

    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1) + "\n")

    # 併入官網商品頁資料（一句話介紹、投保年齡、保障項目、DM／條款連結）
    DETAIL = ("summary", "age", "payMethod", "payPeriod", "currency", "kind", "cover", "url", "dm", "terms", "notice")
    for f in (ROOT / "data" / "docs").glob("*.json"):
        co = f.stem
        docs = json.loads(f.read_text())["products"]
        by_code = {d["code"].upper(): d for d in docs if d.get("code")}
        by_name = {clean(d["name"]): d for d in docs}
        for p in prods.values():
            if p["company"] != co:
                continue
            d = by_code.get((p.get("code") or "").upper()) or by_name.get(clean(p["name"]))
            if d:
                p["detail"] = {k: d[k] for k in DETAIL if d.get(k)}

    on_sale = [p for p in prods.values() if not p["stoppedAt"]]
    recently_stopped = [p for p in prods.values() if p["stoppedAt"] and
                        (datetime.date.today() - datetime.date.fromisoformat(p["stoppedAt"])).days <= 90]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "updated": TODAY,
        "companies": [{"id": c["id"], "short": c["short"], "name": c["name"],
                       **comp_state.get(c["id"], {})} for c in companies],
        "products": sorted(on_sale + recently_stopped,
                           key=lambda p: (p["isBaseline"], -int(p["firstSeen"].replace("-", "")), p["company"], p["code"])),
    }, ensure_ascii=False) + "\n")
    print(f"總計現售 {len(on_sale)} 筆，{len(comp_state)} 家")


if __name__ == "__main__":
    main()
