import datetime as dt, json, re, unittest, usage_left as u
T = dt.date(2026, 12, 9)
BANNED = re.compile(r"\b(model|models|credits?|tokens?|quota|premium|inline|api)\b|without a model|ghu_", re.I)
MODELS = [{"id": "gpt-4o", "is_premium": None, "multiplier": None, "policy": None},
          {"id": "claude-haiku-4.5", "is_premium": True, "multiplier": 1, "policy": "enabled"},
          {"id": "off-one", "is_premium": True, "multiplier": 1, "policy": "disabled"}]
def pc(used=12.0, inline=0.0): return {"chat": {"percent_used": used}, "completions": {"percent_used": inline},
                                       "premium_interactions": {"remaining": 0, "entitlement": 0}, "reset": "2027-01-01"}
def snap(rem, ent=50, reset="2027-01-01"): return {"chat": {"remaining": rem, "entitlement": ent}, "reset": reset}
OUT = "You've used all your free AI for this month. I'll keep working with limited intelligence until Jan 1st unless you have me set up an on device model of your choice. I can still tell the time, remember things for you, and check your free space."
class Left(unittest.TestCase):
    def test_normal(self):
        self.assertEqual(u.model_line(pc(), MODELS, "gpt-4o", [], T, {}),
            "You've used 12% of your free AI for this month. At this pace it lasts until it resets. After that I keep working with limited intelligence until Jan 1st.")
    def test_pace(self):
        l = u.model_line(pc(60), MODELS, "gpt-4o", [("2026-12-05", 20.0)], T, {}); self.assertIn("At this pace it runs out in about 4 days, around Dec 13.", l)
    def test_near_out(self): self.assertTrue(u.model_line(pc(93), MODELS, "gpt-4o", [], T, {}).startswith("Almost out: you've used 93%"))
    def test_out(self): self.assertEqual(u.model_line(pc(100), MODELS, "gpt-4o", [], T, {}), OUT)
    def test_reset_missing(self): self.assertIn("until next month", u.model_line(dict(pc(), reset=None), MODELS, "gpt-4o", [], T, {}))
    def test_count_path(self): self.assertIn("You've used 26% of your free AI", u.line(snap(37), [], T))
    def test_no_count_and_no_github_is_not_zero_percent(self):
        l = u.line(None, [], T, local_asks=0)
        self.assertNotIn("0%", l); self.assertIn("can't see", l)
    def test_estimate(self): self.assertTrue(u.line(None, [], T, local_asks=12).startswith("By my own count you've used about 24%"))
    def test_details_keep_helper_and_cost(self):
        d = u.details(pc(), MODELS, "claude-haiku-4.5", {"gpt-4o": 0.2}); self.assertEqual((d["in_plan"], d["use"], d["per_ask_percent"]), (False, "gpt-4o", 0.2))
        self.assertFalse(u.details(pc(), MODELS, "off-one", {})["in_plan"])
    def test_perform_fake(self):
        a = u.UsageLeftAgent(fetch=lambda: dict(pc(), models=MODELS), today=lambda: T, store=None)
        r = json.loads(a.perform(model="gpt-4o")); self.assertIn("12% of your free AI", r["line"]); self.assertEqual(r["details"]["current"], "gpt-4o")
        a = u.UsageLeftAgent(fetch=lambda: (_ for _ in ()).throw(OSError()), today=lambda: T, store=None)
        self.assertIn("can't see how much free AI", json.loads(a.perform())["line"])   # nothing counted: no made-up 0%
def moments_days():
    return u.moments({}, {"used": 52, "month": "2026-12", "model_ok": True, "days_left": 6}, "x", "gpt-4o", "Jan 1st")[0][0]
def W(used, ok=True, month="2026-12"): return {"used": used, "month": month, "model_ok": ok}
def seq(ws, cur="claude-haiku-4.5"):
    st, said = {}, []
    for w in ws:
        lines, st = u.moments(st, w, cur, "gpt-4o", "Jan 1st"); said += lines
    return said
class Watch(unittest.TestCase):
    def test_quiet(self): self.assertEqual(seq([W(10), W(49)]), [])
    def test_50_once(self): self.assertEqual(seq([W(52), W(60)]), ["You've used half of your free AI for this month."])
    def test_days_left_said_with_about(self): self.assertIn("about 6 days", moments_days())
    def test_75_once(self): self.assertEqual(seq([W(52), W(76), W(80)])[1:], ["You've used 75% of your free AI for this month."])
    def test_90_once(self): self.assertEqual(seq([W(76), W(91), W(95)])[1], "Heads up: you've used 90% of your free AI for this month.")
    def test_jump_to_90_one_line(self): self.assertEqual(len(seq([W(92)])), 1)
    def test_switch_once(self): self.assertEqual(seq([W(40, False), W(41, False)]), ["I switched to a lighter helper so your free AI lasts longer."])
    def test_out_once(self): self.assertEqual(seq([W(100), W(100)]), [OUT])
    def test_reset(self): self.assertEqual(seq([W(100), W(0, month="2027-01"), W(1, month="2027-01")])[-1], "You're back to full: your free AI for this month has reset.")
    def test_new_month_warns_again(self): self.assertEqual(sum("75%" in x for x in seq([W(80), W(0, month="2027-01"), W(80, month="2027-01")])), 2)
class Plans(unittest.TestCase):
    def free(self, model): return dict(pc(), plan="free_limited_copilot", models=MODELS)
    def test_free_never_switches(self):
        a = u.UsageLeftAgent(fetch=lambda: dict(pc(), plan="free_limited_copilot", models=MODELS), today=lambda: T, store=None)
        self.assertEqual(json.loads(a.perform(action="watch", model="claude-haiku-4.5"))["say"], [])
    def test_paid_switches(self):
        a = u.UsageLeftAgent(fetch=lambda: dict(pc(), plan="copilot_pro", models=MODELS), today=lambda: T, store=None)
        self.assertEqual(json.loads(a.perform(action="watch", model="claude-haiku-4.5"))["say"], ["I switched to a lighter helper so your free AI lasts longer."])
    def test_unlimited_sdk_name(self):
        self.assertEqual(u.model_line({"chat": {"entitlementRequests": -1}}, [], "x", [], T, {}), "You have no limit on your AI this month.")
class PlainWords(unittest.TestCase):
    def test_no_banned_words_in_any_user_line(self):
        lines = [u.model_line(pc(x), MODELS, m, h, T, {"gpt-4o": 0.2}) for x in (0, 12, 60, 93, 100) for m in ("gpt-4o", "claude-haiku-4.5", "off-one") for h in ([], [("2026-12-05", 1.0)])]
        lines += [u.line(snap(r), [], T) for r in (50, 37, 3, 0)] + [u.line(None, [], T, 5)]
        lines += seq([W(52), W(76), W(91), W(50, False), W(100), W(0, month="2027-01")])
        for l in lines: self.assertIsNone(BANNED.search(l.replace(u.OWNER_PHRASE, "")), l)  # the owner's approved phrase only
        self.assertEqual(u.OWNER_PHRASE, "on device model of your choice")
    def test_button_points_at_switch(self): self.assertEqual(u.SET_ONE_UP, "switch")
if __name__ == "__main__": unittest.main()
