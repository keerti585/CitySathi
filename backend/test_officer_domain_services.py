import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from app.services.image_storage import (
    FileSystemImageStorage,
    ImageStorageError,
    ImageStorageUnavailable,
    S3ImageStorage,
    create_resolution_image_storage,
)
from app.services.officer_complaint_service import (
    ComplaintStatus,
    ComplaintFilters,
    ComplaintUnavailableError,
    ComplaintUpdateConflictError,
    InvalidComplaintTransitionError,
    OfficerComplaintService,
    ResolutionRequiredError,
    ResolutionMetadata,
    validate_status_transition,
)
from app.services.officer_notification_service import (
    NewOfficerNotification,
    NotificationEvent,
    NotificationUnavailableError,
    OfficerNotification,
    OfficerNotificationService,
)
from app.services.resolution_validation import (
    MAX_RESOLUTION_IMAGE_BYTES,
    ResolutionValidationError,
    validate_resolution_image,
    validate_resolution_remarks,
)


def make_png() -> bytes:
    return make_image("PNG")


def make_image(image_format: str) -> bytes:
    from io import BytesIO

    output = BytesIO()
    Image.new("RGB", (2, 2), color="green").save(output, format=image_format)
    return output.getvalue()


class MemoryImageStorage:
    def __init__(self):
        self.images = {}

    def save_image(self, image):
        reference = f"image-{len(self.images) + 1}{image.extension}"
        self.images[reference] = image
        return reference

    def delete_image(self, reference):
        self.images.pop(reference, None)

    def create_read_url(self, reference, expires_in=300):
        return f"https://example.invalid/{reference}?expires={expires_in}"


class MemoryComplaintRepository:
    def __init__(self, status="Assigned"):
        self.status = status
        self.transitions = []
        self.resolutions = []
        self.update_result = True
        self.filters = None
        self.history = ["status event"]

    def list_assigned_complaints(self, officer_id, filters, limit, offset):
        self.filters = (officer_id, filters, limit, offset)
        return ["assigned complaint"]

    def get_assigned_complaint(self, complaint_id, officer_id):
        if self.get_assigned_status(complaint_id, officer_id) is None:
            return None
        return {"test-data-only": True}

    def list_assigned_history(self, complaint_id, officer_id):
        if self.get_assigned_status(complaint_id, officer_id) is None:
            return []
        return self.history

    def get_assigned_status(self, complaint_id, officer_id):
        if complaint_id != "complaint-1" or officer_id != "officer-1":
            return None
        return self.status

    def get_assigned_resolution_image_reference(self, complaint_id, officer_id):
        if self.get_assigned_status(complaint_id, officer_id) is None:
            return None
        return "resolution.png"

    def transition_assigned_complaint(
        self,
        complaint_id,
        officer_id,
        expected_status,
        new_status,
        changed_at,
    ):
        self.transitions.append((expected_status, new_status, changed_at))
        if not self.update_result or self.status != expected_status:
            return False
        self.status = new_status
        return True

    def resolve_assigned_complaint(
        self,
        complaint_id,
        officer_id,
        expected_status,
        resolution,
    ):
        self.resolutions.append((expected_status, resolution))
        if not self.update_result or self.status != expected_status:
            return False
        self.status = ComplaintStatus.RESOLVED.value
        return True


class MemoryNotificationRepository:
    def __init__(self):
        self.records = {}

    def list_for_officer(self, officer_id, unread_only=False):
        records = [
            record
            for record in self.records.values()
            if record.officer_id == officer_id
            and (not unread_only or not record.is_read)
        ]
        return records

    def create_for_officer(self, notification: NewOfficerNotification):
        notification_id = f"notification-{len(self.records) + 1}"
        record = OfficerNotification(
            id=notification_id,
            officer_id=notification.officer_id,
            event=notification.event,
            title=notification.title,
            message=notification.message,
            is_read=False,
            created_at=notification.created_at,
        )
        self.records[notification_id] = record
        return record

    def mark_read(self, notification_id, officer_id, read_at):
        record = self.records.get(notification_id)
        if record is None or record.officer_id != officer_id:
            return None
        updated = OfficerNotification(
            id=record.id,
            officer_id=record.officer_id,
            event=record.event,
            title=record.title,
            message=record.message,
            is_read=True,
            created_at=record.created_at,
        )
        self.records[notification_id] = updated
        return updated


