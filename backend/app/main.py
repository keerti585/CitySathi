
# Import FastAPI and CORS middleware
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db.mongodb import check_database_connection

# Import existing routers
from app.routes.otp_routes import router as otp_router
from app.routes.auth_routes import router as auth_router
from app.routes.auth_routes import users_router

# Import complaint router
from app.routes.complaint_routes import router as complaint_router
from app.routes.notification_routes import router as notification_router


# Create the application
app = FastAPI(title="CitySathi API")


# Allow communication with the React frontend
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
app.include_router(otp_router)
app.include_router(auth_router)
app.include_router(users_router)
app.include_router(complaint_router)
app.include_router(notification_router)


# Home endpoint
@app.get("/")
def read_root():
    return {
        "message": "Welcome to CitySathi (ಸಾಥಿ) API - Smart City Complaint Analysis and Management System"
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
