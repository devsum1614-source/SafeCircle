# 🛡️ SafeCircle — Women Safety SOS App

Full-stack Women Safety SOS platform with a **Node.js + Express + MongoDB + Socket.io + Twilio** backend, an interactive **Web App & Admin Command Center**, a **React Native (Expo)** mobile app, and a zero-dependency **Python 3 preview server** for instant local testing.

## Project Structure

```
SafeCircle/
├── backend/
│   ├── server.js          # Node.js + Express + MongoDB + Socket.io + Twilio API
│   ├── package.json
│   ├── .env.example
│   └── public/            # Interactive Web App (User SOS + Admin Dashboard)
│       ├── index.html
│       ├── styles.css
│       └── app.js
├── frontend/              # React Native (Expo) mobile app
│   ├── App.js
│   ├── app.json
│   └── package.json
└── run_preview.py         # Instant local preview server (Python 3 stdlib, no npm required)
```

## Demo Accounts

- **User (Jane Doe):** `+919876543210` / `user123`
- **Admin:** `+919000000000` / `admin123`

## Option 1: Instant Preview (Python 3 — No Node.js Required)

```bash
python run_preview.py
```

Open **http://localhost:3000** in your browser.

## Option 2: Production Backend (Node.js + MongoDB + Socket.io + Twilio)

```bash
cd backend
cp .env.example .env
npm install
npm start
```

- Connects to `MONGO_URI` automatically; falls back to in-memory demo mode if MongoDB isn't running locally.
- Sends live SMS via Twilio when `TWILIO_SID`, `TWILIO_TOKEN`, and `TWILIO_PHONE` are set in `.env`.

## Option 3: React Native Mobile App (Expo)

```bash
cd frontend
npm install
npx expo start
```

Update `API_BASE` in `frontend/App.js` to your machine's LAN IP when testing on a physical device via Expo Go.
