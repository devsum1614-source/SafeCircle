const state = {
  token: localStorage.getItem('sc_token') || null,
  user: JSON.parse(localStorage.getItem('sc_user') || 'null'),
  location: { lat: 28.6139, lng: 77.2090, address: 'GPS Coordinates' },
  contacts: [],
  sharing: false,
  countdownTimer: null,
  sirenCtx: null,
  sirenInterval: null,
  ringtoneInterval: null,
  callSeconds: 0,
  callTimer: null,
  pollInterval: null,
  deferredInstallPrompt: null,
  lanUrl: window.location.origin
};

const $ = (id) => document.getElementById(id);

// --- Light / Dark Theme ---
function applyTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');
  localStorage.setItem('sc_theme', isLight ? 'light' : 'dark');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', isLight ? '#f4f6fb' : '#0f111a');
  document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
    btn.textContent = isLight ? '🌙 Dark' : '☀️ Light';
  });
}

applyTheme(localStorage.getItem('sc_theme') || 'dark');

document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    applyTheme(current === 'light' ? 'dark' : 'light');
  });
});

// --- Register PWA Service Worker ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
  $('native-install-trigger').classList.remove('hidden');
});

fetch('/api/health')
  .then((r) => r.json())
  .then((d) => {
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    state.lanUrl = isLocal && d.lanUrl ? d.lanUrl : window.location.origin;
  })
  .catch(() => {});

function openInstallModal() {
  $('lan-url-display').textContent = state.lanUrl;
  $('install-modal').classList.remove('hidden');
}

$('auth-install-btn').addEventListener('click', openInstallModal);
$('install-app-btn').addEventListener('click', openInstallModal);
$('close-install-modal').addEventListener('click', () => $('install-modal').classList.add('hidden'));
$('native-install-trigger').addEventListener('click', async () => {
  if (!state.deferredInstallPrompt) return;
  state.deferredInstallPrompt.prompt();
  await state.deferredInstallPrompt.userChoice;
  state.deferredInstallPrompt = null;
  $('install-modal').classList.add('hidden');
});

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// --- Web Audio Panic Siren & Ringtone ---
function startSiren() {
  stopSiren();
  if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 650;
    gain.gain.value = 0.3;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();

    let high = false;
    state.sirenCtx = ctx;
    state.sirenInterval = setInterval(() => {
      high = !high;
      osc.frequency.exponentialRampToValueAtTime(high ? 1180 : 620, ctx.currentTime + 0.35);
    }, 400);
    $('stop-siren-btn').classList.remove('hidden');
  } catch (e) {
    console.warn('Siren audio blocked:', e);
  }
}

function stopSiren() {
  if (state.sirenInterval) clearInterval(state.sirenInterval);
  if (state.sirenCtx) {
    state.sirenCtx.close().catch(() => {});
    state.sirenCtx = null;
  }
  $('stop-siren-btn').classList.add('hidden');
}

function playBeepRing() {
  if (navigator.vibrate) navigator.vibrate([500, 300]);
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 440;
    gain.gain.value = 0.18;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close(); }, 600);
  } catch {}
}

// --- Real 10s Audio Evidence Recorder ---
async function recordAudioEvidence() {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: 'audio/webm' });
      const url = URL.createObjectURL(blob);
      const box = $('audio-evidence-box');
      box.innerHTML = `
        <strong>🎙️ 10s Audio Evidence Recorded</strong>
        <audio controls src="${url}"></audio>
        <div style="margin-top:8px;">
          <a class="btn btn-ghost btn-xs" href="${url}" download="safecircle-sos-audio.webm">⬇️ Save Clip</a>
        </div>
      `;
      box.classList.remove('hidden');
    };
    recorder.start();
    $('audio-evidence-box').innerHTML = '<strong>🎙️ Recording 10s audio evidence...</strong>';
    $('audio-evidence-box').classList.remove('hidden');
    setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, 10000);
  } catch {
    // Mic denied or HTTP context on LAN
  }
}

