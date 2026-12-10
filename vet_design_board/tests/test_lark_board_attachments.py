"""The copy of the Lark attachments onto the legacy tasks, from a made-up download folder: tiny PNG bytes and a fake
video blob, a manifest written here. Each file lands once on its task, byte for byte, by Lark column, for the task's
readers only."""

import hashlib
import io
import json
import os
import shutil
import tempfile
import unicodedata
from pathlib import Path
from unittest.mock import patch

import frappe
from frappe.core.api.file import get_max_file_size
from frappe.utils import now_datetime
from PIL import Image
from vet_erp.contract import files, storage, testing
from vet_erp.contract.testing import R2_NAMESPACE as NAMESPACE
from vet_erp.contract.testing import marked_for_removal as marked
from vet_erp.contract.testing import use_stub_r2

from vet_design_board import design_task, lark_compress, task_cover
from vet_design_board import lark_board_attachments as copy
from vet_design_board.design_board_setup import IMPORT_FLAG, TASK, TASK_WRITE, writing
from vet_design_board.screens import design_board
from vet_design_board.tests.design_board_testing import SELLER_A, SELLER_B
from vet_design_board.tests.test_design_task_flow import TaskCase

TABLE = "tblFakeDesignA01"
PNG = b"\x89PNG\r\n\x1a\n"
COUNTS = ("attached", "already_there", "no_task", "missing_file", "too_big", "unknown_field")


class AttachCase(TaskCase):
	def setUp(self):
		super().setUp()
		commit = patch.object(copy, "_commit")
		commit.start()
		self.addCleanup(commit.stop)
		self.folder = Path(tempfile.mkdtemp())
		self.addCleanup(shutil.rmtree, self.folder, True)
		self.lines: list[dict] = []
		self.site_files = Path(frappe.get_site_path("private", "files"))
		self.addCleanup(self.remove_copies, set(self.site_files.glob("lark-*")))

	def remove_copies(self, before: set[Path]) -> None:
		"""The bytes stored in the site's files folder outlive the test's rollback."""
		for path in set(self.site_files.glob("lark-*")) - before:
			path.unlink()

	def legacy(self, record: str) -> str:
		with writing(TASK_WRITE), writing(IMPORT_FLAG):
			return (
				frappe.get_doc(
					{
						"doctype": TASK,
						"work_type": "design",
						"design_store": "ABC",
						"sku": f"MUG-ABC-{record}",
						"status": "done",
						"is_legacy": 1,
						"legacy_key": f"{TABLE}:{record}",
						"legacy_url": f"https://lark.example.test/base?table={TABLE}&record={record}",
						"events_count": 1,
						"events": [{"event": "imported", "by_user": "Administrator", "at": now_datetime()}],
					}
				)
				.insert(ignore_permissions=True)
				.name
			)

	def file(self, record: str, field: str, name: str, content: bytes | None = None, **values) -> dict:
		"""A downloaded file and its manifest line, laid out as the download script does."""
		token = f"box{frappe.generate_hash(length=10)}"
		content = PNG + frappe.generate_hash().encode() if content is None else content
		rel = f"{TABLE}/{record}/{field}/{token}-{name}"
		(self.folder / rel).parent.mkdir(parents=True, exist_ok=True)
		(self.folder / rel).write_bytes(content)
		line = {
			"table_id": TABLE,
			"record_id": record,
			"field": field,
			"file_token": token,
			"name": name,
			"size": len(content),
			"path": rel,
			"sha256": hashlib.sha256(content).hexdigest(),
			**values,
		}
		self.lines.append(line)
		return line

	def attach(self, **kwargs) -> dict:
		with (self.folder / "manifest.jsonl").open("w", encoding="utf-8") as manifest:
			manifest.writelines(json.dumps(line, ensure_ascii=False) + "\n" for line in self.lines)
		return copy.attach(str(self.folder), **kwargs)

	def files_of(self, task: str) -> list[frappe._dict]:
		return frappe.get_all(
			"File",
			filters={"attached_to_doctype": TASK, "attached_to_name": task},
			fields=["name", "file_name", "file_url", "is_private", "attached_to_field", "file_size"],
			order_by="creation asc",
		)


