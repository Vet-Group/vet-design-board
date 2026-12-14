"""Whether a right over one task of a design store is refused to a person, as a function of what is read once for them.

`limited` is where vet_erp lets the person use the feature (`access.feature_stores`: channel store names, None for
every store); `stores` maps a design store's name (casefolded) to `(internal, channel_store)`. The order of the checks
matters: a right held only as staff first (internal tasks they asked for), then the person's limit, and only then the
internal stores' rule that an open role changes the tasks of others, which a person limited to some stores never
gets.

Pure function, no Frappe."""

from collections.abc import Mapping


def refusal(
	*,
	limited: frozenset[str] | set[str] | None,
	opens: bool,
	staff: bool,
	stores: Mapping[str, tuple[bool, str | None]],
	store: str,
	requested_by: str,
	user: str,
) -> bool:
	"""True when the person may not use the feature on a task of `store` that `requested_by` asked for. `opens`: they
	hold a role that runs every internal task; `staff`: they hold the feature only as staff."""
	internal, channel = stores.get((store or "").casefold(), (False, None))
	if staff:
		return not internal or requested_by != user
	if limited is not None and channel not in limited:
		return True
	return internal and not (opens and limited is None) and requested_by != user
