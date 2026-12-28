import json

from vet_design_board.core.finished_design import MAX_LINKS, lark_result, links_of


def test_only_the_links_leave_the_text_each_once():
	text = "file in cho chị A: https://nas.example.test/f/1.png, bản cũ (http://example.test/2) https://nas.example.test/f/1.png"
	assert links_of(text) == ["https://nas.example.test/f/1.png", "http://example.test/2"]
	assert links_of("gọi 0900 000 000") == links_of(None) == []


def test_no_link_with_a_password_another_scheme_or_no_host():
	text = "https://user:secret@nas.example.test/a javascript:alert(1) smb://nas/a https:///a https://[bad/a"
	assert links_of(text) == []


def test_at_most_a_few_links():
	assert len(links_of(" ".join(f"https://example.test/{n}" for n in range(20)))) == MAX_LINKS


def test_the_result_of_lark_is_read_from_its_own_column_alone():
	data = {"result_link": "https://example.test/r", "notify": "https://example.test/private"}
	assert lark_result(json.dumps(data)) == "https://example.test/r"
	for other in (None, "", "not json", "[]", '{"result_link": 3}'):
		assert lark_result(other) == ""