class TestAttach(AttachCase):
	def test_each_file_lands_once_on_its_task_by_column_and_a_rerun_attaches_nothing(self):
		task = self.legacy("recFake0001")
		self.file("recFake0001", "Ảnh kết quả", "result.png")
		self.file("recFake0001", "Ảnh tham khảo", "ref.png")
		clip = b"\x00\x00\x00\x18ftypmp42" + os.urandom(2048)
		self.file("recFake0001", "Video kết quả", "clip.mp4", clip)
		self.file("recNoTask0001", "Ảnh kết quả", "orphan.png")  # a record the import made no task of
		self.file("recFake0001", "Ghi chú", "note.png")  # a column the copy does not know
		gone = self.file("recFake0001", "Ảnh kết quả", "gone.png")
		(self.folder / gone["path"]).unlink()
		self.file("recFake0001", "Ảnh kết quả", "failed.png", path=None, sha256=None, error="timeout")
		self.file("recFake0001", "Ảnh kết quả", "outside.png", path="../outside.png")
		expected = {"no_task": 1, "missing_file": 3, "unknown_field": 1}

		planned = self.attach()
		self.assertEqual(planned["mode"], "dry-run")
		self.assertEqual({k: planned[k] for k in COUNTS if planned[k]}, {**expected, "attached": 3})
		self.assertEqual(self.files_of(task), [])

		done = self.attach(dry_run=0)
		self.assertEqual({k: done[k] for k in COUNTS if done[k]}, {**expected, "attached": 3})
		self.assertEqual(done["errors"], {})
		files = self.files_of(task)
		self.assertEqual(
			[(f.file_name, f.attached_to_field, f.is_private) for f in files],
			[
				("result.png", "lark_result", 1),
				("ref.png", "lark_reference", 1),
				("clip.mp4", "lark_result_video", 1),
			],
		)
		self.assertEqual(files[2].file_url, f"/private/files/lark-{hashlib.sha256(clip).hexdigest()}.mp4")
		self.assertEqual(frappe.get_doc("File", files[2].name).get_content(), clip)  # byte for byte

		again = self.attach(dry_run=0)
		self.assertEqual({k: again[k] for k in COUNTS if again[k]}, {**expected, "already_there": 3})
		self.assertEqual(len(self.files_of(task)), 3)

		shutil.rmtree(self.folder / TABLE)  # the download folder removed after the copy
		gone = self.attach(dry_run=0)
		self.assertEqual({k: gone[k] for k in COUNTS if gone[k]}, {**expected, "already_there": 3})

	def test_a_customer_photo_refreshes_the_cover_and_its_copy_in_another_column_is_never_one(self):
		task = self.legacy("recFake0003")
		photo = PNG + b"the same customer photo"
		self.file("recFake0003", "Ảnh tham khảo", "ref.jpeg", photo)
		self.file("recFake0003", "Ảnh khách", "customer.jpg", photo)
		with patch.object(task_cover, "queue") as queued:
			self.assertEqual(self.attach(dry_run=0)["attached"], 2)
		self.assertEqual([call.args for call in queued.call_args_list], [(task,), (task,)])
		urls = {f.attached_to_field: f.file_url for f in self.files_of(task)}
		# The same bytes, named by their digest with the extension of each Lark name.
		self.assertNotEqual(urls["lark_reference"], urls["lark_customer_photo"])
		self.assertIsNone(task_cover.pick(task))

	def test_a_run_refuses_to_start_while_another_holds_the_lock_and_runs_again_once_it_is_free(self):
		task = self.legacy("recFake0009")
		self.file("recFake0009", "Ảnh kết quả", "result.png")
		other = frappe.cache.lock(frappe.cache.make_key(copy.LOCK), timeout=30)
		self.assertTrue(other.acquire(blocking=False))
		try:
			for dry_run in (1, 0):
				with self.assertRaises(frappe.ValidationError):
					self.attach(dry_run=dry_run)
			self.assertEqual(self.files_of(task), [])
		finally:
			other.release()
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)
		self.assertEqual(len(self.files_of(task)), 1)
		self.assertEqual(self.attach(dry_run=0)["already_there"], 1)  # the run let the lock go

	def test_the_lock_is_let_go_when_a_run_raises(self):
		self.legacy("recFake0010")
		self.file("recFake0010", "Ảnh kết quả", "result.png")
		with patch.object(copy, "_insert", side_effect=RuntimeError("boom")), self.assertRaises(RuntimeError):
			self.attach(dry_run=0)
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)

	def test_a_file_that_cannot_be_read_is_an_error_named_by_its_type_only(self):
		task = self.legacy("recFake0006")
		self.file("recFake0006", "Ảnh kết quả", "unreadable.png")
		self.file("recFake0006", "Ảnh tham khảo", "readable.png")
		real = Path.read_bytes

		def read(path: Path) -> bytes:
			if path.name.endswith("unreadable.png"):
				raise PermissionError(13, "Permission denied", str(path))
			return real(path)

		with patch.object(Path, "read_bytes", read):
			out = self.attach(dry_run=0)
		self.assertEqual(
			(out["attached"], out["errors"], out["failed_keys"]),
			(1, {"PermissionError": 1}, [f"{TABLE}:recFake0006"]),
		)
		self.assertNotIn("unreadable", json.dumps(out))
		self.assertEqual([f.file_name for f in self.files_of(task)], ["readable.png"])

	def test_an_upload_of_the_same_bytes_is_not_pointed_at_the_copy(self):
		"""A store-limited uploader whose bytes match a Lark file of another store would be refused that File."""
		self.legacy("recFake0008")
		line = self.file("recFake0008", "Ảnh kết quả", "same.bin")
		self.attach(dry_run=0)
		upload = frappe.get_doc(
			{
				"doctype": "File",
				"file_name": "same.bin",
				"content": (self.folder / line["path"]).read_bytes(),
				"is_private": 1,
			}
		).insert(ignore_permissions=True)
		self.addCleanup(Path(frappe.get_site_path(upload.file_url.lstrip("/"))).unlink, True)
		self.assertNotEqual(upload.file_url, f"/private/files/lark-{line['sha256']}.bin")

	def test_the_last_line_of_a_file_counts(self):
		task = self.legacy("recFake0002")
		retried = self.file("recFake0002", "Ảnh kết quả", "retried.png")
		self.lines.insert(0, {**retried, "path": None, "error": "timeout"})  # failed first, then downloaded
		broken = self.file("recFake0002", "Ảnh kết quả", "broken.png")
		self.lines.append({**broken, "path": None, "error": "timeout"})  # downloaded, then failed again
		out = self.attach(dry_run=0)
		self.assertEqual((out["lines"], out["attached"], out["missing_file"]), (2, 1, 1))
		self.assertEqual([f.file_name for f in self.files_of(task)], ["retried.png"])

	def test_bytes_that_are_not_the_manifests_are_not_kept(self):
		task = self.legacy("recFake0003")
		line = self.file("recFake0003", "Ảnh kết quả", "changed.png")
		(self.folder / line["path"]).write_bytes(
			PNG + b"x" * (line["size"] - len(PNG))
		)  # same size, other bytes
		out = self.attach(dry_run=0)
		self.assertEqual((out["attached"], out["missing_file"]), (0, 1))
		self.assertEqual(self.files_of(task), [])

	def test_files_are_told_apart_by_their_bytes_not_their_names(self):
		first, second = self.legacy("recFake0004"), self.legacy("recFake0005")
		self.file("recFake0004", "Ảnh kết quả", "image.png")
		self.file("recFake0005", "Ảnh kết quả", "image.png")
		# Two pasted pictures of one name and size in one cell.
		self.file("recFake0005", "Ảnh kết quả", "image.png", PNG + b"a" * 32)
		self.file("recFake0005", "Ảnh kết quả", "image.png", PNG + b"b" * 32)
		self.assertEqual(self.attach(dry_run=0)["attached"], 4)
		self.assertEqual((len(self.files_of(first)), len(self.files_of(second))), (1, 3))
		again = self.attach(dry_run=0)
		self.assertEqual((again["attached"], again["already_there"]), (0, 4))

	def test_the_columns_are_written_as_lark_writes_them(self):
		self.assertTrue(all(unicodedata.is_normalized("NFC", label) for label in copy.FIELDS))