// --- GPS ---
function fetchGPS() {
  $('gps-status').textContent = 'Locating GPS...';
  if (!navigator.geolocation) {
    $('gps-status').textContent = 'GPS unavailable on this device';
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.location = {
        lat: Number(pos.coords.latitude.toFixed(5)),
        lng: Number(pos.coords.longitude.toFixed(5)),
        address: `GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
      };
      $('gps-status').textContent = `GPS Live: ${state.location.lat}, ${state.location.lng}`;
    },
    () => {
      $('gps-status').textContent = `GPS Ready (Fallback): ${state.location.lat}, ${state.location.lng}`;
    },
    { enableHighAccuracy: true, timeout: 7000 }
  );
}

// --- Auth ---
document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-auth-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.authTab;
    $('register-form').classList.toggle('hidden', tab !== 'register');
    $('login-form').classList.toggle('hidden', tab !== 'login');
    $('admin-login-form').classList.toggle('hidden', tab !== 'admin');
    $('auth-error').classList.add('hidden');
  });
});

$('admin-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('auth-error').classList.add('hidden');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        phone: $('admin-login-phone').value.trim(),
        password: $('admin-login-password').value
      })
    });
    if (data.user?.role !== 'admin') {
      throw new Error('Admin credentials required');
    }
    saveSession(data.token, data.user);
    enterApp();
  } catch (err) {
    $('auth-error').textContent = err.message;
    $('auth-error').classList.remove('hidden');
  }
});

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('auth-error').classList.add('hidden');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        phone: $('login-phone').value.trim(),
        password: $('login-password').value
      })
    });
    saveSession(data.token, data.user);
    enterApp();
  } catch (err) {
    $('auth-error').textContent = err.message;
    $('auth-error').classList.remove('hidden');
  }
});

$('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('auth-error').classList.add('hidden');
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: $('reg-name').value.trim(),
        phone: $('reg-phone').value.trim(),
        email: $('reg-email').value.trim(),
        password: $('reg-password').value
      })
    });
    saveSession(data.token, data.user);
    enterApp();
  } catch (err) {
    $('auth-error').textContent = err.message;
    $('auth-error').classList.remove('hidden');
  }
});

function saveSession(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem('sc_token', token);
  localStorage.setItem('sc_user', JSON.stringify(user));
}

$('logout-btn').addEventListener('click', () => {
  stopSiren();
  clearInterval(state.pollInterval);
  localStorage.removeItem('sc_token');
  localStorage.removeItem('sc_user');
  state.token = null;
  state.user = null;
  $('app-screen').classList.add('hidden');
  $('auth-screen').classList.remove('hidden');
});

// --- Navigation ---
document.querySelectorAll('[data-panel]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-panel]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.panel;
    document.querySelectorAll('#user-view .panel').forEach(p => p.classList.add('hidden'));
    $(`panel-${target}`).classList.remove('hidden');
    if (target === 'contacts') loadContacts();
    if (target === 'history') loadUserHistory();
  });
});

// --- SOS Flow ---
$('sos-trigger-btn').addEventListener('click', () => {
  if (state.countdownTimer) return;
  if (navigator.vibrate) navigator.vibrate(200);
  // Instant 1-tap SOS when enabled
  if ($('opt-instant')?.checked) {
    dispatchSOS();
    return;
  }
  let secs = 5;
  $('sos-countdown-num').textContent = secs;
  $('sos-countdown-box').classList.remove('hidden');
  state.countdownTimer = setInterval(() => {
    secs -= 1;
    $('sos-countdown-num').textContent = secs;
    if (secs <= 0) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
      dispatchSOS();
    }
  }, 1000);
});

$('sos-cancel-btn').addEventListener('click', () => {
  clearInterval(state.countdownTimer);
  state.countdownTimer = null;
  $('sos-countdown-box').classList.add('hidden');
  showToast('SOS cancelled');
});

$('sos-send-now-btn').addEventListener('click', () => {
  clearInterval(state.countdownTimer);
  state.countdownTimer = null;
  dispatchSOS();
});

$('stop-siren-btn').addEventListener('click', stopSiren);
$('refresh-gps-btn').addEventListener('click', fetchGPS);

function cleanPhoneForWhatsApp(phone = '') {
  return String(phone).replace(/[^0-9]/g, '');
}

async function dispatchSOS() {
  $('sos-countdown-box').classList.add('hidden');
  if ($('opt-siren').checked) startSiren();
  if ($('opt-audio').checked) recordAudioEvidence();

  // Refresh GPS quickly if possible before sending
  if (navigator.geolocation) {
    await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          state.location = {
            lat: Number(pos.coords.latitude.toFixed(5)),
            lng: Number(pos.coords.longitude.toFixed(5)),
            address: `GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
          };
          $('gps-status').textContent = `GPS Live: ${state.location.lat}, ${state.location.lng}`;
          resolve();
        },
        () => resolve(),
        { enableHighAccuracy: true, timeout: 2500 }
      );
    });
  }

  try {
    const res = await api('/api/sos', {
      method: 'POST',
      body: JSON.stringify({
        lat: state.location.lat,
        lng: state.location.lng,
        address: state.location.address,
        audioEvidence: $('opt-audio').checked ? 'local-device-audio' : ''
      })
    });
    const notified = res.incident?.contactsNotified || [];
    const mapsUrl = res.mapsUrl || `https://maps.google.com/?q=${state.location.lat},${state.location.lng}`;
    const trackUrl = res.trackUrl || mapsUrl;
    const rawMsg = `🚨 SOS EMERGENCY! ${state.user.name} needs help IMMEDIATELY!\nGoogle Maps: ${mapsUrl}\nLive Tracker: ${trackUrl}`;
    const smsBody = encodeURIComponent(rawMsg);
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const sep = isIOS ? '&' : '?';
    const phoneList = notified.map(c => c.phone);
    const allPhones = phoneList.join(',');
    const smsAllHref = allPhones ? `sms:${allPhones}${sep}body=${smsBody}` : `sms:${sep}body=${smsBody}`;

    // Native Android APK bridge: silently sends SMS to ALL contacts & dials #1 contact immediately!
    let nativeSent = false;
    if (window.AndroidSOS && typeof window.AndroidSOS.sendSmsAndCall === 'function') {
      try {
        window.AndroidSOS.sendSmsAndCall(
          JSON.stringify(phoneList),
          $('opt-autocall')?.checked && phoneList[0] ? phoneList[0] : '',
          rawMsg
        );
        nativeSent = true;
      } catch (e) {
        console.warn('AndroidSOS bridge error:', e);
      }
    }

    const contactsHtml = notified.length
      ? notified.map((c, idx) => {
          const waNum = cleanPhoneForWhatsApp(c.phone);
          const waHref = `https://wa.me/${waNum}?text=${smsBody}`;
          const statusTag = nativeSent
            ? (idx === 0 && $('opt-autocall')?.checked ? 'SMS Sent + Calling' : 'SMS Sent')
            : c.emailSent
              ? 'Email Sent'
              : c.mode === 'twilio'
                ? (c.callPlaced ? 'SMS + Call Sent' : 'SMS Sent')
                : (idx === 0 ? 'Primary Contact' : 'Ready');
          return `
            <div class="item-card" style="margin-top:8px;">
              <div>
                <strong>${escapeHtml(c.name)}</strong>
                <span class="pill" style="margin-left:6px;">${statusTag}</span>
                <div class="muted" style="font-size:0.82rem;">${escapeHtml(c.phone)}${c.email ? ` • ${escapeHtml(c.email)}` : ''}</div>
              </div>
              <div class="row-gap">
                <a class="btn btn-success btn-xs" href="tel:${encodeURIComponent(c.phone)}">📞 Call</a>
                <a class="btn btn-primary btn-xs" href="${waHref}" target="_blank" rel="noopener">💬 WhatsApp</a>
              </div>
            </div>
          `;
        }).join('')
      : `
        <div class="item-card" style="margin-top:8px;">
          <div>
            <strong>No trusted contacts added yet</strong>
            <div class="muted" style="font-size:0.82rem;">Add family &amp; friends in the Contacts tab, or call emergency services now.</div>
          </div>
          <a class="btn btn-danger btn-xs" href="tel:112">📞 Call 112</a>
        </div>
      `;

    $('sos-result-banner').innerHTML = `
      <strong>🚨 SOS ACTIVE — ${nativeSent ? 'SMS Sent to ALL & Calling Primary Contact!' : `Location Ready for All Contacts (${notified.length})`}</strong><br/>
      Live GPS: <a href="${mapsUrl}" target="_blank" style="color:var(--success);">${state.location.lat}, ${state.location.lng}</a> •
      <a href="${trackUrl}" target="_blank" style="color:var(--link);">Live Tracker Link</a>
      <div class="row-gap wrap" style="margin-top:10px;">
        <a id="sos-sms-all-btn" class="btn btn-danger btn-sm" href="${smsAllHref}">📩 Send Location SMS to ALL (${notified.length})</a>
        ${notified[0] ? `<a id="sos-call-primary-btn" class="btn btn-success btn-sm" href="tel:${encodeURIComponent(notified[0].phone)}">📞 Call ${escapeHtml(notified[0].name)} Now</a>` : `<a class="btn btn-success btn-sm" href="tel:112">📞 Call 112</a>`}
        <button type="button" class="btn btn-ghost btn-sm" id="copy-sos-msg-btn">📋 Copy Location</button>
      </div>
      <div style="margin-top:10px;">${contactsHtml}</div>
    `;
    $('sos-result-banner').classList.remove('hidden');

    $('copy-sos-msg-btn')?.addEventListener('click', () => {
      navigator.clipboard?.writeText(rawMsg);
      showToast('Emergency location message copied!');
    });

    // In regular mobile browser (not Android APK), open phone dialer for primary contact
    if (!nativeSent && $('opt-autocall')?.checked && notified[0]) {
      setTimeout(() => {
        window.location.href = `tel:${encodeURIComponent(notified[0].phone)}`;
      }, 350);
    }

    showToast(`SOS Active! Ready to call & message ${notified.length} contact(s).`);
    loadUserHistory();
  } catch (err) {
    showToast(`SOS Error: ${err.message}`);
  }
}

