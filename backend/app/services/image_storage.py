import logging
import os
from pathlib import Path
import re
from typing import Protocol
from uuid import uuid4

from botocore.exceptions import BotoCoreError, ClientError

from app.services.resolution_validation import (
    ValidatedImage,
    validate_resolution_image,
)
from app.services.officer_security_services import is_production_environment

logger = logging.getLogger(__name__)


class ImageStorageError(Exception):
    pass


class ImageStorageUnavailable(ImageStorageError):
    pass


class ImageStorage(Protocol):
    def save_image(self, image: ValidatedImage) -> str:
        """Store an already validated image and return an opaque reference."""
        ...

    def delete_image(self, reference: str) -> None:
        """Delete a previously stored image reference."""
        ...

    def create_read_url(self, reference: str, expires_in: int = 300) -> str:
        """Return a short-lived URL for a previously stored image."""
        ...


class FileSystemImageStorage:
    """Local adapter; replace with object storage without changing domain services."""

    def __init__(self, root: str | Path):
        if is_production_environment():
            raise ImageStorageUnavailable(
                "Filesystem image storage is only available outside production."
            )
        self.root = Path(root).resolve()

    def save_image(self, image: ValidatedImage) -> str:
        image = validate_resolution_image(image.content, image.content_type)

        reference = f"{uuid4().hex}{image.extension}"
        path = self.root / reference
        try:
            self.root.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as stored_file:
                stored_file.write(image.content)
        except OSError as exc:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                logger.exception("Unable to remove a partially stored resolution image.")
            raise ImageStorageError("Unable to store resolution image.") from exc
        return reference

    def delete_image(self, reference: str) -> None:
        if (
            not isinstance(reference, str)
            or not reference
            or Path(reference).name != reference
            or Path(reference).suffix not in {".jpg", ".png", ".webp"}
        ):
            raise ImageStorageError("Invalid image storage reference.")
        try:
            (self.root / reference).unlink(missing_ok=True)
        except OSError as exc:
            raise ImageStorageError("Unable to remove resolution image.") from exc

    def create_read_url(self, reference: str, expires_in: int = 300) -> str:
        del reference, expires_in
        raise ImageStorageUnavailable(
            "Filesystem image storage does not provide authorized remote access."
        )


class S3ImageStorage:
    OBJECT_KEY_PATTERN = re.compile(
        r"^resolutions/[0-9a-f]{32}\.(?:jpg|png|webp)$"
    )

    def __init__(self, client, bucket_name: str):
        self.client = client
        self.bucket_name = bucket_name

    @classmethod
    def from_environment(cls):
        bucket_name = os.getenv("S3_BUCKET_NAME", "").strip()
        region = os.getenv("AWS_REGION", "").strip()
        access_key = os.getenv("AWS_ACCESS_KEY_ID", "").strip()
        secret_key = os.getenv("AWS_SECRET_ACCESS_KEY", "").strip()
        session_token = os.getenv("AWS_SESSION_TOKEN", "").strip()

        if not bucket_name or not region:
            raise ImageStorageUnavailable(
                "S3_BUCKET_NAME and AWS_REGION are required for image storage."
            )
        if bool(access_key) != bool(secret_key):
            raise ImageStorageUnavailable(
                "Both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be configured together."
            )
        if session_token and not access_key:
            raise ImageStorageUnavailable(
                "AWS_SESSION_TOKEN requires explicit AWS access key credentials."
            )

        try:
            import boto3

            client_args = {"region_name": region}
            if access_key:
                client_args["aws_access_key_id"] = access_key
                client_args["aws_secret_access_key"] = secret_key
            if session_token:
                client_args["aws_session_token"] = session_token
            return cls(boto3.client("s3", **client_args), bucket_name)
        except ImageStorageUnavailable:
            raise
        except Exception as exc:
            logger.exception("Unable to initialize S3 image storage.")
            raise ImageStorageUnavailable(
                "S3 image storage is unavailable."
            ) from exc

    def check_bucket_access(self) -> None:
        try:
            self.client.head_bucket(Bucket=self.bucket_name)
            settings = self.client.get_public_access_block(
                Bucket=self.bucket_name
            )["PublicAccessBlockConfiguration"]
            if not all(
                settings.get(setting) is True
                for setting in (
                    "BlockPublicAcls",
                    "IgnorePublicAcls",
                    "BlockPublicPolicy",
                    "RestrictPublicBuckets",
                )
            ):
                raise ImageStorageUnavailable(
                    "S3 bucket public access must be fully blocked."
                )
        except ImageStorageUnavailable:
            raise
        except (BotoCoreError, ClientError, KeyError) as exc:
            logger.exception("Unable to access the configured private S3 bucket.")
            raise ImageStorageUnavailable(
                "Configured S3 image bucket is unavailable."
            ) from exc

    def save_image(self, image: ValidatedImage) -> str:
        image = validate_resolution_image(image.content, image.content_type)
        reference = f"resolutions/{uuid4().hex}{image.extension}"
        try:
            self.client.put_object(
                Bucket=self.bucket_name,
                Key=reference,
                Body=image.content,
                ContentLength=len(image.content),
                ContentType=image.content_type,
                ServerSideEncryption="AES256",
            )
        except (BotoCoreError, ClientError) as exc:
            logger.exception("Unable to upload resolution image to S3.")
            raise ImageStorageUnavailable(
                "Unable to store resolution image."
            ) from exc
        return reference

    def delete_image(self, reference: str) -> None:
        self._validate_reference(reference)
        try:
            self.client.delete_object(Bucket=self.bucket_name, Key=reference)
        except (BotoCoreError, ClientError) as exc:
            logger.exception("Unable to remove resolution image from S3.")
            raise ImageStorageUnavailable(
                "Unable to remove resolution image."
            ) from exc

    def create_read_url(self, reference: str, expires_in: int = 300) -> str:
        self._validate_reference(reference)
        if not 30 <= expires_in <= 900:
            raise ImageStorageError("Presigned URL expiry must be 30 to 900 seconds.")
        try:
            return self.client.generate_presigned_url(
                "get_object",
                Params={"Bucket": self.bucket_name, "Key": reference},
                ExpiresIn=expires_in,
            )
        except (BotoCoreError, ClientError) as exc:
            logger.exception("Unable to create resolution image access URL.")
            raise ImageStorageUnavailable(
                "Unable to create resolution image access URL."
            ) from exc

    @classmethod
    def _validate_reference(cls, reference: str) -> None:
        if not isinstance(reference, str) or not cls.OBJECT_KEY_PATTERN.fullmatch(reference):
            raise ImageStorageError("Invalid image storage reference.")


def create_resolution_image_storage() -> ImageStorage:
    if is_production_environment():
        return S3ImageStorage.from_environment()
    root = os.getenv(
        "RESOLUTION_IMAGE_DIRECTORY",
        str(Path(__file__).resolve().parents[2] / ".local-resolutions"),
    )
    return FileSystemImageStorage(root)
