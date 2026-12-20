const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
require('dotenv').config();

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'safecircle_dev_secret_change_me';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/safecircle';

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- Mongoose Schemas ---
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phone: { type: String, required: true, unique: true },
  email: { type: String, default: '' },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  isActive: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  lastActive: { type: Date, default: Date.now }
});

const contactSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true },
  phone: { type: String, required: true },
  relationship: { type: String, default: 'Family' },
  canCall: { type: Boolean, default: true },
  canTrack: { type: Boolean, default: true }
});

const incidentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: String,
  userPhone: String,
  timestamp: { type: Date, default: Date.now },
  location: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    address: { type: String, default: 'Current GPS Location' }
  },
  audioEvidence: { type: String, default: '' },
  status: { type: String, enum: ['active', 'resolved', 'false-alarm'], default: 'active' },
  resolvedBy: { type: String, default: null },
  resolvedAt: { type: Date, default: null },
  contactsNotified: [{ name: String, phone: String, delivered: Boolean, mode: String }]
});

const announcementSchema = new mongoose.Schema({
  title: { type: String, required: true },
  message: { type: String, required: true },
  severity: { type: String, enum: ['info', 'advisory', 'urgent'], default: 'info' },
  createdBy: { type: String, default: 'Admin' },
  createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const TrustedContact = mongoose.model('TrustedContact', contactSchema);
const SOSIncident = mongoose.model('SOSIncident', incidentSchema);
const Announcement = mongoose.model('Announcement', announcementSchema);

// --- Database State (MongoDB with automatic in-memory fallback for local dev) ---
let useMongo = false;
const mem = {
  users: [],
  contacts: [],
  incidents: [],
  announcements: [],
  liveShares: {}
};

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function seedDemoData() {
  const userHash = await bcrypt.hash('user123', 10);
  const adminHash = await bcrypt.hash('admin123', 10);

  if (useMongo) {
    const existingUser = await User.findOne({ phone: '+919876543210' });
    let demoUser = existingUser;
    if (!demoUser) {
      demoUser = await User.create({
        name: 'Jane Doe',
        phone: '+919876543210',
        email: 'jane@safecircle.app',
        passwordHash: userHash,
        role: 'user'
      });
      await TrustedContact.insertMany([
        { userId: demoUser._id, name: 'Mom', phone: '+919811112222', relationship: 'Mother', canCall: true, canTrack: true },
        { userId: demoUser._id, name: 'Priya Sharma', phone: '+919833334444', relationship: 'Best Friend', canCall: true, canTrack: true },
        { userId: demoUser._id, name: 'Campus Security', phone: '+911122334455', relationship: 'Emergency', canCall: true, canTrack: false }
      ]);
    }
    const existingAdmin = await User.findOne({ phone: '+919000000000' });
    if (!existingAdmin) {
      await User.create({
        name: 'SafeCircle Admin',
        phone: '+919000000000',
        email: 'admin@safecircle.app',
        passwordHash: adminHash,
        role: 'admin'
      });
    }
    const annCount = await Announcement.countDocuments();
    if (annCount === 0) {
      await Announcement.create({
        title: 'Stay Safe After Dark',
        message: 'Enable Live Location Sharing before late commutes and keep at least 3 trusted contacts updated.',
        severity: 'info',
        createdBy: 'SafeCircle Admin'
      });
    }
  } else {
    const u1 = {
      _id: 'usr_jane',
      name: 'Jane Doe',
      phone: '+919876543210',
      email: 'jane@safecircle.app',
      passwordHash: userHash,
      role: 'user',
      isActive: true,
      createdAt: new Date().toISOString(),
      lastActive: new Date().toISOString()
    };
    const a1 = {
      _id: 'usr_admin',
      name: 'SafeCircle Admin',
      phone: '+919000000000',
      email: 'admin@safecircle.app',
      passwordHash: adminHash,
      role: 'admin',
      isActive: true,
      createdAt: new Date().toISOString(),
      lastActive: new Date().toISOString()
    };
    mem.users.push(u1, a1);
    mem.contacts.push(
      { _id: 'cnt_1', userId: 'usr_jane', name: 'Mom', phone: '+919811112222', relationship: 'Mother', canCall: true, canTrack: true },
      { _id: 'cnt_2', userId: 'usr_jane', name: 'Priya Sharma', phone: '+919833334444', relationship: 'Best Friend', canCall: true, canTrack: true },
      { _id: 'cnt_3', userId: 'usr_jane', name: 'Campus Security', phone: '+911122334455', relationship: 'Emergency', canCall: true, canTrack: false }
    );
    mem.incidents.push({
      _id: 'inc_seed1',
      userId: 'usr_jane',
      userName: 'Jane Doe',
      userPhone: '+919876543210',
      timestamp: new Date(Date.now() - 3600 * 1000 * 5).toISOString(),
      location: { lat: 28.6139, lng: 77.2090, address: 'Connaught Place, New Delhi' },
      audioEvidence: '',
      status: 'resolved',
      resolvedBy: 'Mom',
      resolvedAt: new Date(Date.now() - 3600 * 1000 * 4.8).toISOString(),
      contactsNotified: [
        { name: 'Mom', phone: '+919811112222', delivered: true, mode: 'simulated' }
      ]
    });
    mem.announcements.push({
      _id: 'ann_1',
      title: 'Stay Safe After Dark',
      message: 'Enable Live Location Sharing before late commutes and keep at least 3 trusted contacts updated.',
      severity: 'info',
      createdBy: 'SafeCircle Admin',
      createdAt: new Date().toISOString()
    });
  }
}

// --- Twilio Helper ---
async function sendSmsAlert(toPhone, body) {
  if (process.env.TWILIO_SID && process.env.TWILIO_TOKEN && process.env.TWILIO_PHONE) {
    try {
      const twilio = require('twilio');
      const client = twilio(process.env.TWILIO_SID, process.env.TWILIO_TOKEN);
      await client.messages.create({
        body,
        from: process.env.TWILIO_PHONE,
        to: toPhone
      });
      return { delivered: true, mode: 'twilio' };
    } catch (err) {
      console.error('Twilio SMS error:', err.message);
      return { delivered: false, mode: 'twilio-error' };
    }
  }
  console.log(`[SMS SIMULATED] To ${toPhone}: ${body}`);
  return { delivered: true, mode: 'simulated' };
}

// --- Auth Middleware ---
function authenticate(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized: missing token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized: invalid token' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// --- Health Check ---
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    storage: useMongo ? 'mongodb' : 'in-memory',
    twilioConfigured: Boolean(process.env.TWILIO_SID && process.env.TWILIO_TOKEN)
  });
});

