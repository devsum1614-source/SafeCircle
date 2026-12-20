"""
SafeCircle — Dual-Port Persistent Server (Python 3 stdlib + SQLite)
- Port 3000: User App (Installable Mobile PWA)
- Port 4000: Dedicated Admin Portal (Manage SOS, Users, Broadcasts & Live Features)
- Shared SQLite database: safecircle.db
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import smtplib
import socket
import sqlite3
import threading
from datetime import datetime, timezone
from email.message import EmailMessage
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen
from xml.sax.saxutils import escape as xml_escape

USER_PORT = int(os.environ.get("PORT", "3000"))
ADMIN_PORT = int(os.environ.get("ADMIN_PORT", "4000"))
HOST = os.environ.get("HOST", "0.0.0.0")
SECRET = os.environ.get("JWT_SECRET", "safecircle_prod_secret_change_me").encode()
BASE_DIR = Path(__file__).parent
PUBLIC_DIR = BASE_DIR / "backend" / "public"
DB_PATH = BASE_DIR / "safecircle.db"

ADMIN_PHONE = os.environ.get("ADMIN_PHONE", "8050038191")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "8050038191")

LIVE_SHARES = {}


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def make_id(prefix="id"):
    return f"{prefix}_{secrets.token_hex(5)}"


def hash_pw(pw: str) -> str:
    return hashlib.sha256(f"sc_salt_v1:{pw}".encode()).hexdigest()


def sign_token(payload: dict) -> str:
    body = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    sig = hmac.new(SECRET, body.encode(), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def verify_token(token: str):
    try:
        body, sig = token.split(".", 1)
        expected = hmac.new(SECRET, body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        padded = body + "=" * (-len(body) % 4)
        return json.loads(base64.urlsafe_b64decode(padded).decode())
    except Exception:
        return None


def get_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def send_twilio_sms_and_call(to_phone: str, user_name: str, lat: float, lng: float, address: str):
    """Send real SMS + automated Voice Call via Twilio REST API if env vars are set."""
    sid = os.environ.get("TWILIO_SID", "").strip()
    token = os.environ.get("TWILIO_TOKEN", "").strip()
    from_phone = os.environ.get("TWILIO_PHONE", "").strip()
    if not (sid and token and from_phone):
        return {"smsDelivered": False, "callPlaced": False, "mode": "device-native"}

    auth = base64.b64encode(f"{sid}:{token}".encode()).decode()
    headers = {"Authorization": f"Basic {auth}", "Content-Type": "application/x-www-form-urlencoded"}
    maps_url = f"https://maps.google.com/?q={lat},{lng}"
    sms_body = f"🚨 SOS EMERGENCY! {user_name} needs help immediately. Live location ({address}): {maps_url}"

    sms_ok = False
    call_ok = False
    try:
        req = Request(
            f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
            data=urlencode({"From": from_phone, "To": to_phone, "Body": sms_body}).encode(),
            headers=headers,
            method="POST",
        )
        with urlopen(req, timeout=8) as resp:
            sms_ok = 200 <= resp.status < 300
    except Exception as e:
        print(f"[Twilio SMS Error] {to_phone}: {e}")

    try:
        safe_name = xml_escape(user_name)
        twiml = (
            f"<Response><Say voice='alice' loop='2'>"
            f"Emergency SOS Alert from SafeCircle. {safe_name} has triggered an emergency SOS and needs help immediately. "
            f"Please check your text messages for their live GPS location link right now."
            f"</Say></Response>"
        )
        req = Request(
            f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Calls.json",
            data=urlencode({"From": from_phone, "To": to_phone, "Twiml": twiml}).encode(),
            headers=headers,
            method="POST",
        )
        with urlopen(req, timeout=8) as resp:
            call_ok = 200 <= resp.status < 300
    except Exception as e:
        print(f"[Twilio Call Error] {to_phone}: {e}")

    return {"smsDelivered": sms_ok, "callPlaced": call_ok, "mode": "twilio"}


def send_email_alert(to_email: str, user_name: str, lat: float, lng: float, track_url: str):
    """Send free background email alert via SMTP (e.g. Gmail App Password) when configured."""
    smtp_host = os.environ.get("SMTP_HOST", "smtp.gmail.com").strip()
    smtp_port = int(os.environ.get("SMTP_PORT", "587"))
    smtp_user = os.environ.get("SMTP_USER", "").strip()
    smtp_pass = os.environ.get("SMTP_PASS", "").strip()
    if not (to_email and smtp_user and smtp_pass):
        return False
    try:
        maps_url = f"https://maps.google.com/?q={lat},{lng}"
        msg = EmailMessage()
        msg["Subject"] = f"🚨 SOS EMERGENCY from {user_name} — SafeCircle"
        msg["From"] = smtp_user
        msg["To"] = to_email
        msg.set_content(
            f"URGENT SOS ALERT!\n\n"
            f"{user_name} triggered an emergency SOS on SafeCircle.\n\n"
            f"Google Maps Location: {maps_url}\n"
            f"Live Tracking Page: {track_url}\n\n"
            f"Please call them immediately!"
        )
        with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as s:
            s.starttls()
            s.login(smtp_user, smtp_pass)
            s.send_message(msg)
        return True
    except Exception as e:
        print(f"[SMTP Email Error] {to_email}: {e}")
        return False


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            _id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            phone TEXT UNIQUE NOT NULL,
            email TEXT DEFAULT '',
            passwordHash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'user',
            isActive INTEGER NOT NULL DEFAULT 1,
            createdAt TEXT NOT NULL,
            lastActive TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS contacts (
            _id TEXT PRIMARY KEY,
            userId TEXT NOT NULL,
            name TEXT NOT NULL,
            phone TEXT NOT NULL,
            email TEXT DEFAULT '',
            relationship TEXT DEFAULT 'Family',
            canCall INTEGER DEFAULT 1,
            canTrack INTEGER DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS incidents (
            _id TEXT PRIMARY KEY,
            userId TEXT NOT NULL,
            userName TEXT,
            userPhone TEXT,
            timestamp TEXT NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            address TEXT,
            audioEvidence TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active',
            resolvedBy TEXT,
            resolvedAt TEXT,
            contactsNotified TEXT DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS announcements (
            _id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            severity TEXT DEFAULT 'info',
            createdBy TEXT DEFAULT 'Admin',
            createdAt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS features (
            _id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            icon TEXT DEFAULT '✨',
            description TEXT DEFAULT '',
            actionType TEXT NOT NULL DEFAULT 'tip',
            actionValue TEXT DEFAULT '',
            enabled INTEGER NOT NULL DEFAULT 1,
            createdBy TEXT DEFAULT 'Admin',
            createdAt TEXT NOT NULL
        );
        """
    )
    # Ensure email column exists on older SQLite databases
    cols = [r["name"] for r in cur.execute("PRAGMA table_info(contacts)").fetchall()]
    if "email" not in cols:
        cur.execute("ALTER TABLE contacts ADD COLUMN email TEXT DEFAULT ''")

    # Remove old placeholder admin if present and ensure configured admin exists
    cur.execute("DELETE FROM users WHERE phone = '+919000000000' AND role = 'admin'")
    existing_admin = cur.execute("SELECT _id FROM users WHERE phone = ?", (ADMIN_PHONE,)).fetchone()
    if existing_admin:
        cur.execute(
            "UPDATE users SET passwordHash = ?, role = 'admin', isActive = 1 WHERE _id = ?",
            (hash_pw(ADMIN_PASSWORD), existing_admin["_id"]),
        )
    else:
        cur.execute(
            "INSERT INTO users (_id, name, phone, email, passwordHash, role, isActive, createdAt, lastActive) VALUES (?,?,?,?,?,?,?,?,?)",
            ("usr_admin", "SafeCircle Admin", ADMIN_PHONE, "admin@safecircle.app", hash_pw(ADMIN_PASSWORD), "admin", 1, now_iso(), now_iso()),
        )
    conn.commit()
    conn.close()


