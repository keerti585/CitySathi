
def main():
    from app.services.email_service import send_otp_email

    receiver = input("Enter an email address you can access: ").strip()
    otp = "482193"
    try:
        send_otp_email(receiver, otp)
        print("Email sent successfully!")
    except Exception as error:
        print("Email sending failed:", error)


if __name__ == "__main__":
    main()
