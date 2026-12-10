from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints


class AssignedComplaintListQuery(BaseModel):
    department: str | None = Field(default=None, min_length=1, max_length=100)
    region: str | None = Field(default=None, min_length=1, max_length=100)
    category: str | None = Field(default=None, min_length=1, max_length=100)
    status: Literal["Assigned", "In Progress", "Resolved"] | None = None
    limit: int = Field(default=50, ge=1, le=100)
    offset: int = Field(default=0, ge=0)


class ComplaintStatusUpdateRequest(BaseModel):
    next_status: Literal["In Progress"]


class ResolutionSubmissionMetadata(BaseModel):
    remarks: Annotated[
        str,
        StringConstraints(
            min_length=1,
            max_length=2000,
            strip_whitespace=True,
        ),
    ]


class OfficerNotificationListQuery(BaseModel):
    unread_only: bool = False