def row_to_incident(r):
    return {
        "_id": r["_id"],
        "userId": r["userId"],
        "userName": r["userName"],
        "userPhone": r["userPhone"],
        "timestamp": r["timestamp"],
        "location": {"lat": r["lat"], "lng": r["lng"], "address": r["address"]},
        "audioEvidence": r["audioEvidence"],
        "status": r["status"],
        "resolvedBy": r["resolvedBy"],
        "resolvedAt": r["resolvedAt"],
        "contactsNotified": json.loads(r["contactsNotified"] or "[]"),
    }


def make_handler(is_admin_port=False):
    class SafeCircleHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

        def log_message(self, format, *args):
            tag = "Admin:4000" if is_admin_port else "App:3000"
            print(f"[SafeCircle {tag}] {self.address_string()} - {format % args}")

        def end_headers(self):
            self.send_header("Cache-Control", "no-cache")
            super().end_headers()

        def send_json(self, data, status=200):
            body = json.dumps(data).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
            self.end_headers()
            self.wfile.write(body)

        def serve_track_page(self, inc_id):
            html = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SafeCircle Live SOS Tracker</title><link rel="stylesheet" href="/styles.css"></head>
<body><div class="auth-shell"><div class="auth-card">
<div class="brand-header"><div class="brand-badge">🚨</div><div><h1>Live SOS Tracker</h1><p class="muted">Auto-updates every 5s</p></div></div>
<div id="track-box" class="stack"><p class="muted">Loading live location...</p></div>
</div></div><script>
async function refresh() {{
  try {{
    const r = await fetch('/api/track/{inc_id}');
    const d = await r.json();
    if (!r.ok) {{ document.getElementById('track-box').innerHTML = '<p class="error-text">Alert not found.</p>'; return; }}
    const maps = 'https://maps.google.com/?q=' + d.location.lat + ',' + d.location.lng;
    document.getElementById('track-box').innerHTML =
      '<div class="item-card"><div><strong>' + (d.userName || 'SafeCircle User') + '</strong> <span class="pill ' + (d.status==='active'?'danger':'success') + '">' + d.status.toUpperCase() + '</span><div class="muted" style="margin-top:4px;">' + new Date(d.timestamp).toLocaleString() + '</div></div></div>' +
      '<a class="btn btn-primary full" target="_blank" href="' + maps + '">📍 Open Live Location on Google Maps</a>' +
      (d.userPhone ? '<a class="btn btn-success full" href="tel:' + encodeURIComponent(d.userPhone) + '">📞 Call ' + d.userName + ' Now</a>' : '');
  }} catch(e) {{}}
}}
refresh(); setInterval(refresh, 5000);
</script></body></html>""".encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)

        def read_json(self):
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            return json.loads(self.rfile.read(length).decode("utf-8"))

        def current_user(self):
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer "):
                return None
            return verify_token(auth.split(" ", 1)[1])

        def do_OPTIONS(self):
            self.send_json({}, 200)

        def do_GET(self):
            path = urlparse(self.path).path
            if not path.startswith("/api/"):
                if path.startswith("/track/"):
                    inc_id = path.split("/")[2]
                    return self.serve_track_page(inc_id)
                if is_admin_port and path in ("/", "/index.html"):
                    self.path = "/admin.html"
                elif path == "/admin":
                    self.path = "/admin.html"
                return super().do_GET()

            if path == "/api/health":
                lan = get_lan_ip()
                return self.send_json({
                    "ok": True,
                    "storage": "sqlite",
                    "lanUrl": f"http://{lan}:{USER_PORT}",
                    "adminLanUrl": f"http://{lan}:{ADMIN_PORT}",
                })

            if path.startswith("/api/track/"):
                inc_id = path.split("/")[3]
                conn = get_db()
                try:
                    row = conn.execute("SELECT * FROM incidents WHERE _id = ?", (inc_id,)).fetchone()
                    if not row:
                        return self.send_json({"error": "Incident not found"}, 404)
                    return self.send_json(row_to_incident(row))
                finally:
                    conn.close()

            user = self.current_user()
            if not user:
                return self.send_json({"error": "Unauthorized"}, 401)

            conn = get_db()
            try:
                if path == "/api/auth/me":
                    return self.send_json({"user": user})

                if path == "/api/contacts":
                    rows = conn.execute("SELECT * FROM contacts WHERE userId = ?", (user["id"],)).fetchall()
                    return self.send_json([dict(r) for r in rows])

                if path == "/api/sos/mine":
                    rows = conn.execute(
                        "SELECT * FROM incidents WHERE userId = ? ORDER BY timestamp DESC", (user["id"],)
                    ).fetchall()
                    return self.send_json([row_to_incident(r) for r in rows])

                if path == "/api/announcements":
                    rows = conn.execute("SELECT * FROM announcements ORDER BY createdAt DESC LIMIT 20").fetchall()
                    return self.send_json([dict(r) for r in rows])

                if path == "/api/features":
                    if user.get("role") == "admin":
                        rows = conn.execute("SELECT * FROM features ORDER BY createdAt DESC").fetchall()
                    else:
                        rows = conn.execute("SELECT * FROM features WHERE enabled = 1 ORDER BY createdAt DESC").fetchall()
                    out = []
                    for r in rows:
                        d = dict(r)
                        d["enabled"] = bool(d["enabled"])
                        out.append(d)
                    return self.send_json(out)

                if path.startswith("/api/admin/"):
                    if user.get("role") != "admin":
                        return self.send_json({"error": "Admin access required"}, 403)

                    if path == "/api/admin/overview":
                        total_users = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'user'").fetchone()[0]
                        active_users = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'user' AND isActive = 1").fetchone()[0]
                        total_contacts = conn.execute("SELECT COUNT(*) FROM contacts").fetchone()[0]
                        total_inc = conn.execute("SELECT COUNT(*) FROM incidents").fetchone()[0]
                        active_inc = conn.execute("SELECT COUNT(*) FROM incidents WHERE status = 'active'").fetchone()[0]
                        resolved_inc = conn.execute("SELECT COUNT(*) FROM incidents WHERE status = 'resolved'").fetchone()[0]
                        active_feat = conn.execute("SELECT COUNT(*) FROM features WHERE enabled = 1").fetchone()[0]
                        return self.send_json({
                            "totalUsers": total_users,
                            "activeUsers": active_users,
                            "totalContacts": total_contacts,
                            "totalIncidents": total_inc,
                            "activeIncidents": active_inc,
                            "resolvedIncidents": resolved_inc,
                            "activeFeatures": active_feat,
                            "liveSharesCount": len(LIVE_SHARES),
                        })

                    if path == "/api/admin/users":
                        rows = conn.execute("SELECT _id, name, phone, email, role, isActive, lastActive FROM users ORDER BY createdAt DESC").fetchall()
                        out = []
                        for u in rows:
                            cnt = conn.execute("SELECT COUNT(*) FROM contacts WHERE userId = ?", (u["_id"],)).fetchone()[0]
                            d = dict(u)
                            d["isActive"] = bool(d["isActive"])
                            d["contactCount"] = cnt
                            out.append(d)
                        return self.send_json(out)

                    if path == "/api/admin/incidents":
                        rows = conn.execute("SELECT * FROM incidents ORDER BY timestamp DESC").fetchall()
                        return self.send_json([row_to_incident(r) for r in rows])

                    if path == "/api/admin/features":
                        rows = conn.execute("SELECT * FROM features ORDER BY createdAt DESC").fetchall()
                        out = []
                        for r in rows:
                            d = dict(r)
                            d["enabled"] = bool(d["enabled"])
                            out.append(d)
                        return self.send_json(out)
            finally:
                conn.close()

            return self.send_json({"error": "Not found"}, 404)

        def do_POST(self):
            path = urlparse(self.path).path
            body = self.read_json()
            conn = get_db()

            try:
                if path in ("/api/auth/login", "/api/login"):
                    phone = body.get("phone", "").strip()
                    pw = body.get("password", "")
                    u = conn.execute("SELECT * FROM users WHERE phone = ?", (phone,)).fetchone()
                    if not u or u["passwordHash"] != hash_pw(pw):
                        return self.send_json({"error": "Invalid phone number or password"}, 401)
                    if not u["isActive"]:
                        return self.send_json({"error": "Account is suspended"}, 403)
                    if is_admin_port and u["role"] != "admin":
                        return self.send_json({"error": "Admin credentials required for Admin Portal"}, 403)
                    conn.execute("UPDATE users SET lastActive = ? WHERE _id = ?", (now_iso(), u["_id"]))
                    conn.commit()
                    payload = {"id": u["_id"], "name": u["name"], "phone": u["phone"], "role": u["role"]}
                    return self.send_json({"token": sign_token(payload), "role": u["role"], "name": u["name"], "user": payload})

                if path == "/api/auth/register":
                    name = body.get("name", "").strip()
                    phone = body.get("phone", "").strip()
                    pw = body.get("password", "")
                    if not name or not phone or not pw:
                        return self.send_json({"error": "Name, phone, and password are required"}, 400)
                    if conn.execute("SELECT 1 FROM users WHERE phone = ?", (phone,)).fetchone():
                        return self.send_json({"error": "Phone number already registered"}, 409)
                    uid = make_id("usr")
                    ts = now_iso()
                    conn.execute(
                        "INSERT INTO users (_id, name, phone, email, passwordHash, role, isActive, createdAt, lastActive) VALUES (?,?,?,?,?,?,?,?,?)",
                        (uid, name, phone, body.get("email", ""), hash_pw(pw), "user", 1, ts, ts),
                    )
                    conn.commit()
                    payload = {"id": uid, "name": name, "phone": phone, "role": "user"}
                    return self.send_json({"token": sign_token(payload), "user": payload}, 201)

                user = self.current_user()
                if not user:
                    return self.send_json({"error": "Unauthorized"}, 401)

                if path == "/api/contacts":
                    if not body.get("name") or not body.get("phone"):
                        return self.send_json({"error": "Name and phone required"}, 400)
                    cid = make_id("cnt")
                    rel = body.get("relationship", "Family")
                    email = body.get("email", "").strip()
                    conn.execute(
                        "INSERT INTO contacts (_id, userId, name, phone, email, relationship, canCall, canTrack) VALUES (?,?,?,?,?,?,1,1)",
                        (cid, user["id"], body["name"], body["phone"], email, rel),
                    )
                    conn.commit()
                    return self.send_json({"_id": cid, "userId": user["id"], "name": body["name"], "phone": body["phone"], "email": email, "relationship": rel}, 201)

                if path == "/api/sos":
                    lat = float(body.get("lat", 28.6139))
                    lng = float(body.get("lng", 77.2090))
                    address = body.get("address", "Live GPS Coordinates")
                    inc_id = make_id("inc")
                    host_hdr = self.headers.get("Host", f"localhost:{USER_PORT}")
                    proto = self.headers.get("X-Forwarded-Proto", "https" if "railway.app" in host_hdr else "http")
                    track_url = f"{proto}://{host_hdr}/track/{inc_id}"
                    contacts = conn.execute("SELECT * FROM contacts WHERE userId = ?", (user["id"],)).fetchall()
                    notified = []
                    for c in contacts:
                        res = send_twilio_sms_and_call(c["phone"], user["name"], lat, lng, address)
                        email_sent = send_email_alert(c["email"] if "email" in c.keys() else "", user["name"], lat, lng, track_url)
                        notified.append({
                            "name": c["name"],
                            "phone": c["phone"],
                            "email": c["email"] if "email" in c.keys() else "",
                            "relationship": c["relationship"],
                            "delivered": res["smsDelivered"] or email_sent or res["mode"] == "device-native",
                            "callPlaced": res["callPlaced"],
                            "emailSent": email_sent,
                            "mode": res["mode"],
                        })
                    ts = now_iso()
                    conn.execute(
                        "INSERT INTO incidents (_id, userId, userName, userPhone, timestamp, lat, lng, address, audioEvidence, status, contactsNotified) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        (inc_id, user["id"], user["name"], user["phone"], ts, lat, lng, address, body.get("audioEvidence", ""), "active", json.dumps(notified)),
                    )
                    conn.commit()
                    inc = row_to_incident(conn.execute("SELECT * FROM incidents WHERE _id = ?", (inc_id,)).fetchone())
                    return self.send_json({
                        "success": True,
                        "incidentId": inc_id,
                        "incident": inc,
                        "mapsUrl": f"https://maps.google.com/?q={lat},{lng}",
                        "trackUrl": track_url,
                    }, 201)

                if path.startswith("/api/sos/") and path.endswith("/resolve"):
                    inc_id = path.split("/")[3]
                    status = "false-alarm" if body.get("status") == "false-alarm" else "resolved"
                    conn.execute(
                        "UPDATE incidents SET status = ?, resolvedBy = ?, resolvedAt = ? WHERE _id = ?",
                        (status, user["name"], now_iso(), inc_id),
                    )
                    conn.commit()
                    row = conn.execute("SELECT * FROM incidents WHERE _id = ?", (inc_id,)).fetchone()
                    if not row:
                        return self.send_json({"error": "Incident not found"}, 404)
                    return self.send_json(row_to_incident(row))

                if path == "/api/location/share":
                    if not body.get("active", True):
                        LIVE_SHARES.pop(user["id"], None)
                        return self.send_json({"active": False})
                    share = {
                        "userId": user["id"],
                        "userName": user["name"],
                        "lat": body.get("lat", 28.6139),
                        "lng": body.get("lng", 77.2090),
                        "updatedAt": now_iso(),
                    }
                    LIVE_SHARES[user["id"]] = share
                    return self.send_json({"active": True, "share": share})

                if path.startswith("/api/admin/"):
                    if user.get("role") != "admin":
                        return self.send_json({"error": "Admin access required"}, 403)

                    if path.startswith("/api/admin/resolve/"):
                        inc_id = path.split("/")[4]
                        conn.execute(
                            "UPDATE incidents SET status = 'resolved', resolvedBy = ?, resolvedAt = ? WHERE _id = ?",
                            (user["name"], now_iso(), inc_id),
                        )
                        conn.commit()
                        row = conn.execute("SELECT * FROM incidents WHERE _id = ?", (inc_id,)).fetchone()
                        if not row:
                            return self.send_json({"error": "Incident not found"}, 404)
                        return self.send_json(row_to_incident(row))

                    if path == "/api/admin/announcements":
                        aid = make_id("ann")
                        ts = now_iso()
                        conn.execute(
                            "INSERT INTO announcements (_id, title, message, severity, createdBy, createdAt) VALUES (?,?,?,?,?,?)",
                            (aid, body.get("title", "Safety Alert"), body.get("message", ""), body.get("severity", "info"), user["name"], ts),
                        )
                        conn.commit()
                        return self.send_json({"_id": aid, "title": body.get("title"), "message": body.get("message"), "createdAt": ts}, 201)

                    if path == "/api/admin/features":
                        name = body.get("name", "").strip()
                        if not name:
                            return self.send_json({"error": "Feature name is required"}, 400)
                        fid = make_id("feat")
                        ts = now_iso()
                        icon = (body.get("icon") or "✨").strip()
                        desc = (body.get("description") or "").strip()
                        atype = body.get("actionType") or "tip"
                        aval = (body.get("actionValue") or "").strip()
                        conn.execute(
                            "INSERT INTO features (_id, name, icon, description, actionType, actionValue, enabled, createdBy, createdAt) VALUES (?,?,?,?,?,?,1,?,?)",
                            (fid, name, icon, desc, atype, aval, user["name"], ts),
                        )
                        conn.commit()
                        return self.send_json({
                            "_id": fid, "name": name, "icon": icon, "description": desc,
                            "actionType": atype, "actionValue": aval, "enabled": True, "createdAt": ts
                        }, 201)
            finally:
                conn.close()

            return self.send_json({"error": "Not found"}, 404)

        def do_PATCH(self):
            path = urlparse(self.path).path
            user = self.current_user()
            if not user or user.get("role") != "admin":
                return self.send_json({"error": "Admin access required"}, 403)
            body = self.read_json()
            conn = get_db()
            try:
                if path.startswith("/api/admin/users/") and path.endswith("/status"):
                    uid = path.split("/")[4]
                    is_active = 1 if body.get("isActive", True) else 0
                    conn.execute("UPDATE users SET isActive = ? WHERE _id = ?", (is_active, uid))
                    conn.commit()
                    row = conn.execute("SELECT _id, name, isActive FROM users WHERE _id = ?", (uid,)).fetchone()
                    if not row:
                        return self.send_json({"error": "User not found"}, 404)
                    return self.send_json({"_id": row["_id"], "name": row["name"], "isActive": bool(row["isActive"])})

                if path.startswith("/api/admin/features/"):
                    fid = path.split("/")[4]
                    enabled = 1 if body.get("enabled", True) else 0
                    conn.execute("UPDATE features SET enabled = ? WHERE _id = ?", (enabled, fid))
                    conn.commit()
                    row = conn.execute("SELECT * FROM features WHERE _id = ?", (fid,)).fetchone()
                    if not row:
                        return self.send_json({"error": "Feature not found"}, 404)
                    d = dict(row)
                    d["enabled"] = bool(d["enabled"])
                    return self.send_json(d)
            finally:
                conn.close()
            return self.send_json({"error": "Not found"}, 404)

        def do_DELETE(self):
            path = urlparse(self.path).path
            user = self.current_user()
            if not user:
                return self.send_json({"error": "Unauthorized"}, 401)
            conn = get_db()
            try:
                if path.startswith("/api/contacts/"):
                    cid = path.split("/")[3]
                    cur = conn.execute("DELETE FROM contacts WHERE _id = ? AND userId = ?", (cid, user["id"]))
                    conn.commit()
                    if cur.rowcount == 0:
                        return self.send_json({"error": "Contact not found"}, 404)
                    return self.send_json({"deleted": True})

                if path.startswith("/api/admin/features/"):
                    if user.get("role") != "admin":
                        return self.send_json({"error": "Admin access required"}, 403)
                    fid = path.split("/")[4]
                    cur = conn.execute("DELETE FROM features WHERE _id = ?", (fid,))
                    conn.commit()
                    if cur.rowcount == 0:
                        return self.send_json({"error": "Feature not found"}, 404)
                    return self.send_json({"deleted": True})
            finally:
                conn.close()
            return self.send_json({"error": "Not found"}, 404)

    return SafeCircleHandler


if __name__ == "__main__":
    init_db()
    lan_ip = get_lan_ip()

    user_server = ThreadingHTTPServer((HOST, USER_PORT), make_handler(is_admin_port=False))

    print(f"🛡️  SafeCircle Server Running on Port {USER_PORT} (SQLite: {DB_PATH.name})")
    print(f"   PC:    http://localhost:{USER_PORT}")
    print(f"   Phone: http://{lan_ip}:{USER_PORT}  (same Wi-Fi)")
    print(f"   Admin: {ADMIN_PHONE} / {ADMIN_PASSWORD} (via Admin tab)")

    user_server.serve_forever()
