
import os
import smtplib
from email.message import EmailMessage

from dotenv import load_dotenv

load_dotenv()


def send_otp_email(receiver_email: str, otp: str):
    sender_email = os.getenv("SMTP_EMAIL")
    app_password = os.getenv("SMTP_APP_PASSWORD")

    if not sender_email or not app_password:
        raise ValueError("Email settings are missing from .env")

    message = EmailMessage()
    message["Subject"] = "CivicConnect Email Verification"
    message["From"] = sender_email
    message["To"] = receiver_email

    message.set_content(
        f"""Hello,

Your CivicConnect email verification code is: {otp}

This code expires in 5 minutes.

If you did not request this code, you can ignore this email.

Regards,
CivicConnect Team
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
    message["Subject"] = "CivicConnect Password Reset"
    message["From"] = sender_email
    message["To"] = receiver_email

    message.set_content(
        f"""Hello,

We received a request to reset your CivicConnect account password.

Your password reset verification code is: {otp}

This code expires in 5 minutes.

If you did not request a password reset, you can ignore this email.
Your existing password will remain unchanged.

Regards,
CivicConnect Team
"""
    )

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(sender_email, app_password)
        server.send_message(message)