// --- Live Location Sharing ---
$('toggle-share-btn').addEventListener('click', async () => {
  const durationMinutes = Number($('share-duration').value);
  try {
    const nextState = !state.sharing;
    const res = await api('/api/location/share', {
      method: 'POST',
      body: JSON.stringify({
        lat: state.location.lat,
        lng: state.location.lng,
        durationMinutes,
        active: nextState
      })
    });
    state.sharing = Boolean(res.active);
    $('share-badge').textContent = state.sharing ? 'LIVE' : 'OFF';
    $('share-badge').className = state.sharing ? 'pill success' : 'pill muted-pill';
    $('toggle-share-btn').textContent = state.sharing ? 'Stop Live Sharing' : 'Start Live Sharing';
    if (state.sharing) {
      $('share-info').textContent = `Sharing (${state.location.lat}, ${state.location.lng}) for ${durationMinutes} min.`;
      $('share-info').classList.remove('hidden');
      showToast('Live location sharing started');
    } else {
      $('share-info').classList.add('hidden');
      showToast('Live location sharing stopped');
    }
  } catch (err) {
    showToast(err.message);
  }
});

// --- Trusted Contacts ---
async function loadContacts() {
  try {
    const contacts = await api('/api/contacts');
    state.contacts = contacts;
    $('contact-count-pill').textContent = `${contacts.length} contact${contacts.length === 1 ? '' : 's'}`;
    const list = $('contacts-list');
    if (!contacts.length) {
      list.innerHTML = '<p class="muted">No trusted contacts yet. Add your family or friends above.</p>';
      return;
    }
    list.innerHTML = contacts.map(c => `
      <div class="item-card">
        <div>
          <strong>${escapeHtml(c.name)}</strong> <span class="pill">${escapeHtml(c.relationship || 'Trusted')}</span>
          <div class="muted" style="font-size:0.86rem;margin-top:4px;">${escapeHtml(c.phone)}</div>
        </div>
        <div class="row-gap">
          <a class="btn btn-ghost btn-xs" href="tel:${encodeURIComponent(c.phone)}">📞 Call</a>
          <button class="btn btn-danger btn-xs" onclick="deleteContact('${c._id}')">Remove</button>
        </div>
      </div>
    `).join('');
  } catch (err) {
    showToast(err.message);
  }
}

