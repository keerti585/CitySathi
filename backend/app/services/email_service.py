
import os
import smtplib
from datetime import datetime
from email.message import EmailMessage

from dotenv import load_dotenv

load_dotenv()


def send_otp_email(receiver_email: str, otp: str):
    sender_email = os.getenv("SMTP_EMAIL")
    app_password = os.getenv("SMTP_APP_PASSWORD")

    if not sender_email or not app_password:
        raise ValueError("Email settings are missing from .env")

    message = EmailMessage()
    message["Subject"] = "CitySathi Email Verification"
    message["From"] = sender_email
    message["To"] = receiver_email

    message.set_content(
        f"""Hello,

Your CitySathi email verification code is: {otp}

This code expires in 5 minutes.

If you did not request this code, you can ignore this email.

Regards,
CitySathi Team
"""
    )

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(sender_email, app_password)
        server.send_message(message)


def send_password_reset_email(receiver_email: str, otp: str):
    sender_email = os.getenv("SMTP_EMAIL")
    app_password = os.getenv("SMTP_APP_PASSWORD")

    if not sender_email or not app_password:
        raise ValueError("Email settings are missing from .env")

    message = EmailMessage()
    message["Subject"] = "CitySathi Password Reset"
    message["From"] = sender_email
    message["To"] = receiver_email

    message.set_content(
        f"""Hello,

We received a request to reset your CitySathi account password.

Your password reset verification code is: {otp}

This code expires in 5 minutes.

If you did not request a password reset, you can ignore this email.
Your existing password will remain unchanged.

Regards,
CitySathi Team
"""
    )

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(sender_email, app_password)
        server.send_message(message)


def send_complaint_resolved_email(
    receiver_email: str,
    complaint_id: str,
    resolved_at: datetime,
):
    sender_email = os.getenv("SMTP_EMAIL")
    app_password = os.getenv("SMTP_APP_PASSWORD")

    if not sender_email or not app_password:
        raise ValueError("Email settings are missing from .env")

    message = EmailMessage()
    message["Subject"] = "Your CitySathi Complaint Has Been Resolved"
    message["From"] = sender_email
    message["To"] = receiver_email
    message.set_content(
        f"""Dear Citizen,

Your complaint (Complaint ID: {complaint_id}) has been resolved successfully.

Resolution Date: {resolved_at.strftime("%d-%m-%Y")}

Thank you for using CitySathi.

Regards,
CitySathi Team
"""
    )

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(sender_email, app_password)
        server.send_message(message)