class ComplaintDomainTests(unittest.TestCase):
    def test_only_requested_status_transitions_are_allowed(self):
        validate_status_transition("Assigned", "In Progress")
        validate_status_transition("In Progress", "Resolved")

        for current, target in (
            ("Assigned", "Resolved"),
            ("In Progress", "Assigned"),
            ("Resolved", "In Progress"),
            ("Unknown", "In Progress"),
        ):
            with self.subTest(current=current, target=target):
                with self.assertRaises(InvalidComplaintTransitionError):
                    validate_status_transition(current, target)

    def test_resolution_remarks_are_optional_and_trimmed(self):
        self.assertEqual(validate_resolution_remarks("  Fixed safely  "), "Fixed safely")
        for remarks in ("", "  ", None):
            with self.subTest(remarks=remarks):
                self.assertEqual(validate_resolution_remarks(remarks), "")

        with self.assertRaises(ResolutionValidationError):
            validate_resolution_remarks(123)

    def test_resolution_image_checks_size_declared_type_and_decoded_format(self):
        image_bytes = make_png()
        validated = validate_resolution_image(image_bytes, "IMAGE/PNG")
        self.assertEqual(validated.content, image_bytes)
        self.assertEqual(validated.content_type, "image/png")
        self.assertEqual(validated.extension, ".png")

        for image_format, content_type, extension in (
            ("JPEG", "image/jpeg", ".jpg"),
            ("WEBP", "image/webp", ".webp"),
        ):
            with self.subTest(image_format=image_format):
                image = validate_resolution_image(
                    make_image(image_format),
                    content_type,
                )
                self.assertEqual(image.extension, extension)

        invalid_images = (
            (image_bytes, "image/jpeg"),
            (b"not an image", "image/png"),
            (image_bytes[:-6], "image/png"),
            (b"", "image/png"),
            (image_bytes, "application/pdf"),
            (b"x" * (MAX_RESOLUTION_IMAGE_BYTES + 1), "image/png"),
        )
        for content, content_type in invalid_images:
            with self.subTest(content_type=content_type, size=len(content)):
                with self.assertRaises(ResolutionValidationError):
                    validate_resolution_image(content, content_type)

    def test_resolution_image_keeps_legacy_dimensions_without_complaint_caps(self):
        from io import BytesIO

        output = BytesIO()
        Image.new("RGB", (4000, 3000), color="blue").save(output, format="PNG")
        image_bytes = output.getvalue()
        self.assertLessEqual(len(image_bytes), MAX_RESOLUTION_IMAGE_BYTES)

        validated = validate_resolution_image(image_bytes, "image/png")
        self.assertEqual(validated.content, image_bytes)

    def test_status_update_is_assignment_scoped_and_resolution_requires_proof(self):
        repository = MemoryComplaintRepository()
        service = OfficerComplaintService(repository, MemoryImageStorage())

        with self.assertRaises(ComplaintUnavailableError):
            service.update_status("other-complaint", "officer-1", "In Progress")
        self.assertEqual(
            service.update_status("complaint-1", "officer-1", "In Progress"),
            "In Progress",
        )
        with self.assertRaises(ResolutionRequiredError):
            service.update_status("complaint-1", "officer-1", "Resolved")

    def test_complaint_queries_pass_filters_and_scope_to_officer(self):
        repository = MemoryComplaintRepository()
        service = OfficerComplaintService(repository, MemoryImageStorage())
        filters = ComplaintFilters(
            department="Roads",
            region="North",
            category="Pothole",
            status="Assigned",
        )

        self.assertEqual(
            service.list_assigned("officer-1", filters, limit=20, offset=10),
            ["assigned complaint"],
        )
        self.assertEqual(repository.filters, ("officer-1", filters, 20, 10))
        self.assertEqual(
            service.get_assigned("complaint-1", "officer-1"),
            {"test-data-only": True},
        )
        self.assertEqual(
            service.get_assigned_history("complaint-1", "officer-1"),
            ["status event"],
        )
        self.assertEqual(
            service.get_resolution_image_url("complaint-1", "officer-1"),
            "https://example.invalid/resolution.png?expires=300",
        )

        for invalid_filters in (
            ComplaintFilters(status="Pending"),
            ComplaintFilters(category=" " * 101),
        ):
            with self.subTest(filters=invalid_filters):
                with self.assertRaises(ValueError):
                    service.list_assigned("officer-1", invalid_filters)

        with self.assertRaises(ComplaintUnavailableError):
            service.get_assigned("complaint-2", "officer-1")
        with self.assertRaises(ComplaintUnavailableError):
            service.get_assigned_history("complaint-1", "officer-2")
        with self.assertRaises(ComplaintUnavailableError):
            service.get_resolution_image_url("complaint-1", "officer-2")

    def test_resolution_saves_remarks_image_and_delegates_atomic_history_write(self):
        repository = MemoryComplaintRepository(status="In Progress")
        storage = MemoryImageStorage()
        service = OfficerComplaintService(repository, storage)

        result = service.resolve(
            "complaint-1",
            "officer-1",
            "  Repair completed  ",
            make_png(),
            "image/png",
        )

        self.assertEqual(result, "Resolved")
        self.assertEqual(repository.status, "Resolved")
        self.assertEqual(repository.resolutions[0][0], "In Progress")
        resolution = repository.resolutions[0][1]
        self.assertIsInstance(resolution, ResolutionMetadata)
        self.assertEqual(resolution.remarks, "Repair completed")
        self.assertIn(resolution.image_reference, storage.images)
        self.assertEqual(resolution.image_content_type, "image/png")
        self.assertGreater(resolution.image_size_bytes, 0)

    def test_resolution_without_remarks_still_requires_and_saves_image(self):
        repository = MemoryComplaintRepository(status="In Progress")
        storage = MemoryImageStorage()
        service = OfficerComplaintService(repository, storage)

        with self.assertRaises(ResolutionValidationError):
            service.resolve(
                "complaint-1",
                "officer-1",
                "",
                b"",
                "image/png",
            )

        self.assertEqual(
            service.resolve(
                "complaint-1",
                "officer-1",
                "",
                make_png(),
                "image/png",
            ),
            "Resolved",
        )
        self.assertEqual(repository.resolutions[0][1].remarks, "")
        self.assertIn(repository.resolutions[0][1].image_reference, storage.images)

        self.assertIsInstance(repository.resolutions[0][1].resolved_at, datetime)
    def test_conflicting_resolution_cleans_up_unreferenced_image(self):
        repository = MemoryComplaintRepository(status="In Progress")
        repository.update_result = False
        storage = MemoryImageStorage()
        service = OfficerComplaintService(repository, storage)

        with self.assertRaises(ComplaintUpdateConflictError):
            service.resolve(
                "complaint-1",
                "officer-1",
                "Repair completed",
                make_png(),
                "image/png",
            )
        self.assertEqual(storage.images, {})

    def test_filesystem_image_storage_uses_generated_safe_reference(self):
        image = validate_resolution_image(make_png(), "image/png")
        with tempfile.TemporaryDirectory() as directory:
            storage = FileSystemImageStorage(directory)
            reference = storage.save_image(image)
            self.assertEqual(Path(reference).name, reference)
            self.assertEqual((Path(directory) / reference).read_bytes(), image.content)
            storage.delete_image(reference)
            self.assertFalse((Path(directory) / reference).exists())

            with self.assertRaises(ImageStorageError):
                storage.delete_image("../outside.png")

    def test_production_storage_never_falls_back_to_filesystem(self):
        with patch.dict(
            "os.environ",
            {
                "APP_ENV": "production",
                "S3_BUCKET_NAME": "",
                "AWS_REGION": "",
            },
        ):
            with self.assertRaises(ImageStorageUnavailable):
                create_resolution_image_storage()

    def test_s3_storage_upload_and_presigned_url_use_private_object_key(self):
        class FakeS3:
            def __init__(self):
                self.upload = None
                self.presign = None

            def put_object(self, **kwargs):
                self.upload = kwargs

            def generate_presigned_url(self, operation, Params, ExpiresIn):
                self.presign = (operation, Params, ExpiresIn)
                return "https://signed.example/object"

            def head_bucket(self, **_kwargs):
                return {}

            def get_public_access_block(self, **_kwargs):
                return {
                    "PublicAccessBlockConfiguration": {
                        "BlockPublicAcls": True,
                        "IgnorePublicAcls": True,
                        "BlockPublicPolicy": True,
                        "RestrictPublicBuckets": True,
                    }
                }

        client = FakeS3()
        storage = S3ImageStorage(client, "private-bucket")
        storage.check_bucket_access()
        reference = storage.save_image(
            validate_resolution_image(make_png(), "image/png")
        )
        self.assertRegex(reference, r"^resolutions/[0-9a-f]{32}\.png$")
        self.assertNotIn("ACL", client.upload)
        self.assertEqual(client.upload["ServerSideEncryption"], "AES256")
        self.assertEqual(
            storage.create_read_url(reference, expires_in=120),
            "https://signed.example/object",
        )
        self.assertEqual(client.presign[0], "get_object")
        self.assertEqual(client.presign[2], 120)
        with self.assertRaises(ImageStorageError):
            storage.create_read_url("../public.png")

        client.get_public_access_block = lambda **_kwargs: {
            "PublicAccessBlockConfiguration": {"BlockPublicAcls": False}
        }
        with self.assertRaises(ImageStorageUnavailable):
            storage.check_bucket_access()


