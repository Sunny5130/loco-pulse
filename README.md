# LocoPulse — Railway Locomotive Predictive Maintenance Platform

**Stack:** React.js (Vite) + Node.js (Express) + MongoDB (Mongoose) + Embedded MQTT Broker (`aedes`) + WebSocket (`ws`)

## Architecture Highlights
- **5 Locomotive Nodes (`LOCO-01` to `LOCO-05`)**, **5 Subsystems**, **19 Parameters**:
  - **Node 1 (`LOCO-01`)**: Physical 12V DC Traction Motor via ESP32 (`LM35`, `SW-420`, `ACS712`, Voltage Sensor) + 4 simulated subsystems (`Gearbox`, `Transformer`, `Cooling System`, `Braking System`).
  - **Nodes 2–5**: Fully simulated across all 5 subsystems following the exact sampling intervals from `LocoPulse_Subsystem_Parameters_and_Sampling.pdf`.
- **4-Role Hierarchy & Access Constraints**:
  1. `RAILWAY_BOARD` (**Railway Board Management**) — Single-man global access; views everything and schedules trains after Maintenance Supervisor acceptance.
  2. `MAINTENANCE_SUPERVISOR` (**Maintenance Supervisor**) — Strictly 1 per State/Zone; reserves detected faults, dispatches to Assistant Maintenance Supervisor by train depot/location, and performs final acceptance before sending to Railway Board Management.
  3. `ASSISTANT_SUPERVISOR` (**Assistant Maintenance Supervisor**) — Multiple per State (assigned to specific Workshop Depots); assigns requests to the matching specialty Maintenance Engineer and approves completed repairs before escalating to State Maintenance Supervisor.
  4. `MAINTENANCE_ENGINEER` (**Maintenance Engineer**) — Assigned under a depot AMS with a subsystem specialty (`TRACTION_MOTOR`, `TRANSFORMER`, `GEARBOX`, `COOLING_SYSTEM`, `BRAKING_SYSTEM`).

## Running Locally

### 1. Start MongoDB
Ensure MongoDB is running on `mongodb://127.0.0.1:27017` (or set `MONGODB_URI` in `backend/.env`).
If MongoDB Windows Service is not running, you can start a local instance:
```powershell
mkdir data\db -Force
& "C:\Program Files\MongoDB\Server\8.0\bin\mongod.exe" --dbpath .\data\db --port 27017
```

### 2. Start Node.js Backend (API + MQTT Broker + WebSocket + Simulator)
```powershell
cd backend
npm run dev
```
- REST API: `http://localhost:5000`
- WebSocket stream: `ws://localhost:5000/ws`
- Embedded MQTT Broker: `mqtt://0.0.0.0:1883` (ESP32 topic: `locopulse/LOCO-01/traction_motor`)

### 3. Start React.js Frontend
```powershell
cd frontend
npm run dev
```
Open `http://localhost:5173`.

## Deploying to Vercel (Single Project + MongoDB Atlas)

This repository includes `vercel.json` and `api/index.js` so you can deploy **both the React frontend and the API** directly to Vercel:

1. Push this repository to GitHub (`.gitignore` excludes `node_modules/`, `data/`, and `.env`).
2. Import the repository in **Vercel** (keep Root Directory as `.`).
3. Add **Environment Variables** in Vercel Project Settings:
   - `MONGODB_URI` = your **MongoDB Atlas** connection string (e.g., `mongodb+srv://user:pass@cluster.mongodb.net/locopulse?retryWrites=true&w=majority`)
   - `JWT_SECRET` = any strong random secret string
4. Deploy. On the first request, the backend automatically connects to MongoDB Atlas and seeds the 5 locomotives and demo accounts.
5. On Vercel Serverless, simulated telemetry ticks run automatically on-demand when viewing the dashboard (3-second live sync), and your Node 1 ESP32 can send real readings via HTTP `POST https://<your-app>.vercel.app/api/telemetry/ingest`.

## Demo Accounts (Password: `Loco@123`)
- **Railway Board Management (Single-Man):** `board@locopulse.in`
- **Maharashtra Maintenance Supervisor:** `sup.maharashtra@locopulse.in`
- **Kalyan Depot Assistant Maintenance Supervisor:** `ams.kalyan.maharashtra@locopulse.in`
- **Kalyan Traction Motor Engineer:** `eng.tractionmotor.kalyan@locopulse.in`
- **Gujarat Maintenance Supervisor:** `sup.gujarat@locopulse.in`
