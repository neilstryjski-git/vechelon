import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  Linking,
  RefreshControl,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { useAuth } from '../auth/AuthContext';
import { supabase } from '../lib/supabase';
import { useTheme } from '../theme/ThemeProvider';
import { PRIVACY_POLICY_URL } from '../lib/env';
import { useClub } from '../club/ClubContext';
import { clubAccess } from '../lib/clubResolution';
import {
  isTrackingPingEnabled,
  loadTrackingPingFlag,
  setTrackingPingEnabled,
} from '../lib/trackingPing';
import { sendDiagnosticLog } from '../lib/diagnostics';
import { setWiuStopDetectionOff } from '../lib/bgGeo';
import { WIU_TEST, isStopDetectionOff, loadStopDetectionOff } from '../lib/wiuTestFlag';
import { checkAndApplyUpdate } from '../lib/otaUpdate';
import { versionLabel } from '../lib/version';
import AdHocCreator from '../components/AdHocCreator';
import DeleteAccountModal from '../components/DeleteAccountModal';
import type { RootStackParamList } from './../navigation/RootNavigator';

interface ActiveRide {
  id: string;
  name: string;
  status: string;
  scheduled_start: string | null;
}

// Authenticated landing surface: live rides for the rider's club, entry point
// to the W172 fleet map. Ride DISCOVERY is a one-shot DB read (a meaningful
// event); everything live on the map itself is Broadcast-only. RLS scopes the
// list to the signed-in member's tenant — no tenant id is ever hardcoded here
// (W178 pitfall: runtime lookup only). Branding via the W178 ThemeProvider.
const HomeScreen: React.FC = () => {
  const { session, signOut } = useAuth();
  const theme = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [rides, setRides] = useState<ActiveRide[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Ad Hoc creation (W175): Captain-only per §4.1, and rides INSERT is gated
  // server-side by ride_admin_insert (is_tenant_admin) — same as prod, where
  // ride creators are tenant admins. Show the control only to accounts that
  // can actually use it (PoC captains are seeded as tenant admins).
  // W303: admin of the rider's ACTIVE club (resolved at runtime) may start a ride.
  // W304: only an AFFILIATED member sees the club's rides; a pending member gets the
  // awaiting-approval state (RLS enforces the same line server-side for Rail 3 data).
  const { club, resolving, refresh: refreshClub } = useClub();
  const access = clubAccess(club, resolving);
  const canCreate = access === 'member' && club?.role === 'admin';
  const [checking, setChecking] = useState(false);
  // W231: opt-in audible tracking-ping toggle (closed-test field-QA aid). Off by
  // default; hydrate from storage on mount. Source of truth lives in trackingPing.ts.
  const [pingOn, setPingOn] = useState(false);
  // W320 TEST-ONLY: leg-3 stop-detection toggle; inert (and never rendered) outside the test build.
  const [wiuStopOff, setWiuStopOff] = useState(false);
  useEffect(() => {
    if (!WIU_TEST) return;
    void loadStopDetectionOff().then(() => setWiuStopOff(isStopDetectionOff()));
  }, []);
  const onToggleWiuStop = useCallback((next: boolean) => {
    setWiuStopOff(next);
    void setWiuStopDetectionOff(next);
  }, []);
  // W300: Play-required in-app account deletion.
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    let mounted = true;
    void loadTrackingPingFlag().then(() => {
      if (mounted) setPingOn(isTrackingPingEnabled());
    });
    return () => {
      mounted = false;
    };
  }, []);

  const onTogglePing = useCallback((next: boolean) => {
    setPingOn(next);
    void setTrackingPingEnabled(next);
  }, []);

  // W232: pull the TS on-device diagnostic log (coords + per-fix hAcc) for the accuracy
  // harness. Manual, consented email — never a server upload (privacy posture).
  const onSendLog = useCallback(async () => {
    const result = await sendDiagnosticLog();
    if (result.ok) {
      Alert.alert('Diagnostic log ready', 'Your mail app should open with the log attached. Send it to share your ride diagnostics.');
    } else {
      Alert.alert('Could not prepare log', result.error || 'No log available, or no mail account is set up on this device.');
    }
  }, []);

  // Force-pull the latest OTA on demand — the reliable manual path when the automatic,
  // cold-start-gated check is flaky. On 'updated' the app reloads (this callback won't return).
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const onCheckUpdate = useCallback(async () => {
    setCheckingUpdate(true);
    const result = await checkAndApplyUpdate();
    setCheckingUpdate(false);
    if (result.status === 'current') {
      Alert.alert('Up to date', "You're on the latest build for this channel.");
    } else if (result.status === 'unavailable') {
      Alert.alert('Updates unavailable', 'This build has updates disabled (a dev build).');
    } else if (result.status === 'error') {
      Alert.alert('Update check failed', result.message);
    }
    // 'updated' → reloadAsync already restarted the app into the new bundle.
  }, []);

  const loadRides = useCallback(async () => {
    if (access !== 'member') {
      setRides([]);
      setLoaded(access !== 'loading');
      return;
    }
    const { data, error } = await supabase
      .from('rides')
      .select('id, name, status, scheduled_start')
      .eq('status', 'active')
      .order('scheduled_start', { ascending: false })
      .limit(20);
    if (!error && data) setRides(data as ActiveRide[]);
    setLoaded(true);
  }, [access]);

  // Refetch on every focus (not just mount) so returning from an ended ride drops it
  // off the list right away — no manual pull-to-refresh needed (field-test UX fix).
  useFocusEffect(
    useCallback(() => {
      void loadRides();
    }, [loadRides]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadRides();
    setRefreshing(false);
  }, [loadRides]);

  // W304: a pending rider re-checks whether an organiser has approved them.
  const onCheckApproval = useCallback(async () => {
    setChecking(true);
    await refreshClub();
    setChecking(false);
  }, [refreshClub]);

  return (
    <View style={styles.container}>
      <Text style={[styles.club, { color: theme.primaryColor }]}>
        {theme.clubName.toUpperCase()}
      </Text>
      <View style={styles.header}>
        <View>
          <Text style={styles.label}>Signed in as</Text>
          <Text style={styles.email}>{session?.user.email ?? 'unknown'}</Text>
        </View>
        <TouchableOpacity
          style={[styles.signOut, { borderColor: theme.primaryColor }]}
          onPress={signOut}
        >
          <Text style={[styles.signOutText, { color: theme.primaryColor }]}>Sign Out</Text>
        </TouchableOpacity>
      </View>

      {/* W231: closed-test field-QA toggle — an audible chirp on each tracking
          update so a tester can confirm tracking from a pocketed phone. Off by
          default; strip/lock off for production. */}
      <View style={styles.settingRow}>
        <View style={styles.settingText}>
          <Text style={styles.settingLabel}>Audible tracking ping</Text>
          <Text style={styles.settingSub}>Chirp on each update — field-test aid</Text>
        </View>
        <Switch
          value={pingOn}
          onValueChange={onTogglePing}
          trackColor={{ true: theme.primaryColor, false: '#3A3A3E' }}
          thumbColor="#FFFFFF"
          accessibilityLabel="Audible tracking ping"
        />
      </View>

      {/* W320 TEST-ONLY (Ledger §6 wTBD3): rendered only in the `wiu-test` build. Names the build
          for what it is and carries the leg-3 toggle. Not rider-facing copy. */}
      {WIU_TEST && (
        <View style={styles.settingRow}>
          <View style={styles.settingText}>
            <Text style={styles.settingLabel}>TEST BUILD: stop detection off</Text>
            <Text style={styles.settingSub}>W320 "While using the app" test. On for leg 3 only.</Text>
          </View>
          <Switch
            value={wiuStopOff}
            onValueChange={onToggleWiuStop}
            trackColor={{ true: theme.primaryColor, false: '#3A3A3E' }}
            thumbColor="#FFFFFF"
            accessibilityLabel="Test build: stop detection off"
          />
        </View>
      )}

      {/* W232: pull the TS on-device diagnostic log (coords + per-fix accuracy) for the
          accuracy harness. Manual emailLog — never a server upload. Closed-test only. */}
      <TouchableOpacity
        style={[styles.diagButton, { borderColor: theme.primaryColor }]}
        onPress={onSendLog}
        accessibilityRole="button"
        accessibilityLabel="Send diagnostic log"
      >
        <Text style={[styles.diagButtonText, { color: theme.primaryColor }]}>
          Send diagnostic log
        </Text>
      </TouchableOpacity>

      {/* Manual OTA force-pull — the reliable path when the automatic (cold-start-gated) check is
          flaky. Fetches + reloads into the latest JS in one tap. Closed-test aid. */}
      <TouchableOpacity
        style={[styles.diagButton, { borderColor: theme.primaryColor }]}
        onPress={onCheckUpdate}
        disabled={checkingUpdate}
        accessibilityRole="button"
        accessibilityLabel="Check for update"
      >
        <Text style={[styles.diagButtonText, { color: theme.primaryColor }]}>
          {checkingUpdate ? 'Checking…' : 'Check for update'}
        </Text>
      </TouchableOpacity>

      <View style={styles.linkRow}>
        <Text
          style={styles.privacyLink}
          onPress={() => void Linking.openURL(PRIVACY_POLICY_URL)}
          accessibilityRole="link"
        >
          Privacy Policy
        </Text>
        <Text
          style={[styles.privacyLink, styles.deleteLink]}
          onPress={() => setDeleteOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Delete account"
        >
          Delete account
        </Text>
      </View>
      <DeleteAccountModal
        visible={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        accent={theme.primaryColor}
      />

      {/* Which JS bundle is running — OTA vs baked, at a glance (no sink query needed).
          selectable so the commit can be copied. Closed-test aid; strip for production. */}
      <Text style={styles.version} selectable accessibilityLabel="App version">
        {versionLabel()}
      </Text>

      {access === 'pending' ? (
        <View style={styles.statusCard} accessibilityLiveRegion="polite">
          <Text style={styles.statusTitle}>Membership pending</Text>
          <Text style={styles.statusBody}>
            Your club organiser approves new members. Once you're approved, your club's live
            rides will appear here.
          </Text>
          <TouchableOpacity
            style={[styles.statusButton, { borderColor: theme.primaryColor }]}
            onPress={onCheckApproval}
            disabled={checking}
            accessibilityRole="button"
            accessibilityLabel="Check approval status"
          >
            <Text style={[styles.statusButtonText, { color: theme.primaryColor }]}>
              {checking ? 'Checking…' : 'Check again'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : access === 'none' ? (
        <View style={styles.statusCard}>
          <Text style={styles.statusTitle}>No club yet</Text>
          <Text style={styles.statusBody}>
            This account isn't an active member of a club. Ask your club organiser for an
            invite to Vechelon.
          </Text>
        </View>
      ) : (
        <>
        <Text style={styles.sectionTitle}>Live rides</Text>
        <FlatList
          data={rides}
          keyExtractor={(r) => r.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.primaryColor}
            />
          }
          ListEmptyComponent={
            loaded ? (
              <View>
                <Text style={styles.empty}>
                  No live rides right now. Pull to refresh when your ride starts.
                </Text>
                {/* Feature 3: Ad Hoc creation is available when no ride is Active. */}
                {canCreate ? <AdHocCreator /> : null}
              </View>
            ) : null
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.rideCard}
              onPress={() => navigation.navigate('RideMap', { rideId: item.id })}
            >
              <View style={styles.liveDot} />
              <View style={styles.rideMeta}>
                <Text style={styles.rideName}>{item.name}</Text>
                <Text style={styles.rideSub}>LIVE — open fleet map</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>
          )}
        />
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  statusCard: {
    borderWidth: 1,
    borderColor: '#2A2A2E',
    borderRadius: 12,
    padding: 18,
    marginTop: 8,
  },
  statusTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginBottom: 8 },
  statusBody: { color: '#B5B5B8', fontSize: 14, lineHeight: 20 },
  statusButton: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 16,
  },
  statusButtonText: { fontSize: 14, fontWeight: '700' },
  container: { flex: 1, backgroundColor: '#0E0E10', paddingHorizontal: 20, paddingTop: 64 },
  club: {
    fontSize: 22,
    fontWeight: '800',
    fontStyle: 'italic',
    letterSpacing: 1,
    marginBottom: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 28,
  },
  label: { color: '#9A9A9A', fontSize: 11, letterSpacing: 3, textTransform: 'uppercase' },
  email: { color: '#FFFFFF', fontSize: 16, fontWeight: '700', marginTop: 4 },
  linkRow: { flexDirection: 'row', alignItems: 'center' },
  deleteLink: { color: '#C0675E', marginLeft: 18 },
  privacyLink: {
    color: '#7A7A7A',
    fontSize: 11,
    textDecorationLine: 'underline',
    alignSelf: 'flex-start',
    marginTop: 4,
    marginBottom: 8,
  },
  version: {
    color: '#9A9A9E',
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.4,
    fontVariant: ['tabular-nums'],
    marginBottom: 20,
  },
  signOut: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  signOutText: {
    fontWeight: '700',
    fontSize: 11,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  sectionTitle: {
    color: '#9A9A9A',
    fontSize: 11,
    letterSpacing: 3,
    textTransform: 'uppercase',
    marginBottom: 12,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#16161A',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 18,
    marginBottom: 12,
  },
  settingText: { flex: 1, marginRight: 12 },
  settingLabel: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  settingSub: { color: '#7A7A7A', fontSize: 11, marginTop: 3 },
  diagButton: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 24,
  },
  diagButtonText: {
    fontWeight: '700',
    fontSize: 12,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  empty: { color: '#7A7A7A', fontSize: 13, lineHeight: 19, marginTop: 12 },
  rideCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#16161A',
    borderRadius: 14,
    padding: 18,
    marginBottom: 12,
    minHeight: 64,
  },
  liveDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#2ECC71' },
  rideMeta: { flex: 1, marginLeft: 14 },
  rideName: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  rideSub: { color: '#7A7A7A', fontSize: 11, letterSpacing: 1.5, marginTop: 3 },
  chevron: { color: '#5A5A5E', fontSize: 26, fontWeight: '300' },
});

export default HomeScreen;
