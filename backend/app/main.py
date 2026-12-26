"""FastAPI main application setup."""
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager
import logging
import traceback
import uuid
from sqlalchemy import text
from app.attendance.guards import ensure_native_attendance_mode
from app.attendance.schema_checks import verify_attendance_schema
from app.config import settings
from app.database import SessionLocal, get_db
from app.middleware.auth import get_authenticated_user, require_permissions
from app.middleware.observability import SystemObservabilityEngine
from app.middleware.request_profiler import RequestProfilerMiddleware
from app.middleware.security_headers import SecurityHeadersMiddleware
from app.middleware.tenant_context import TenantContextMiddleware

from app.services.timetable_schema_checks import verify_timetable_schema

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# Transient upstream connection errors (e.g. Supabase/PostgREST keep-alive drops)
# surface as raw 500s. Convert them into retryable 502s so clients can recover.


async def _upstream_connection_error_handler(request, exc):
    """Return a retryable 502 for transient upstream connection failures."""
    logger.warning(
        "Upstream connection error path=%s method=%s error=%r",
        str(request.url.path),
        request.method,
        exc,
    )
    origins = settings.cors_origins
    origin = request.headers.get("origin", "")
    allowed = origin if origin in origins else (origins[0] if origins else "*")
    return JSONResponse(
        status_code=502,
        content={
            "detail": "Upstream service temporarily unavailable. Please retry.",
            "error": "bad_gateway",
            "status_code": 502,
        },
        headers={
            "Access-Control-Allow-Origin": allowed,
            "Access-Control-Allow-Credentials": "true",
        },
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Manage application lifecycle
    """
    # Startup
    logger.info(
        "Application startup complete. environment=%s debug=%s reload=%s",
        settings.environment,
        settings.debug,
        settings.reload,
    )
    if settings.is_production:
        ensure_native_attendance_mode()
        verify_attendance_schema()
        verify_timetable_schema()
    
    yield
    
    # Shutdown
    logger.info("Application shutting down...")


# Create FastAPI app
app = FastAPI(
    title=settings.api_title,
    description="Dr. Girish App - Professional Examination Seating System API",
    version=settings.api_version,
    lifespan=lifespan,
    # The API map is for developers: not public in production.
    docs_url=None if settings.environment == "production" else "/docs",
    redoc_url=None if settings.environment == "production" else "/redoc",
    openapi_url=None if settings.environment == "production" else "/openapi.json",
)

app.add_middleware(SystemObservabilityEngine)
app.add_middleware(RequestProfilerMiddleware, slow_threshold_ms=800)
if settings.response_compression_enabled:
    app.add_middleware(GZipMiddleware, minimum_size=settings.gzip_minimum_size_bytes)
if settings.security_headers_enabled:
    app.add_middleware(SecurityHeadersMiddleware)

app.add_exception_handler(ConnectionError, _upstream_connection_error_handler)
try:
    import httpx
    app.add_exception_handler(httpx.HTTPError, _upstream_connection_error_handler)
except ImportError:
    pass
try:
    import requests
    app.add_exception_handler(requests.RequestException, _upstream_connection_error_handler)
except ImportError:
    pass

# Tenant-context layer (EP-00 F-001): runs before routers, best-effort enrichment,
# gated by TENANT_CONTEXT_ENABLED. Enforcement is via get_tenant_context dependency.
if settings.tenant_context_enabled:
    app.add_middleware(TenantContextMiddleware)

# Add CORS middleware (strict configuration)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=settings.cors_allow_methods,
    allow_headers=settings.cors_allow_headers,
    expose_headers=settings.cors_expose_headers,
    max_age=86400,
)


# Health check endpoint
@app.get("/health", tags=["Health"])
async def health_check():
    """Health check endpoint"""
    return {
        "status": "ok",
        "service": "Dr. GIRISH APP",
        "version": settings.api_version,
        "environment": settings.environment,
    }


@app.get("/readyz", tags=["Health"])
async def readiness_check():
    """Readiness probe that verifies database connectivity."""
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        if settings.is_production:
            verify_attendance_schema()
            verify_timetable_schema()
        return {
            "status": "ready",
            "service": "Dr. GIRISH APP",
            "version": settings.api_version,
        }
    finally:
        db.close()


# Root endpoint
@app.get("/", tags=["Root"])
async def root():
    """Root endpoint with API documentation"""
    return {
        "message": "Welcome to Dr. GIRISH APP",
        "version": settings.api_version,
        "docs": "/docs",
        "redoc": "/redoc",
    }


# Error handler
@app.exception_handler(HTTPException)
async def http_exception_handler(request, exc):
    """Custom HTTP exception handler"""
    origins = settings.cors_origins
    origin = request.headers.get("origin", "")
    allowed = origin if origin in origins else (origins[0] if origins else "*")
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "detail": exc.detail,
            "error": exc.detail,
            "status_code": exc.status_code,
        },
        headers={
            "Access-Control-Allow-Origin": allowed,
            "Access-Control-Allow-Credentials": "true",
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request, exc):
    """Handle unhandled exceptions without leaking stack traces."""
    logger.exception("Unhandled exception while processing request")
    error_id = str(uuid.uuid4())[:8]
    logger.error(
        "Unhandled exception id=%s path=%s method=%s",
        error_id,
        str(request.url.path),
        request.method,
        exc_info=True,
    )
    content = {
        "detail": "An unexpected error occurred",
        "error": "internal_server_error",
        "status_code": 500,
        "error_id": error_id,
    }
    if settings.debug:
        content["detail"] = str(exc) or exc.__class__.__name__
    origins = settings.cors_origins
    origin = request.headers.get("origin", "")
    allowed = origin if origin in origins else (origins[0] if origins else "*")
    return JSONResponse(
        status_code=500,
        content=content,
        headers={
            "Access-Control-Allow-Origin": allowed,
            "Access-Control-Allow-Credentials": "true",
        },
    )


# Import routes after app creation
from app.routes import attendance, auth, students, rooms, seating, reports, exams, teachers, timetable, settings as settings_router, batches, invigilators, inventory, edupay, hostels, dashboard, staff, admin_office, bulk_action_requests, platform, entitlement, credits, online_tests, analytics, offline_exams, lms, live_classes, parent_portal, parent_links, ai_tutor, doubts, monetization, bi, predictions, ai_provider, uploads, account_security, billing, school_self_service, question_bank
from app.routes.auth import PERMISSION_CHILDREN


def permission_family(key: str) -> tuple[str, ...]:
    """A module key and all its parts: who holds any of them may enter the module's router.
    Each endpoint then checks the exact part it needs (a part never opens the whole module)."""
    return (key, *PERMISSION_CHILDREN.get(key, []))

# Include routers
app.include_router(auth.router, prefix=f"{settings.api_prefix}/auth", tags=["Authentication"])
app.include_router(ai_provider.router)
app.include_router(
    batches.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.batches"))],
)
app.include_router(
    students.router,
    prefix=f"{settings.api_prefix}/students",
    tags=["Students"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.students"))],
)
app.include_router(
    rooms.router,
    prefix=f"{settings.api_prefix}/rooms",
    tags=["Rooms"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.rooms"))],
)
app.include_router(
    seating.router,
    prefix=f"{settings.api_prefix}/seating",
    tags=["Seating"],
    dependencies=[
        Depends(get_authenticated_user),
        Depends(require_permissions("admin_office.seating_generation", "admin_office.seating_plans")),
    ],
)
app.include_router(
    reports.router,
    prefix=f"{settings.api_prefix}/reports",
    tags=["Reports"],
    dependencies=[
        Depends(get_authenticated_user),
        Depends(require_permissions("admin_office.reports", "admin_office.seating_generation", "admin_office.seating_plans")),
    ],
)
app.include_router(
    exams.router,
    prefix=f"{settings.api_prefix}/exams",
    tags=["Exams"],
    dependencies=[
        Depends(get_authenticated_user),
        Depends(require_permissions("admin_office.seating_generation", "admin_office.seating_plans")),
    ],
)
app.include_router(
    teachers.router,
    prefix=f"{settings.api_prefix}/teachers",
    tags=["Teachers"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.teachers"))],
)
app.include_router(
    staff.router,
    prefix=f"{settings.api_prefix}/staff",
    tags=["Staff"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.teachers", "admin_office.invigilators"))],
)
app.include_router(
    timetable.utility_router,
    prefix=f"{settings.api_prefix}/timetable",
    tags=["Timetable"],
    dependencies=[Depends(get_authenticated_user)],
)
app.include_router(
    timetable.router,
    prefix=f"{settings.api_prefix}/timetable",
    tags=["Timetable"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("timetable")))],
)
app.include_router(
    settings_router.router,
    prefix=f"{settings.api_prefix}/settings",
    tags=["Settings"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("settings")))],
)
app.include_router(school_self_service.router)
app.include_router(
    invigilators.router,
    tags=["Invigilators"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.invigilators"))],
)
app.include_router(
    inventory.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("inventory")))],
)
app.include_router(
    edupay.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("edupay")))],
)
app.include_router(
    hostels.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.hostels"))],
)

app.include_router(
    attendance.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("attendance")))],
)

app.include_router(
    bulk_action_requests.router,
    dependencies=[Depends(get_authenticated_user)],
)

app.include_router(
    platform.router,
    dependencies=[Depends(get_authenticated_user)],
)

app.include_router(
    entitlement.router,
    dependencies=[Depends(get_authenticated_user)],
)

app.include_router(
    credits.router,
    dependencies=[Depends(get_authenticated_user)],
)

app.include_router(
    online_tests.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("online_tests"), "edupay.parent_portal"))],
)

app.include_router(
    question_bank.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("online_tests"), "offline_exams.manage"))],
)

app.include_router(
    analytics.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("online_tests")))],
)

app.include_router(
    offline_exams.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("offline_exams"), *permission_family("online_tests")))],
)

app.include_router(
    lms.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("lms"), "edupay.parent_portal"))],
)

app.include_router(
    live_classes.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("live_classes"), "edupay.parent_portal"))],
)

app.include_router(
    uploads.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("lms"), *permission_family("online_tests"), *permission_family("live_classes")))],
)

app.include_router(
    parent_portal.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("parent_intelligence"), "edupay.parent_portal"))],
)
app.include_router(
    parent_links.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions("admin_office.students", "admin_office.access_control"))],
)
app.include_router(account_security.router)

app.include_router(
    ai_tutor.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("ai_tutor")))],
)

app.include_router(
    doubts.router,
    dependencies=[Depends(get_authenticated_user)],
)
app.include_router(
    doubts.alias_router,
    dependencies=[Depends(get_authenticated_user)],
)

app.include_router(
    monetization.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("edupay")))],
)

app.include_router(billing.router)

app.include_router(
    bi.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("bi")))],
)

app.include_router(
    predictions.router,
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("predictions"), "edupay.parent_portal"))],
)

app.include_router(
    dashboard.router,
    prefix=f"{settings.api_prefix}",
    tags=["Dashboard"],
    # The school-wide numbers (students, staff, fees) are for the office: the same people the
    # Dashboard page shows its detailed view to (admin, or any Admin Office permission).
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("admin_office")))],
)
app.include_router(
    admin_office.router,
    prefix=f"{settings.api_prefix}/admin-office",
    tags=["Admin Office"],
    dependencies=[Depends(get_authenticated_user), Depends(require_permissions(*permission_family("admin_office")))],
)

if __name__ == "__main__":
    import uvicorn
    
    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        reload=settings.reload,
        log_level="info",
    )
