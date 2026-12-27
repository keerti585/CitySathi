import io
import struct
import threading
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError


SUPPORTED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_STORED_IMAGE_DIMENSION = 1920
MAX_INPUT_IMAGE_SIDE = 1920
MAX_INPUT_IMAGE_PIXELS = 3_686_400
MAX_STORED_IMAGE_BYTES = 2 * 1024 * 1024
IMAGE_PROCESSING_SLOT_TIMEOUT_SECONDS = 10

_image_processing_slots = threading.BoundedSemaphore(2)


class InvalidComplaintImage(ValueError):
    pass


class ImageProcessingOverloaded(RuntimeError):
    pass


def validate_image_dimensions(image_bytes: bytes) -> tuple[str, int, int]:
    if not isinstance(image_bytes, (bytes, bytearray)) or not image_bytes:
        raise InvalidComplaintImage("Please upload an image.")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with io.BytesIO(image_bytes) as probe_buffer:
                with Image.open(probe_buffer) as probe:
                    image_format = probe.format
                    width, height = probe.size
                    probe.verify()
            with io.BytesIO(image_bytes) as metadata_buffer:
                with Image.open(metadata_buffer) as metadata_probe:
                    orientation = metadata_probe.getexif().get(274, 1)
        if orientation in (5, 6, 7, 8):
            width, height = height, width
        if (
            width <= 0
            or height <= 0
            or max(width, height) > MAX_INPUT_IMAGE_SIDE
            or width * height > MAX_INPUT_IMAGE_PIXELS
        ):
            raise InvalidComplaintImage(
                "The uploaded image dimensions are too large to process safely."
            )
    except InvalidComplaintImage:
        raise
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        ValueError,
        EOFError,
        IndexError,
        struct.error,
    ) as exc:
        raise InvalidComplaintImage(
            "The uploaded image is invalid, corrupted, or too large to process safely."
        ) from exc

    if image_format not in SUPPORTED_IMAGE_FORMATS:
        raise InvalidComplaintImage("Only JPEG, PNG and WEBP images are supported.")
    return image_format, width, height


def _output_details(image_format: str) -> tuple[str, str]:
    if image_format == "WEBP":
        return "image/webp", "complaint-image.webp"
    return "image/jpeg", "complaint-image.jpg"


def decode_rgb_image(image_bytes: bytes) -> Image.Image:
    if not _image_processing_slots.acquire(
        timeout=IMAGE_PROCESSING_SLOT_TIMEOUT_SECONDS
    ):
        raise ImageProcessingOverloaded(
            "Image processing is temporarily overloaded. Please try again."
        )
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with io.BytesIO(image_bytes) as image_buffer:
                with Image.open(image_buffer) as opened:
                    opened.load()
                    return opened.convert("RGB")
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        ValueError,
        EOFError,
        IndexError,
        struct.error,
    ) as exc:
        raise InvalidComplaintImage(
            "The uploaded image is invalid, corrupted, or too large to process safely."
        ) from exc
    finally:
        _image_processing_slots.release()


def _encode_compressed_image(
    image: Image.Image,
    *,
    preserve_alpha: bool,
    source_format: str,
) -> tuple[bytes, str, str]:
    output_format = "WEBP" if preserve_alpha or source_format == "WEBP" else "JPEG"
    content_type, filename = _output_details(output_format)
    converted = image.convert("RGBA" if preserve_alpha else "RGB")
    try:
        for quality in (85, 78, 70, 62, 55):
            with io.BytesIO() as output:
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
    finally:
        converted.close()


def prepare_compressed_complaint_image(image_bytes: bytes) -> tuple[bytes, str, str]:
    if not _image_processing_slots.acquire(
        timeout=IMAGE_PROCESSING_SLOT_TIMEOUT_SECONDS
    ):
        raise ImageProcessingOverloaded(
            "Image processing is temporarily overloaded. Please try again."
        )
    try:
        image_format, _, _ = validate_image_dimensions(image_bytes)

        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with io.BytesIO(image_bytes) as image_buffer:
                    with Image.open(image_buffer) as opened:
                        orientation = opened.getexif().get(274, 1)
                        opened.load()
                        has_alpha = (
                            "A" in opened.getbands()
                            or "transparency" in opened.info
                        )
                        with ImageOps.exif_transpose(opened) as image:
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
                                resized = image.resize(
                                    (
                                        max(1, round(width * scale)),
                                        max(1, round(height * scale)),
                                    ),
                                    Image.Resampling.LANCZOS,
                                )
                                try:
                                    return _encode_compressed_image(
                                        resized,
                                        preserve_alpha=has_alpha,
                                        source_format=image_format,
                                    )
                                finally:
                                    resized.close()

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
            SyntaxError,
            ValueError,
            EOFError,
            IndexError,
            struct.error,
        ) as exc:
            raise InvalidComplaintImage(
                "The uploaded image could not be processed safely."
            ) from exc
    finally:
        _image_processing_slots.release()
