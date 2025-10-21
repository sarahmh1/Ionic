# Backend - projetIonic

This README documents the small Express/SQLite backend used by the Ionic frontend.
It's intended for developers who need to run, inspect, or modify the backend.

## Quick start

- Install dependencies (from repository root):
  - npm install

- Start the backend in development mode (auto-restarts on change):
  - npm run dev

- Start the backend normally:
  - npm start

The server listens on PORT environment variable (default 3000).

Example (PowerShell):

# Set a different port and start
$env:PORT=3001; node server.js

## Environment variables

- JWT_SECRET: secret used to sign JWT tokens (set to a strong value in production).
- EMAIL_USER: optional, email account for nodemailer.
- EMAIL_PASS: optional, password for EMAIL_USER.
- EMAIL_SERVICE: optional, nodemailer service name (e.g., 'gmail').
- PORT: optional, server port (default 3000).

If EMAIL_* variables are not provided, the app will still run. Email sending is
used for optional notification emails and must be configured before enabling in
production.

## Database

- The backend uses SQLite located at `backend/events.db` by default.
- Tables created at startup (if missing): `users`, `events`, `registrations`, `notifications`.

Simplified schema:

- users:
  - id INTEGER PRIMARY KEY
  - email TEXT UNIQUE
  - password TEXT (bcrypt hash)
  - type TEXT ('organizer' | 'participant')

- events:
  - id INTEGER PRIMARY KEY
  - title, description, location, start_date, end_date, organizer_id

- registrations:
  - id, event_id, user_id, created_at

- notifications:
  - id, user_id, message, scheduled_date, sent (0/1), metadata

Use `npm run inspect-db` to quickly print a sample of rows for debugging.

## Key endpoints

- POST /api/register — create an account. Request body: {email, password, type}
- POST /api/login — log in. Request body: {email, password}
- GET /api/events — list events
- POST /api/events — create event (requires JWT and organizer type)
- POST /api/events/:id/register — register a participant for event (requires JWT)

Notifications:
- GET /api/notifications — list user's notifications (requires JWT)
- GET /api/notifications/unread-count — unread badge count
- POST /api/notifications/:id/mark-read — mark notification read

Note: many endpoints require an Authorization: Bearer <token> header. Tokens
are issued at register/login and are valid for the configured life (default: 1h).

## Safety notes

- Never commit real credentials into source. Use environment variables.
- The CLI helper `fix-user-type.js` mutates the DB directly — use carefully.

## Development tips

- If port 3000 is already in use, set PORT environment var to run another instance.
- To reset the DB to a clean state, see `package.json` scripts (reset-db).

## Contacts

If you need help with the backend wiring or want features (e.g., real email
deliverability, pagination for notifications), open an issue or ask in the
project channel.
