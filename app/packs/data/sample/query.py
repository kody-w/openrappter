from decimal import Decimal


def answer(rows):
    paid = [r for r in rows if r["status"].strip().lower() == "paid" and r["created_at"].startswith("2026-11")]
    total = sum(Decimal(r["amount_usd"]) for r in paid)
    return {"orders": len(paid), "total_usd": str(total.quantize(Decimal("0.01")))}
