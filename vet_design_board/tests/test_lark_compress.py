"""The smaller copies of the Lark files, on images and videos made here; no Frappe. The video cases need `ffmpeg` on PATH
and are reported skipped without it (the CI image has none; a dev machine has it, and the production run checks its
own with `lark_compress.check` before it starts)."""

import io
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageCms

from vet_erp.vet_design import lark_compress as lc

FFMPEG = shutil.which("ffmpeg")


def encoded(image: Image.Image, fmt: str, **options) -> bytes:
	out = io.BytesIO()
	image.save(out, fmt, **options)
	return out.getvalue()


def noise(size: tuple[int, int], mode: str = "RGB") -> Image.Image:
	"""Detail a lossless format keeps at full size, so its WebP is smaller."""
	return Image.effect_noise(size, 64).convert(mode)


def opened(data: bytes) -> Image.Image:
	image = Image.open(io.BytesIO(data))
	image.load()
	return image


class TestKind(unittest.TestCase):
	def test_images_and_videos_by_their_bytes_and_design_sources_never(self):
		jpeg = encoded(Image.new("RGB", (4, 4)), "JPEG")
		cases = {
			("a.jpg", jpeg): lc.IMAGE,
			("no extension", jpeg): lc.IMAGE,
			("a.png", encoded(Image.new("RGB", (4, 4)), "PNG")): lc.IMAGE,
			("a.tif", b"II*\x00" + bytes(12)): lc.IMAGE,
			("a.heic", b"\x00\x00\x00\x18ftypheic" + bytes(4)): lc.IMAGE,
			("a.mp4", b"\x00\x00\x00\x18ftypmp42" + bytes(4)): lc.VIDEO,
			("a.mov", b"\x00\x00\x00\x14ftypqt  " + bytes(4)): lc.VIDEO,
			("a.webm", b"\x1aE\xdf\xa3" + bytes(12)): lc.VIDEO,
			("a.psd", b"8BPS" + bytes(12)): None,
			("a.ai", b"%PDF-1.6" + bytes(8)): None,
			("a.pdf", b"%PDF-1.4" + bytes(8)): None,
			("a.txt", b"hello there....."): None,
			# a JPEG named as a source, or a source named as a JPEG: either way not copied
			("a.psd", jpeg): None,
			("a.jpg", b"8BPS" + bytes(12)): None,
			("a.zip", jpeg): None,
		}
		for (name, data), expected in cases.items():
			with self.subTest(name=name, head=data[:8]):
				self.assertEqual(lc.kind(name, data[: lc.HEAD]), expected)


class TestImage(unittest.TestCase):
	def test_a_large_photo_becomes_a_webp_within_the_long_edge(self):
		data = encoded(noise((4000, 2400)), "PNG")
		out = lc.image(data)
		self.assertIsNotNone(out)
		self.assertLess(len(out), len(data))
		image = opened(out)
		self.assertEqual((image.format, image.size), ("WEBP", (3000, 1800)))

	def test_a_small_image_is_never_enlarged(self):
		image = opened(lc.image(encoded(noise((600, 400)), "PNG")))
		self.assertEqual(image.size, (600, 400))

	def test_the_exif_orientation_is_applied_and_not_kept(self):
		exif = Image.Exif()
		exif[lc.ORIENTATION] = 6  # shot rotated: shown turned a quarter clockwise
		source = noise((800, 400))
		source.paste((255, 0, 0), (0, 0, 100, 100))  # red at the top left as stored
		data = encoded(source, "PNG", exif=exif)
		image = opened(lc.image(data))
		self.assertEqual(image.size, (400, 800))
		self.assertEqual(image.getexif().get(lc.ORIENTATION), None)
		red, green, blue = image.convert("RGB").getpixel((350, 50))  # now at the top right
		self.assertGreater(red, 200)
		self.assertLess(max(green, blue), 80)

	def test_the_orientation_of_a_tiff_is_applied(self):
		source = noise((800, 400))
		data = encoded(source, "TIFF", tiffinfo={lc.ORIENTATION: 8})
		self.assertEqual(opened(lc.image(data)).size, (400, 800))

	def test_transparency_is_kept(self):
		source = noise((800, 600), "RGBA")
		source.putalpha(Image.linear_gradient("L").resize((800, 600)))
		image = opened(lc.image(encoded(source, "PNG")))
		self.assertEqual(image.mode, "RGBA")
		self.assertLess(image.getpixel((10, 1))[3], 20)

	def test_a_palette_with_a_transparent_colour_keeps_it(self):
		source = noise((800, 600)).quantize(200)
		source.paste(0, (0, 0, 50, 50))
		image = opened(lc.image(encoded(source, "PNG", transparency=0)))
		self.assertEqual(image.mode, "RGBA")
		self.assertEqual(image.getpixel((10, 10))[3], 0)

	def test_the_icc_profile_of_an_rgb_image_is_kept(self):
		icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
		image = opened(lc.image(encoded(noise((800, 600)), "PNG", icc_profile=icc)))
		self.assertEqual(image.info.get("icc_profile"), icc)

	def test_a_cmyk_image_becomes_rgb_with_the_right_colour(self):
		source = Image.new("CMYK", (800, 600), (0, 255, 255, 0))  # red ink
		source.paste(noise((400, 600)).convert("CMYK"), (400, 0))
		image = opened(lc.image(encoded(source, "TIFF")))
		self.assertEqual(image.mode, "RGB")
		red, green, blue = image.getpixel((100, 100))
		self.assertGreater(red, 200)
		self.assertLess(max(green, blue), 60)

	def test_a_cmyk_image_whose_profile_does_not_fit_is_kept_as_it_is(self):
		icc = ImageCms.ImageCmsProfile(
			ImageCms.createProfile("sRGB")
		).tobytes()  # an RGB profile on CMYK pixels
		data = encoded(noise((800, 600)).convert("CMYK"), "JPEG", icc_profile=icc, quality=100)
		self.assertIsNone(lc.image(data))

	def test_sixteen_bit_grey_stays_grey_not_white(self):
		source = Image.linear_gradient("L").resize((600, 600)).convert("I;16")
		source = source.point(lambda v: v * 256)
		image = opened(lc.image(encoded(source, "PNG")))
		self.assertLess(image.convert("L").getpixel((300, 5)), 30)

	def test_an_image_that_does_not_get_smaller_is_kept(self):
		self.assertIsNone(lc.image(encoded(Image.new("RGB", (64, 64)), "WEBP", quality=10)))

	def test_a_gif_an_animation_and_unreadable_bytes_are_kept(self):
		frames = [noise((200, 200)), noise((200, 200))]
		animated = encoded(frames[0], "PNG", save_all=True, append_images=frames[1:])
		for data in (encoded(noise((600, 400)), "GIF"), animated, b"\xff\xd8\xff" + bytes(500)):
			with self.subTest(head=data[:8]):
				self.assertIsNone(lc.image(data))

	def test_an_image_above_the_pixel_cap_is_kept(self):
		data = encoded(Image.new("L", (12000, 9000)), "PNG")  # 108 MP decoded; small on disk
		self.assertIsNone(lc.image(data))

	def test_a_large_jpeg_is_decoded_small_and_still_reaches_the_long_edge(self):
		data = encoded(
			noise((12000, 9000)), "JPEG", quality=95
		)  # above the cap at full size, not once drafted
		image = opened(lc.image(data))
		self.assertEqual(max(image.size), lc.LONG_EDGE)

	def test_the_same_image_gives_the_same_bytes(self):
		data = encoded(noise((1200, 900)), "PNG")
		self.assertEqual(lc.image(data), lc.image(data))