class NotificationDomainTests(unittest.TestCase):
    def test_assignment_and_update_hooks_create_unread_notifications(self):
        repository = MemoryNotificationRepository()
        service = OfficerNotificationService(repository)

        assignment = service.notify_assignment("officer-1", "complaint-1")
        update = service.notify_complaint_update(
            "officer-1",
            "complaint-1",
            "In Progress",
        )

        self.assertEqual(assignment.event, NotificationEvent.ASSIGNED)
        self.assertFalse(assignment.is_read)
        self.assertEqual(update.event, NotificationEvent.COMPLAINT_UPDATE)
        self.assertFalse(update.is_read)
        resolved = service.notify_complaint_resolution("officer-1", "complaint-1")
        self.assertEqual(resolved.event, NotificationEvent.RESOLVED)
        self.assertEqual(len(service.list_notifications("officer-1")), 3)
        self.assertEqual(len(service.list_notifications("officer-1", unread_only=True)), 3)

    def test_mark_read_is_officer_scoped_and_updates_unread_results(self):
        repository = MemoryNotificationRepository()
        service = OfficerNotificationService(repository)
        notification = service.notify_assignment("officer-1", "complaint-1")

        with self.assertRaises(NotificationUnavailableError):
            service.mark_as_read(notification.id, "officer-2")

        marked = service.mark_as_read(notification.id, "officer-1")
        self.assertTrue(marked.is_read)
        self.assertEqual(service.list_notifications("officer-1", unread_only=True), [])

    def test_update_hook_requires_status(self):
        service = OfficerNotificationService(MemoryNotificationRepository())
        with self.assertRaises(ValueError):
            service.notify_complaint_update("officer-1", "complaint-1", " ")
        with self.assertRaises(ValueError):
            service.notify_complaint_update("officer-1", "complaint-1", None)


if __name__ == "__main__":
    unittest.main()
