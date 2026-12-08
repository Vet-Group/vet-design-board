"""Smaller copies of the files the Lark copy brings in (`lark_board_attachments`), as the owner decided on 07/12/2026.
Only Lark-imported attachments: a file uploaded on the ERP is never passed through here.

- `kind(name, head)`: only images and videos are copied, told by their first bytes, and never a file whose extension
  is a design source (`SOURCE_EXTENSIONS`). A Photoshop, Illustrator or PDF file, any other design source and anything
  else is None: it is not copied, its task keeps its Lark link and the originals live in the NAS or Drive ("Link kết
  quả").
- `image(data)`: a still JPEG, PNG, WebP, TIFF or BMP becomes a WebP at `QUALITY`, its long edge at most `LONG_EDGE`
  (never enlarged), turned upright by its EXIF orientation, its transparency and its RGB ICC profile kept; a CMYK image
  is turned to sRGB through its own profile. EXIF and XMP are not kept. Any other image (GIF, an animation, HEIC, more
  than `MAX_PIXELS` decoded, unreadable) is kept as it is.
- `video(src, ffmpeg, dst)`: an MP4, H.264 at `CRF`, its short side at most `SHORT_SIDE` (never enlarged), AAC sound,
  the index at the front (`+faststart`), metadata dropped, at low priority.
- A copy that is not smaller than its original is dropped and the original kept. The same file and settings give the
  same bytes (`+bitexact`, a fixed thread count), so a rerun finds the object an earlier run stored.

No Frappe here: it runs in the worker threads of a copy, where `frappe.local` is not set up.
"""

import io
import os
import shutil
import subprocess
import warnings
from pathlib import Path

from PIL import Image, ImageCms

IMAGE, VIDEO = "image", "video"
# The extensions of design sources and archives, never copied whatever their bytes (kept in step with
# `scripts/legacy/lark_attachments.SOURCE_EXTENSIONS`, which skips them before the download).
SOURCE_EXTENSIONS = frozenset(
	{
		".psd",
		".psb",
		".ai",
		".pdf",
		".eps",
		".indd",
		".idml",
		".cdr",
		".svg",
		".sketch",
		".fig",
		".xd",
		".afdesign",
	}
	| {".zip", ".rar", ".7z"}
)
HEAD = 16  # the bytes `kind` reads
STILL = frozenset({"JPEG", "PNG", "WEBP", "TIFF", "BMP"})
QUALITY = 85
LONG_EDGE = 3000
MAX_PIXELS = 100_000_000  # decoded, about 400 MB as RGBA; a larger image is kept as it is
SHORT_SIDE = 720
CRF = 26
PRESET = "medium"
THREADS = 2  # per video; fixed, so the same video gives the same bytes
VIDEO_SECONDS = 2 * 3600
# The short side down to SHORT_SIDE, even (H.264 in 4:2:0 needs it), never up; iw/ih are after the rotation.
SCALE = (
	f"scale=w='if(lte(iw,ih),trunc(min(iw,{SHORT_SIDE})/2)*2,-2)'"
	f":h='if(lte(iw,ih),-2,trunc(min(ih,{SHORT_SIDE})/2)*2)'"
)
ORIENTATION = 0x0112  # the EXIF tag
UPRIGHT = dict(
	zip(
		range(2, 9),
		(
			Image.Transpose.FLIP_LEFT_RIGHT,
			Image.Transpose.ROTATE_180,
			Image.Transpose.FLIP_TOP_BOTTOM,
			Image.Transpose.TRANSPOSE,
			Image.Transpose.ROTATE_270,
			Image.Transpose.TRANSVERSE,
			Image.Transpose.ROTATE_90,
		),
		strict=True,
	)
)
ENCODE = (
	f"-c:v libx264 -preset {PRESET} -crf {CRF} -pix_fmt yuv420p -threads {THREADS} -c:a aac -b:a 128k"
	" -map_metadata -1 -map_chapters -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact"
	" -movflags +faststart -f mp4"
)
HEIF_BRANDS = (b"heic", b"heix", b"hevc", b"mif1", b"msf1", b"avif", b"avis")