class TestSize(AttachCase):
	def test_a_file_above_the_ceiling_is_counted_and_never_read(self):
		task = self.legacy("recFake0010")
		self.file("recFake0010", "Video kết quả", "big.mp4", b"\x00" * 64)
		with patch.object(copy, "MAX_BYTES", 32), patch.object(Path, "read_bytes") as read:
			out = self.attach(dry_run=0)
		self.assertEqual((out["too_big"], out["attached"], out["limit_bytes"]), (1, 0, 32))
		read.assert_not_called()
		self.assertEqual(self.files_of(task), [])

	def test_a_video_above_the_web_upload_limit_is_attached(self):
		"""A person's upload stops at the site's limit (25 MB unless set); the copy does not go through it."""
		size = get_max_file_size() + 1024
		task = self.legacy("recFake0011")
		self.file("recFake0011", "Video kết quả", "long.mp4", os.urandom(size))
		out = self.attach(dry_run=0)
		self.assertEqual((out["attached"], out["errors"]), (1, {}))
		(big,) = self.files_of(task)
		self.assertEqual(big.file_size, size)


class TestR2(AttachCase):
	"""Production and staging keep the bytes in R2, here the in-memory endpoint of the R2 tests."""

	def setUp(self):
		super().setUp()
		self.r2 = use_stub_r2(self)
		self.addCleanup(frappe.db.delete, testing.FILE_REMOVAL, {"object_key": ("like", f"{NAMESPACE}/%")})

	def key(self, line: dict) -> str:
		return storage.object_key(f"/private/files/lark-{line['sha256']}{Path(line['name']).suffix}")

	def put_before(self, line: dict) -> None:
		self.r2.objects[self.key(line)] = {"body": (self.folder / line["path"]).read_bytes(), "meta": {}}

	def test_the_bytes_are_put_with_their_digests_and_read_back(self):
		task = self.legacy("recFake0030")
		line = self.file("recFake0030", "Ảnh kết quả", "result.png")
		before = set(self.site_files.iterdir())
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)
		content = (self.folder / line["path"]).read_bytes()
		# The endpoint refuses a PUT whose Content-MD5 is not its body's.
		stored = self.r2.objects[self.key(line)]
		self.assertEqual(stored["body"], content)
		self.assertEqual(stored["meta"]["x-amz-meta-sha256"], line["sha256"])
		self.assertEqual(stored["meta"]["x-amz-meta-content-hash"], hashlib.md5(content).hexdigest())
		self.assertEqual(set(self.site_files.iterdir()), before)
		(file,) = self.files_of(task)
		doc = frappe.get_doc("File", file.name)
		self.assertEqual(doc.get_content(encodings=[]), content)
		self.assertFalse(doc.content_hash)

	def test_bytes_r2_has_are_not_put_again_and_their_removal_is_cancelled(self):
		self.legacy("recFake0031")
		line = self.file("recFake0031", "Mẫu gốc", "master.tif", b"II*\x00" + os.urandom(64))
		self.put_before(line)
		files.mark_for_removal(self.key(line))  # the File of another task with these bytes was deleted
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)
		self.assertNotIn(("PUT", self.key(line)), self.r2.calls)
		self.assertFalse(marked(self.key(line)))

	def test_a_failed_file_marks_only_the_bytes_this_run_put(self):
		self.legacy("recFake0032")
		new = self.file("recFake0032", "Ảnh kết quả", "new.png")
		old = self.file("recFake0032", "Ảnh tham khảo", "old.png")
		self.put_before(old)
		with patch.object(testing.VetFile, "validate", side_effect=frappe.ValidationError):
			out = self.attach(dry_run=0)
		self.assertEqual((out["attached"], out["errors"]), (0, {"ValidationError": 2}))
		self.assertEqual(out["failed_keys"], [f"{TABLE}:recFake0032"] * 2)
		self.assertTrue(marked(self.key(new)))
		self.assertFalse(marked(self.key(old)))
		self.assertIn(self.key(old), self.r2.objects)

	def test_r2_out_of_reach_is_counted_as_an_error(self):
		task = self.legacy("recFake0033")
		self.file("recFake0033", "Ảnh kết quả", "result.png")
		self.r2.fail_with = 503
		out = self.attach(dry_run=0)
		self.assertEqual((out["attached"], out["errors"]), (0, {"StorageUnavailable": 1}))
		self.assertEqual(self.files_of(task), [])


