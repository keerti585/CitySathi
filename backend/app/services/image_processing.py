import io

from PIL import Image, ImageOps, UnidentifiedImageError


SUPPORTED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_STORED_IMAGE_DIMENSION = 1600


class InvalidComplaintImage(ValueError):
    pass


def prepare_compressed_complaint_image(image_bytes: bytes) -> tuple[bytes, str, str]:
    if not isinstance(image_bytes, (bytes, bytearray)) or not image_bytes:
        raise InvalidComplaintImage("Please upload an image.")

    try:
        with Image.open(io.BytesIO(image_bytes)) as probe:
            image_format = probe.format
            probe.verify()
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InvalidComplaintImage("The uploaded image is invalid or corrupted.") from exc

    if image_format not in SUPPORTED_IMAGE_FORMATS:
        raise InvalidComplaintImage("Only JPEG, PNG and WEBP images are supported.")

    try:
        with Image.open(io.BytesIO(image_bytes)) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")

            width, height = image.size
            longest_side = max(width, height)
            if longest_side > MAX_STORED_IMAGE_DIMENSION:
                scale = MAX_STORED_IMAGE_DIMENSION / longest_side
                image = image.resize(
                    (
                        max(1, round(width * scale)),
                        max(1, round(height * scale)),
                    ),
                    Image.Resampling.LANCZOS,
                )

            output = io.BytesIO()
            image.save(
                output,
                format="JPEG",
                quality=85,
                optimize=True,
                progressive=True,
            )
            return output.getvalue(), "image/jpeg", "complaint-image.jpg"
    except (OSError, ValueError) as exc:
        raise InvalidComplaintImage("The uploaded image could not be processed.") from exc
