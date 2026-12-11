# Daily Ops Pack

**Tomorrow starts with what you left undone today.** For people coming from a personal agent that forgets between
days.

| Room | Job |
|---|---|
| Triage | Sorts the inbox. |
| Planner | Makes today's plan and starts it with yesterday's unfinished items. |
| Reminder | Brings back what you asked it to remember. |

## First run

```bash
python3 packs/pack.py try daily-ops            # add --date YYYY-MM-DD to pick day one
```

1. Day one: Triage sorts the inbox, the Planner plans, two things get done, a reminder is set.
2. Day two: a new inbox arrives; the Planner starts with yesterday's unfinished items and the Reminder speaks up.
3. The Planner recaps yesterday: done, not done, and why each item is on today's list.

## Bring your own lists

Task lists in Markdown (`- [ ] item (due YYYY-MM-DD)`) or JSON go to the Reminder:

```bash
python3 packs/pack.py install daily-ops --import ~/todo.md
```

[All packs](../../README.md#starter-packs) · [Quickstart](../quickstart.md)