// --- Auth Routes ---
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, phone, email = '', password, role = 'user' } = req.body;
    if (!name || !phone || !password) {
      return res.status(400).json({ error: 'Name, phone, and password are required' });
    }
    const safeRole = role === 'admin' ? 'admin' : 'user';
    const passwordHash = await bcrypt.hash(password, 10);

    if (useMongo) {
      const exists = await User.findOne({ phone });
      if (exists) return res.status(409).json({ error: 'Phone number already registered' });
      const user = await User.create({ name, phone, email, passwordHash, role: safeRole });
      const token = jwt.sign({ id: user._id.toString(), role: user.role, name: user.name, phone: user.phone }, JWT_SECRET, { expiresIn: '7d' });
      return res.status(201).json({ token, user: { id: user._id, name: user.name, phone: user.phone, email: user.email, role: user.role } });
    }

    if (mem.users.some(u => u.phone === phone)) {
      return res.status(409).json({ error: 'Phone number already registered' });
    }
    const user = {
      _id: makeId('usr'),
      name,
      phone,
      email,
      passwordHash,
      role: safeRole,
      isActive: true,
      createdAt: new Date().toISOString(),
      lastActive: new Date().toISOString()
    };
    mem.users.push(user);
    const token = jwt.sign({ id: user._id, role: user.role, name: user.name, phone: user.phone }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: user._id, name: user.name, phone: user.phone, email: user.email, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function handleLogin(req, res) {
  try {
    const { phone, password } = req.body;
    if (!phone || !password) return res.status(400).json({ error: 'Phone and password are required' });

    const user = useMongo ? await User.findOne({ phone }) : mem.users.find(u => u.phone === phone);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    if (!user.isActive) return res.status(403).json({ error: 'Account is suspended' });

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    if (useMongo) {
      user.lastActive = new Date();
      await user.save();
    } else {
      user.lastActive = new Date().toISOString();
    }

    const id = user._id.toString();
    const token = jwt.sign({ id, role: user.role, name: user.name, phone: user.phone }, JWT_SECRET, { expiresIn: '7d' });
    res.json({
      token,
      role: user.role,
      name: user.name,
      user: { id, name: user.name, phone: user.phone, email: user.email, role: user.role }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

app.post('/api/auth/login', handleLogin);
app.post('/api/login', handleLogin);

app.get('/api/auth/me', authenticate, async (req, res) => {
  res.json({ user: req.user });
});

// --- Trusted Contacts Routes ---
app.get('/api/contacts', authenticate, async (req, res) => {
  const contacts = useMongo
    ? await TrustedContact.find({ userId: req.user.id })
    : mem.contacts.filter(c => c.userId === req.user.id);
  res.json(contacts);
});

app.post('/api/contacts', authenticate, async (req, res) => {
  const { name, phone, relationship = 'Family', canCall = true, canTrack = true } = req.body;
  if (!name || !phone) return res.status(400).json({ error: 'Contact name and phone are required' });

  if (useMongo) {
    const contact = await TrustedContact.create({ userId: req.user.id, name, phone, relationship, canCall, canTrack });
    return res.status(201).json(contact);
  }
  const contact = { _id: makeId('cnt'), userId: req.user.id, name, phone, relationship, canCall, canTrack };
  mem.contacts.push(contact);
  res.status(201).json(contact);
});

app.delete('/api/contacts/:id', authenticate, async (req, res) => {
  if (useMongo) {
    await TrustedContact.findOneAndDelete({ _id: req.params.id, userId: req.user.id });
    return res.json({ deleted: true });
  }
  const idx = mem.contacts.findIndex(c => c._id === req.params.id && c.userId === req.user.id);
  if (idx === -1) return res.status(404).json({ error: 'Contact not found' });
  mem.contacts.splice(idx, 1);
  res.json({ deleted: true });
});

// --- SOS Routes ---
app.post('/api/sos', authenticate, async (req, res) => {
  try {
    const { lat = 28.6139, lng = 77.2090, address = 'Live GPS Coordinates', audioEvidence = '' } = req.body;
    const contacts = useMongo
      ? await TrustedContact.find({ userId: req.user.id })
      : mem.contacts.filter(c => c.userId === req.user.id);

    const mapsLink = `https://maps.google.com/?q=${lat},${lng}`;
    const smsText = `🚨 SOS ALERT! ${req.user.name} needs help immediately. Location (${address}): ${mapsLink}`;

    const contactsNotified = [];
    for (const c of contacts) {
      const result = await sendSmsAlert(c.phone, smsText);
      contactsNotified.push({ name: c.name, phone: c.phone, delivered: result.delivered, mode: result.mode });
    }

    let incident;
    if (useMongo) {
      incident = await SOSIncident.create({
        userId: req.user.id,
        userName: req.user.name,
        userPhone: req.user.phone,
        location: { lat, lng, address },
        audioEvidence,
        contactsNotified
      });
    } else {
      incident = {
        _id: makeId('inc'),
        userId: req.user.id,
        userName: req.user.name,
        userPhone: req.user.phone,
        timestamp: new Date().toISOString(),
        location: { lat, lng, address },
        audioEvidence,
        status: 'active',
        resolvedBy: null,
        resolvedAt: null,
        contactsNotified
      };
      mem.incidents.unshift(incident);
    }

    io.emit('sos_alert', {
      incidentId: incident._id,
      userId: req.user.id,
      userName: req.user.name,
      userPhone: req.user.phone,
      location: { lat, lng, address },
      timestamp: incident.timestamp,
      contactsNotified
    });

    res.status(201).json({ success: true, incidentId: incident._id, incident });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/sos/mine', authenticate, async (req, res) => {
  const incidents = useMongo
    ? await SOSIncident.find({ userId: req.user.id }).sort({ timestamp: -1 })
    : mem.incidents.filter(i => i.userId === req.user.id);
  res.json(incidents);
});

app.post('/api/sos/:id/resolve', authenticate, async (req, res) => {
  const { status = 'resolved', resolvedBy } = req.body;
  const finalStatus = status === 'false-alarm' ? 'false-alarm' : 'resolved';
  const resolver = resolvedBy || req.user.name;

  let incident;
  if (useMongo) {
    incident = await SOSIncident.findByIdAndUpdate(
      req.params.id,
      { status: finalStatus, resolvedBy: resolver, resolvedAt: new Date() },
      { new: true }
    );
  } else {
    incident = mem.incidents.find(i => i._id === req.params.id);
    if (incident) {
      incident.status = finalStatus;
      incident.resolvedBy = resolver;
      incident.resolvedAt = new Date().toISOString();
    }
  }
  if (!incident) return res.status(404).json({ error: 'Incident not found' });

  io.emit('sos_resolved', { incidentId: incident._id, status: finalStatus, resolvedBy: resolver });
  res.json(incident);
});

// --- Live Location Sharing ---
app.post('/api/location/share', authenticate, (req, res) => {
  const { lat, lng, durationMinutes = 30, active = true } = req.body;
  if (!active) {
    delete mem.liveShares[req.user.id];
    io.emit('live_location_stopped', { userId: req.user.id });
    return res.json({ active: false });
  }
  const share = {
    userId: req.user.id,
    userName: req.user.name,
    lat,
    lng,
    expiresAt: new Date(Date.now() + durationMinutes * 60000).toISOString(),
    updatedAt: new Date().toISOString()
  };
  mem.liveShares[req.user.id] = share;
  io.emit('live_location', share);
  res.json({ active: true, share });
});

// --- Announcements ---
app.get('/api/announcements', authenticate, async (req, res) => {
  const list = useMongo
    ? await Announcement.find().sort({ createdAt: -1 }).limit(20)
    : mem.announcements;
  res.json(list);
});

// --- Admin Routes ---
app.get('/api/admin/overview', authenticate, requireAdmin, async (req, res) => {
  const users = useMongo ? await User.find() : mem.users;
  const incidents = useMongo ? await SOSIncident.find() : mem.incidents;
  const contacts = useMongo ? await TrustedContact.find() : mem.contacts;

  res.json({
    totalUsers: users.filter(u => u.role === 'user').length,
    activeUsers: users.filter(u => u.role === 'user' && u.isActive).length,
    totalContacts: contacts.length,
    totalIncidents: incidents.length,
    activeIncidents: incidents.filter(i => i.status === 'active').length,
    resolvedIncidents: incidents.filter(i => i.status === 'resolved').length,
    liveSharesCount: Object.keys(mem.liveShares).length
  });
});

app.get('/api/admin/users', authenticate, requireAdmin, async (req, res) => {
  const users = useMongo ? await User.find().select('-passwordHash') : mem.users;
  const contacts = useMongo ? await TrustedContact.find() : mem.contacts;
  const result = users.map(u => {
    const id = u._id.toString();
    return {
      _id: id,
      name: u.name,
      phone: u.phone,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      lastActive: u.lastActive,
      contactCount: contacts.filter(c => c.userId.toString() === id).length
    };
  });
  res.json(result);
});

app.patch('/api/admin/users/:id/status', authenticate, requireAdmin, async (req, res) => {
  const { isActive } = req.body;
  if (useMongo) {
    const user = await User.findByIdAndUpdate(req.params.id, { isActive: Boolean(isActive) }, { new: true }).select('-passwordHash');
    return res.json(user);
  }
  const user = mem.users.find(u => u._id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  user.isActive = Boolean(isActive);
  res.json({ _id: user._id, name: user.name, isActive: user.isActive });
});

app.get('/api/admin/incidents', authenticate, requireAdmin, async (req, res) => {
  const incidents = useMongo
    ? await SOSIncident.find().sort({ timestamp: -1 }).populate('userId', 'name phone')
    : mem.incidents;
  res.json(incidents);
});

app.post('/api/admin/resolve/:id', authenticate, requireAdmin, async (req, res) => {
  let incident;
  if (useMongo) {
    incident = await SOSIncident.findByIdAndUpdate(
      req.params.id,
      { status: 'resolved', resolvedBy: req.user.name, resolvedAt: new Date() },
      { new: true }
    );
  } else {
    incident = mem.incidents.find(i => i._id === req.params.id);
    if (incident) {
      incident.status = 'resolved';
      incident.resolvedBy = req.user.name;
      incident.resolvedAt = new Date().toISOString();
    }
  }
  if (!incident) return res.status(404).json({ error: 'Incident not found' });
  io.emit('sos_resolved', { incidentId: incident._id, status: 'resolved', resolvedBy: req.user.name });
  res.json(incident);
});

app.post('/api/admin/announcements', authenticate, requireAdmin, async (req, res) => {
  const { title, message, severity = 'info' } = req.body;
  if (!title || !message) return res.status(400).json({ error: 'Title and message are required' });

  let announcement;
  if (useMongo) {
    announcement = await Announcement.create({ title, message, severity, createdBy: req.user.name });
  } else {
    announcement = {
      _id: makeId('ann'),
      title,
      message,
      severity,
      createdBy: req.user.name,
      createdAt: new Date().toISOString()
    };
    mem.announcements.unshift(announcement);
  }
  io.emit('announcement', announcement);
  res.status(201).json(announcement);
});

// --- Socket.io ---
io.on('connection', (socket) => {
  socket.on('join_incident_room', (userId) => socket.join(`incident_${userId}`));
  socket.on('location_ping', (payload) => io.emit('live_location', payload));
});

// --- Boot Server ---
async function start() {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2500 });
    useMongo = true;
    console.log('✅ MongoDB connected:', MONGO_URI);
  } catch (err) {
    useMongo = false;
    console.log('⚠️  MongoDB not reachable — running in zero-setup In-Memory Demo Mode.');
  }
  await seedDemoData();
  server.listen(PORT, () => {
    console.log(`🛡️  SafeCircle server running at http://localhost:${PORT}`);
    console.log('   Demo User:  +919876543210 / user123');
    console.log('   Demo Admin: +919000000000 / admin123');
  });
}

start();
