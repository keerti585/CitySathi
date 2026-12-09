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

# Administrator routes
from app.routes.admin_auth_routes import router as admin_auth_router
from app.routes.admin_department_routes import router as admin_department_router
from app.routes.admin_officer_routes import router as admin_officer_router
from app.routes.admin_region_routes import router as admin_region_router

# Officer routes
from app.routes.officer_setup_routes import router as officer_setup_router
from app.routes.officer_routes import router as officer_router
from app.services.image_storage import ImageStorageUnavailable

# Shared department and AI routes
from app.routes.department_routes import router as department_router
from app.ai.ai_routes import router as ai_router


# Create the application
app = FastAPI(title="CitySathi API")


# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Register API routes

# Common routes
app.include_router(otp_router)
app.include_router(auth_router)

# Citizen routes
app.include_router(users_router)
app.include_router(complaint_router)
app.include_router(notification_router)

# Administrator routes
app.include_router(admin_auth_router)
app.include_router(admin_department_router)
app.include_router(admin_region_router)
app.include_router(admin_officer_router)

# Officer routes
app.include_router(officer_setup_router)
app.include_router(officer_router)

# Shared department and AI routes
app.include_router(department_router)
app.include_router(ai_router)


# Handle request validation errors
@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    _request: Request,
    exc: RequestValidationError,
):
    errors = [
        {key: value for key, value in error.items() if key != "input"}
        for error in exc.errors()
    ]

    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(errors)},
    )


# Handle image storage errors
@app.exception_handler(ImageStorageUnavailable)
async def image_storage_unavailable_handler(
    _request: Request,
    exc: ImageStorageUnavailable,
):
    return JSONResponse(
        status_code=503,
        content={"detail": str(exc)},
    )


# Home endpoint
@app.get("/")
def read_root():
    return {
        "message": "Welcome to CitySathi API - Smart City Complaint Analysis and Management System"
    }


# Backend health check
@app.get("/health")
def health_check():
    return {"status": "ok"}


# Database health check
@app.get("/health/db")
def database_health():
    try:
        check_database_connection()
        return {"database": "connected"}
    except Exception:
        return {"database": "disconnected"}
