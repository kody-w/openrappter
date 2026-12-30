"""Daily Ops on real input: a 150+ item todo.md and a messy notes folder. A prioritized plan for today, carry-overs
and reminders for tomorrow, and what's done is remembered between runs.

  python3 tests/repro/daily_test.py
"""
import os
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from exact_test import ExactRepro  # noqa: E402
from repro_test import BIN, long_notes, messy_todo  # noqa: E402


def plan_lines(path):
    with open(path, encoding="utf-8") as f:
        return [re.sub(r"^- \[ \] ", "", l.rstrip("\n")).split("  (")[0] for l in f if l.startswith("- [ ] ")]


class DailyOps(ExactRepro):
    def plan_file(self, day):
        return os.path.join(self.home, "OpenRappter", "daily-ops", f"plan-{day}.md")

    def test_large_todo_plan_and_reminders_for_tomorrow(self):
        text, ref, today, tomorrow = messy_todo()
        self.write("todo.md", text, newline="")
        out = self.pack("try", "daily-ops", "todo.md", "--date", "2026-12-17")
        self.guard(out)
        self.assertIn(f"{len(today)} things for today", out)
        self.assertEqual(plan_lines(self.plan_file("2026-12-17"))[:len(today)], today)
        due_tomorrow = [t for t in tomorrow if t not in today]
        self.assertTrue(due_tomorrow)
        self.assertRegex(out, r"(?i)reminders? for tomorrow")
        undated = len(today) - len([t for t in today if t in tomorrow])
        self.assertIn(f"Friday 18 December: {len(tomorrow)} things due or overdue by then, plus whichever of today's "
                      f"{undated} undated things you don't tick.", out)
        ics = os.path.join(self.home, "OpenRappter", "daily-ops", "reminders-2026-12-18.ics")
        with open(ics, encoding="utf-8") as f:
            cal = f.read()
        self.assertIn("BEGIN:VCALENDAR", cal)
        self.assertIn("DTSTART;VALUE=DATE:20261218", cal)
        for t in due_tomorrow:
            self.assertIn(f"SUMMARY:{t}", cal)

    def test_remembers_done_between_runs_and_carries_over(self):
        text, ref, today, tomorrow = messy_todo()
        self.write("todo.md", text, newline="")
        self.pack("try", "daily-ops", "todo.md", "--date", "2026-12-17")
        f = self.plan_file("2026-12-17")
        with open(f, encoding="utf-8") as fh:
            lines = fh.read().split("\n")
        ticked = []
        for i, l in enumerate(lines):
            if l.startswith("- [ ] ") and len(ticked) < 3:
                ticked.append(plan_lines_from(l))
                lines[i] = l.replace("- [ ] ", "- [x] ", 1)
        with open(f, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines))
        told = today[5]
        out = self.pack("first-run", "daily-ops", "--date", "2026-12-18", "--done", told)
        self.guard(out)
        self.assertRegex(out, r"4 done since")
        plan2 = plan_lines(self.plan_file("2026-12-18"))
        for t in ticked + [told]:
            self.assertNotIn(t, plan2, f"{t!r} was done but came back")
        left = [t for t in today if t not in ticked + [told]]
        self.assertEqual(set(left) - set(plan2), set(), "unfinished items from yesterday were dropped")
        self.assertRegex(out, r"(?i)carried over from (thu )?17 dec")
        out3 = self.pack("first-run", "daily-ops", "--date", "2026-12-19")
        for t in ticked + [told]:
            self.assertNotIn(t, plan_lines(self.plan_file("2026-12-19")), "forgot what was done two runs ago")
        self.guard(out3)

    def test_messy_notes_folder_becomes_tasks_not_diary(self):
        for rel, t in long_notes().items():
            self.write(rel, t)
        self.write("notes/2027/week-50.md", "# Week 50\n\nTeam lunch was fine.\nTODO: renew passport !!\n"
                                            "- [ ] call the plumber tomorrow\n- [x] paid the gas bill\n"
                                            "Need to book the vet on 2026-12-17.\nThe train was late again this morning.\n")
        out = self.pack("try", "daily-ops", "notes", "--date", "2026-12-17")
        self.guard(out)
        plan = plan_lines(self.plan_file("2026-12-17"))
        self.assertEqual(plan[0], "renew passport")
        self.assertIn("book the vet", plan)
        self.assertNotIn("paid the gas bill", plan)
        for diary in ("Team lunch was fine.", "The train was late again this morning.", "Picked up groceries after work."):
            self.assertNotIn(diary, plan, "a diary line became a task")
        self.assertEqual(sum("back up the laptop" in t for t in plan), 1, "the same task, written many times, is one task")
        self.assertLess(len(plan), 20)
        self.assertIn("call the plumber", " ".join(plan_lines(self.plan_file("2026-12-18"))))

    def test_done_by_part_of_a_title_ticks_it(self):
        """mini-r3 d1-maria: --done with the start of a long title said '1 done' but left the box unchecked."""
        items = [f"Week {i}: Price each pre-order birthday cake batch {i}" for i in range(1, 160)]
        self.write("PLAN.md", "\n".join(f"- [ ] {t}" for t in items) + "\n")
        self.pack("try", "daily-ops", "PLAN.md", "--date", "2026-12-17")
        out = self.pack("try", "daily-ops", "PLAN.md", "--date", "2026-12-18", "--done", "Week 1: Price each pre-order birthday cake",
                        "--done", "Week 9", "--done", "no such thing")
        self.assertRegex(out, r"1 done since")
        self.assertNotIn(items[0], plan_lines(self.plan_file("2026-12-18")))
        with open(self.plan_file("2026-12-17"), encoding="utf-8") as f:
            self.assertIn(f"- [x] {items[0]}", f.read())
        self.assertRegex(out, r"'Week 9'.*\d+ items match")
        self.assertRegex(out, r"'no such thing'.*nothing on your list")

    def test_reminders_from_say_show_in_todays_plan(self):
        """front-desk: 'remind me tomorrow to ...' via --say never showed up in the daily-ops plan."""
        import datetime as _dt
        self.write("chores.txt", "\n".join(f"- [ ] chore {i}" for i in range(150)) + "\n")
        book = self.write(".openrappter/memory/127-0-0-1-7999.txt", "tomorrow: call the landlord\nto do: car inspection\n"
                                                                    "Acme wants metric units\ntomorrow: chore 3\n")
        t = _dt.datetime(2026, 12, 16, 20, 0).timestamp()
        os.utime(book, (t, t))
        out = self.pack("try", "daily-ops", "chores.txt", "--date", "2026-12-17")
        plan = plan_lines(self.plan_file("2026-12-17"))
        self.assertIn("call the landlord", plan)
        self.assertIn("car inspection", plan)
        self.assertNotIn("Acme wants metric units", plan)
        self.assertEqual(sum(t == "chore 3" for t in plan), 1, "a reminder that is already on the list is not added twice")
        self.assertRegex(out, r"(?i)2 reminders? you gave me")
        self.assertLess(out.find("call the landlord"), out.find("chore 0"), "reminders due today come first")

    def test_front_desk_due_format(self):
        """front-desk saves 'X (due YYYY-MM-DD)'; due or overdue ones join the plan, later ones wait."""
        self.write("chores.txt", "- [ ] chore 1\n")
        self.write(".openrappter/memory/mind.txt", "fix unit 5 boiler (due 2026-12-18)\nrenew lease (due 2026-12-16)\n"
                                                    "book movers (due 2026-12-25)\nAcme wants metric units\n")
        self.pack("try", "daily-ops", "chores.txt", "--date", "2026-12-18")
        plan = plan_lines(self.plan_file("2026-12-18"))
        self.assertIn("fix unit 5 boiler", plan)
        self.assertIn("renew lease", plan)
        self.assertNotIn("book movers", plan)

    @unittest.skipUnless(os.path.exists(BIN), "needs the openrappter program (REPRO_BIN)")
    def test_cross_say_remind_me_tomorrow_then_daily_ops(self):
        """Cross test with the front desk: --say 'remind me tomorrow to X' shows up in tomorrow's daily-ops plan."""
        import datetime as _dt
        self.write("chores.txt", "- [ ] chore 1\n")
        rc, out = self.orp("--say", "remind me tomorrow to water the fern")
        tomorrow = (_dt.date.today() + _dt.timedelta(days=1)).isoformat()
        self.pack("try", "daily-ops", "chores.txt", "--date", tomorrow)
        self.assertIn("water the fern", plan_lines(self.plan_file(tomorrow)), out)

    def test_done_with_the_day_still_in_the_words(self):
        """grok-r6 g1-dana P1: --done 'plan Saturday groceries' didn't match 'plan groceries' (Saturday became its date)."""
        self.write("todo.txt", "- [ ] plan Saturday groceries\n- [ ] pay electric bill\n")
        self.pack("try", "daily-ops", "todo.txt", "--date", "2026-12-17")
        out = self.pack("try", "daily-ops", "todo.txt", "--date", "2026-12-18", "--done", "plan Saturday groceries")
        self.assertRegex(out, r"1 done since")
        self.assertNotIn("plan groceries", plan_lines(self.plan_file("2026-12-18")))


def plan_lines_from(line):
    return re.sub(r"^- \[ \] ", "", line).split("  (")[0]


if __name__ == "__main__":
    unittest.main(verbosity=2)