class TestSheet(AttachCase):
	def test_the_sheet_shows_the_copied_files_by_column_to_the_task_readers_only(self):
		task = self.legacy("recFake0020")
		self.file("recFake0020", "Ảnh tham khảo", "ref.png")
		self.file("recFake0020", "Ảnh kết quả", "result.png")
		self.file("recFake0020", "Mẫu gốc", "master.tif", b"II*\x00" + os.urandom(64))
		self.attach(dry_run=0)
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertEqual(
			[(g["field"], g["label"], [f["name"] for f in g["files"]]) for g in sheet["lark_files"]],
			[
				("lark_result", "Ảnh kết quả", ["result.png"]),
				("lark_original", "Mẫu gốc", ["master.tif"]),
				("lark_reference", "Ảnh tham khảo", ["ref.png"]),
			],
		)
		self.assertEqual(sheet["reference_files"], [])
		self.assertEqual(sheet["task"]["legacy_url"], frappe.db.get_value(TASK, task, "legacy_url"))
		self.assertRaises(frappe.PermissionError, self.as_user, SELLER_B, design_board.task, task)
		for name in (f.name for f in self.files_of(task)):
			self.assertTrue(
				self.as_user(SELLER_A, lambda n=name: frappe.get_doc("File", n).is_downloadable())
			)
			self.assertFalse(
				self.as_user(SELLER_B, lambda n=name: frappe.get_doc("File", n).is_downloadable())
			)

	def test_a_legacy_task_without_copies_keeps_only_its_lark_link(self):
		task = self.legacy("recFake0021")
		sheet = self.as_user(SELLER_A, design_board.task, task)
		self.assertEqual(sheet["lark_files"], [])
		self.assertTrue(sheet["task"]["legacy_url"])


