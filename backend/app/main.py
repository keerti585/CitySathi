
# Import FastAPI and CORS middleware
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db.mongodb import check_database_connection
from app.routes.otp_routes import router as otp_router
from app.routes.auth_routes import router as auth_router
from app.routes.admin_auth_routes import router as admin_auth_router
from app.routes.admin_portal_routes import (
    notifications_router as admin_notifications_router,
    reports_router as admin_reports_router,
    settings_router as admin_settings_router,
)
from app.routes.admin_department_routes import router as admin_department_router
from app.routes.admin_region_routes import router as admin_region_router
from app.routes.admin_officer_routes import router as admin_officer_router
from app.routes.officer_setup_routes import router as officer_setup_router
from app.routes.admin_complaint_routes import (
    dashboard_router as admin_dashboard_router,
    router as admin_complaint_router,
)
from app.routes.citizen_complaint_routes import router as citizen_complaint_router


# Create the application
app = FastAPI(title="CivicConnect API")


# Allow communication with the React frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Register API routes
app.include_router(otp_router)
app.include_router(auth_router)
app.include_router(admin_auth_router)
app.include_router(admin_settings_router)
app.include_router(admin_reports_router)
app.include_router(admin_notifications_router)
app.include_router(admin_department_router)
app.include_router(admin_region_router)
app.include_router(admin_officer_router)
app.include_router(officer_setup_router)
app.include_router(citizen_complaint_router)
app.include_router(admin_complaint_router)
app.include_router(admin_dashboard_router)


# Home endpoint
@app.get("/")
def read_root():
    return {
        "message": "Welcome to CivicConnect API - Smart City Complaint Analysis and Management System"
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
