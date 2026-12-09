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
- `OFFICER_ACTIVATION_CODE_EXPIRY_HOURS` to an integer from 1 through 8760 (default: 168).

The administrator login used by the frontend is stored in the `administrators` collection. Create the first account once from `backend` with:

```powershell
python -m scripts.seed_admin
```

Do not commit `.env` or generated secrets. Set `VITE_API_BASE_URL` in the frontend environment files when the API is hosted elsewhere.

## Officer accounts

The administrator creates an account with an Officer ID and a high-entropy activation code in the officer management page, then manually provides both to the officer. Only a keyed hash of the code is stored. The activation code is single-use and expires after the configured period. MongoDB indexes for officer IDs and activation credentials are created when the officer service is first used.

Officer activation and login routes are public; officer list, create, update and password-reset routes require an administrator bearer token. Officer dashboard sessions use signed bearer tokens and are checked against the active account.

Authenticated officers can retrieve their profile at `GET /officers/me`, update only their name, email and phone with `PATCH /officers/me`, and change their password with `POST /officers/me/password` (current and new password required). Department and region remain administrator-managed. Only administrators can reset an officer password.

## Complaint assignment

The existing MongoDB `complaints`, `officers`, `departments`, and `regions` collections are used; assignment does not create another collection. Citizen submissions use `POST /api/complaints/` with `category`, `region`, `address`, and the required image. Category mapping and region resolution are performed by the backend before the complaint is inserted.

Complaint documents store `category`, `department`, `region`, `assigned_officer_id`, `assignment_status`, and `assignment_reason` alongside the existing complaint code, status, location, and image reference. Department values are derived from the complaint category. A region must match an active region managed in the administrator portal for an officer to be eligible; if no matching active officer exists, the complaint stays unassigned and the API returns the reason.

Administrator routes use the existing `/admin/auth` bearer-token authentication:

- `GET /admin/complaints` loads the MongoDB complaint collection.
- `PATCH /admin/complaints/{complaint_id}/assignment` assigns or clears an officer assignment.
- `PATCH /admin/complaints/{complaint_id}/status` updates the existing `Pending` → `In Progress` → `Resolved` workflow.

Both assignment and status writes validate the active officer's department and region server-side. The officer `GET /officers/complaints` endpoint likewise returns only records assigned to the authenticated officer and matching that officer's department and region. No additional database or environment migration is required.

Run the relevant regression tests from `backend`:

```powershell
python -m unittest test_complaint_assignment test_admin_complaint_assignment_api test_complaint_images test_officer_complaint_api
```

## Other officer services

The separate officer resolution and notification domain services retain their repository interfaces. They are not used by the complaint assignment APIs described above; resolution-image persistence and notification workflow changes are outside this assignment integration.

### Officer production security and image configuration

Development/testing uses an in-process security store and the filesystem image adapter. Production requires `APP_ENV=production`, a reachable `REDIS_URL`, and `S3_BUCKET_NAME` plus `AWS_REGION`. The shared FastAPI application starts independently of Officer Redis and S3; Officer authentication and protected requests fail closed with HTTP 503 when Redis configuration or connectivity is unavailable. Login and activation verification rate limits are configurable with the `OFFICER_LOGIN_*` and `OFFICER_ACTIVATION_*` settings. Redis-backed session generations revoke Officer JWTs after officer password changes or administrator resets; tokens also carry a unique `jti`.

Configure S3 credentials through the standard AWS credential chain (prefer an instance/task role) or the paired `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables. Production image operations validate S3 configuration, connectivity, and all four S3 Block Public Access settings at the Officer image dependency boundary; unavailable or non-private S3 returns HTTP 503. The S3 adapter does not set public ACLs, applies server-side encryption, and issues short-lived presigned read URLs only after the assigned-complaint repository confirms Officer ownership. Create the bucket and IAM policy separately; grant only bucket public-access-block inspection, `s3:ListBucket` for image-operation availability checks, and the required object get/put/delete actions. Keep the bucket private and rotate credentials. Filesystem storage is explicitly rejected when `APP_ENV=production`.

No live Redis, S3, or MongoDB integration has been exercised by the unit tests. The Officer account adapter still uses the existing code-level Officer collection assumption; reconcile it with the actual Officer data structure before connecting to production.
