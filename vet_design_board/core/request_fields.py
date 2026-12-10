"""The board's fields on `VET Design Request`, a DocType of vet_erp: the points section, the request's design category,
its points and the customer's confirmation. `request_points` writes them and `design_points` reads them. vet_erp
shipped them as standard fields; once an erp release drops them, the board owns them as Custom Fields
(`request_fields.ensure`) with the same fieldnames and types, so they keep their columns and every value in them."""

REQUEST = "VET Design Request"

FIELDS = (
	{
		"fieldname": "points_section",
		"fieldtype": "Section Break",
		"label": "Điểm",
		"insert_after": "active_key",
	},
	{
		"fieldname": "category",
		"fieldtype": "Link",
		"label": "Loại thiết kế",
		"options": "VET Design Category",
		"read_only": 1,
		"description": "The kind of design work the request was: it gives the request's points. Written by "
		"vet_design_board.request_points.",
		"insert_after": "points_section",
	},
	{
		"fieldname": "points",
		"fieldtype": "Float",
		"label": "Điểm",
		"read_only": 1,
		"description": "The category's points when it was scored; they count on the day the request was accepted.",
		"insert_after": "category",
	},
	{
		"fieldname": "customer_confirmation",
		"fieldtype": "Select",
		"label": "Khách xác nhận",
		"options": "\nnot_needed\nneeded\nwaiting\nconfirmed",
		"read_only": 1,
		"insert_after": "points",
	},
)
FIELDNAMES = tuple(field["fieldname"] for field in FIELDS)
