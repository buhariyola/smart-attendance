# Smart Attendance System

Flask REST API (`/api/v1`) with a React frontend. Attendance is confirmed by a signed QR code plus face
verification (InsightFace ArcFace embeddings compared by cosine similarity). The web app is the only user interface.

## Walkthrough login (local demo)

| Account | Sign in with | Password |
| --- | --- | --- |
| Student (enrolled in CSC401 and CSC402) | `UG22CSC1043` | `12345678` |
| Administrator | `admin` | `12345678` |
| Lecturers | `LEC-001`, `LEC-002` | `12345678` |
| Students | `NWU/CS/2024/001` to `NWU/CS/2024/011` | `12345678` |

The demo password is deliberately simple so the walkthrough works out of the box. It is for local use only:
`flask seed-demo` refuses to run when `APP_ENV=production`, and production accounts must use real passwords.

## Windows setup (PowerShell)

Terminal 1, the API (port 5000):

    py -3.11 -m venv .venv
    .\.venv\Scripts\Activate.ps1
    pip install -r requirements.txt
    # Keep your existing .env. Do not overwrite SECRET_KEY, QR_SIGNING_KEY, FACE_TEMPLATE_KEY or DATABASE_URL.
    # Load the variables for this session (simple parser, no quoting support):
    Get-Content .env | Where-Object { $_ -notmatch '^\s*#' -and $_ -match '=' } | ForEach-Object {
      $k, $v = $_ -split '=', 2; [Environment]::SetEnvironmentVariable($k.Trim(), $v.Trim(), 'Process') }
    $env:FLASK_APP = "smart_attendance.web:create_app"
    flask seed-demo
    flask run --port 5000

Terminal 2, the web app (port 5173):

    cd frontend
    npm install
    npm run dev

Open **http://localhost:5173** in your browser. Use `localhost:5173`, not port 5000: the API on port 5000
only answers JSON and has no pages of its own.

If you seeded the database before this release, run `flask seed-demo` again. It finds the existing demo data
and resets the `UG22CSC1043` account to the demo password, so you do not need to delete `dev.db`.

## Tests and build

    pytest                                  # backend
    cd frontend
    npm test                                # component and routing tests
    npm run build                           # tsc --noEmit, then the production bundle in frontend/dist

## How the app talks to the API

The React app only ever uses same-origin paths (`/api/v1/...`). Vite forwards `/api` to Flask on port 5000
(`frontend/vite.config.ts`), so the browser stays on 5173, the session cookie is same-origin, and navigation
after sign-in happens inside React Router. For production, serve `frontend/dist` from the reverse proxy and
forward only `/api` to the application server.

## What is built

- Authentication: Argon2 passwords, lockout after repeated failures, CSRF protection, a 30-minute idle
  session, forced password change for temporary passwords.
- Students: consent give and withdraw (withdrawal deletes face templates), face enrolment (3 to 6 images, encrypted
  embeddings), QR token, attendance summary with warning and alert levels.
- Lecturers: own courses only, open and close sessions in verified, QR-only and face-only modes, live attendance,
  a three-step scanner, review of flagged records.
- Administrator: overview with live counts and per-course attendance, user management (create, activate,
  deactivate, password reset), courses, enrolments (single and CSV import), audit log, attendance threshold.
- Reports: filters by course, student, date range and department; CSV and XLSX export; every export is audited.
- Security: role checks on every endpoint, security headers (CSP, nosniff, frame denial, referrer policy,
  no-store on API, HSTS over HTTPS), production checks (MySQL required, secure cookies, no mock face engine),
  CSV formula-injection protection, rate limits on login, face endpoints and exports.

## Not built or not verified

- Liveness detection is not implemented. A printed photograph or a video of a face can pass this system. Do not
  describe the system as protected against spoofing until a dedicated anti-spoofing method has been tested with
  recorded attack samples.
- Genuine-versus-impostor verification has not been run on real consented photographs. Run
  `FACE_TEST_DIR=<folder>` with `a1.jpg`, `a2.jpg` (one consenting person) and `b1.jpg` (a different consenting person).
- The web interface was checked in headless Chromium for layout, sign-in and navigation in both themes and at
  phone width. Camera capture and QR decoding were not exercised, because a headless browser has no camera.
- Alembic migrations, marshmallow validation and the OpenAPI document are not included. `create_all` runs at
  start-up and must not be relied on for production schema changes.

## Production deployment (outline)

1. Install MySQL 8 and create a database and user with only the privileges the app needs.
2. Set `APP_ENV=production`, `DATABASE_URL=mysql+pymysql://user:password@host/attendance`, `COOKIE_SECURE=true`,
   `HSTS_ENABLED=true`, and fresh values for `SECRET_KEY` (32+ characters), `QR_SIGNING_KEY` (32+ bytes) and
   `FACE_TEMPLATE_KEY` (a Fernet key). Store them in the service manager's secret store, never in the repository.
3. The app refuses to start in production with SQLite, insecure cookies, or the mock face engine.
4. Serve the API with `waitress` (Windows) or `gunicorn` (Linux) behind an HTTPS reverse proxy. Forward only `/api`
   to the app; serve `frontend/dist` as static files.
5. Rate limits use in-memory storage by default. For several workers, set `RATELIMIT_STORAGE_URI` to a shared store.

## Configuration (environment variables)

SECRET_KEY, QR_SIGNING_KEY, FACE_TEMPLATE_KEY, DATABASE_URL, APP_ENV (development|production),
COOKIE_SECURE (true|false), HSTS_ENABLED, RATELIMIT_ENABLED, RATELIMIT_STORAGE_URI, FACE_MODEL_NAME (default buffalo_l).
The face match threshold is 0.38 and lives in `smart_attendance/face.py` (`DEFAULT_THRESHOLD`). The minimum
attendance percentage (default 75) is set by an administrator on the Overview page.
