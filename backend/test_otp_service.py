
import os
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv

# Load environment variables from backend/.env
load_dotenv()

from app.db.mongodb import database
from app.services import otp_service

TEST_EMAIL = "otp-test@example.com"

# Use a separate test collection
otp_service.otp_collection = database["email_verifications_test"]
otp_service._indexes_ready = False
collection = otp_service.otp_collection

passed = 0
failed = 0


def check(description, condition):
    global passed, failed
    if condition:
        passed += 1
        print("PASS:", description)
    else:
        failed += 1
        print("FAIL:", description)


def reset_test_record():
    collection.delete_one({"email": TEST_EMAIL})


def different_code(otp):
    return "000000" if otp != "000000" else "000001"


def run_tests():
    # Test 1: Generate and store an OTP
    reset_test_record()
    otp = otp_service.create_and_store_otp(TEST_EMAIL)
    record = collection.find_one({"email": TEST_EMAIL})

    check("OTP contains six digits", len(otp) == 6 and otp.isdigit())
    check("OTP record stored", record is not None)
    check("Plaintext OTP is not stored", "otp" not in record)
    check("Hash has 64 characters", len(record["otp_hash"]) == 64)
    check("Attempts start at zero", record["attempts"] == 0)
    check("OTP starts unverified", record["verified"] is False)

    duration = (
        record["expires_at"] - record["created_at"]
    ).total_seconds()
    check("Expiry is approximately five minutes",
          299 <= duration <= 301)

    # Test 2: Correct code and prevention of reuse
    reset_test_record()
    otp = otp_service.create_and_store_otp(TEST_EMAIL)
    success, _ = otp_service.verify_otp(TEST_EMAIL, otp)
    check("Correct OTP is accepted", success)

    success_again, _ = otp_service.verify_otp(TEST_EMAIL, otp)
    check("Verified OTP cannot be reused", not success_again)

    # Test 3: Incorrect code and attempt counting
    reset_test_record()
    otp = otp_service.create_and_store_otp(TEST_EMAIL)
    success, _ = otp_service.verify_otp(
        TEST_EMAIL, different_code(otp)
    )
    check("Incorrect OTP is rejected", not success)

    record = collection.find_one({"email": TEST_EMAIL})
    check("Incorrect attempt is counted", record["attempts"] == 1)

    success, _ = otp_service.verify_otp(TEST_EMAIL, otp)
    check("Correct OTP works after one wrong attempt", success)

    # Test 4: Invalid formats
    reset_test_record()
    otp_service.create_and_store_otp(TEST_EMAIL)

    for invalid in ["abc", "12345", "1234567", ""]:
        success, _ = otp_service.verify_otp(TEST_EMAIL, invalid)
        check(f"Invalid format {invalid!r} is rejected", not success)

    record = collection.find_one({"email": TEST_EMAIL})
    check("Invalid formats do not consume attempts",
          record["attempts"] == 0)

    # Test 5: Replacement of an existing code
    reset_test_record()
    first = otp_service.create_and_store_otp(TEST_EMAIL)
    second = otp_service.create_and_store_otp(TEST_EMAIL)

    check("Only one record exists",
          collection.count_documents({"email": TEST_EMAIL}) == 1)

    if first != second:
        success, _ = otp_service.verify_otp(TEST_EMAIL, first)
        check("Old OTP is rejected", not success)
    else:
        check("Old OTP is rejected", False)

    success, _ = otp_service.verify_otp(TEST_EMAIL, second)
    check("Newest OTP is accepted", success)

    # Test 6: Expired code
    reset_test_record()
    otp = otp_service.create_and_store_otp(TEST_EMAIL)
    collection.update_one(
        {"email": TEST_EMAIL},
        {"$set": {
            "expires_at": datetime.now(timezone.utc)
            - timedelta(minutes=1)
        }},
    )
    success, _ = otp_service.verify_otp(TEST_EMAIL, otp)
    check("Expired OTP is rejected", not success)

    # Test 7: Maximum attempts
    reset_test_record()
    otp = otp_service.create_and_store_otp(TEST_EMAIL)
    wrong = different_code(otp)

    for _ in range(otp_service.MAX_ATTEMPTS):
        otp_service.verify_otp(TEST_EMAIL, wrong)

    record = collection.find_one({"email": TEST_EMAIL})
    check("Attempts reach configured maximum",
          record["attempts"] == otp_service.MAX_ATTEMPTS)

    success, _ = otp_service.verify_otp(TEST_EMAIL, otp)
    check("OTP rejected after maximum wrong attempts", not success)

    # Test 8: Email normalization
    reset_test_record()
    otp = otp_service.create_and_store_otp(
        "  OTP-Test@Example.com "
    )
    success, _ = otp_service.verify_otp(TEST_EMAIL, otp)
    check("Email is normalized correctly", success)

    # Test 9: TTL index
    reset_test_record()
    otp_service.create_and_store_otp(TEST_EMAIL)
    indexes = collection.index_information()

    ttl_exists = any(
        info["key"][0][0] == "expires_at"
        and info.get("expireAfterSeconds") == 0
        for info in indexes.values()
    )
    check("MongoDB TTL index exists", ttl_exists)


if __name__ == "__main__":
    if len(os.environ.get("OTP_HASH_SECRET", "")) < 32:
        print("OTP_HASH_SECRET is missing or too short.")
        raise SystemExit(1)

    try:
        run_tests()
    except Exception as error:
        # Print the error type, not connection strings or secrets.
        print("Test run stopped:", type(error).__name__)
    finally:
        reset_test_record()

    print(f"\nResults: {passed} passed, {failed} failed")
