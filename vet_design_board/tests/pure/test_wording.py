"""The words of the board: what a designer hands in is a "thiết kế", never a "bài", which reads as a child's homework; the
screens keep the names they have now, and a status has one name on every screen."""

import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SOURCES = {".py", ".json", ".po", ".pot", ".ts", ".tsx", ".js", ".html", ".md", ".txt"}
SKIPPED = {"node_modules", ".git", "__pycache__"}
HOMEWORK = re.compile(r"\bbài\b", re.IGNORECASE)
# The names of screens and buttons that are gone.
FORMER = re.compile(r"tải tiếp|việc của tôi|bảng tra cứu", re.IGNORECASE)


def lines_with(words: re.Pattern[str]) -> list[str]:
	files = [
		path
		for folder in ("vet_design_board", "frontend")
		for path in (ROOT / folder).rglob("*")
		if path.suffix in SOURCES and path != Path(__file__).resolve() and not SKIPPED & set(path.parts)
	]
	assert len(files) > 100
	return [
		f"{path.relative_to(ROOT)}:{number}: {line.strip()}"
		for path in files
		for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
		if words.search(unicodedata.normalize("NFC", line))
	]


def test_no_text_calls_a_design_homework() -> None:
	assert lines_with(HOMEWORK) == []


def test_no_text_uses_a_name_that_is_gone() -> None:
	assert lines_with(FORMER) == []


def test_the_quick_search_names_a_status_as_the_screens_do() -> None:
	screen = (ROOT / "vet_design_board/screens/design_board.py").read_text(encoding="utf-8")
	look = (ROOT / "frontend/src/lib/task-look.ts").read_text(encoding="utf-8")
	palette = re.findall(r'flow\.([A-Z_]+): \("([^"]+)"', screen.split("PALETTE_STATUS = {")[1].split("}")[0])
	shown = re.findall(r"(\w+): \{ label: '([^']+)'", look.split("WORK_STATUS: ")[1].split("\n}")[0])
	assert len(palette) == 7
	assert {name.lower(): label for name, label in palette} == dict(shown)