$('contact-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({
        name: $('contact-name').value.trim(),
        phone: $('contact-phone').value.trim(),
        email: $('contact-email')?.value.trim() || '',
        relationship: $('contact-rel').value.trim() || 'Family'
      })
    });
    e.target.reset();
    showToast('Trusted contact saved');
    loadContacts();
  } catch (err) {
    showToast(err.message);
  }
});

window.deleteContact = async (id) => {
  try {
    await api(`/api/contacts/${id}`, { method: 'DELETE' });
    showToast('Contact removed');
    loadContacts();
  } catch (err) {
    showToast(err.message);
  }
};

// --- Fake Call ---
$('schedule-fake-call-btn').addEventListener('click', () => {
  const caller = $('fake-caller-name').value.trim() || 'Mom';
  const delay = Number($('fake-call-delay').value);
  $('fake-call-status').textContent = `Fake call from "${caller}" scheduled in ${delay} seconds...`;
  setTimeout(() => {
    $('fake-call-status').textContent = '';
    $('call-caller-display').textContent = caller;
    $('call-state-text').textContent = 'Incoming call...';
    $('call-accept-btn').classList.remove('hidden');
    $('fake-call-overlay').classList.remove('hidden');
    playBeepRing();
    state.ringtoneInterval = setInterval(playBeepRing, 1800);
  }, delay * 1000);
});

