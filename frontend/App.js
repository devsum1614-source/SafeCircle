import React, { useState, useEffect, useRef } from 'react';
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  Linking,
  Vibration,
  StyleSheet,
  Modal
} from 'react-native';
import * as Location from 'expo-location';
import io from 'socket.io-client';

// Replace with your computer's LAN IP when testing on a physical phone via Expo Go
const API_BASE = 'http://localhost:3000';

export default function App() {
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null);
  const [phone, setPhone] = useState('+919876543210');
  const [password, setPassword] = useState('user123');
  const [tab, setTab] = useState('sos'); // 'sos' | 'contacts' | 'history'
  const [location, setLocation] = useState({ lat: 28.6139, lng: 77.2090, address: 'Default GPS' });

  const [contacts, setContacts] = useState([]);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRel, setNewRel] = useState('');

  const [incidents, setIncidents] = useState([]);
  const [countdown, setCountdown] = useState(0);
  const [fakeCallVisible, setFakeCallVisible] = useState(false);

  const socketRef = useRef(null);
  const timerRef = useRef(null);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const loc = await Location.getCurrentPositionAsync({});
        setLocation({
          lat: Number(loc.coords.latitude.toFixed(5)),
          lng: Number(loc.coords.longitude.toFixed(5)),
          address: 'Live Mobile GPS'
        });
      }
    })();
  }, []);

  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE);
    socketRef.current = socket;

    socket.on('sos_alert', (data) => {
      if (user?.role === 'admin') {
        Alert.alert(
          '🚨 LIVE SOS ALERT',
          `${data.userName} triggered SOS!\nLocation: ${data.location.lat}, ${data.location.lng}`,
          [
            { text: 'Open Map', onPress: () => Linking.openURL(`https://maps.google.com/?q=${data.location.lat},${data.location.lng}`) },
            { text: 'OK' }
          ]
        );
        fetchAdminIncidents();
      }
    });

    if (user?.role === 'admin') {
      fetchAdminIncidents();
    } else {
      fetchContacts();
      fetchUserIncidents();
    }

    return () => socket.disconnect();
  }, [token]);

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  async function handleLogin(overridePhone, overridePass) {
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          phone: overridePhone || phone,
          password: overridePass || password
        })
      });
      setToken(data.token);
      setUser(data.user);
    } catch (err) {
      Alert.alert('Login Failed', err.message);
    }
  }

  async function fetchContacts() {
    try {
      const data = await api('/api/contacts');
      setContacts(data);
    } catch {}
  }

  async function addContact() {
    if (!newName || !newPhone) return Alert.alert('Missing fields', 'Enter contact name and phone.');
    try {
      await api('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({ name: newName, phone: newPhone, relationship: newRel || 'Family' })
      });
      setNewName('');
      setNewPhone('');
      setNewRel('');
      fetchContacts();
    } catch (err) {
      Alert.alert('Error', err.message);
    }
  }

  async function fetchUserIncidents() {
    try {
      const data = await api('/api/sos/mine');
      setIncidents(data);
    } catch {}
  }

  async function fetchAdminIncidents() {
    try {
      const data = await api('/api/admin/incidents');
      setIncidents(data);
    } catch {}
  }

  function startSOSCountdown() {
    if (countdown > 0) return;
    let secs = 5;
    setCountdown(secs);
    Vibration.vibrate([300, 200, 300]);
    timerRef.current = setInterval(() => {
      secs -= 1;
      setCountdown(secs);
      if (secs <= 0) {
        clearInterval(timerRef.current);
        sendSOSNow();
      }
    }, 1000);
  }

  function cancelSOS() {
    clearInterval(timerRef.current);
    setCountdown(0);
  }

  async function sendSOSNow() {
    clearInterval(timerRef.current);
    setCountdown(0);
    try {
      await api('/api/sos', {
        method: 'POST',
        body: JSON.stringify(location)
      });
      Alert.alert('🚨 SOS Sent', 'Your trusted contacts and SafeCircle responders have been alerted.');
      fetchUserIncidents();
    } catch (err) {
      Alert.alert('SOS Error', err.message);
    }
  }

  async function resolveIncident(id) {
    try {
      const endpoint = user.role === 'admin' ? `/api/admin/resolve/${id}` : `/api/sos/${id}/resolve`;
      await api(endpoint, { method: 'POST', body: JSON.stringify({ status: 'resolved' }) });
      user.role === 'admin' ? fetchAdminIncidents() : fetchUserIncidents();
    } catch (err) {
      Alert.alert('Error', err.message);
    }
  }

  function triggerFakeCall() {
    Alert.alert('Fake Call Scheduled', 'Incoming call from Mom will ring in 3 seconds.');
    setTimeout(() => {
      Vibration.vibrate([500, 500, 500]);
      setFakeCallVisible(true);
    }, 3000);
  }

  if (!token) {
    return (
      <SafeAreaView style={styles.screen}>
        <View style={styles.authBox}>
          <Text style={styles.title}>🛡️ SafeCircle</Text>
          <Text style={styles.subtitle}>Women Safety SOS Mobile App</Text>
          <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholder="Phone" placeholderTextColor="#889" />
          <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry placeholderTextColor="#889" />
          <TouchableOpacity style={styles.primaryBtn} onPress={() => handleLogin()}>
            <Text style={styles.btnText}>Sign In</Text>
          </TouchableOpacity>
          <View style={styles.row}>
            <TouchableOpacity style={styles.ghostBtn} onPress={() => handleLogin('+919876543210', 'user123')}>
              <Text style={styles.ghostText}>Demo User</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.ghostBtn} onPress={() => handleLogin('+919000000000', 'admin123')}>
              <Text style={styles.ghostText}>Demo Admin</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>🛡️ SafeCircle ({user.role.toUpperCase()})</Text>
        <TouchableOpacity onPress={() => { setToken(null); setUser(null); }}>
          <Text style={styles.logoutText}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {user.role === 'admin' ? (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.sectionTitle}>Live SOS Incidents</Text>
          {incidents.map((inc) => (
            <View key={inc._id} style={styles.card}>
              <Text style={styles.cardTitle}>
                [{inc.status.toUpperCase()}] {inc.userName || inc.userId?.name || 'User'}
              </Text>
              <Text style={styles.muted}>{new Date(inc.timestamp).toLocaleString()}</Text>
              <View style={styles.row}>
                <TouchableOpacity
                  style={styles.ghostBtn}
                  onPress={() => Linking.openURL(`https://maps.google.com/?q=${inc.location.lat},${inc.location.lng}`)}
                >
                  <Text style={styles.ghostText}>Open Map</Text>
                </TouchableOpacity>
                {inc.status === 'active' && (
                  <TouchableOpacity style={styles.successBtn} onPress={() => resolveIncident(inc._id)}>
                    <Text style={styles.btnText}>Resolve</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))}
        </ScrollView>
      ) : (
        <>
          <View style={styles.tabs}>
            {['sos', 'contacts', 'history'].map((t) => (
              <TouchableOpacity key={t} style={[styles.tab, tab === t && styles.tabActive]} onPress={() => setTab(t)}>
                <Text style={styles.tabText}>{t.toUpperCase()}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <ScrollView contentContainerStyle={styles.content}>
            {tab === 'sos' && (
              <View style={styles.center}>
                <Text style={styles.muted}>GPS: {location.lat}, {location.lng}</Text>
                <TouchableOpacity style={styles.sosBtn} onPress={startSOSCountdown}>
                  <Text style={styles.sosText}>🚨 SOS</Text>
                  <Text style={styles.sosSub}>TAP FOR HELP</Text>
                </TouchableOpacity>

                {countdown > 0 && (
                  <View style={styles.countdownCard}>
                    <Text style={styles.cardTitle}>Sending SOS in {countdown}s...</Text>
                    <View style={styles.row}>
                      <TouchableOpacity style={styles.dangerBtn} onPress={sendSOSNow}>
                        <Text style={styles.btnText}>Send Now</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.ghostBtn} onPress={cancelSOS}>
                        <Text style={styles.ghostText}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                <TouchableOpacity style={[styles.primaryBtn, { marginTop: 24, width: '100%' }]} onPress={triggerFakeCall}>
                  <Text style={styles.btnText}>📞 Trigger Fake Call (3s)</Text>
                </TouchableOpacity>
              </View>
            )}

            {tab === 'contacts' && (
              <View>
                <Text style={styles.sectionTitle}>Add Trusted Contact</Text>
                <TextInput style={styles.input} value={newName} onChangeText={setNewName} placeholder="Name" placeholderTextColor="#889" />
                <TextInput style={styles.input} value={newPhone} onChangeText={setNewPhone} placeholder="Phone (+91...)" placeholderTextColor="#889" />
                <TextInput style={styles.input} value={newRel} onChangeText={setNewRel} placeholder="Relationship" placeholderTextColor="#889" />
                <TouchableOpacity style={styles.primaryBtn} onPress={addContact}>
                  <Text style={styles.btnText}>+ Add Contact</Text>
                </TouchableOpacity>

                <Text style={[styles.sectionTitle, { marginTop: 20 }]}>Your Circle ({contacts.length})</Text>
                {contacts.map((c) => (
                  <View key={c._id} style={styles.card}>
                    <Text style={styles.cardTitle}>{c.name} ({c.relationship})</Text>
                    <Text style={styles.muted}>{c.phone}</Text>
                  </View>
                ))}
              </View>
            )}

            {tab === 'history' && (
              <View>
                <Text style={styles.sectionTitle}>SOS Incident Log</Text>
                {incidents.map((inc) => (
                  <View key={inc._id} style={styles.card}>
                    <Text style={styles.cardTitle}>[{inc.status.toUpperCase()}] {new Date(inc.timestamp).toLocaleString()}</Text>
                    <Text style={styles.muted}>{inc.location.address}</Text>
                    {inc.status === 'active' && (
                      <TouchableOpacity style={[styles.successBtn, { marginTop: 8 }]} onPress={() => resolveIncident(inc._id)}>
                        <Text style={styles.btnText}>Mark Safe</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        </>
      )}

      <Modal visible={fakeCallVisible} animationType="slide">
        <SafeAreaView style={[styles.screen, styles.center]}>
          <Text style={{ fontSize: 54 }}>📱</Text>
          <Text style={styles.title}>Mom</Text>
          <Text style={styles.subtitle}>Incoming call...</Text>
          <View style={[styles.row, { marginTop: 40 }]}>
            <TouchableOpacity style={styles.dangerBtn} onPress={() => setFakeCallVisible(false)}>
              <Text style={styles.btnText}>Decline</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.successBtn} onPress={() => setFakeCallVisible(false)}>
              <Text style={styles.btnText}>End Call</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0f111a' },
  authBox: { flex: 1, justifyContent: 'center', padding: 24 },
  title: { fontSize: 28, fontWeight: '800', color: '#fff', textAlign: 'center', marginBottom: 6 },
  subtitle: { fontSize: 14, color: '#9aa4bf', textAlign: 'center', marginBottom: 22 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, backgroundColor: '#181c2a' },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700' },
  logoutText: { color: '#ff6b81', fontWeight: '600' },
  tabs: { flexDirection: 'row', padding: 12, gap: 8 },
  tab: { flex: 1, padding: 10, borderRadius: 10, backgroundColor: '#181c2a', alignItems: 'center' },
  tabActive: { backgroundColor: '#7c5cff' },
  tabText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  content: { padding: 16 },
  center: { alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 12 },
  input: { backgroundColor: '#181c2a', color: '#fff', borderRadius: 10, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: '#2a3047' },
  primaryBtn: { backgroundColor: '#7c5cff', padding: 14, borderRadius: 10, alignItems: 'center' },
  dangerBtn: { backgroundColor: '#ff3b5c', padding: 12, borderRadius: 10, alignItems: 'center', flex: 1 },
  successBtn: { backgroundColor: '#22c55e', padding: 12, borderRadius: 10, alignItems: 'center', flex: 1 },
  ghostBtn: { backgroundColor: '#22283c', padding: 12, borderRadius: 10, alignItems: 'center', flex: 1 },
  btnText: { color: '#fff', fontWeight: '700' },
  ghostText: { color: '#cbd5e1', fontWeight: '600' },
  row: { flexDirection: 'row', gap: 10, marginTop: 10 },
  sosBtn: { width: 190, height: 190, borderRadius: 95, backgroundColor: '#e11d48', justifyContent: 'center', alignItems: 'center', marginTop: 22 },
  sosText: { color: '#fff', fontSize: 34, fontWeight: '900' },
  sosSub: { color: '#ffe4e6', fontSize: 12, fontWeight: '700', marginTop: 4 },
  countdownCard: { backgroundColor: '#2a1622', padding: 16, borderRadius: 14, width: '100%', marginTop: 18 },
  card: { backgroundColor: '#181c2a', padding: 14, borderRadius: 12, marginBottom: 10 },
  cardTitle: { color: '#fff', fontWeight: '700', fontSize: 15 },
  muted: { color: '#9aa4bf', fontSize: 13, marginTop: 4 }
});
