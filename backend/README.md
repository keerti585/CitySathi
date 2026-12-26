# City Sarthi API

## Run locally

From `backend`, create and activate a virtual environment, install dependencies, configure `.env`, then run:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload
```

The API listens on `http://localhost:8000`; OpenAPI docs are at `/docs`.

## Required configuration

Copy `.env.example` to `.env`. Set:

- `MONGODB_URI` and `DATABASE_NAME` for the MongoDB database.
- `JWT_SECRET` to a cryptographically random secret of at least 32 characters.
- `OFFICER_ACTIVATION_SECRET` to a different random secret of at least 32 characters.
- `ADMIN_ID` and `ADMIN_PASSWORD_HASH` for the administrator sign-in.
- `OFFICER_ACTIVATION_CODE_EXPIRY_HOURS` to an integer from 1 through 8760 (default: 168).
- `SIGHTENGINE_API_USER` and `SIGHTENGINE_API_SECRET` for AI-generated-image detection. If unavailable, complaints are accepted for manual image review; keep both values in environment configuration and never commit credentials.

Generate the administrator Argon2 password hash without putting the plaintext password in shell history:

```powershell
python -c "from getpass import getpass; from pwdlib import PasswordHash; print(PasswordHash.recommended().hash(getpass()))"
```

Store the printed hash in `ADMIN_PASSWORD_HASH`. Do not commit `.env` or generated secrets.
The frontend defaults to the local API URL; set `VITE_API_BASE_URL` when the API is hosted elsewhere.

## Officer accounts

The administrator creates an account with an Officer ID and a high-entropy activation code in the officer management page, then manually provides both to the officer. Only a keyed hash of the code is stored. The activation code is single-use and expires after the configured period. MongoDB indexes for officer IDs and activation credentials are created when the officer service is first used.

Officer activation and login routes are public; officer list, create, update and password-reset routes require an administrator bearer token. Officer dashboard sessions use signed bearer tokens and are checked against the active account.

Authenticated officers can retrieve their profile at `GET /officers/me`, update only their name, email and phone with `PATCH /officers/me`, and change their password with `POST /officers/me/password` (current and new password required). Department and region remain administrator-managed. Only administrators can reset an officer password.

Complaint and notification APIs are not implemented yet. The repository currently has no backend complaint or notification collection definitions; the complaint and notification data in the Officer UI is browser-side mock data. Before adding persistence or API routes, integrate the actual collections and field mappings supplied by the data owner. This avoids creating duplicate collections or assuming assignment, status-history, image, GPS, resolution-upload or notification schemas.

## Officer complaint and notification service components

Schema-independent domain services are in place, but they are not HTTP endpoints and do not persist data. `OfficerComplaintService` uses a repository protocol whose methods must scope operations to the authenticated officer; the adapter must atomically update status and append complaint history. Allowed transitions are `Assigned` to `In Progress` and `In Progress` to `Resolved`. Resolution requires non-empty remarks and a valid JPEG, PNG, or WebP image no larger than 5 MiB. The eventual HTTP upload endpoint should use multipart form data and enforce request limits before reading the upload into memory; the schema-independent service accepts validated image bytes and media type. `FileSystemImageStorage` is a replaceable local adapter; production deployments can provide another `ImageStorage` implementation.

`OfficerNotificationService` uses a repository protocol for officer-scoped listing, creation, and read marking. Its assignment/update/resolution methods are hooks for the future assignment and complaint workflows; they are not called until those workflows are integrated. The domain records and repository contracts are application-level interfaces, not MongoDB collection or document schemas.

Run the complete Officer-specific suite from `backend` with `python -m unittest discover -v -p "test_officer*.py"`.

### Required repository mapping from the data owner

Before any MongoDB adapter is written, provide the existing Officer collection name and sample documents. Map the Officer identifier, password hash, activation state/code and expiry, account status, name, email, phone, assigned department, assigned region, and creation/update timestamps. Confirm which existing field stores each value and which fields are administrator-managed. The current account service expects specific Officer field names and creates indexes when it is first used; verify those assumptions and existing indexes to avoid creating or indexing the wrong collection.

For complaints, provide the existing collection name and sample documents that identify the complaint ID, assigned Officer ID (including whether assignment is a scalar or nested structure), current status, department, region, category, complaint images, GPS coordinates, resolution remarks/image reference, history representation, and timestamps. Include field types, nullable/optional fields, actual status/category values, image storage references, current indexes, and which assignment/status fields may change concurrently. Specify the atomic update mechanism available for status plus history and resolution writes.

For notifications, provide the existing collection name and sample documents identifying the notification ID, recipient Officer ID, event/type, title/message or equivalent content, created time, read state/read time, and any complaint reference. Include field types, optional fields, existing indexes, and how notification write failures should be surfaced to the assignment/status workflow.

The future adapters must implement `ComplaintRepository` and `NotificationRepository`; set the resulting service objects on `app.state.officer_complaint_service` and `app.state.officer_notification_service` before registering dependent routes. The dependency providers in `officer_dependencies.py` return HTTP 503 while those services are absent. Do not register complaint or notification endpoints until adapters are ready.

Call `notify_assignment` only after a new assignment has been persisted, `notify_complaint_update` after a status/history update has been persisted, and `notify_complaint_resolution` after resolution has been persisted. These hooks are not wired into the Administrator or Citizen workflows.

### Officer production security and image configuration

Development/testing uses an in-process security store and the filesystem image adapter. Production requires `APP_ENV=production`, a reachable `REDIS_URL`, and `S3_BUCKET_NAME` plus `AWS_REGION`. The shared FastAPI application starts independently of Officer Redis and S3; Officer authentication and protected requests fail closed with HTTP 503 when Redis configuration or connectivity is unavailable. Login and activation verification rate limits are configurable with the `OFFICER_LOGIN_*` and `OFFICER_ACTIVATION_*` settings. Redis-backed session generations revoke Officer JWTs after officer password changes or administrator resets; tokens also carry a unique `jti`.

Configure S3 credentials through the standard AWS credential chain (prefer an instance/task role) or the paired `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables. Production image operations validate S3 configuration, connectivity, and all four S3 Block Public Access settings at the Officer image dependency boundary; unavailable or non-private S3 returns HTTP 503. The S3 adapter does not set public ACLs, applies server-side encryption, and issues short-lived presigned read URLs only after the assigned-complaint repository confirms Officer ownership. Create the bucket and IAM policy separately; grant only bucket public-access-block inspection, `s3:ListBucket` for image-operation availability checks, and the required object get/put/delete actions. Keep the bucket private and rotate credentials. Filesystem storage is explicitly rejected when `APP_ENV=production`.

No live Redis, S3, or MongoDB integration has been exercised by the unit tests. The Officer account adapter still uses the existing code-level Officer collection assumption; reconcile it with the actual Officer data structure before connecting to production.