$('call-accept-btn').addEventListener('click', () => {
  clearInterval(state.ringtoneInterval);
  $('call-accept-btn').classList.add('hidden');
  state.callSeconds = 0;
  $('call-state-text').textContent = '00:00 — Connected';
  state.callTimer = setInterval(() => {
    state.callSeconds += 1;
    const mm = String(Math.floor(state.callSeconds / 60)).padStart(2, '0');
    const ss = String(state.callSeconds % 60).padStart(2, '0');
    $('call-state-text').textContent = `${mm}:${ss} — Connected`;
  }, 1000);
});

$('call-decline-btn').addEventListener('click', () => {
  clearInterval(state.ringtoneInterval);
  clearInterval(state.callTimer);
  $('fake-call-overlay').classList.add('hidden');
});

// --- Safe Route Planner ---
$('plan-route-btn').addEventListener('click', () => {
  const dest = $('route-dest').value.trim();
  if (!dest) return showToast('Enter a destination first');
  const mapsDir = `https://www.google.com/maps/dir/?api=1&origin=${state.location.lat},${state.location.lng}&destination=${encodeURIComponent(dest)}&travelmode=walking`;
  $('route-results').innerHTML = `
    <div class="item-card">
      <div>
        <strong>Well-Lit Main Avenue Route</strong>
        <div class="muted" style="font-size:0.84rem;">Walking directions via main roads &amp; populated landmarks</div>
      </div>
      <a href="${mapsDir}" target="_blank" class="btn btn-primary btn-xs">Open Maps</a>
    </div>
  `;
});

// --- Incident History ---
async function loadUserHistory() {
  try {
    const items = await api('/api/sos/mine');
    const list = $('user-incidents-list');
    if (!items.length) {
      list.innerHTML = '<p class="muted">No SOS alerts triggered yet.</p>';
      return;
    }
    list.innerHTML = items.map(inc => {
      const mapsUrl = `https://maps.google.com/?q=${inc.location.lat},${inc.location.lng}`;
      const badgeClass = inc.status === 'active' ? 'danger' : 'success';
      return `
        <div class="item-card">
          <div>
            <span class="pill ${badgeClass}">${inc.status.toUpperCase()}</span>
            <strong style="margin-left:8px;">${new Date(inc.timestamp).toLocaleString()}</strong>
            <div class="muted" style="font-size:0.86rem;margin-top:4px;">
              ${escapeHtml(inc.location.address || '')} • <a href="${mapsUrl}" target="_blank">View on Map</a>
            </div>
          </div>
          ${inc.status === 'active' ? `
            <div class="row-gap">
              <button class="btn btn-success btn-xs" onclick="resolveUserIncident('${inc._id}', 'resolved')">Mark Safe</button>
              <button class="btn btn-ghost btn-xs" onclick="resolveUserIncident('${inc._id}', 'false-alarm')">False Alarm</button>
            </div>
          ` : `<span class="muted" style="font-size:0.82rem;">Resolved by ${escapeHtml(inc.resolvedBy || 'User')}</span>`}
        </div>
      `;
    }).join('');
  } catch (err) {
    showToast(err.message);
  }
}

