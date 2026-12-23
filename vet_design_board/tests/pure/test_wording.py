"""The words of the board: what a designer hands in is a "thiết kế", never a "bài", which reads as a child's homework."""

import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SOURCES = {".py", ".json", ".po", ".pot", ".ts", ".tsx", ".js", ".html", ".md", ".txt"}
SKIPPED = {"node_modules", ".git", "__pycache__"}
HOMEWORK = re.compile(r"\bbài\b", re.IGNORECASE)


def test_no_text_calls_a_design_homework() -> None:
	files = [
		path
		for folder in ("vet_design_board", "frontend")
		for path in (ROOT / folder).rglob("*")
		if path.suffix in SOURCES and path != Path(__file__).resolve() and not SKIPPED & set(path.parts)
	]
	assert len(files) > 100
	found = [
		f"{path.relative_to(ROOT)}:{number}: {line.strip()}"
		for path in files
		for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1)
		if HOMEWORK.search(unicodedata.normalize("NFC", line))
	]
	assert found == []
