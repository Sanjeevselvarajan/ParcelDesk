# ParcelDesk — Full-Stack Parcel Tracking & Dispatch App

ParcelDesk is a full-stack parcel tracking and logistics management application built with **Flask + SQLite** on the backend and **React + Vite** on the frontend.

## Features

- **Public Live Tracking (`/api/track/<tracking_number>`)**: Anyone can track a shipment by tracking number (e.g., `PT-849201`), inspect a 5-step progress indicator, view route/courier metadata, and browse the chronological scan history timeline.
- **Role-Based Authentication (JWT + Hashed Passwords)**:
  - **Customer**: Create shipments, track owned parcels, search/filter by status, and delete pending/cancelled shipments.
  - **Courier**: View assigned/open deliveries and post status + location scan updates (`Picked Up`, `In Transit`, `Out for Delivery`, `Delivered`, `Exception`).
  - **Admin**: Full fleet visibility, assign/reassign couriers, update any parcel status, create or delete shipments.
- **Chronological Scan History**: Every parcel creation, courier assignment, and status scan appends an immutable event to `tracking_events`.
- **Production SPA Serving**: Once the frontend is built (`frontend/dist`), Flask serves both the `/api/*` endpoints and the React app from a single server.

## Project Structure

```text
parcel-tracking-app1-main/
├── backend/
│   ├── app.py              # Flask API server, JWT auth, parcel & tracking endpoints
│   ├── db.py               # SQLite schema, migrations, and demo seed data
│   ├── create_db.py        # CLI helper to initialize & seed parcel_service.db
│   ├── requirements.txt    # Python dependencies
│   └── tests/
│       └── test_api.py     # Automated API integration tests
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.js      # Proxies /api requests to Flask (127.0.0.1:5000)
    └── src/
        ├── App.jsx
        ├── api.js
        ├── index.css
        └── components/
            ├── AuthModal.jsx
            ├── ParcelModals.jsx
            └── TrackingView.jsx
```

## Demo Accounts & Sample Tracking Numbers

| Role | Username | Password |
| --- | --- | --- |
| Admin | `admin` | `admin123` |
| Courier | `courier` | `courier123` |
| Customer | `customer` | `customer123` |

Seeded sample tracking numbers: `PT-849201`, `PT-512094`, `PT-330715`, `PT-907442`.

## Getting Started

### 1. Backend Setup

```bash
cd backend
pip install -r requirements.txt
python create_db.py
python app.py
```

The API runs on `http://127.0.0.1:5000`.

### 2. Frontend Setup (Development)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser. Vite proxies `/api/*` calls to `http://127.0.0.1:5000`.

### 3. Production Build (Single-Server Mode)

```bash
cd frontend
npm run build
cd ../backend
python app.py
```

When `frontend/dist` exists, Flask serves the compiled React frontend directly at `http://127.0.0.1:5000`.

## Running Backend Tests

```bash
python -m unittest discover -s backend/tests -v
```

## Deployment

ParcelDesk includes production deployment configurations (`Dockerfile`, `render.yaml`, `Procfile`, and `.env.example`) that build the React frontend and serve both the UI and API from Gunicorn in a single service.

### Option A: Deploy to Render (Blueprint)
1. Push this repository to GitHub/GitLab.
2. In Render, click **New + → Blueprint** and select the repo (`render.yaml` is detected automatically).
3. *(Optional for persistent SQLite data)* Attach a Persistent Disk mounted at `/var/data` and set `PARCEL_DB_PATH=/var/data/parcel_service.db`.

### Option B: Deploy to Railway / PaaS (`Procfile`)
1. Connect the repository in Railway (or any Procfile-compatible host).
2. Set build command:
   ```bash
   cd frontend && npm ci && npm run build && cd ../backend && pip install -r requirements.txt
   ```
3. Set `SECRET_KEY` and `FLASK_DEBUG=0` in environment variables (and optionally mount a volume for `PARCEL_DB_PATH`).

### Option C: Deploy with Docker
```bash
docker build -t parceldesk .
docker run -p 5000:5000 -e SECRET_KEY="your-random-secret" parceldesk
```

### Option D: Deploy to Vercel
ParcelDesk includes `vercel.json`, `api/index.py`, and root `requirements.txt` for Vercel:
1. Push the repo to GitHub and import it at **https://vercel.com/new**.
2. Keep the root directory as `./` (Vercel reads `vercel.json`, builds `frontend/dist`, and deploys `api/index.py`).
3. Add `SECRET_KEY` in **Project Settings → Environment Variables**.

> **Note on SQLite in Vercel:** Vercel serverless functions use an ephemeral `/tmp` filesystem (`PARCEL_DB_PATH` automatically uses `/tmp/parcel_service.db` when `VERCEL` is set). Demo data is seeded on cold start, and edits persist only for the lifetime of a warm serverless instance. For permanent database storage, deploy the backend on Render/Railway with a persistent disk or connect an external database.

Health check endpoint: `GET /api/health`