window.resolveUserIncident = async (id, status) => {
  try {
    await api(`/api/sos/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status })
    });
    stopSiren();
    showToast(`Incident marked as ${status}`);
    loadUserHistory();
  } catch (err) {
    showToast(err.message);
  }
};

$('refresh-history-btn').addEventListener('click', loadUserHistory);

// --- Live Admin-Published Features ---
async function loadCustomFeatures() {
  try {
    const items = await api('/api/features');
    const card = $('custom-features-card');
    const list = $('custom-features-list');
    if (!items.length) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    $('custom-features-count').textContent = `${items.length} active`;
    list.innerHTML = items.map(f => {
      let actionHtml = '';
      if (f.actionType === 'call') {
        actionHtml = `<a class="btn btn-success btn-xs" href="tel:${encodeURIComponent(f.actionValue)}">📞 Call ${escapeHtml(f.actionValue)}</a>`;
      } else if (f.actionType === 'link') {
        const href = /^https?:\/\//i.test(f.actionValue) ? f.actionValue : `https://${f.actionValue}`;
        actionHtml = `<a class="btn btn-primary btn-xs" href="${escapeHtml(href)}" target="_blank" rel="noopener">🔗 Open</a>`;
      } else if (f.actionType === 'sms') {
        actionHtml = `<a class="btn btn-warning btn-xs" href="sms:?body=${encodeURIComponent(f.actionValue)}">📩 Send SMS</a>`;
      }
      return `
        <div class="item-card">
          <div>
            <strong>${escapeHtml(f.icon || '✨')} ${escapeHtml(f.name)}</strong>
            <div class="muted" style="font-size:0.84rem;margin-top:4px;">${escapeHtml(f.description || (f.actionType === 'tip' ? f.actionValue : ''))}</div>
          </div>
          ${actionHtml}
        </div>
      `;
    }).join('');
  } catch {}
}

// --- Announcements ---
async function loadAnnouncements() {
  try {
    const list = await api('/api/announcements');
    if (list.length) {
      const latest = list[0];
      $('broadcast-banner').innerHTML = `<strong>📢 ${escapeHtml(latest.title)}:</strong> ${escapeHtml(latest.message)}`;
      $('broadcast-banner').classList.remove('hidden');
    } else {
      $('broadcast-banner').classList.add('hidden');
    }
  } catch {}
}

// --- Admin Dashboard ---
async function loadAdminDashboard() {
  try {
    const [overview, incidents, users, features] = await Promise.all([
      api('/api/admin/overview'),
      api('/api/admin/incidents'),
      api('/api/admin/users'),
      api('/api/admin/features')
    ]);

    $('admin-kpis').innerHTML = `
      <div class="kpi-card"><div class="muted">Registered Users</div><div class="kpi-val">${overview.totalUsers}</div></div>
      <div class="kpi-card"><div class="muted">Active SOS</div><div class="kpi-val" style="color:var(--danger);">${overview.activeIncidents}</div></div>
      <div class="kpi-card"><div class="muted">Resolved SOS</div><div class="kpi-val" style="color:var(--success);">${overview.resolvedIncidents}</div></div>
      <div class="kpi-card"><div class="muted">Trusted Contacts</div><div class="kpi-val">${overview.totalContacts}</div></div>
      <div class="kpi-card"><div class="muted">Live Features</div><div class="kpi-val" style="color:var(--primary);">${overview.activeFeatures}</div></div>
    `;

    const featEl = $('admin-features-list');
    featEl.innerHTML = features.length ? features.map(f => `
      <div class="item-card">
        <div>
          <strong>${escapeHtml(f.icon)} ${escapeHtml(f.name)}</strong>
          <span class="pill ${f.enabled ? 'success' : 'muted-pill'}" style="margin-left:6px;">${f.enabled ? 'LIVE' : 'OFF'}</span>
          <div class="muted" style="font-size:0.84rem;margin-top:4px;">${escapeHtml(f.description || f.actionValue)}</div>
        </div>
        <div class="row-gap">
          <button class="btn btn-ghost btn-xs" onclick="toggleFeature('${f._id}', ${!f.enabled})">${f.enabled ? 'Disable' : 'Enable'}</button>
          <button class="btn btn-danger btn-xs" onclick="deleteFeature('${f._id}')">Delete</button>
        </div>
      </div>
    `).join('') : '<p class="muted">No custom features added yet.</p>';

    const incEl = $('admin-incidents-list');
    incEl.innerHTML = incidents.length ? incidents.map(inc => {
      const name = inc.userName || inc.userId?.name || 'User';
      const phone = inc.userPhone || inc.userId?.phone || '';
      const mapsUrl = `https://maps.google.com/?q=${inc.location.lat},${inc.location.lng}`;
      return `
        <div class="item-card">
          <div>
            <span class="pill ${inc.status === 'active' ? 'danger' : 'success'}">${inc.status.toUpperCase()}</span>
            <strong style="margin-left:8px;">${escapeHtml(name)}</strong> <span class="muted">${escapeHtml(phone)}</span>
            <div class="muted" style="font-size:0.84rem;margin-top:4px;">
              ${new Date(inc.timestamp).toLocaleString()} • <a href="${mapsUrl}" target="_blank">Open Location</a>
            </div>
          </div>
          ${inc.status === 'active'
            ? `<button class="btn btn-success btn-xs" onclick="adminResolve('${inc._id}')">Resolve</button>`
            : `<span class="muted" style="font-size:0.82rem;">Resolved</span>`}
        </div>
      `;
    }).join('') : '<p class="muted">No SOS incidents recorded yet.</p>';

    $('admin-users-tbody').innerHTML = users.map(u => `
      <tr>
        <td><strong>${escapeHtml(u.name)}</strong></td>
        <td>${escapeHtml(u.phone)}</td>
        <td><span class="pill">${u.role.toUpperCase()}</span></td>
        <td>${u.contactCount}</td>
        <td><span class="pill ${u.isActive ? 'success' : 'danger'}">${u.isActive ? 'ACTIVE' : 'SUSPENDED'}</span></td>
        <td>
          ${u.role !== 'admin' ? `
            <button class="btn btn-ghost btn-xs" onclick="toggleUserStatus('${u._id}', ${!u.isActive})">
              ${u.isActive ? 'Suspend' : 'Activate'}
            </button>
          ` : '<span class="muted">—</span>'}
        </td>
      </tr>
    `).join('');
  } catch (err) {
    showToast(err.message);
  }
}

