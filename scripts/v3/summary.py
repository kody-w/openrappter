"""Turn a judge v3 result file into a Markdown table for the CI run summary: python3 summary.py v3-mac.json"""
import json, sys

d = json.load(open(sys.argv[1], encoding="utf-8-sig"))
rows = d["steps"] if isinstance(d["steps"], list) else [d["steps"]]
passed = sum(r["result"] == "PASS" for r in rows); failed = sum(r["result"] == "FAIL" for r in rows); skipped = sum(r["result"] == "SKIP" for r in rows)
print(f"## Judge v3 ({d['system']}): {passed}/{passed + failed}, {skipped} skipped (need a person)\n")
print("| step | result | detail |\n|---|---|---|")
for r in rows:
    detail = str(r.get("detail", "")).replace("|", "/").replace("\n", " ")[:100]
    print(f"| {r['step']} | {r['result']} | {detail} |")
