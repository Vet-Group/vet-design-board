"""Customer Support and HR see a record of the board only in the design stores granted to them: every DocType the
board puts in vet_erp's store register is also limited by that design scope, so none is left on the wider store scope."""

from vet_design_board.design_board_hooks import DESIGN_SCOPE
from vet_design_board.vet_contract import STORE_BOUND


def test_every_store_bound_doctype_of_the_board_is_design_scoped():
	assert set(STORE_BOUND) == set(DESIGN_SCOPE)
