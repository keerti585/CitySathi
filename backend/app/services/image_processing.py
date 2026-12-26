import io
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError


SUPPORTED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_STORED_IMAGE_DIMENSION = 1920
MAX_INPUT_IMAGE_PIXELS = 40_000_000
MAX_STORED_IMAGE_BYTES = 2 * 1024 * 1024


class InvalidComplaintImage(ValueError):
    pass


def _output_details(image_format: str) -> tuple[str, str]:
    if image_format == "WEBP":
        return "image/webp", "complaint-image.webp"
    return "image/jpeg", "complaint-image.jpg"


def _encode_compressed_image(
    image: Image.Image,
    *,
    preserve_alpha: bool,
    source_format: str,
) -> tuple[bytes, str, str]:
    output_format = "WEBP" if preserve_alpha or source_format == "WEBP" else "JPEG"
    content_type, filename = _output_details(output_format)
    converted = image.convert("RGBA" if preserve_alpha else "RGB")

    for quality in (85, 78, 70, 62, 55):
        output = io.BytesIO()
        options = {"quality": quality, "optimize": True}
        if output_format == "WEBP":
            options["method"] = 4
        else:
            options["progressive"] = True
        converted.save(output, format=output_format, **options)
        compressed = output.getvalue()
        if len(compressed) <= MAX_STORED_IMAGE_BYTES or quality == 55:
            return compressed, content_type, filename

    raise InvalidComplaintImage("The uploaded image could not be processed.")


def prepare_compressed_complaint_image(image_bytes: bytes) -> tuple[bytes, str, str]:
    if not isinstance(image_bytes, (bytes, bytearray)) or not image_bytes:
        raise InvalidComplaintImage("Please upload an image.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(image_bytes)) as probe:
                image_format = probe.format
                width, height = probe.size
                if width <= 0 or height <= 0 or width * height > MAX_INPUT_IMAGE_PIXELS:
                    raise InvalidComplaintImage(
                        "The uploaded image dimensions are too large to process safely."
                    )
                probe.verify()
    except InvalidComplaintImage:
        raise
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        UnidentifiedImageError,
        OSError,
        ValueError,
    ) as exc:
        raise InvalidComplaintImage(
            "The uploaded image is invalid, corrupted, or too large to process safely."
        ) from exc

    if image_format not in SUPPORTED_IMAGE_FORMATS:
        raise InvalidComplaintImage("Only JPEG, PNG and WEBP images are supported.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(image_bytes)) as opened:
                orientation = opened.getexif().get(274, 1)
                opened.load()
                has_alpha = (
                    "A" in opened.getbands()
                    or "transparency" in opened.info
                )
                image = ImageOps.exif_transpose(opened)

                width, height = image.size
                longest_side = max(width, height)
                needs_resize = longest_side > MAX_STORED_IMAGE_DIMENSION
                needs_reencode = (
                    needs_resize
                    or len(image_bytes) > MAX_STORED_IMAGE_BYTES
                    or orientation not in (None, 1)
                )
                if not needs_reencode:
                    content_type = {
                        "JPEG": "image/jpeg",
                        "PNG": "image/png",
                        "WEBP": "image/webp",
                    }[image_format]
                    filename = {
                        "JPEG": "complaint-image.jpg",
                        "PNG": "complaint-image.png",
                        "WEBP": "complaint-image.webp",
                    }[image_format]
                    return bytes(image_bytes), content_type, filename

                if needs_resize:
                    scale = MAX_STORED_IMAGE_DIMENSION / longest_side
                    image = image.resize(
                        (
                            max(1, round(width * scale)),
                            max(1, round(height * scale)),
                        ),
                        Image.Resampling.LANCZOS,
                    )

                return _encode_compressed_image(
                    image,
                    preserve_alpha=has_alpha,
                    source_format=image_format,
                )
    except InvalidComplaintImage:
        raise
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise InvalidComplaintImage(
            "The uploaded image could not be processed safely."
        ) from exc
