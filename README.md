# 🛡️ SafeCircle — Women Safety SOS App

🌐 **Live Public App (Install on Phone or Open Anywhere):**  
👉 **[https://safecircle-app-production.up.railway.app](https://safecircle-app-production.up.railway.app)**

> Open the link above on your phone (Android Chrome or iPhone Safari) and tap **Add to Home Screen / Install App** to install SafeCircle like a native app with live GPS, panic siren, 10s audio evidence, Fake Call escape, Light/Dark mode, and Admin Feature Manager.

---

## Core Features

- **Quick SOS Button:** One-tap emergency alert with 5-second auto-trigger countdown, panic siren, live GPS coordinates, 10-second audio evidence recording, and one-tap native SMS & Call to Trusted Contacts.
- **Trusted Contacts:** Add, manage, call, and alert family & friends.
- **Live Location Sharing:** Share live GPS location for 15 / 30 / 60 minutes.
- **Fake Call Escape:** Schedule a realistic incoming call with ringtone and connected call timer.
- **Safe Route Planner:** Open walking directions prioritizing well-lit avenues and transit corridors.
- **Admin Area (Same App — Admin Login Tab):** Live KPIs, SOS incident monitoring & resolution, Broadcast Safety Alerts, User Oversight, and a live **Feature Manager** to publish new helplines, links, SMS templates, or safety cards directly to all users.
- **Light & Dark Mode:** Instant theme switcher with persistent preference.

## Project Structure

```
SafeCircle/
├── Dockerfile             # Production container for Railway deployment
├── run_preview.py         # Persistent SQLite + PWA server (Python 3 stdlib)
├── backend/
│   ├── server.js          # Node.js + Express + MongoDB + Socket.io + Twilio API
│   ├── package.json
│   ├── .env.example
│   └── public/            # Installable Mobile PWA (User App + Admin Dashboard)
│       ├── index.html
│       ├── styles.css
│       ├── app.js
│       ├── manifest.json
│       └── sw.js
└── frontend/              # React Native (Expo) mobile app
    ├── App.js
    ├── app.json
    └── package.json
```

## Run Locally

### Option 1: Python 3 (Zero Dependencies + Persistent SQLite)
```bash
python run_preview.py
```
Open **http://localhost:3000** (or your LAN IP on the same Wi-Fi).

### Option 2: Node.js + MongoDB + Socket.io + Twilio
```bash
cd backend
cp .env.example .env
npm install
npm start
```

### Option 3: React Native Mobile App (Expo)
```bash
cd frontend
npm install
npx expo start
```