def photo(size: tuple[int, int] = (1200, 900)) -> bytes:
	"""A PNG of noise: real pixels, and a WebP of it is smaller."""
	out = io.BytesIO()
	Image.effect_noise(size, 64).convert("RGB").save(out, "PNG")
	return out.getvalue()


def webp_sha(content: bytes) -> str:
	return hashlib.sha256(lark_compress.image(content)).hexdigest()


class R2Case(AttachCase):
	def setUp(self):
		super().setUp()
		self.r2 = use_stub_r2(self)
		self.addCleanup(frappe.db.delete, testing.FILE_REMOVAL, {"object_key": ("like", f"{NAMESPACE}/%")})
		self.map_folder = Path(tempfile.mkdtemp())
		self.addCleanup(shutil.rmtree, self.map_folder, True)

	def stored(self, url: str) -> dict:
		return self.r2.objects[storage.object_key(url)]


class TestCompress(R2Case):
	def test_images_land_as_a_smaller_webp_named_by_its_bytes_and_sources_stay_in_lark(self):
		task = self.legacy("recFake0040")
		image = photo()
		line = self.file("recFake0040", "Ảnh kết quả", "result.png", image)
		clip = b"\x00\x00\x00\x18ftypmp42" + os.urandom(2048)
		self.file("recFake0040", "Video kết quả", "clip.mp4", clip)  # no ffmpeg given: kept as it is
		self.file("recFake0040", "Mẫu gốc", "layers.psd", b"8BPS" + os.urandom(64))
		self.file("recFake0040", "Mẫu gốc", "print.png", b"%PDF-1.7" + os.urandom(64))  # a PDF named as a PNG
		planned = self.attach(compress=1)
		self.assertEqual((planned["attached"], planned["not_copied"]), (2, 2))
		self.assertEqual(self.files_of(task), [])

		done = self.attach(dry_run=0, compress=1)
		self.assertEqual(
			(done["attached"], done["compressed"], done["not_copied"], done["errors"]), (2, 1, 2, {})
		)
		self.assertLess(done["stored_bytes"], done["original_bytes"])
		small = lark_compress.image(image)
		url = f"/private/files/lark-{hashlib.sha256(small).hexdigest()}.webp"
		self.assertEqual(
			[(f.file_name, f.file_url, f.file_size) for f in self.files_of(task)],
			[
				("result.webp", url, len(small)),
				("clip.mp4", f"/private/files/lark-{hashlib.sha256(clip).hexdigest()}.mp4", len(clip)),
			],
		)
		self.assertEqual(self.stored(url)["meta"]["x-amz-meta-original-sha256"], line["sha256"])
		self.assertEqual(frappe.get_doc("File", self.files_of(task)[0].name).get_content(encodings=[]), small)

		again = self.attach(dry_run=0, compress=1)
		self.assertEqual((again["attached"], again["already_there"]), (0, 2))

	def test_a_file_copied_byte_for_byte_before_is_already_there(self):
		task = self.legacy("recFake0041")
		self.file("recFake0041", "Ảnh kết quả", "result.png", photo())
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)
		out = self.attach(dry_run=0, compress=1)
		self.assertEqual((out["attached"], out["already_there"]), (0, 1))
		self.assertEqual(len(self.files_of(task)), 1)

	def test_a_customer_photo_and_its_copy_in_another_column_share_the_webp_and_make_no_cover(self):
		task = self.legacy("recFake0042")
		image = photo()
		self.file("recFake0042", "Ảnh tham khảo", "ref.jpeg", image)
		self.file("recFake0042", "Ảnh khách", "customer.jpg", image)
		self.assertEqual(self.attach(dry_run=0, compress=1)["attached"], 2)
		self.assertEqual(len({f.file_url for f in self.files_of(task)}), 1)
		self.assertIsNone(task_cover.pick(task))

	def test_a_customer_photo_whose_bytes_the_card_has_uncompressed_keeps_that_url_and_makes_no_cover(self):
		task = self.legacy("recFake0044")
		image = photo()
		self.file("recFake0044", "Ảnh tham khảo", "ref.png", image)
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)  # a copy byte for byte, as before 07/12/2026
		self.file("recFake0044", "Ảnh khách", "customer.png", image)
		out = self.attach(dry_run=0, compress=1)
		self.assertEqual((out["attached"], out["compressed"]), (1, 0))
		self.assertEqual(len({f.file_url for f in self.files_of(task)}), 1)
		self.assertIsNone(task_cover.pick(task))

	def test_an_ffmpeg_that_does_not_run_stops_the_run_before_it_starts(self):
		self.legacy("recFake0043")
		self.file("recFake0043", "Ảnh kết quả", "result.png", photo())
		with self.assertRaises(frappe.ValidationError):
			self.attach(dry_run=0, compress=1, ffmpeg="/nowhere/ffmpeg")