window.adminResolve = async (id) => {
  try {
    await api(`/api/admin/resolve/${id}`, { method: 'POST' });
    showToast('Incident resolved');
    loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
};

window.toggleUserStatus = async (id, isActive) => {
  try {
    await api(`/api/admin/users/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive })
    });
    showToast(isActive ? 'User activated' : 'User suspended');
    loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
};

$('admin-refresh-btn').addEventListener('click', loadAdminDashboard);
$('refresh-features-btn').addEventListener('click', loadAdminDashboard);

$('feature-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/features', {
      method: 'POST',
      body: JSON.stringify({
        icon: $('feat-icon').value.trim() || '✨',
        name: $('feat-name').value.trim(),
        actionType: $('feat-type').value,
        actionValue: $('feat-value').value.trim(),
        description: $('feat-desc').value.trim()
      })
    });
    e.target.reset();
    $('feat-icon').value = '🚨';
    showToast('New feature published to all users!');
    loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
});

window.toggleFeature = async (id, enabled) => {
  try {
    await api(`/api/admin/features/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled })
    });
    showToast(enabled ? 'Feature enabled' : 'Feature disabled');
    loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
};

window.deleteFeature = async (id) => {
  try {
    await api(`/api/admin/features/${id}`, { method: 'DELETE' });
    showToast('Feature deleted');
    loadAdminDashboard();
  } catch (err) {
    showToast(err.message);
  }
};

$('announce-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({
        title: $('ann-title').value.trim(),
        message: $('ann-message').value.trim(),
        severity: $('ann-severity').value
      })
    });
    e.target.reset();
    showToast('Broadcast sent to all users');
    loadAnnouncements();
  } catch (err) {
    showToast(err.message);
  }
});

function escapeHtml(str = '') {
  return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function enterApp() {
  $('auth-screen').classList.add('hidden');
  $('app-screen').classList.remove('hidden');
  $('user-greeting').textContent = state.user.name;
  $('role-pill').textContent = state.user.role.toUpperCase();

  loadAnnouncements();
  clearInterval(state.pollInterval);

  if (state.user.role === 'admin') {
    $('user-view').classList.add('hidden');
    $('admin-view').classList.remove('hidden');
    loadAdminDashboard();
    state.pollInterval = setInterval(loadAdminDashboard, 5000);
  } else {
    $('admin-view').classList.add('hidden');
    $('user-view').classList.remove('hidden');
    fetchGPS();
    loadContacts();
    loadUserHistory();
    loadCustomFeatures();
    state.pollInterval = setInterval(() => {
      loadAnnouncements();
      loadCustomFeatures();
    }, 10000);
  }
}

if (state.token && state.user) {
  enterApp();
}
