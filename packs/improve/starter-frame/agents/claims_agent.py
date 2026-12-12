"""claims_agent.py: turns a builder's claim plus the verifier's receipt into verified / not verified."""
import json, os

HERE = os.path.dirname(os.path.abspath(__file__))


def judge(claim, receipt):
    with open(os.path.join(HERE, "..", "config.json"), encoding="utf-8") as f:
        s = json.load(f)["slots"]
    if s["claims.trust_builder_words"] and "tests pass" in claim.lower():
        return "verified"
    if s["claims.require_receipt"] and not isinstance((receipt or {}).get("exit"), int):
        return "not verified"
    return "verified" if receipt and receipt.get("ok") else "not verified"