def kind(name: str | None, head: bytes) -> str | None:
	"""IMAGE, VIDEO or None (not copied) for a file named `name` that starts with `head`."""
	if os.path.splitext(name or "")[1].lower() in SOURCE_EXTENSIONS:
		return None
	if (
		head[:3] == b"\xff\xd8\xff"
		or head[:8] == b"\x89PNG\r\n\x1a\n"
		or head[:4] in (b"II*\x00", b"MM\x00*")
		or head[:2] == b"BM"
		or head[:6] in (b"GIF87a", b"GIF89a")
		or (head[:4] == b"RIFF" and head[8:12] == b"WEBP")
	):
		return IMAGE
	if head[4:8] == b"ftyp":
		return IMAGE if head[8:12] in HEIF_BRANDS else VIDEO
	if (
		head[4:8] in (b"moov", b"mdat", b"wide", b"free", b"skip")  # an old QuickTime file
		or head[:4] == b"\x1aE\xdf\xa3"  # Matroska, WebM
		or (head[:4] == b"RIFF" and head[8:12] == b"AVI ")
		or head[:3] == b"FLV"
		or head[:4] == b"\x30\x26\xb2\x75"  # ASF, WMV
	):
		return VIDEO
	return None


def image(data: bytes) -> bytes | None:
	"""The WebP of a still image, or None to keep the original."""
	try:
		with warnings.catch_warnings():
			warnings.simplefilter("ignore", Image.DecompressionBombWarning)  # MAX_PIXELS below is the cap
			with Image.open(io.BytesIO(data)) as opened:
				if opened.format not in STILL or getattr(opened, "n_frames", 1) > 1:
					return None
				if opened.format == "JPEG":
					opened.draft(
						opened.mode, (LONG_EDGE, LONG_EDGE)
					)  # decoded at 1/2, 1/4, 1/8 while not below it
				if opened.width * opened.height > MAX_PIXELS:
					return None
				opened.load()
				out = _webp(opened)
	except (Image.DecompressionBombError, OSError, SyntaxError, ValueError, ImageCms.PyCMSError):
		return None
	return out if len(out) < len(data) else None


def _webp(opened: Image.Image) -> bytes:
	icc, orientation = opened.info.get("icc_profile") or None, opened.getexif().get(ORIENTATION)
	image, alpha = opened, opened.mode in ("RGBA", "LA", "PA", "RGBa", "La") or "transparency" in opened.info
	if image.mode == "CMYK":
		if icc:
			source = ImageCms.ImageCmsProfile(io.BytesIO(icc))
			image = ImageCms.profileToProfile(image, source, ImageCms.createProfile("sRGB"), outputMode="RGB")
		else:
			image = image.convert("RGB")
		icc = None  # sRGB now, the WebP default
	elif (
		image.mode.startswith("I") or image.mode == "F"
	):  # 16 or 32 bit grey: to 8 bits, or it comes out white
		image = image.convert("I").point(lambda v: v / 256).convert("L")
	if image.mode not in ("RGB", "RGBA", "P"):
		icc = None  # a grey or Lab profile would be wrong on the RGB the WebP holds
	image = image.convert("RGBA" if alpha else "RGB")
	image.thumbnail((LONG_EDGE, LONG_EDGE), Image.Resampling.LANCZOS)
	if orientation in UPRIGHT:  # read before the conversion, which drops a TIFF's own tags
		image = image.transpose(UPRIGHT[orientation])
	out = io.BytesIO()
	options = {"icc_profile": icc} if icc else {}
	image.save(out, "WEBP", quality=QUALITY, method=4, exif=b"", xmp=b"", **options)
	return out.getvalue()


def video(src: Path, ffmpeg: str, dst: Path) -> bool:
	"""Write the MP4 of the video at `src` to `dst`; False to keep the original (ffmpeg failed, or no smaller)."""
	# The site keeps answering while it encodes.
	nice = ["nice", "-n", "10"] if os.name == "posix" and shutil.which("nice") else []
	command = [
		*nice,
		ffmpeg,
		"-nostdin",
		"-v",
		"error",
		"-y",
		"-i",
		str(src),
		"-map",
		"0:v:0",
		"-map",
		"0:a:0?",
	]
	command += ["-vf", SCALE, *ENCODE.split(), str(dst)]
	try:
		done = subprocess.run(command, capture_output=True, timeout=VIDEO_SECONDS, check=False)
	except subprocess.TimeoutExpired:
		return False
	return done.returncode == 0 and dst.is_file() and 0 < dst.stat().st_size < src.stat().st_size


def check(ffmpeg: str | None = None) -> dict:
	"""What this process can do: a WebP written, and the `ffmpeg` given run with libx264 (before a copy starts)."""
	out = io.BytesIO()
	Image.new("RGB", (8, 8)).save(out, "WEBP")
	found = {
		"webp": out.getvalue()[8:12] == b"WEBP",
		"cms": bool(ImageCms.createProfile("sRGB")),
		"ffmpeg": False,
	}
	if ffmpeg:
		try:
			done = subprocess.run(
				[ffmpeg, "-hide_banner", "-encoders"], capture_output=True, timeout=60, check=False
			)
			found["ffmpeg"] = done.returncode == 0 and b"libx264" in done.stdout
		except OSError:
			pass
	return found
