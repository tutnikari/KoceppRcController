import Slider from "@react-native-community/slider";
import { useFocusEffect } from "expo-router";
import * as ScreenOrientation from "expo-screen-orientation";
import React, { useCallback, useEffect, useRef, useState, useMemo } from "react";
import {
  BackHandler,
  Modal,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import MapView, { Marker } from "react-native-maps";
import { mqttHelper, TOPIC_CONTROL, TOPIC_GPS } from "../lib/mqtt";

// ──────────────────────────────────────────────
//  COMMANDS
// ──────────────────────────────────────────────
const CMD_FORWARD = "F";
const CMD_BACKWARD = "B";
const CMD_LEFT = "L";
const CMD_RIGHT = "R";
const CMD_STOP = "S";
const CMD_FRONT_ON = "W";
const CMD_FRONT_OFF = "w";
const CMD_BACK_ON = "U";
const CMD_BACK_OFF = "u";
const CMD_HORN_ON = "V";
const CMD_HORN_OFF = "v";
const CMD_EXTRA_ON = "X";
const CMD_EXTRA_OFF = "x";
const CMD_SPEED_100 = "9";

const colorAccentBlue = "#3B82F6";

// ──────────────────────────────────────────────
//  MULTITOUCH BUTTONS (native gesture system)
//  Each button owns an independent gesture handler, so multiple
//  fingers on different buttons are tracked at the same time.
// ──────────────────────────────────────────────

// Momentary "press & hold" button → fires onPressIn on touch-down,
// onPressOut on release/cancel. Works with multitouch.
function HoldButton({ containerStyle, style, onPressIn, onPressOut, children }: any) {
  // Keep latest handlers in a ref so the gesture identity stays STABLE.
  // (If the gesture object changed on every render — e.g. on each GPS
  //  update — an in-progress touch would get dropped.)
  const handlers = useRef({ onPressIn, onPressOut });
  handlers.current.onPressIn = onPressIn;
  handlers.current.onPressOut = onPressOut;

  const gesture = useMemo(
    () =>
      Gesture.LongPress()
        .minDuration(0)
        .maxDistance(100000)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onBegin(() => handlers.current.onPressIn && handlers.current.onPressIn())
        .onFinalize(() => handlers.current.onPressOut && handlers.current.onPressOut()),
    [],
  );

  return (
    <GestureDetector gesture={gesture}>
      {containerStyle ? (
        <View style={containerStyle}>
          <View style={style}>{children}</View>
        </View>
      ) : (
        <View style={style}>{children}</View>
      )}
    </GestureDetector>
  );
}

// Tap button (toggles). Also lives in the native gesture system so it
// never steals the touch responder from a held drive button.
function TapButton({ style, activeStyle, onPress, children }: any) {
  const [pressed, setPressed] = useState(false);
  const handler = useRef(onPress);
  handler.current = onPress;

  const gesture = useMemo(
    () =>
      Gesture.Tap()
        .maxDuration(100000)
        .maxDistance(100000)
        .runOnJS(true)
        .onBegin(() => setPressed(true))
        .onFinalize(() => setPressed(false))
        .onEnd(() => handler.current && handler.current()),
    [],
  );

  return (
    <GestureDetector gesture={gesture}>
      <View style={[style, pressed && activeStyle]}>{children}</View>
    </GestureDetector>
  );
}

const mapStyleDark = [
  { elementType: "geometry", stylers: [{ color: "#242f3e" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#746855" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#242f3e" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#d59563" }] },
  { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#d59563" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#263c3f" }] },
  { featureType: "poi.park", elementType: "labels.text.fill", stylers: [{ color: "#6b9a76" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#38414e" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#212a37" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#9ca5b3" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#746855" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#1f2835" }] },
  { featureType: "road.highway", elementType: "labels.text.fill", stylers: [{ color: "#f3d19c" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#2f3948" }] },
  { featureType: "transit.station", elementType: "labels.text.fill", stylers: [{ color: "#d59563" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#17263c" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#515c6d" }] },
  { featureType: "water", elementType: "labels.text.stroke", stylers: [{ color: "#17263c" }] },
];

// ──────────────────────────────────────────────
//  SCREEN
// ──────────────────────────────────────────────
export default function ControllerScreen() {
  const isDark = useColorScheme() !== "light";

  const theme = useMemo(() => ({
    bg: isDark ? "#121212" : "#F5F5F5",
    card: isDark ? "#1E1E1E" : "#FFFFFF",
    border: isDark ? "#333333" : "#DDDDDD",
    text: isDark ? "#FFFFFF" : "#111111",
    textMuted: isDark ? "#888888" : "#666666",
    btnActive: isDark ? "#5A5A5A" : "#D0D0D0",
    btnInactiveBg: isDark ? "#1E1E1E" : "#FFFFFF",
    centerBtnActiveBg: isDark ? "#333333" : "#E0E0E0",
    mapShadow: isDark ? "rgba(0,0,0,0.5)" : "rgba(0,0,0,0.1)",
  }), [isDark]);

  const [isConnected, setIsConnected] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [gpsData, setGpsData] = useState({ lat: -8.123456, lng: 115.123456 });

  // UI Control states
  const [speedVal, setSpeedVal] = useState(5);

  // Independent Vehicle States
  const [arahGerak, setArahGerak] = useState("S");
  const [arahBelok, setArahBelok] = useState("S");
  const [speedState, setSpeedState] = useState("5");
  const [klakson, setKlakson] = useState("v");
  const [lfMode, setLfMode] = useState("x");
  const [lampuBelakang, setLampuBelakang] = useState("u");
  const [lampuPolisi, setLampuPolisi] = useState("w");
  const [emergency, setEmergency] = useState("S");

  // Ref to hold the latest state for the heartbeat interval to avoid stale closures
  const vehicleStateRef = useRef({
    arah_gerak: arahGerak,
    arah_belok: arahBelok,
    speed: speedState,
    klakson: klakson,
    lf_mode: lfMode,
    lampu_belakang: lampuBelakang,
    lampu_polisi: lampuPolisi,
    emergency: emergency,
  });

  // Sync ref with states
  useEffect(() => {
    vehicleStateRef.current = {
      arah_gerak: arahGerak,
      arah_belok: arahBelok,
      speed: speedState,
      klakson: klakson,
      lf_mode: lfMode,
      lampu_belakang: lampuBelakang,
      lampu_polisi: lampuPolisi,
      emergency: emergency,
    };
  }, [arahGerak, arahBelok, speedState, klakson, lfMode, lampuBelakang, lampuPolisi, emergency]);

  // Publish helper
  const publishState = useCallback(() => {
    if (mqttHelper.isConnected) {
      mqttHelper.publish(TOPIC_CONTROL, JSON.stringify(vehicleStateRef.current));
    }
  }, []);

  // ──────────────────────────────────────────────
  //  MQTT PUBLISH EFFECT (Instant & Heartbeat)
  // ──────────────────────────────────────────────
  const firstRender = useRef(true);

  useEffect(() => {
    // Instant publish on any state change (except very first render to prevent startup movement)
    if (!firstRender.current) {
      publishState();
    } else {
      firstRender.current = false;
    }

    // Heartbeat every 200ms ONLY if a button is currently being held
    const interval = setInterval(() => {
      const st = vehicleStateRef.current;
      if (st.arah_gerak !== "S" || st.arah_belok !== "S" || st.klakson !== "v") {
        publishState();
      }
    }, 200);

    return () => clearInterval(interval);
  }, [
    arahGerak,
    arahBelok,
    speedState,
    klakson,
    lfMode,
    lampuBelakang,
    lampuPolisi,
    emergency,
    isConnected,
    publishState
  ]);

  // ── Back button handler ──
  useEffect(() => {
    const backHandler = BackHandler.addEventListener("hardwareBackPress", () => {
      if (mapExpanded) { setMapExpanded(false); return true; }
      return false;
    });
    return () => backHandler.remove();
  }, [mapExpanded]);

  useFocusEffect(
    useCallback(() => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
      return () => { ScreenOrientation.unlockAsync(); };
    }, []),
  );

  useEffect(() => {
    mqttHelper.onConnectionSuccessful = () => {
      setIsConnected(true);
      mqttHelper.subscribe(TOPIC_GPS);
    };
    mqttHelper.onConnectionFailed = () => setIsConnected(false);
    mqttHelper.onConnectionLost  = () => setIsConnected(false);
    mqttHelper.onDisconnected    = () => setIsConnected(false);

    mqttHelper.onMessageReceived = (topic, message) => {
      if (topic === TOPIC_GPS) {
        try {
          const data = JSON.parse(message);
          if (typeof data.lat === "number" && typeof data.lng === "number") {
            setGpsData({ lat: data.lat, lng: data.lng });
          }
        } catch (e) {
          console.log("Invalid GPS payload", message);
        }
      }
    };

    return () => mqttHelper.disconnect();
  }, []);

  const toggleConnect = () => {
    if (isConnected) {
      setIsConnected(false); // optimistic update
      mqttHelper.disconnect();
    } else {
      mqttHelper.connect();
    }
  };

  // ──────────────────────────────────────────────
  //  RENDER
  // ──────────────────────────────────────────────
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]}>
      <StatusBar hidden />

      {/* ── FULLSCREEN MAP MODAL ── */}
      <Modal visible={mapExpanded} transparent animationType="fade" onRequestClose={() => setMapExpanded(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalMapWrapper}>
            <View style={styles.modalMapInner}>
              <MapView
                style={StyleSheet.absoluteFillObject}
                customMapStyle={isDark ? mapStyleDark : []}
                region={{ latitude: gpsData.lat, longitude: gpsData.lng, latitudeDelta: 0.005, longitudeDelta: 0.005 }}
              >
                <Marker coordinate={{ latitude: gpsData.lat, longitude: gpsData.lng }} />
              </MapView>
              <Pressable style={styles.modalCloseBtn} onPress={() => setMapExpanded(false)}>
                <Text style={styles.modalCloseBtnText}>✕</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── HEADER ── */}
      <View style={styles.header}>
        <TapButton
          style={[styles.topBtn, { borderColor: lampuPolisi === CMD_FRONT_ON ? "#8B5CF6" : theme.border, backgroundColor: lampuPolisi === CMD_FRONT_ON ? "#8B5CF6" : "transparent" }]}
          activeStyle={{ backgroundColor: theme.centerBtnActiveBg }}
          onPress={() => setLampuPolisi(prev => prev === CMD_FRONT_ON ? CMD_FRONT_OFF : CMD_FRONT_ON)}
        >
          <Text style={[styles.topBtnText, { color: isDark || lampuPolisi === CMD_FRONT_ON ? "#FFFFFF" : theme.text }]}>DEPAN</Text>
        </TapButton>

        <TapButton
          style={[styles.topBtn, { borderColor: lampuBelakang === CMD_BACK_ON ? "#06B6D4" : theme.border, backgroundColor: lampuBelakang === CMD_BACK_ON ? "#06B6D4" : "transparent" }]}
          activeStyle={{ backgroundColor: theme.centerBtnActiveBg }}
          onPress={() => setLampuBelakang(prev => prev === CMD_BACK_ON ? CMD_BACK_OFF : CMD_BACK_ON)}
        >
          <Text style={[styles.topBtnText, { color: isDark || lampuBelakang === CMD_BACK_ON ? "#FFFFFF" : theme.text }]}>BELAKANG</Text>
        </TapButton>

        <View style={[styles.topBtn, { borderColor: theme.border }]}>
          <Text style={[styles.topBtnText, { color: theme.text }]}>
            <Text style={{ color: isConnected ? "#34D399" : theme.textMuted }}>●</Text>{" "}KOCEPPP
          </Text>
        </View>

        <TapButton
          style={[styles.topBtn, { borderColor: isConnected ? "#EF4444" : "#10B981", backgroundColor: isConnected ? "#EF4444" : "#10B981" }]}
          activeStyle={{ opacity: 0.7 }}
          onPress={toggleConnect}
        >
          <Text style={[styles.topBtnText, { color: "#FFFFFF" }]}>{isConnected ? "DISCONNECT" : "CONNECT"}</Text>
        </TapButton>
      </View>

      {/* ── MAIN ── */}
      <View style={styles.main}>

        {/* ── LEFT PANEL: GERAK (MAJU/MUNDUR) ── */}
        <View style={styles.sideCol} pointerEvents="box-none">
          <View style={styles.verticalDpad} pointerEvents="box-none">
            <HoldButton
              onPressIn={() => setArahGerak(CMD_FORWARD)}
              onPressOut={() => setArahGerak(prev => prev === CMD_FORWARD ? CMD_STOP : prev)}
              containerStyle={[styles.dpadBtnVertical, styles.dpadTopVertical]}
              style={[styles.rnghBtn, { borderColor: theme.border, backgroundColor: arahGerak === CMD_FORWARD ? theme.btnActive : theme.btnInactiveBg }]}
            >
              <Text style={[styles.dpadIcon, { color: theme.textMuted }]}>▲</Text>
              <Text style={[styles.dpadText, { color: theme.textMuted }]}>MAJU</Text>
            </HoldButton>

            <HoldButton
              onPressIn={() => setArahGerak(CMD_BACKWARD)}
              onPressOut={() => setArahGerak(prev => prev === CMD_BACKWARD ? CMD_STOP : prev)}
              containerStyle={[styles.dpadBtnVertical, styles.dpadBottomVertical]}
              style={[styles.rnghBtn, { borderColor: theme.border, backgroundColor: arahGerak === CMD_BACKWARD ? theme.btnActive : theme.btnInactiveBg }]}
            >
              <Text style={[styles.dpadText, { color: theme.textMuted }]}>MUNDUR</Text>
              <Text style={[styles.dpadIcon, { color: theme.textMuted, marginTop: 4 }]}>▼</Text>
            </HoldButton>
          </View>
          <Text style={[styles.subText, { color: theme.textMuted, marginTop: 10 }]}>GERAK</Text>
        </View>

        {/* ── CENTER ── */}
        <View style={styles.centerCol} pointerEvents="box-none">
          <Pressable
            onPress={() => setMapExpanded(true)}
            style={[styles.mapContainer, { backgroundColor: theme.card, shadowColor: theme.mapShadow }]}
          >
            <View pointerEvents="none" style={StyleSheet.absoluteFillObject}>
              <MapView
                style={StyleSheet.absoluteFillObject}
                customMapStyle={isDark ? mapStyleDark : []}
                scrollEnabled={false} zoomEnabled={false} rotateEnabled={false} pitchEnabled={false}
                region={{ latitude: gpsData.lat, longitude: gpsData.lng, latitudeDelta: 0.005, longitudeDelta: 0.005 }}
              >
                <Marker coordinate={{ latitude: gpsData.lat, longitude: gpsData.lng }} />
              </MapView>
            </View>
            <View style={styles.mapTapHint}>
              <Text style={styles.mapTapHintText}>⤢</Text>
            </View>
          </Pressable>

          <View style={styles.speedRow}>
            <Text style={[styles.speedVal, { color: theme.text }]}>{speedVal * 10}%</Text>
            <Slider
              style={styles.slider}
              minimumValue={0} maximumValue={10} step={1} value={speedVal}
              onValueChange={(val) => {
                setSpeedVal(val);
                let speedStr = "0";
                if (val === 0) speedStr = "0";
                else if (val >= 1 && val <= 9) speedStr = String(val);
                else if (val === 10) speedStr = CMD_SPEED_100;
                setSpeedState(speedStr);
              }}
              minimumTrackTintColor={colorAccentBlue}
              maximumTrackTintColor={theme.border}
              thumbTintColor={colorAccentBlue}
            />
          </View>

          <View style={styles.centerBtnRow}>
            {/* KLAKSON = momentary (hold) → HoldButton for multitouch */}
            <HoldButton
              onPressIn={() => setKlakson(CMD_HORN_ON)}
              onPressOut={() => setKlakson(CMD_HORN_OFF)}
              style={[styles.centerBtn, { borderColor: theme.border }, klakson === CMD_HORN_ON && { backgroundColor: theme.centerBtnActiveBg }]}
            >
              <Text style={[styles.centerBtnText, { color: theme.text }]}>🔔 KLAKSON</Text>
            </HoldButton>

            <View style={{ width: 15 }} />

            {/* LINEFOLLOWER = toggle → TapButton */}
            <TapButton
              style={[styles.centerBtn, { borderColor: theme.border }, lfMode === CMD_EXTRA_ON && { backgroundColor: theme.centerBtnActiveBg }]}
              activeStyle={{ backgroundColor: theme.centerBtnActiveBg }}
              onPress={() => setLfMode(prev => prev === CMD_EXTRA_ON ? CMD_EXTRA_OFF : CMD_EXTRA_ON)}
            >
              <Text style={[styles.centerBtnText, { color: theme.text }]}>↔ LINEFOLLOWER</Text>
            </TapButton>
          </View>
        </View>

        {/* ── RIGHT PANEL: BELOK (KIRI/KANAN) ── */}
        <View style={styles.sideCol} pointerEvents="box-none">
          <View style={styles.horizontalDpad} pointerEvents="box-none">
            <HoldButton
              onPressIn={() => setArahBelok(CMD_LEFT)}
              onPressOut={() => setArahBelok(prev => prev === CMD_LEFT ? CMD_STOP : prev)}
              containerStyle={[styles.dpadBtnHorizontal, styles.dpadLeftHorizontal]}
              style={[styles.rnghBtn, { borderColor: theme.border, backgroundColor: arahBelok === CMD_LEFT ? theme.btnActive : theme.btnInactiveBg }]}
            >
              <Text style={[styles.dpadIcon, { color: theme.textMuted }]}>◄</Text>
              <Text style={[styles.dpadText, { color: theme.textMuted }]}>KIRI</Text>
            </HoldButton>

            <HoldButton
              onPressIn={() => setArahBelok(CMD_RIGHT)}
              onPressOut={() => setArahBelok(prev => prev === CMD_RIGHT ? CMD_STOP : prev)}
              containerStyle={[styles.dpadBtnHorizontal, styles.dpadRightHorizontal]}
              style={[styles.rnghBtn, { borderColor: theme.border, backgroundColor: arahBelok === CMD_RIGHT ? theme.btnActive : theme.btnInactiveBg }]}
            >
              <Text style={[styles.dpadIcon, { color: theme.textMuted }]}>►</Text>
              <Text style={[styles.dpadText, { color: theme.textMuted }]}>KANAN</Text>
            </HoldButton>
          </View>
          <Text style={[styles.subText, { color: theme.textMuted, marginTop: 10 }]}>ARAH</Text>
        </View>
      </View>

      {/* ── FOOTER ── */}
      <View style={styles.footer}>
        <Text style={[styles.footerText, { color: theme.textMuted }]}>
          <Text style={{ color: isConnected ? colorAccentBlue : theme.textMuted }}>●</Text>{" "}
          {isConnected ? "Online" : "Offline"}
        </Text>
        <Text style={[styles.footerText, { color: theme.textMuted }]}>teknik otomasi</Text>
      </View>
    </SafeAreaView>
    </GestureHandlerRootView>
  );
}

// ──────────────────────────────────────────────
//  STYLES
// ──────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 15,
    zIndex: 10,
  },
  topBtn: {
    flex: 1, borderWidth: 1, borderRadius: 8, paddingVertical: 12,
    marginHorizontal: 5, alignItems: "center", justifyContent: "center",
  },
  topBtnText: { fontSize: 12, fontWeight: "bold", letterSpacing: 1 },

  main: { flex: 1, flexDirection: "row", paddingHorizontal: 20, paddingBottom: 10 },

  sideCol: { flex: 1, alignItems: "center", justifyContent: "center" },
  centerCol: { flex: 1.2, alignItems: "center", justifyContent: "center", paddingTop: 10, zIndex: 5 },

  mapContainer: {
    width: "95%", height: 160, borderRadius: 16, overflow: "hidden",
    elevation: 5, shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 5, marginBottom: 20,
  },
  map: { ...StyleSheet.absoluteFillObject },
  mapTapHint: {
    position: "absolute", top: 6, right: 6,
    backgroundColor: "rgba(0,0,0,0.45)", borderRadius: 6,
    width: 26, height: 26, alignItems: "center", justifyContent: "center",
  },
  mapTapHintText: { color: "#FFFFFF", fontSize: 16, fontWeight: "bold" },

  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", alignItems: "center" },
  modalMapWrapper: { width: "90%", height: "85%", borderRadius: 20, overflow: "hidden", elevation: 10 },
  modalMapInner: { flex: 1, borderRadius: 20, overflow: "hidden" },
  modalCloseBtn: {
    position: "absolute", top: 12, right: 12,
    backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 20,
    width: 36, height: 36, alignItems: "center", justifyContent: "center", elevation: 5,
  },
  modalCloseBtnText: { color: "#FFFFFF", fontSize: 18, fontWeight: "bold" },

  speedRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", width: "100%", marginBottom: 20 },
  speedVal: { fontSize: 24, fontWeight: "bold", marginRight: 10, width: 45, textAlign: "right" },
  slider: { flex: 1, height: 40, maxWidth: 200 },

  verticalDpad: { width: 80, height: 160, position: 'relative' },
  dpadBtnVertical: { position: 'absolute', width: 80, height: 75 },
  dpadTopVertical: { top: 0, left: 0 },
  dpadBottomVertical: { bottom: 0, left: 0 },

  horizontalDpad: { width: 160, height: 80, position: 'relative' },
  dpadBtnHorizontal: { position: 'absolute', width: 75, height: 80 },
  dpadLeftHorizontal: { left: 0, top: 0 },
  dpadRightHorizontal: { right: 0, top: 0 },

  rnghBtn: { flex: 1, borderWidth: 1, borderRadius: 10, alignItems: "center", justifyContent: "center", width: "100%", height: "100%" },

  dpadIcon: { fontSize: 14, marginBottom: 2 },
  dpadText: { fontSize: 9, fontWeight: "bold", letterSpacing: 0.5 },
  subText: { fontSize: 10, letterSpacing: 1, fontWeight: "600" },

  centerBtnRow: { flexDirection: "row", justifyContent: "center" },
  centerBtn: { borderWidth: 1, borderRadius: 8, paddingVertical: 12, paddingHorizontal: 15, alignItems: "center", justifyContent: "center" },
  centerBtnText: { fontSize: 11, fontWeight: "bold", letterSpacing: 1 },

  footer: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 10 },
  footerText: { fontSize: 11 },
});
