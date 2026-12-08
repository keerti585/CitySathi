from bson import ObjectId
from gridfs import GridFSBucket

from app.db.mongodb import database


complaint_images_bucket = GridFSBucket(
    database,
    bucket_name="complaint_images",
)


def upload_complaint_image(
    contents: bytes,
    filename: str,
    content_type: str,
) -> ObjectId:
    with complaint_images_bucket.open_upload_stream(
        filename,
        metadata={"content_type": content_type},
    ) as upload_stream:
        upload_stream.write(contents)
        return upload_stream._id


def retrieve_complaint_image(image_id: ObjectId) -> dict:
    with complaint_images_bucket.open_download_stream(image_id) as download_stream:
        metadata = download_stream.metadata or {}
        return {
            "content": download_stream.read(),
            "filename": download_stream.filename,
            "content_type": metadata.get("content_type", "application/octet-stream"),
        }


def delete_complaint_image(image_id: ObjectId) -> None:
    complaint_images_bucket.delete(image_id)
