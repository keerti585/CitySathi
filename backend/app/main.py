
# Import FastAPI and CORS middleware
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.db.mongodb import check_database_connection
from app.routes.otp_routes import router as otp_router
from app.routes.auth_routes import router as auth_router
from app.routes.department_routes import router as department_router

from app.ai.ai_routes import router as ai_router

# Create the application
app = FastAPI(title="CivicConnect API")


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
app.include_router(department_router)
app.include_router(ai_router)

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
