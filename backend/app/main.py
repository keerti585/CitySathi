# Import FastAPI and CORS middleware
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db.mongodb import check_database_connection
from app.routes.otp_routes import router as otp_router
from app.routes.auth_routes import (
    router as auth_router,
    users_router,
)
from app.routes.admin_auth_routes import router as admin_auth_router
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
from app.routes.citizen_complaint_routes import router as citizen_complaint_router
from app.routes.department_routes import router as department_router
from app.routes.notification_routes import router as notification_router
from app.routes.officer_setup_routes import router as officer_setup_router
from app.routes.officer_complaint_routes import router as officer_complaint_router
from app.ai.ai_routes import router as ai_router


app = FastAPI(title="CitySathi API")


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


app.include_router(otp_router)
app.include_router(auth_router)
app.include_router(users_router)
app.include_router(admin_auth_router)
app.include_router(admin_settings_router)
app.include_router(admin_reports_router)
app.include_router(admin_notifications_router)
app.include_router(admin_department_router)
app.include_router(admin_officer_router)
app.include_router(admin_region_router)
app.include_router(admin_complaint_router)
app.include_router(admin_dashboard_router)
app.include_router(citizen_complaint_router)
app.include_router(department_router)
app.include_router(notification_router)
app.include_router(officer_setup_router)
app.include_router(officer_complaint_router)
app.include_router(ai_router)


@app.get("/")
def read_root():
    return {
        "message": "Welcome to CitySathi (ಸಾಥಿ) API - Smart City Complaint Analysis and Management System"
    }


@app.get("/health")
def health_check():
    return {"status": "ok"}


@app.get("/health/db")
def database_health():
    try:
        check_database_connection()
        return {"database": "connected"}
    except Exception:
        return {"database": "disconnected"}
