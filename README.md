# RoadLens - Road Damage Reporting

**Live demo:** https://road-damage-api-5bsq.onrender.com  (API docs: `/docs`)  
_Free hosting sleeps when idle, so the first load can take about a minute._

A web app and FastAPI backend where users upload road photos, a trained **YOLO26n** model detects the damage,
and reports are stored with location and repair status. Admins track and update repairs.

![Example detection](docs/example_annotated.jpg)

## Website
The root URL serves a single-page app (plain HTML, CSS and JavaScript, no build step). Visitors first see a landing page (how it works, features, model results, FAQ), then sign in to use the app:
- **Sign in / Create account** with live server status
- **Detect** - drag and drop, browse or paste a photo, add or auto-fill the location, then see the detections drawn on the image with hover details, confidence bars and a metrics row
- **My reports / All reports** - thumbnail grid with filters (damage type, status, date range), paging, a detail view, download and delete; admins also change repair status here
- **Map** - reports with a location on an OpenStreetMap map, coloured by damage type
- **Dashboard** (admin) - totals, damage and status charts, latest reports, CSV export
- **Settings** - change password, links to the API docs and source

## Features
- JWT authentication with `user` and `admin` roles (admins are created by the server operator, never via signup)
- `POST /reports` - upload a photo (+ optional latitude/longitude); the model returns damage type, confidence and bounding boxes, and an annotated image is saved
- Filter reports by damage class, status and date range, with pagination
- Admins update repair status (`pending` -> `in_repair` -> `fixed`) and view statistics
- Users can only see their own reports; admins see all
- Upload validation: JPEG/PNG only, size limit, real image decode check, server-generated filenames
- 21 automated tests (pytest) covering auth, permissions, validation, detection, filters, stats, CSV export and the website

## Detection model
| | |
|---|---|
| Classes | Longitudinal, Transverse, Alligator, Pothole |
| Architecture | YOLO26n (2.39M parameters), exported to ONNX at 800x800 |
| Metrics (paper split, 7,133 val images) | Precision 66.5%, Recall 56.0%, mAP50 61.2%, mAP50-95 31.6% |
| Inference | ONNX Runtime on CPU (~100 ms per image on a laptop-class CPU); no PyTorch needed to serve |

The model was trained as part of my road distress research project. The API loads the exported ONNX file,
letterboxes the image, decodes the raw output and applies class-aware NMS.

## Tech stack
Python, FastAPI, SQLAlchemy 2.0, Pydantic, JWT (PyJWT) + bcrypt, ONNX Runtime, OpenCV, pytest. Frontend: vanilla JavaScript, HTML canvas, Leaflet.
SQLite by default; MySQL/PostgreSQL via `DATABASE_URL`.

## Run locally
```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                    # then edit values
export $(cat .env | xargs)                              # or set variables manually
uvicorn app.main:app --reload
```
Open http://localhost:8000/docs, click **Authorize**, and try the endpoints.
Sample photos are in `sample_images/`.

## Endpoints
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/` | public | The website |
| GET | `/health` | public | Health check |
| POST | `/auth/signup` | public | Create a user account |
| POST | `/auth/login` | public | Get a JWT |
| GET | `/auth/me` | user | Current user |
| PATCH | `/auth/password` | user | Change password |
| POST | `/reports` | user | Upload image, run detection, save report |
| GET | `/reports` | user | List (own; admin: all) with `damage_class`, `status`, `date_from`, `date_to`, `skip`, `limit` |
| GET | `/reports/export.csv` | admin | Download all reports as CSV |
| GET | `/reports/{id}` | owner/admin | One report with detections |
| GET | `/reports/{id}/image` | owner/admin | Annotated image (`?annotated=false` for the original, `?thumbnail=true` for a small preview) |
| PATCH | `/reports/{id}/status` | admin | Update repair status |
| DELETE | `/reports/{id}` | owner/admin | Delete report and images |
| GET | `/stats` | admin | Counts by damage class and status |

## Tests
```bash
pytest -q
```

## Deploy (Railway / Render)
Use the included `Dockerfile` (or `uvicorn app.main:app --host 0.0.0.0 --port $PORT`).
Set `SECRET_KEY`, `DATABASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` as environment variables.
Uploaded images are written to `UPLOAD_DIR`; on hosts with ephemeral disks, attach a volume or move storage to S3.

## Limitations / next steps
- Detection only - physical measurement (crack width/length, PCI) from my research code is not part of this API yet
- Image storage is local disk; cloud object storage would be needed for scale
- Database migrations (Alembic) and rate limiting are not added yet
