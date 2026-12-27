import warnings
from dataclasses import dataclass
from io import BytesIO
import struct

from PIL import Image, UnidentifiedImageError


MAX_RESOLUTION_IMAGE_BYTES = 5 * 1024 * 1024
MAX_RESOLUTION_REMARKS_LENGTH = 2000
SUPPORTED_IMAGE_TYPES = {
    "image/jpeg": ("JPEG", ".jpg"),
    "image/png": ("PNG", ".png"),
    "image/webp": ("WEBP", ".webp"),
}


class ResolutionValidationError(ValueError):
    pass


@dataclass(frozen=True)
class ValidatedImage:
    content: bytes
    content_type: str
    extension: str


def validate_resolution_remarks(remarks: str | None) -> str:
    if remarks is None:
        return ""
    if not isinstance(remarks, str):
        raise ResolutionValidationError("Resolution remarks must be text.")

    normalized = remarks.strip()
    if len(normalized) > MAX_RESOLUTION_REMARKS_LENGTH:
        raise ResolutionValidationError(
            f"Resolution remarks must not exceed {MAX_RESOLUTION_REMARKS_LENGTH} characters."
        )
    return normalized


def validate_resolution_image(content: bytes, content_type: str) -> ValidatedImage:
    if not isinstance(content, bytes) or not content:
        raise ResolutionValidationError("A resolution image is required.")
    if len(content) > MAX_RESOLUTION_IMAGE_BYTES:
        raise ResolutionValidationError(
            f"Resolution image must not exceed {MAX_RESOLUTION_IMAGE_BYTES} bytes."
        )

    if not isinstance(content_type, str):
        raise ResolutionValidationError("Resolution image type is required.")

    normalized_type = content_type.strip().lower()
    expected_format = SUPPORTED_IMAGE_TYPES.get(normalized_type)
    if expected_format is None:
        raise ResolutionValidationError(
            "Resolution image must be JPEG, PNG, or WebP."
        )

    try:
        with BytesIO(content) as image_buffer:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(image_buffer) as image:
                    actual_format = image.format
                    image.verify()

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
        ImportError,
    ) as exc:
        raise ResolutionValidationError("Resolution image is invalid.") from exc

    if actual_format != expected_format[0]:
        raise ResolutionValidationError(
            "Resolution image content does not match its declared file type."
        )

    return ValidatedImage(
        content=content,
        content_type=normalized_type,
        extension=expected_format[1],
    )
