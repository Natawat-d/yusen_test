# Data Report: Excel import · filters · charts · export

A web app for importing Excel files, filtering the data, viewing charts and exporting reports.
React (frontend) + FastAPI (backend) + SQLite, running in a single Docker container.

## Features

| | |
|---|---|
| **User accounts** | Sign-in required · admins create, disable and delete accounts, reset passwords and set roles · users change their own password · temporary lock after 5 wrong passwords |
| **File management** | Upload .xlsx (drag and drop) · rename · choose the sheet to import · download the original · delete (owner or admin) · **files are private** to the uploader and admins until shared with everyone or with chosen users |
| **Reads any Excel layout** | Not tied to the sample file's columns: finds the header row (skipping report titles and total rows), infers each column's type (date / number / text) and role (date, category, measure, ID, text) · adjustable in “Column settings” |
| **Data quality checks** | Reports skipped rows, unreadable values, spelling variants that were merged (e.g. `ACME LINE.` → `ACME LINE`), and cells holding two dates (split into first / last) |
| **Filters** | Date range (on a date column you choose) · search several Job / Invoice / PO / Container numbers at once (comma or space separated, partial match) · filter on every category column · “is blank / has a value” conditions (e.g. no Delivery Date yet) · shared across all pages |
| **Charts** | KPIs · progress per date column · line chart by day / week / month · bar chart per category column (choose the measure shown) · PNG download · table view |
| **Reports** | Excel (Summary + per-category sheets with native Excel charts + Timeline + every row in Detail) · CSV (UTF-8 BOM so Excel opens non-ASCII text correctly) · print / save PDF from the “Report” page |
| **Several files together** | Select several files that share a template (e.g. monthly exports) and view them combined |

### Shipment template preset

When the columns match the shipment template (Job, CTNR NO., ATA …), these defaults are set:
- Count **distinct containers** (a container shared by several Jobs counts once)
- **Cartons / CBM are Job-level totals** repeated on every container row → summed once per Job
- Lead times: ATA → Customs release, Doc received → Doc complete, Customs release → Delivery, ATA → Delivery
- Timeline lines: ATA, Customs release, Delivery date

The template has no separate PO column; PO numbers embedded in the Invoice No are found by partial-match search.
Files that don't match the template get generic defaults (count rows, sum numbers on every row), which can be changed per file.

## Run locally (development)

```bash
# backend
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
ADMIN_PASSWORD=<choose-one> .venv/bin/uvicorn app.main:app --reload --port 8000

# frontend (second terminal): proxies /yusen/api to :8000
cd frontend && npm install && npm run dev
# open http://localhost:5173/yusen/
```

Backend tests: `cd backend && .venv/bin/python -m pytest -q`

## Deploy with Docker

```bash
cp .env.example .env          # set a strong ADMIN_PASSWORD
docker compose up -d --build  # serves 127.0.0.1:3630/yusen/
```

- Data (SQLite + uploaded files) lives in the `yusen-data` volume.
- The first admin account is created from `ADMIN_USERNAME` / `ADMIN_PASSWORD` when there are no users yet. If no password is set, a random one is written to `/data/initial-admin-password.txt`.
- The reverse proxy (Caddy) must pass `/yusen` through **without stripping the prefix**:

```caddy
@yusen path /yusen /yusen/*
handle @yusen {
	reverse_proxy 127.0.0.1:3630
}
```

Change the path with `BASE_PATH` (used at both build time and runtime).

## Layout

```
backend/app/
  parser.py      generic Excel reader (header row, types, roles, quality checks)
  profiles.py    default counting settings + the shipment template preset
  analytics.py   filters, KPIs, grouping, timeline, lead times
  report.py      Excel (with charts) and CSV export
  datasets.py    store / load data, merge several files
  routers/       auth, users, files, data
frontend/src/
  pages/         Dashboard, Data, Report, Files, Users, Login
  components/    FilterBar, charts, ColumnSettings, …
```

## Security

- Passwords hashed with scrypt · session cookie `HttpOnly` + `SameSite=Strict` (+ `Secure` over HTTPS) · sessions revoked on password change or account disable
- Failed sign-ins are limited per username + client IP (5 per 10 min) and per IP (20 per 10 min), so an outsider cannot lock a real user out; unknown usernames take as long as wrong passwords
- State-changing API calls from another site or subdomain are refused (`Sec-Fetch-Site` / `Origin` check), since `SameSite` treats sibling subdomains as the same site
- Request bodies are capped before parsing (uploads `MAX_UPLOAD_MB` + 1 MB, everything else 2 MB); workbooks over 200 MB unpacked are refused; XML is parsed with `defusedxml`
- Exports never turn uploaded text such as `=HYPERLINK(...)` into live formulas (Excel cells stay text; CSV values get a leading `'`)
- Files are private by default; every file list, data query, export and download checks visibility, and a file you cannot see answers 404 like a missing one
- Database and uploads are owner-only (dirs `700`, files `600`, re-applied at every start) and SQLite runs with `secure_delete=ON`
- The container runs as uid/gid 10001 with a read-only filesystem (only `/data` and a 64 MB `/tmp` are writable), no Linux capabilities and `no-new-privileges`, and only listens on 127.0.0.1
- On its own host (`BASE_PATH=/`) over HTTPS the session cookie is `__Host-yusen_session`, so sibling subdomains cannot set or overwrite it
- Interactive API docs are off unless `API_DOCS=true`; security events (sign-ins, uploads, downloads, deletes, exports, user changes) are logged as `AUDIT` lines in `docker logs`
- `input/` and `*.xlsx` are in `.gitignore` / `.dockerignore`: the sample file is never committed or baked into the image
