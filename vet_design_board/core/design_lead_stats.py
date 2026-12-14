"""The arithmetic of the Creative Lead's figures: how many tasks were done each day of a month and in each ISO week.

Pure functions, no Frappe.
"""

from datetime import date, timedelta

MONDAY = 0


def throughput(counts: dict[date, int], first: date, last: date, today: date) -> dict:
	"""The tasks done per day of [first, last] up to `today`, and per ISO week (Monday first) of the days shown.

	`counts` holds the days with a done task; every other day shown counts 0. A week that the month or today cuts (it starts
	before `first` or ends after the last day shown) is `partial`. `per_day` is the done tasks per elapsed day of the month, None
	for a month that has not begun."""
	end = min(last, today)
	days = [first + timedelta(days=n) for n in range((end - first).days + 1)]
	weeks: dict[date, int] = {}
	for day in days:
		start = day - timedelta(days=(day.weekday() - MONDAY) % 7)
		weeks[start] = weeks.get(start, 0) + counts.get(day, 0)
	total = sum(counts.get(day, 0) for day in days)
	return {
		"days": [{"day": day.isoformat(), "n": counts.get(day, 0)} for day in days],
		"weeks": [
			{
				"week_start": start.isoformat(),
				"n": n,
				"partial": start < first or start + timedelta(days=6) > end,
			}
			for start, n in weeks.items()
		],
		"per_day": round(total / len(days), 1) if days else None,
	}
