# Weather-Aware Truck Routing

React + Django app that recommends the safest truck route based on weather, load weight, and travel time.

## Live demo
- Hosted: https://weather.codeforges.tech
- Loom walkthrough: (add link)

## Features
- 3 route options from OpenRouteService
- Weather sampled every 10/25/50 mi at the truck's ETA
- Risk classification with load-weight overrides
- Route recommendation (fewest severe miles → high miles → avg risk → time)
- Map with routes, checkpoints, ETAs, summaries
- Corridor risk heatmap with 0–48h forecast slider

## Local setup
Backend:
```
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env  # add ORS_API_KEY
python manage.py runserver
```
Frontend:
```
cd frontend
npm install
npm run dev
```

## Tests
```
cd backend && pytest -q
cd frontend && npm run build
```

## Environment
See `backend/.env.example`. `ORS_API_KEY` is required; weather/geocoding are keyless.

## Assumptions
- Risk thresholds are half-open intervals as documented in `backend/routing/risk.py`.
- Checkpoint risk applies to the segment starting at that checkpoint.
- Heatmap slider is hours after departure.
- Departure beyond forecast horizon is flagged as unknown.