class TestVideo(unittest.TestCase):
	def setUp(self):
		if not FFMPEG:
			self.skipTest("ffmpeg is not on PATH")  # reported, not hidden (module docstring)
		self.folder = Path(tempfile.mkdtemp())
		self.addCleanup(shutil.rmtree, self.folder, True)

	def clip(self, size: str, name: str = "in.mov") -> Path:
		"""Two seconds with sound, coded big (near lossless) like a camera's file."""
		path = self.folder / name
		subprocess.run(
			[
				FFMPEG,
				"-v",
				"error",
				"-f",
				"lavfi",
				"-i",
				f"testsrc2=size={size}:rate=25:duration=2",
				"-f",
				"lavfi",
				"-i",
				"sine=duration=2",
				"-c:v",
				"libx264",
				"-crf",
				"2",
				"-c:a",
				"aac",
				"-shortest",
				str(path),
			],
			check=True,
		)
		return path

	def size_of(self, path: Path) -> tuple[int, int]:
		probe = subprocess.run([FFMPEG, "-i", str(path)], capture_output=True, text=True, check=False).stderr
		line = next(line for line in probe.splitlines() if "Video:" in line)
		width, height = (
			next(p for p in line.split(", ") if "x" in p and p.split("x")[0].strip().isdigit())
			.split()[0]
			.split("x")
		)
		return int(width), int(height)

	def test_a_full_hd_video_becomes_a_smaller_720p_mp4_and_the_same_one_each_time(self):
		src, first, second = self.clip("1920x1080"), self.folder / "a.mp4", self.folder / "b.mp4"
		self.assertTrue(lc.video(src, FFMPEG, first))
		self.assertTrue(lc.video(src, FFMPEG, second))
		self.assertLess(first.stat().st_size, src.stat().st_size)
		self.assertEqual(self.size_of(first), (1280, 720))
		self.assertEqual(first.read_bytes(), second.read_bytes())
		self.assertEqual(lc.kind("a.mp4", first.read_bytes()[: lc.HEAD]), lc.VIDEO)
		self.assertIn(b"moov", first.read_bytes()[:4096])  # +faststart: the index before the media

	def test_a_small_portrait_video_with_odd_sides_is_not_enlarged(self):
		src, out = self.clip("405x721"), self.folder / "out.mp4"
		self.assertTrue(lc.video(src, FFMPEG, out))
		self.assertEqual(self.size_of(out), (404, 720))

	def test_a_file_ffmpeg_cannot_read_is_kept(self):
		src = self.folder / "broken.mp4"
		src.write_bytes(b"\x00\x00\x00\x18ftypmp42" + bytes(5000))
		self.assertFalse(lc.video(src, FFMPEG, self.folder / "out.mp4"))

	def test_check_finds_webp_and_ffmpeg_with_x264(self):
		self.assertEqual(lc.check(FFMPEG), {"webp": True, "cms": True, "ffmpeg": True})


class TestCheck(unittest.TestCase):
	def test_check_without_ffmpeg(self):
		self.assertEqual(lc.check(None)["ffmpeg"], False)
		self.assertEqual(lc.check("/nowhere/ffmpeg")["ffmpeg"], False)
