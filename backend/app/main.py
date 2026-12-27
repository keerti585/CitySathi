import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder

from app.db.mongodb import check_database_connection

# Common authentication and OTP routes
from app.routes.otp_routes import router as otp_router
from app.routes.auth_routes import (
    router as auth_router,
    users_router,
)

# Citizen routes
from app.routes.complaint_routes import router as complaint_router
from app.routes.notification_routes import router as notification_router
from app.routes.citizen_complaint_routes import (
    router as citizen_complaint_router,
)
from app.routes.community_routes import router as community_router

# Administrator routes
from app.routes.admin_auth_routes import (
    router as admin_auth_router,
    compatibility_router as admin_auth_compatibility_router,
)

from app.routes.admin_portal_routes import (
    notifications_router as admin_notifications_router,
    reports_router as admin_reports_router,
    settings_router as admin_settings_router,
)

from app.routes.admin_department_routes import router as admin_department_router
from app.routes.admin_officer_routes import router as admin_officer_router
from app.routes.admin_region_routes import router as admin_region_router

from app.routes.admin_complaint_routes import (
    dashboard_router as admin_dashboard_router,
    router as admin_complaint_router,
)

# Officer routes
from app.routes.officer_setup_routes import router as officer_setup_router
from app.routes.officer_routes import router as officer_router

# Shared department and AI routes
from app.routes.department_routes import router as department_router
from app.ai.ai_routes import router as ai_router

# Image storage exception
from app.services.image_storage import ImageStorageUnavailable
from app.services.upload_limits import RequestBodyLimitMiddleware


# Create the application
fastapi_app = FastAPI(title="CitySathi API")
fastapi_app.add_middleware(RequestBodyLimitMiddleware)


@fastapi_app.on_event("startup")
def start_overdue_escalation_scheduler():
    from apscheduler.schedulers.background import BackgroundScheduler
    from app.services.deadline_service import check_and_escalate_overdue_complaints

    scheduler = BackgroundScheduler(timezone="UTC")
    scheduler.add_job(
        check_and_escalate_overdue_complaints,
        "interval",
        minutes=30,
        id="complaint-overdue-escalation",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    scheduler.start()
    # Run once during startup so existing overdue records are handled immediately.
    check_and_escalate_overdue_complaints()
    fastapi_app.state.overdue_scheduler = scheduler


@fastapi_app.on_event("shutdown")
def stop_overdue_escalation_scheduler():
    scheduler = getattr(fastapi_app.state, "overdue_scheduler", None)
    if scheduler is not None:
        scheduler.shutdown(wait=False)


# ==========================================
# REGISTER API ROUTES
# ==========================================

# Common authentication and OTP routes
fastapi_app.include_router(otp_router)
fastapi_app.include_router(auth_router)
fastapi_app.include_router(users_router)


# Citizen routes
fastapi_app.include_router(complaint_router)
fastapi_app.include_router(notification_router)
fastapi_app.include_router(citizen_complaint_router)
fastapi_app.include_router(community_router)


# Administrator routes
fastapi_app.include_router(admin_auth_router)
fastapi_app.include_router(admin_auth_compatibility_router)
fastapi_app.include_router(admin_settings_router)
fastapi_app.include_router(admin_reports_router)
fastapi_app.include_router(admin_notifications_router)

fastapi_app.include_router(admin_department_router)
fastapi_app.include_router(admin_region_router)
fastapi_app.include_router(admin_officer_router)

fastapi_app.include_router(admin_complaint_router)
fastapi_app.include_router(admin_dashboard_router)


# Officer routes
fastapi_app.include_router(officer_setup_router)
fastapi_app.include_router(officer_router)


# Shared department and AI routes
fastapi_app.include_router(department_router)
fastapi_app.include_router(ai_router)


# ==========================================
# REQUEST VALIDATION ERROR HANDLER
# ==========================================

@fastapi_app.exception_handler(RequestValidationError)
async def validation_error_handler(
    _request: Request,
    exc: RequestValidationError,
):
    errors = [
        {
            key: value
            for key, value in error.items()
            if key != "input"
        }
        for error in exc.errors()
    ]

    return JSONResponse(
        status_code=422,
        content={
            "detail": jsonable_encoder(errors)
        },
    )


# ==========================================
# IMAGE STORAGE ERROR HANDLER
# ==========================================

@fastapi_app.exception_handler(ImageStorageUnavailable)
async def image_storage_unavailable_handler(
    _request: Request,
    exc: ImageStorageUnavailable,
):
    return JSONResponse(
        status_code=503,
        content={
            "detail": str(exc)
        },
    )


# ==========================================
# HOME ENDPOINT
# ==========================================

@fastapi_app.get("/")
def read_root():
    return {
        "message": (
            "Welcome to CitySathi API - "
            "Smart City Complaint Analysis and Management System"
        )
    }


# ==========================================
# BACKEND HEALTH CHECK
# ==========================================

@fastapi_app.get("/health")
def health_check():
    return {
        "status": "ok"
    }


# ==========================================
# DATABASE HEALTH CHECK
# ==========================================

@fastapi_app.get("/health/db")
def database_health():
    try:
        check_database_connection()

        return {
            "database": "connected"
        }

    except Exception:
        return {
            "database": "disconnected"
        }


local_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
]
production_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]
allowed_origins = list(dict.fromkeys([*local_origins, *production_origins]))

app = CORSMiddleware(
    app=fastapi_app,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)

# Preserve the FastAPI attributes used by tests and request-scoped services.
app.state = fastapi_app.state
app.dependency_overrides = fastapi_app.dependency_overrides
app.openapi = fastapi_app.openapi