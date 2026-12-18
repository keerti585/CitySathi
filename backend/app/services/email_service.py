import base64
import os
from datetime import datetime
from email.mime.text import MIMEText
from pathlib import Path

from dotenv import load_dotenv
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
import httplib2

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send"
GMAIL_TOKEN_URI = "https://oauth2.googleapis.com/token"


def _send_email(receiver_email: str, subject: str, body: str) -> None:
    required_settings = {
        "GMAIL_CLIENT_ID": os.getenv("GMAIL_CLIENT_ID"),
        "GMAIL_CLIENT_SECRET": os.getenv("GMAIL_CLIENT_SECRET"),
        "GMAIL_REFRESH_TOKEN": os.getenv("GMAIL_REFRESH_TOKEN"),
    }
    missing_settings = [
        name for name, value in required_settings.items() if not value
    ]
    if missing_settings:
        raise ValueError(
            "Missing required Gmail configuration: "
            + ", ".join(missing_settings)
            + "."
        )

    credentials = Credentials(
        token=None,
        refresh_token=required_settings["GMAIL_REFRESH_TOKEN"],
        token_uri=GMAIL_TOKEN_URI,
        client_id=required_settings["GMAIL_CLIENT_ID"],
        client_secret=required_settings["GMAIL_CLIENT_SECRET"],
        scopes=[GMAIL_SEND_SCOPE],
    )

    try:
        if not credentials.valid:
            credentials.refresh(Request())
    except GoogleAuthError as exc:
        raise RuntimeError(
            f"Gmail authentication failed ({type(exc).__name__})."
        ) from None
    except (httplib2.HttpLib2Error, OSError) as exc:
        raise RuntimeError(
            f"Gmail API transport failed ({type(exc).__name__})."
        ) from None

    message = MIMEText(body, _charset="utf-8")
    message["to"] = receiver_email
    message["subject"] = subject
    raw_message = base64.urlsafe_b64encode(message.as_bytes()).decode("ascii")

    try:
        gmail_service = build(
            "gmail",
            "v1",
            credentials=credentials,
            cache_discovery=False,
        )
        (
            gmail_service.users()
            .messages()
            .send(userId="me", body={"raw": raw_message})
            .execute()
        )
    except HttpError as exc:
        status = getattr(exc.resp, "status", "unknown")
        raise RuntimeError(
            f"Gmail API email request failed with HTTP status {status}."
        ) from None
    except GoogleAuthError as exc:
        raise RuntimeError(
            f"Gmail authentication failed ({type(exc).__name__})."
        ) from None
    except (httplib2.HttpLib2Error, OSError) as exc:
        raise RuntimeError(
            f"Gmail API transport failed ({type(exc).__name__})."
        ) from None


def send_otp_email(receiver_email: str, otp: str):
    _send_email(
        receiver_email,
        "CitySathi Email Verification",
        f"""Hello,

Your CitySathi email verification code is: {otp}

This code expires in 5 minutes.

If you did not request this code, you can ignore this email.

Regards,
CitySathi Team
""",
    )


def send_password_reset_email(receiver_email: str, otp: str):
    _send_email(
        receiver_email,
        "CitySathi Password Reset",
        f"""Hello,

We received a request to reset your CitySathi account password.

Your password reset verification code is: {otp}

This code expires in 5 minutes.

If you did not request a password reset, you can ignore this email.
Your existing password will remain unchanged.

Regards,
CitySathi Team
""",
    )


def send_complaint_resolved_email(
    receiver_email: str,
    complaint_id: str,
    resolved_at: datetime,
):
    _send_email(
        receiver_email,
        "Your CitySathi Complaint Has Been Resolved",
        f"""Dear Citizen,

Your complaint (Complaint ID: {complaint_id}) has been resolved successfully.

Resolution Date: {resolved_at.strftime("%d-%m-%Y")}

Thank you for using CitySathi.

Regards,
CitySathi Team
""",
    )