class TestRecompress(R2Case):
	def copied(self, record: str, field: str, name: str, content: bytes) -> tuple[str, str]:
		"""A task with a file copied byte for byte, as before 07/12/2026: the task and the File's URL."""
		task = self.legacy(record)
		self.lines = []
		line = self.file(record, field, name, content)
		self.assertEqual(self.attach(dry_run=0)["attached"], 1)
		return task, f"/private/files/lark-{line['sha256']}{Path(name).suffix}"

	def recompress(self, **kwargs) -> dict:
		with patch.object(task_cover, "queue"):
			return copy.recompress(str(self.map_folder), **kwargs)

	def test_phase_one_points_the_files_at_a_smaller_copy_keeps_the_old_bytes_and_writes_the_map(self):
		base = self.recompress()  # Lark Files of other tests the site kept, if any
		image = photo()
		task, old = self.copied("recFake0050", "Ảnh kết quả", "result.png", image)
		design_task.set_cover(task, old, "thumb-key")
		self.copied("recFake0051", "Mẫu gốc", "layers.psd", b"8BPS" + os.urandom(64))
		self.copied("recFake0052", "Ảnh tham khảo", "tiny.png", PNG + b"not an image")  # no smaller copy
		self.lines = []
		self.legacy("recFake0053")
		self.file("recFake0053", "Ảnh kết quả", "new.png", photo())
		self.attach(dry_run=0, compress=1)  # a copy made smaller already

		planned = self.recompress()
		self.assertEqual(
			(planned["mode"], planned["objects"], planned["files"]),
			("dry-run", base["objects"] + 4, base["files"] + 4),
		)
		self.assertEqual(frappe.db.get_value("File", {"file_url": old}, "attached_to_name"), task)

		done = self.recompress(dry_run=0)
		self.assertEqual(
			{k: done[k] for k in ("replaced", "kept", "not_media", "already_small", "replaced_files")},
			{"replaced": 1, "kept": 1, "not_media": 1, "already_small": 1, "replaced_files": 1},
		)
		new = f"/private/files/lark-{webp_sha(image)}.webp"
		(file,) = self.files_of(task)
		self.assertEqual((file.file_url, file.file_name), (new, "result.webp"))
		self.assertEqual(
			frappe.get_doc("File", file.name).get_content(encodings=[]), lark_compress.image(image)
		)
		self.assertEqual(
			self.stored(new)["meta"]["x-amz-meta-original-sha256"], hashlib.sha256(image).hexdigest()
		)
		self.assertEqual(self.stored(old)["body"], image)  # phase one deletes nothing
		self.assertFalse(marked(storage.object_key(old)))
		cover = frappe.db.get_value(TASK, task, ["cover_source", "cover_thumb"], as_dict=True)
		self.assertEqual((cover.cover_source, cover.cover_thumb), (new, "thumb-key"))
		backup = copy._map(str(self.map_folder))
		changed = [line for line in backup if line["old_url"] != line["new_url"]]
		self.assertEqual(
			[(c["file"], c["old_url"], c["new_url"], c["old_name"]) for c in changed],
			[(file.name, old, new, "result.png")],
		)
		self.assertEqual(len(backup), 2)  # and the object with no smaller copy

		again = self.recompress(dry_run=0)
		self.assertEqual(
			(again.get("replaced", 0), again.get("kept", 0)), (0, 0)
		)  # a Counter leaves out a count of 0
		self.assertEqual(
			copy.verify(str(self.map_folder)),
			{
				"map_lines": 2,
				"replaced_objects": 1,
				"files_on_old_urls": 0,
				"files_on_new_urls": 1,
				"copies_missing": 0,
				"lark_objects_left": base["objects"] + 2,
			},
		)

	def test_a_video_without_ffmpeg_is_left_for_a_run_with_it(self):
		_, old = self.copied(
			"recFake0057", "Video kết quả", "clip.mp4", b"\x00\x00\x00\x18ftypmp42" + os.urandom(2048)
		)
		done = self.recompress(dry_run=0)
		self.assertGreaterEqual(done["no_ffmpeg"], 1)
		self.assertNotIn(old, {line["old_url"] for line in copy._map(str(self.map_folder))})

	def test_a_file_left_on_its_old_url_by_a_stopped_run_is_moved_on_the_next(self):
		task, old = self.copied("recFake0054", "Ảnh kết quả", "result.png", photo())
		self.assertEqual(self.recompress(dry_run=0)["replaced"], 1)
		(file,) = self.files_of(task)
		frappe.db.set_value("File", file.name, "file_url", old)  # the map line written, the commit never made
		self.assertEqual(copy.verify(str(self.map_folder))["files_on_old_urls"], 1)
		puts = self.r2.calls.count(("PUT", storage.object_key(file.file_url)))
		self.assertEqual(self.recompress(dry_run=0)["replaced"], 1)
		self.assertEqual(self.files_of(task)[0].file_url, file.file_url)
		self.assertEqual(self.r2.calls.count(("PUT", storage.object_key(file.file_url))), puts)  # stored once

	def test_phase_two_marks_only_old_objects_no_file_points_at(self):
		_, old = self.copied("recFake0055", "Ảnh kết quả", "result.png", photo())
		_, kept_old = self.copied("recFake0056", "Ảnh kết quả", "other.png", photo())
		self.recompress(dry_run=0)
		other = frappe.get_doc(
			{"doctype": "File", "file_name": "x.png", "file_url": kept_old, "is_private": 1}
		)  # another File still on an old object
		other.flags.copy_from_existing_file = True
		other.insert(ignore_permissions=True)

		planned = copy.purge(str(self.map_folder))
		self.assertEqual((planned["mode"], planned["marked"], planned["still_used"]), ("dry-run", 1, 1))
		self.assertFalse(marked(storage.object_key(old)))

		done = copy.purge(str(self.map_folder), dry_run=0)
		self.assertEqual((done["marked"], done["still_used"]), (1, 1))
		self.assertTrue(marked(storage.object_key(old)))
		self.assertFalse(marked(storage.object_key(kept_old)))
		self.assertIn(storage.object_key(old), self.r2.objects)  # removed a day later by remove_pending

	def test_a_site_without_r2_refuses(self):
		with patch.object(storage, "enabled", return_value=False), self.assertRaises(frappe.ValidationError):
			copy.recompress(str(self.map_folder), dry_run=0)
