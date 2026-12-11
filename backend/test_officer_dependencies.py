import os
import unittest
from unittest.mock import patch

from botocore.exceptions import EndpointConnectionError
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

from app.services.officer_dependencies import (
    get_officer_complaint_service,
    get_officer_notification_service,
    get_resolution_image_storage,
)
from app.services.image_storage import ImageStorageUnavailable, S3ImageStorage
from app.services.officer_security_services import (
    OfficerSecurityDependencyUnavailable,
    reset_officer_security_services_for_tests,
)
from app.services.security import create_access_token
from app.routes.officer_schemas import (
    AssignedComplaintListQuery,
    ComplaintStatusUpdateRequest,
    ResolutionSubmissionMetadata,
)


def make_request(app: FastAPI) -> Request:
    return Request({"type": "http", "app": app, "headers": [], "query_string": b""})


class OfficerDependencyTests(unittest.TestCase):
    def test_officer_cors_preflight_and_auth_error_include_cors_headers(self):
        from app.main import app, fastapi_app

        origin = "http://localhost:5173"
        with TestClient(app) as client:
            preflight = client.options(
                "/api/complaints/officer/CI000014/status",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "PATCH",
                    "Access-Control-Request-Headers": "authorization,content-type",
                },
            )
            unauthorized = client.get(
                "/officers/me",
                headers={"Origin": origin},
            )

        def unhandled_error():
            raise RuntimeError("controlled test failure")

        original_routes = list(fastapi_app.router.routes)
        fastapi_app.add_api_route(
            "/_test/unhandled-error",
            unhandled_error,
            include_in_schema=False,
        )
        try:
            with TestClient(app, raise_server_exceptions=False) as client:
                server_error = client.get(
                    "/_test/unhandled-error",
                    headers={"Origin": origin},
                )
        finally:
            fastapi_app.router.routes = original_routes

        self.assertEqual(preflight.status_code, 200)
        self.assertEqual(
            preflight.headers.get("access-control-allow-origin"),
            origin,
        )
        self.assertIn(
            "PATCH",
            preflight.headers.get("access-control-allow-methods", ""),
        )
        self.assertIn(
            "authorization",
            preflight.headers.get("access-control-allow-headers", "").lower(),
        )
        self.assertIn(
            "content-type",
            preflight.headers.get("access-control-allow-headers", "").lower(),
        )
        self.assertEqual(unauthorized.status_code, 401)
        self.assertEqual(
            unauthorized.headers.get("access-control-allow-origin"),
            origin,
        )
        self.assertEqual(server_error.status_code, 500)
        self.assertEqual(
            server_error.headers.get("access-control-allow-origin"),
            origin,
        )

    def test_missing_repositories_return_service_unavailable(self):
        request = make_request(FastAPI())
        with self.assertRaises(HTTPException) as complaint_error:
            get_officer_complaint_service(request)
        with self.assertRaises(HTTPException) as notification_error:
            get_officer_notification_service(request)
        self.assertEqual(complaint_error.exception.status_code, 503)
        self.assertEqual(notification_error.exception.status_code, 503)

    def test_production_image_dependency_does_not_fall_back_to_filesystem(self):
        app = FastAPI()
        with patch.dict(
            os.environ,
            {
                "APP_ENV": "production",
                "S3_BUCKET_NAME": "",
                "AWS_REGION": "",
            },
            clear=False,
        ):
            with self.assertRaises(HTTPException) as error:
                get_resolution_image_storage(make_request(app))
        self.assertEqual(error.exception.status_code, 503)

    def test_production_image_operation_returns_503_when_s3_is_unavailable(self):
        class OfflineS3Client:
            def head_bucket(self, **_kwargs):
                raise EndpointConnectionError(endpoint_url="https://s3.invalid")

        app = FastAPI()
        app.state.officer_image_storage = S3ImageStorage(
            OfflineS3Client(),
            "private-bucket",
        )

        @app.get("/resolution-image")
        def resolution_image(storage=Depends(get_resolution_image_storage)):
            return {"storage": type(storage).__name__}

        with patch.dict(os.environ, {"APP_ENV": "production"}, clear=False):
            with TestClient(app) as client:
                response = client.get("/resolution-image")
        self.assertEqual(response.status_code, 503)

    def test_s3_operation_failure_is_returned_as_503(self):
        from app.main import image_storage_unavailable_handler

        class S3ClientWithUnavailableRead:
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

            def generate_presigned_url(self, *_args, **_kwargs):
                raise EndpointConnectionError(endpoint_url="https://s3.invalid")

        app = FastAPI()
        app.add_exception_handler(
            ImageStorageUnavailable,
            image_storage_unavailable_handler,
        )
        app.state.officer_image_storage = S3ImageStorage(
            S3ClientWithUnavailableRead(),
            "private-bucket",
        )

        @app.get("/resolution-image")
        def resolution_image(storage=Depends(get_resolution_image_storage)):
            return {
                "url": storage.create_read_url(
                    "resolutions/0123456789abcdef0123456789abcdef.png"
                )
            }

        with patch.dict(os.environ, {"APP_ENV": "production"}, clear=False):
            with TestClient(app) as client:
                response = client.get("/resolution-image")
        self.assertEqual(response.status_code, 503)

    def test_shared_production_app_starts_without_officer_redis_or_s3(self):
        from app.main import app

        with patch.dict(
            os.environ,
            {
                "APP_ENV": "production",
                "REDIS_URL": "",
                "S3_BUCKET_NAME": "",
                "AWS_REGION": "",
                "JWT_SECRET": "j" * 40,
                "OFFICER_ACTIVATION_SECRET": "a" * 40,
            },
            clear=False,
        ):
            with TestClient(app) as client:
                self.assertEqual(client.get("/health").status_code, 200)
                self.assertEqual(client.get("/auth/admin/me").status_code, 401)
                self.assertEqual(client.post("/auth/login", json={}).status_code, 422)
                self.assertEqual(client.post("/auth/register", json={}).status_code, 422)

    def test_officer_authentication_and_protected_requests_return_503_without_redis(self):
        from app.main import app

        reset_officer_security_services_for_tests()
        self.addCleanup(reset_officer_security_services_for_tests)
        with patch.dict(
            os.environ,
            {
                "APP_ENV": "production",
                "REDIS_URL": "redis://unavailable.invalid:6379/0",
                "JWT_SECRET": "j" * 40,
                "OFFICER_ACTIVATION_SECRET": "a" * 40,
            },
            clear=False,
        ), patch(
            "app.services.officer_security_services._get_redis_client",
            side_effect=OfficerSecurityDependencyUnavailable(
                "Officer security service is unavailable."
            ),
        ):
            token = create_access_token(
                "OFF-1001",
                "officer",
                officer_id="OFF-1001",
                jti="test-session",
                session_generation="test-generation",
            )
            with TestClient(app) as client:
                login_response = client.post(
                    "/officers/login",
                    json={"officer_id": "OFF-1001", "password": "valid-password"},
                )
                protected_response = client.get(
                    "/officers/me",
                    headers={"Authorization": f"Bearer {token}"},
                )
        self.assertEqual(login_response.status_code, 503)
        self.assertEqual(protected_response.status_code, 503)

    def test_prepared_complaint_route_schemas_validate_and_route_is_registered(self):
        from app.main import app

        query = AssignedComplaintListQuery(
            department="Roads",
            region="North",
            category="Pothole",
            status="Assigned",
        )
        self.assertEqual(query.limit, 50)
        self.assertEqual(
            ComplaintStatusUpdateRequest(next_status="In Progress").next_status,
            "In Progress",
        )
        with self.assertRaises(ValueError):
            ComplaintStatusUpdateRequest(next_status="Resolved")
        with self.assertRaises(ValueError):
            ResolutionSubmissionMetadata(remarks="  ")
        registered_paths = app.openapi()["paths"]
        self.assertIn("/officers/complaints", registered_paths)

    def test_development_application_starts_with_officer_router_without_mongo_routes(self):
        from app.main import app

        reset_officer_security_services_for_tests()
        with patch.dict(os.environ, {"APP_ENV": "testing"}, clear=False):
            with TestClient(app) as client:
                self.assertEqual(client.get("/health").status_code, 200)
                self.assertEqual(client.get("/officers/me").status_code, 401)
        reset_officer_security_services_for_tests()


if __name__ == "__main__":
    unittest.main()
