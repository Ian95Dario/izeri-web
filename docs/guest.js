// Direct browser-to-Go-SFU WebRTC guest client for GitHub Pages (zero backend required).
const NOSTR_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.primal.net",
];

const DEFAULT_STUN_SERVERS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun.cloudflare.com:3478",
];

function parseTurnUrls(raw) {
  return String(raw || "")
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildGuestIceConfig(extraTurnList = []) {
  const iceServers = [{ urls: DEFAULT_STUN_SERVERS }];
  const allCreds = [];
  if (appSettings?.turnUrl && String(appSettings.turnUrl).trim()) {
    allCreds.push({
      url: String(appSettings.turnUrl).trim(),
      username: String(appSettings.turnUser || "").trim(),
      password: String(appSettings.turnPass || ""),
    });
  }
  if (Array.isArray(extraTurnList)) {
    for (const item of extraTurnList) {
      if (item && item.url && String(item.url).trim()) {
        allCreds.push(item);
      }
    }
  }
  const seen = new Set();
  for (const cred of allCreds) {
    const urls = parseTurnUrls(cred.url);
    if (!urls.length) continue;
    const key = `${urls.join(",")}|${cred.username || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = { urls };
    if (cred.username) entry.username = cred.username;
    if (cred.password) entry.credential = cred.password;
    iceServers.push(entry);
  }
  return { iceServers };
}

function randomId(bytes = 6) {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

const selfId = "web-" + randomId(5);
let guestAuthMode = localStorage.getItem("pydoit_guest_auth_mode") === "guest" ? "guest" : "email";
let guestNameValue = localStorage.getItem("pydoit_guest_name") || "Invitado";
let guestEmailValue = (localStorage.getItem("pydoit_guest_email") || "").trim().toLowerCase();
let guestModKeyValue = localStorage.getItem("pydoit_guest_mod_key") || "";
let lastModClaimCode = "";
let modBannerDismissed = false;
let modClaimSentForConn = false;
let reservedModTokenValue = "";
let activeReservedInvite = null;
let reservedWaitCancelled = false;
let roomPassword = "";
let hostPeerId = "";
let pc = null;
let controlDC = null;
let pendingLocalIce = [];
let makingOffer = false;
let ignoreOffer = false;
let pendingRenegotiate = false;
let masterVolume = 1.0;

let localStream = null;
let audioSender = null;
let videoSender = null;
let screenStream = null;
let screenSender = null;
let screenAudioSender = null;
let currentLayoutMode = localStorage.getItem("pydoit_guest_layout") || "auto";
let pinnedCardEl = null;
let unreadStageChat = 0;
let localHandRaised = false;
const raisedHandPeers = new Map(); // peerId -> ts
let meetingStartedAt = 0;
const remoteRecordingPeers = new Set();
let guestWhitelist = [];
let guestHasModSecret = false;
const guestModerators = new Set();
const peerEmails = new Map();
let spotlightPeerId = "";
let spotlightByName = "";
let isRecordingActive = false, isRecordingPaused = false, recMediaRecorder = null, recChunks = [];
let recCanvas = null, recCtx = null, recRenderTimer = null, recAudioSyncTimer = null;
let recAudioCtx = null, recAudioDest = null, recKeepAliveOsc = null, recActiveStream = null;
let recAccumulatedMs = 0, recSegmentStartedAt = 0, recMimeType = "";
const recConnectedTracks = new Map();

const VIRTUAL_BG_CUSTOM_LS_KEY = "izeri_guest_custom_virtual_bgs";
const vbgImageCache = new Map();
function makeSvgBgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
const BUILTIN_VIRTUAL_BGS = [
  { id: "none", label: "Ninguno", kind: "none" },
  { id: "soft-blur", label: "Desenfoque medio", kind: "blur-soft" },
  { id: "strong-blur", label: "Desenfoque", kind: "blur-strong" },
  { id: "studio", label: "Estudio oscuro", kind: "studio" },
  {
    id: "bg-izeri",
    label: "Olas Izeri",
    kind: "image",
    src: makeSvgBgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0a1628"/><stop offset="55%" stop-color="#0f3443"/><stop offset="100%" stop-color="#136f72"/></linearGradient><linearGradient id="g2" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#22d3ee" stop-opacity="0.28"/><stop offset="100%" stop-color="#0ea5e9" stop-opacity="0.06"/></linearGradient></defs><rect width="640" height="360" fill="url(#g1)"/><path d="M0 245 Q170 175 340 235 T640 205 L640 360 L0 360 Z" fill="url(#g2)"/><path d="M0 290 Q200 235 420 285 T640 265 L640 360 L0 360 Z" fill="#06b6d4" fill-opacity="0.16"/><rect x="48" y="46" width="110" height="74" rx="14" fill="none" stroke="#38bdf8" stroke-opacity="0.22" stroke-width="4"/><rect x="485" y="54" width="102" height="68" rx="14" fill="none" stroke="#22d3ee" stroke-opacity="0.22" stroke-width="4"/></svg>`),
  },
  {
    id: "bg-office",
    label: "Oficina moderna",
    kind: "image",
    src: makeSvgBgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="wall" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f1f5f9"/><stop offset="65%" stop-color="#e2e8f0"/><stop offset="100%" stop-color="#cbd5e1"/></linearGradient><linearGradient id="win" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#bae6fd"/><stop offset="100%" stop-color="#e0f2fe"/></linearGradient></defs><rect width="640" height="360" fill="url(#wall)"/><rect x="38" y="34" width="146" height="210" rx="6" fill="url(#win)" stroke="#94a3b8" stroke-width="5"/><line x1="111" y1="34" x2="111" y2="244" stroke="#94a3b8" stroke-width="3"/><rect x="445" y="68" width="128" height="92" rx="4" fill="#fff" stroke="#94a3b8" stroke-width="4"/><rect x="462" y="84" width="94" height="60" fill="#0f766e" fill-opacity="0.2"/><rect x="0" y="295" width="640" height="65" fill="#92400e" fill-opacity="0.28"/><rect x="465" y="232" width="44" height="64" rx="8" fill="#475569"/><circle cx="487" cy="206" r="28" fill="#15803d"/><circle cx="468" cy="218" r="18" fill="#16a34a"/><circle cx="508" cy="218" r="18" fill="#166534"/></svg>`),
  },
  {
    id: "bg-mountains",
    label: "Montañas",
    kind: "image",
    src: makeSvgBgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="55%" stop-color="#1e3a5f"/><stop offset="100%" stop-color="#38bdf8" stop-opacity="0.55"/></linearGradient></defs><rect width="640" height="360" fill="url(#sky)"/><circle cx="500" cy="88" r="32" fill="#fde68a" fill-opacity="0.8"/><polygon points="0,360 155,145 310,360" fill="#334155"/><polygon points="210,360 390,115 570,360" fill="#1e293b"/><polygon points="390,115 348,170 385,165 405,180 432,170" fill="#e2e8f0" fill-opacity="0.85"/><polygon points="390,360 545,170 640,285 640,360" fill="#0f172a"/></svg>`),
  },
  {
    id: "bg-forest",
    label: "Bosque",
    kind: "image",
    src: makeSvgBgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#cbd5e1"/><stop offset="60%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs><rect width="640" height="360" fill="url(#mist)"/><path d="M0 360 L60 175 L120 360 Z M100 360 L180 140 L260 360 Z M230 360 L320 165 L410 360 Z M380 360 L470 135 L560 360 Z M500 360 L585 180 L640 320 L640 360 Z" fill="#064e3b" fill-opacity="0.65"/><path d="M30 360 L110 210 L190 360 Z M185 360 L265 190 L345 360 Z M330 360 L415 205 L500 360 Z M475 360 L555 195 L635 360 Z" fill="#022c22" fill-opacity="0.85"/></svg>`),
  },
  {
    id: "bg-beach",
    label: "Playa",
    kind: "image",
    src: makeSvgBgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="bsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0284c7"/><stop offset="100%" stop-color="#bae6fd"/></linearGradient><linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0369a1"/><stop offset="100%" stop-color="#0d9488"/></linearGradient></defs><rect width="640" height="205" fill="url(#bsky)"/><circle cx="490" cy="76" r="28" fill="#fef08a"/><rect y="205" width="640" height="90" fill="url(#sea)"/><path d="M0 295 Q180 278 360 298 T640 288 L640 360 L0 360 Z" fill="#fde68a"/><path d="M0 294 Q180 276 360 296 T640 286" fill="none" stroke="#fff" stroke-opacity="0.7" stroke-width="4"/></svg>`),
  },
  {
    id: "bg-abstract",
    label: "Aurora",
    kind: "image",
    src: makeSvgBgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="50%" stop-color="#312e81"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="640" height="360" fill="url(#ag)"/><ellipse cx="160" cy="120" rx="220" ry="110" fill="#a855f7" fill-opacity="0.28"/><ellipse cx="480" cy="240" rx="240" ry="120" fill="#06b6d4" fill-opacity="0.28"/><ellipse cx="340" cy="170" rx="180" ry="85" fill="#ec4899" fill-opacity="0.16"/></svg>`),
  },
];

const DEFAULT_REACTION_PRESETS = ["👍", "👏", "❤️", "😂", "🎉", "🙏"];
const REACTION_THEMES = [
  { id: "popular", label: "🔥 Populares", emojis: ["👍", "👏", "❤️", "😂", "🎉", "🙏", "🔥", "🚀", "💯", "🤩", "😍", "🙌", "💪", "✨", "🤝", "✅"] },
  { id: "faces", label: "😊 Caras", emojis: ["😂", "🤩", "😍", "🥳", "😎", "😅", "🤔", "😮", "😢", "🤯", "🥺", "😴", "😇", "🤓", "🫠", "🫡"] },
  { id: "gestures", label: "👍 Gestos", emojis: ["👍", "👏", "🙏", "🙌", "💪", "🤝", "👀", "🫶", "👌", "✌️", "🤙", "👎", "🙋", "🤦", "🤷", "🫰"] },
  { id: "hearts", label: "❤️ Corazones", emojis: ["❤️", "🧡", "💛", "💚", "💙", "💜", "💖", "💘", "💝", "❤️‍🔥", "🤗", "🥰", "😘", "💐", "🌹", "✨"] },
  { id: "party", label: "🎉 Fiesta", emojis: ["🎉", "🎊", "🔥", "🚀", "💯", "🏆", "🥇", "🎯", "⭐", "🌟", "💥", "⚡", "🥂", "🍾", "🎵", "🎈"] },
  { id: "work", label: "💼 Trabajo", emojis: ["✅", "❌", "💡", "🧠", "📌", "📝", "💻", "☕", "⏰", "📅", "📊", "🔍", "🛠️", "🔒", "📣", "🏁"] },
];
const MAX_REACTION_PRESETS = 6;
const GUEST_PROFILE_REACTIONS_LS_KEY = "pydoit_guest_profile_reactions";
let activeGuestReactionPresets = [...DEFAULT_REACTION_PRESETS];
let loadedGuestReactionProfileKey = "";

const GUEST_PROFILE_ROOMS_LS_KEY = "pydoit_guest_profile_rooms";
const MAX_GUEST_SAVED_ROOMS = 20;

const meetingMinutes = [], liveCaptionsLog = [];
let speechRec = null, captionsEnabled = false, interimCaptionText = "", captionErrorText = "", isTranscriptPanelOpen = false;
let guestCountdownEndsAtMs = 0;
let guestCountdownBy = "";
let guestCountdownNotified = false;

const DEFAULT_SETTINGS = {
  camDeviceId: "", micDeviceId: "", speakerDeviceId: "",
  echoCancellation: true, noiseSuppression: true, autoGainControl: true, mirrorLocalCam: true, camBgEffect: "none",
  joinMicAuto: false, joinCamAuto: false,
  recQuality: "720p", recIncludeWatermark: false, recIncludeCursors: true,
  notifyToasts: true, notifySound: false, reactionSounds: true, captionLang: "es-MX",
  screenFitDefault: "contain", localPreviewCompact: true, enableShortcuts: true, pushToTalk: true,
  turnUrl: "", turnUser: "", turnPass: "",
};
function loadAppSettings() {
  try {
    const raw = localStorage.getItem("pydoit_guest_settings");
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch (_) { return { ...DEFAULT_SETTINGS }; }
}
let appSettings = loadAppSettings();

const remoteCards = new Map();
const remoteScreens = new Map();
const peerNames = new Map();
const peerStatsMap = new Map();
const guestAttendance = new Map();
const seenChatIds = new Set();
let guestRoomLocked = false;
const WB_WIDTH = 1280, WB_HEIGHT = 720;
let wbTool = "pen", wbColor = "#0f172a", wbBgMode = "white";
let wbPageIdx = 0, wbPageCount = 1, wbPagesOps = [[]], wbRedoStacks = [[]];
let wbLocked = false, wbDrawing = false, wbStartPt = null, wbLastPt = null, wbPreviewPt = null;
let wbCurrentOpId = "", wbLastCursorSentAt = 0, wbClearArmedTimer = null, wbPendingTextPt = null;
let wbToolsCollapsed = false, wbLastFeaturedState = null;
const wbCursors = new Map();
const wbImageCache = new Map();
const WB_CURSOR_PALETTE = ["#2563eb", "#dc2626", "#16a34a", "#ea580c", "#9333ea", "#0891b2"];

const els = {
  statusDot: document.getElementById("statusDot"),
  connBadge: document.getElementById("connBadge"),
  roomBadge: document.getElementById("roomBadge"),
  btnOpenJoin: document.getElementById("btnOpenJoin"),
  videoGrid: document.getElementById("videoGrid"),
  localVideo: document.getElementById("localVideo"),
  localAvatar: document.getElementById("localAvatar"),
  localAvatarCircle: document.getElementById("localAvatarCircle"),
  localCamStatus: document.getElementById("localCamStatus"),
  btnQuickCam: document.getElementById("btnQuickCam"),
  localMicBar: document.getElementById("localMicBar"),
  localLabel: document.getElementById("localLabel"),
  localMicIcon: document.getElementById("localMicIcon"),
  localScreenCard: document.getElementById("localScreenCard"),
  localScreenVideo: document.getElementById("localScreenVideo"),
  localScreenCanvas: document.getElementById("localScreenCanvas"),
  btnMic: document.getElementById("btnMic"),
  btnMicLabel: document.getElementById("btnMicLabel"),
  btnCam: document.getElementById("btnCam"),
  btnCamLabel: document.getElementById("btnCamLabel"),
  btnScreen: document.getElementById("btnScreen"),
  btnScreenLabel: document.getElementById("btnScreenLabel"),
  chkShareAudio: document.getElementById("chkShareAudio"),
  btnLayout: document.getElementById("btnLayout"),
  btnRaiseHand: document.getElementById("btnRaiseHand"),
  btnRaiseHandLabel: document.getElementById("btnRaiseHandLabel"),
  localCard: document.getElementById("localCard"),
  localHandBadge: document.getElementById("localHandBadge"),
  btnWhiteboard: document.getElementById("btnWhiteboard"),
  btnWhiteboardLabel: document.getElementById("btnWhiteboardLabel"),
  btnRecord: document.getElementById("btnRecord"),
  btnRecordLabel: document.getElementById("btnRecordLabel"),
  btnRecordPause: document.getElementById("btnRecordPause"),
  btnRecordPauseLabel: document.getElementById("btnRecordPauseLabel"),
  meetingTimerBadge: document.getElementById("meetingTimerBadge"),
  recBadge: document.getElementById("recBadge"),
  btnSettings: document.getElementById("btnSettings"),
  settingsModal: document.getElementById("settingsModal"),
  btnCloseSettingsModal: document.getElementById("btnCloseSettingsModal"),
  btnCfgRefreshDevices: document.getElementById("btnCfgRefreshDevices"),
  cfgCamSelect: document.getElementById("cfgCamSelect"),
  cfgMicSelect: document.getElementById("cfgMicSelect"),
  cfgSpeakerSelect: document.getElementById("cfgSpeakerSelect"),
  cfgSpeakerHint: document.getElementById("cfgSpeakerHint"),
  btnCfgTestSound: document.getElementById("btnCfgTestSound"),
  cfgMicMeterBar: document.getElementById("cfgMicMeterBar"),
  cfgEcho: document.getElementById("cfgEcho"),
  cfgNoise: document.getElementById("cfgNoise"),
  cfgAgc: document.getElementById("cfgAgc"),
  cfgMirror: document.getElementById("cfgMirror"),
  cfgJoinMicAuto: document.getElementById("cfgJoinMicAuto"),
  cfgJoinCamAuto: document.getElementById("cfgJoinCamAuto"),
  cfgRecQuality: document.getElementById("cfgRecQuality"),
  cfgRecWatermark: document.getElementById("cfgRecWatermark"),
  cfgRecCursors: document.getElementById("cfgRecCursors"),
  cfgNotifyToasts: document.getElementById("cfgNotifyToasts"),
  cfgNotifySound: document.getElementById("cfgNotifySound"),
  cfgReactionSounds: document.getElementById("cfgReactionSounds"),
  cfgScreenFit: document.getElementById("cfgScreenFit"),
  cfgLocalPreviewCompact: document.getElementById("cfgLocalPreviewCompact"),
  cfgEnableShortcuts: document.getElementById("cfgEnableShortcuts"),
  cfgPushToTalk: document.getElementById("cfgPushToTalk"),
  cfgTurnUrl: document.getElementById("cfgTurnUrl"),
  cfgTurnUser: document.getElementById("cfgTurnUser"),
  cfgTurnPass: document.getElementById("cfgTurnPass"),
  btnCfgReset: document.getElementById("btnCfgReset"),
  btnCfgDone: document.getElementById("btnCfgDone"),
  cfgCamBgEffect: document.getElementById("cfgCamBgEffect"),
  cfgCaptionLang: document.getElementById("cfgCaptionLang"),
  localSignalBars: document.getElementById("localSignalBars"),
  countdownBanner: document.getElementById("countdownBanner"),
  countdownBannerText: document.getElementById("countdownBannerText"),
  btnStopCountdown: document.getElementById("btnStopCountdown"),
  modQuickBar: document.getElementById("modQuickBar"),
  btnMuteAll: document.getElementById("btnMuteAll"),
  btnRoomLockToggle: document.getElementById("btnRoomLockToggle"),
  countdownMinutesInput: document.getElementById("countdownMinutesInput"),
  btnStartCountdown: document.getElementById("btnStartCountdown"),
  btnWbToolsToggle: document.getElementById("btnWbToolsToggle"),
  btnWbClose: document.getElementById("btnWbClose"),
  btnPiP: document.getElementById("btnPiP"),
  btnExportAttendance: document.getElementById("btnExportAttendance"),
  guestPrejoinBox: document.getElementById("guestPrejoinBox"),
  prejoinVideo: document.getElementById("prejoinVideo"),
  prejoinCamOffLabel: document.getElementById("prejoinCamOffLabel"),
  prejoinMicBar: document.getElementById("prejoinMicBar"),
  btnPrejoinMic: document.getElementById("btnPrejoinMic"),
  btnPrejoinCam: document.getElementById("btnPrejoinCam"),
  waitingGuestOverlay: document.getElementById("waitingGuestOverlay"),
  spotlightBanner: document.getElementById("spotlightBanner"),
  spotlightBannerText: document.getElementById("spotlightBannerText"),
  btnClearSpotlight: document.getElementById("btnClearSpotlight"),
  localModBar: document.getElementById("localModBar"),
  btnLocalSpotlight: document.getElementById("btnLocalSpotlight"),
  localModTag: document.getElementById("localModTag"),
  cfgSelfIdentityStatus: document.getElementById("cfgSelfIdentityStatus"),
  cfgGuestModeBox: document.getElementById("cfgGuestModeBox"),
  cfgPeerModAuthBox: document.getElementById("cfgPeerModAuthBox"),
  btnGuestSwitchToEmail: document.getElementById("btnGuestSwitchToEmail"),
  cfgReadonlyWhitelist: document.getElementById("cfgReadonlyWhitelist"),
  cfgMyModKey: document.getElementById("cfgMyModKey"),
  btnVerifyModKey: document.getElementById("btnVerifyModKey"),
  btnReactToggle: document.getElementById("btnReactToggle"),
  reactionTray: document.getElementById("reactionTray"),
  btnCaptions: document.getElementById("btnCaptions"),
  btnCaptionsLabel: document.getElementById("btnCaptionsLabel"),
  captionBar: document.getElementById("captionBar"),
  btnChatAttach: document.getElementById("btnChatAttach"),
  chatFileInput: document.getElementById("chatFileInput"),
  btnCreatePoll: document.getElementById("btnCreatePoll"),
  btnExportMinutes: document.getElementById("btnExportMinutes"),
  pollComposer: document.getElementById("pollComposer"),
  pollQuestionIn: document.getElementById("pollQuestionIn"),
  pollOptionsList: document.getElementById("pollOptionsList"),
  pollOptionsCount: document.getElementById("pollOptionsCount"),
  btnAddPollOption: document.getElementById("btnAddPollOption"),
  btnCancelPoll: document.getElementById("btnCancelPoll"),
  btnLaunchPoll: document.getElementById("btnLaunchPoll"),
  pollsContainer: document.getElementById("pollsContainer"),
  whiteboardCard: document.getElementById("whiteboardCard"),
  wbCanvasWrap: document.getElementById("wbCanvasWrap"),
  wbBgCanvas: document.getElementById("wbBgCanvas"),
  wbDrawCanvas: document.getElementById("wbDrawCanvas"),
  wbCursorCanvas: document.getElementById("wbCursorCanvas"),
  wbTextInput: document.getElementById("wbTextInput"),
  wbSize: document.getElementById("wbSize"),
  wbBg: document.getElementById("wbBg"),
  wbImageInput: document.getElementById("wbImageInput"),
  wbPageLabel: document.getElementById("wbPageLabel"),
  wbStatusNote: document.getElementById("wbStatusNote"),
  wbLockBadge: document.getElementById("wbLockBadge"),
  btnWbLock: document.getElementById("btnWbLock"),
  btnWbUndo: document.getElementById("btnWbUndo"),
  btnWbRedo: document.getElementById("btnWbRedo"),
  btnWbPrevPage: document.getElementById("btnWbPrevPage"),
  btnWbNextPage: document.getElementById("btnWbNextPage"),
  btnWbAddPage: document.getElementById("btnWbAddPage"),
  btnWbImage: document.getElementById("btnWbImage"),
  btnWbClear: document.getElementById("btnWbClear"),
  stageSection: document.getElementById("stageSection"),
  layoutModal: document.getElementById("layoutModal"),
  btnUnlockAudio: document.getElementById("btnUnlockAudio"),
  masterVolume: document.getElementById("masterVolume"),
  masterVolumeVal: document.getElementById("masterVolumeVal"),
  btnLeave: document.getElementById("btnLeave"),
  chatMessages: document.getElementById("chatMessages"),
  chatDetails: document.getElementById("chatDetails"),
  chatStageBadge: document.getElementById("chatStageBadge"),
  dockSummaryState: document.getElementById("dockSummaryState"),
  chatInput: document.getElementById("chatInput"),
  btnSendChat: document.getElementById("btnSendChat"),
  joinOverlay: document.getElementById("joinOverlay"),
  guestStepChoice: document.getElementById("guestStepChoice"),
  guestStepLeft: document.getElementById("guestStepLeft"),
  guestStepEmail: document.getElementById("guestStepEmail"),
  guestStepConnect: document.getElementById("guestStepConnect"),
  guestStepGuest: document.getElementById("guestStepGuest"),
  guestVerifiedBadge: document.getElementById("guestVerifiedBadge"),
  btnGuestModeEmail: document.getElementById("btnGuestModeEmail"),
  btnGuestModeGuest: document.getElementById("btnGuestModeGuest"),
  guestEmail: document.getElementById("guestEmail"),
  guestName: document.getElementById("guestName"),
  rememberGuestProfile: document.getElementById("rememberGuestProfile"),
  guestOnlyName: document.getElementById("guestOnlyName"),
  guestOnlyCode: document.getElementById("guestOnlyCode"),
  guestOnlyPass: document.getElementById("guestOnlyPass"),
  guestModKey: document.getElementById("guestModKey"),
  btnToggleGuestModKey: document.getElementById("btnToggleGuestModKey"),
  modRoleBadge: document.getElementById("modRoleBadge"),
  modClaimBanner: document.getElementById("modClaimBanner"),
  modClaimBannerText: document.getElementById("modClaimBannerText"),
  modClaimInlineForm: document.getElementById("modClaimInlineForm"),
  modClaimInlineKey: document.getElementById("modClaimInlineKey"),
  btnToggleInlineModKey: document.getElementById("btnToggleInlineModKey"),
  btnVerifyInlineModKey: document.getElementById("btnVerifyInlineModKey"),
  btnDismissModBanner: document.getElementById("btnDismissModBanner"),
  shortCodeIn: document.getElementById("shortCodeIn"),
  shortPassIn: document.getElementById("shortPassIn"),
  btnJoinShort: document.getElementById("btnJoinShort"),
  offerIn: document.getElementById("offerIn"),
  manualPassIn: document.getElementById("manualPassIn"),
  btnGenAnswer: document.getElementById("btnGenAnswer"),
  answerOut: document.getElementById("answerOut"),
  btnCopyAnswer: document.getElementById("btnCopyAnswer"),
  joinError: document.getElementById("joinError"),
  joinStatus: document.getElementById("joinStatus"),
  toastContainer: document.getElementById("toastContainer"),
};

function initials(name) {
  const clean = String(name || "").trim();
  if (!clean) return "?";
  const parts = clean.split(/[\s\-_]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

let sharedSfxAudioCtx = null;
function getSharedSfxAudioCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!sharedSfxAudioCtx || sharedSfxAudioCtx.state === "closed") {
    sharedSfxAudioCtx = new AC();
  }
  if (sharedSfxAudioCtx.state === "suspended") {
    sharedSfxAudioCtx.resume().catch(() => { });
  }
  return sharedSfxAudioCtx;
}

function playNotificationDing() {
  try {
    const ctx = getSharedSfxAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.24);
  } catch (_) { }
}

function playCountdownBell() {
  try {
    const ctx = getSharedSfxAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const ring = (offset) => {
      const partials = [
        [880, 0.14, 1.0],
        [1318.5, 0.07, 0.75],
        [1760, 0.05, 0.65],
        [2637, 0.025, 0.45],
      ];
      for (const [freq, peak, dur] of partials) {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(now + offset); osc.stop(now + offset + dur + 0.03);
      }
    };
    ring(0);
    ring(0.45);
  } catch (_) { }
}

function playToneStep(ctx, freq, startOffset, dur, peak = 0.07, type = "sine", endFreq = null) {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(now); osc.stop(now + dur + 0.02);
}

function playReactionSound(emoji) {
  if (appSettings.reactionSounds === false) return;
  try {
    const ctx = getSharedSfxAudioCtx();
    if (!ctx) return;
    const e = String(emoji || "").trim();
    if (e === "👏" || e === "🙌") {
      const len = Math.floor(ctx.sampleRate * 0.06);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
      for (const off of [0, 0.09, 0.18, 0.27]) {
        const src = ctx.createBufferSource(); src.buffer = buf;
        const filter = ctx.createBiquadFilter(); filter.type = "bandpass"; filter.frequency.value = 1400 + off * 900; filter.Q.value = 1.2;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.11, ctx.currentTime + off);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + off + 0.06);
        src.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
        src.start(ctx.currentTime + off);
      }
      return;
    }
    if (["🎉", "🥳", "🎊", "✨", "🚀", "🔥", "💯", "🏆"].includes(e)) {
      playToneStep(ctx, 523.25, 0, 0.11, 0.06, "triangle");
      playToneStep(ctx, 659.25, 0.06, 0.11, 0.06, "triangle");
      playToneStep(ctx, 783.99, 0.12, 0.12, 0.06, "triangle");
      playToneStep(ctx, 1046.5, 0.18, 0.22, 0.07, "sine");
      return;
    }
    if (["❤️", "🫶", "😍", "🤩", "🥰", "💖", "🙏"].includes(e)) {
      playToneStep(ctx, 698.46, 0, 0.16, 0.06, "sine");
      playToneStep(ctx, 880, 0.07, 0.24, 0.065, "sine");
      return;
    }
    if (["😂", "🤣", "😅", "😜"].includes(e)) {
      playToneStep(ctx, 520, 0, 0.08, 0.06, "triangle", 780);
      playToneStep(ctx, 620, 0.08, 0.11, 0.06, "triangle", 940);
      return;
    }
    if (["👎", "😢", "🤦", "⚠️"].includes(e)) {
      playToneStep(ctx, 392, 0, 0.12, 0.055, "sine", 330);
      playToneStep(ctx, 311, 0.1, 0.18, 0.055, "sine", 247);
      return;
    }
    playToneStep(ctx, 587.33, 0, 0.12, 0.06, "sine", 880);
  } catch (_) { }
}

function showToast(text, force = false) {
  if (appSettings.notifySound) playNotificationDing();
  if (!force && !appSettings.notifyToasts) return;
  const div = document.createElement("div");
  div.className = "toast";
  div.textContent = text;
  els.toastContainer.appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

function setJoinError(msg) {
  if (!msg) {
    els.joinError.style.display = "none";
    els.joinError.textContent = "";
    return;
  }
  els.joinError.textContent = msg;
  els.joinError.style.display = "block";
}

function setJoinStatus(msg) {
  els.joinStatus.textContent = msg || "";
}

function buildGuestMetrics() {
  return {
    peerId: selfId,
    name: guestNameValue,
    uploadMbps: 0,
    autoMeasured: false,
    rttMs: 25,
    packetLossPct: 0,
    jitterMs: 2,
    hasOpenNat: false,
    isWired: false,
    cpuScore: 0,
    clientOnly: true,
    isGuest: guestAuthMode === "guest",
    updatedAt: new Date().toISOString(),
  };
}

function sendControl(msg) {
  if (controlDC && controlDC.readyState === "open") {
    controlDC.send(JSON.stringify(msg));
  }
}

let hostDisconnectTimer = null;
let guestWasConnectedToHost = false;
let guestManualTeardown = false;

function togglePasswordVisibility(inputEl, btnEl) {
  if (!inputEl || !btnEl) return;
  const show = inputEl.type === "password";
  inputEl.type = show ? "text" : "password";
  btnEl.textContent = show ? "🙈" : "👁️";
  btnEl.classList.toggle("is-pass-visible", show);
  btnEl.title = show ? "Ocultar clave" : "Mostrar clave";
  btnEl.setAttribute("aria-pressed", show ? "true" : "false");
}

function returnGuestToLogin(reason) {
  clearTimeout(hostDisconnectTimer);
  hostDisconnectTimer = null;
  guestWasConnectedToHost = false;
  guestManualTeardown = true;
  teardownPeerConnection();
  guestManualTeardown = false;
  if (typeof captionsEnabled !== "undefined" && captionsEnabled && typeof stopLiveCaptions === "function") {
    stopLiveCaptions();
  }
  if (typeof closeSettingsModal === "function") closeSettingsModal();
  els.layoutModal?.classList.add("hidden");
  const reasonEl = document.getElementById("leftMeetingReasonText");
  if (reasonEl) {
    reasonEl.textContent = reason || "Puedes volver a ingresar o usar otro enlace de invitación.";
  }
  const rejoinBtn = document.getElementById("btnRejoinActiveInvite");
  if (rejoinBtn) {
    rejoinBtn.classList.toggle("hidden", !activeReservedInvite?.code);
  }
  showGuestStep("left");
  els.joinOverlay?.classList.remove("hidden");
}

function teardownPeerConnection() {
  clearTimeout(hostDisconnectTimer);
  hostDisconnectTimer = null;
  if (pc) {
    try {
      pc.close();
    } catch (_) { }
  }
  pc = null;
  controlDC = null;
  pendingLocalIce = [];
  makingOffer = false;
  ignoreOffer = false;
  pendingRenegotiate = false;
  audioSender = null;
  videoSender = null;
  screenSender = null;
  screenAudioSender = null;
  hostPeerId = "";

  for (const entry of remoteCards.values()) entry.card.remove();
  remoteCards.clear();
  for (const entry of remoteScreens.values()) entry.card.remove();
  remoteScreens.clear();
  peerNames.clear();
  raisedHandPeers.clear();
  remoteRecordingPeers.clear();
  meetingStartedAt = 0;
  guestPolls.clear();
  renderGuestPolls();
  guestWhitelist = [];
  guestHasModSecret = false;
  guestModerators.clear();
  peerEmails.clear();
  lastModClaimCode = "";
  modBannerDismissed = false;
  modClaimSentForConn = false;
  spotlightPeerId = "";
  spotlightByName = "";
  guestRoomLocked = false;
  if (typeof guestCountdownEndsAtMs !== "undefined") { guestCountdownEndsAtMs = 0; guestCountdownBy = ""; }
  peerStatsMap.clear();
  guestAttendance.clear();
  if (typeof syncGuestModerationUI === "function") syncGuestModerationUI();
  els.waitingGuestOverlay?.classList.add("hidden");
  if (typeof isRecordingActive !== "undefined" && isRecordingActive && typeof stopRecording === "function") {
    stopRecording();
  }
  if (typeof syncRaisedHandsUI === "function") syncRaisedHandsUI();
  if (typeof resetWhiteboardState === "function") resetWhiteboardState();
  if (typeof syncRecordingAndTimerUI === "function") syncRecordingAndTimerUI();

  els.statusDot.classList.remove("connected");
  els.connBadge.textContent = "Sin conectar";
  els.connBadge.className = "pill";
  els.roomBadge.textContent = "Sala: -";
  els.btnLeave.disabled = true;
  pinnedCardEl = null;
  if (typeof refreshStageLayout === "function") refreshStageLayout();
}

function setupPeerConnection(extraTurnList = []) {
  guestManualTeardown = true;
  teardownPeerConnection();
  guestManualTeardown = false;
  guestWasConnectedToHost = false;
  pc = new RTCPeerConnection(buildGuestIceConfig(extraTurnList));

  pc.onconnectionstatechange = () => {
    if (!pc) return;
    const st = pc.connectionState;
    if (st === "connected") {
      clearTimeout(hostDisconnectTimer);
      hostDisconnectTimer = null;
      guestWasConnectedToHost = true;
      els.statusDot.classList.add("connected");
      els.connBadge.textContent = "Conectado";
      els.connBadge.className = "pill pill-connected";
      els.btnLeave.disabled = false;
      els.joinOverlay.classList.add("hidden");
      setJoinError("");
      setJoinStatus("");
      showToast("Conectado a la llamada");
    } else if (st === "connecting") {
      els.connBadge.textContent = "Conectando...";
    } else if (st === "disconnected") {
      els.statusDot.classList.remove("connected");
      els.connBadge.textContent = "Reconectando...";
      els.connBadge.className = "pill";
      if (guestWasConnectedToHost && !guestManualTeardown) {
        clearTimeout(hostDisconnectTimer);
        hostDisconnectTimer = setTimeout(() => {
          if (pc && (pc.connectionState === "disconnected" || pc.connectionState === "failed" || pc.connectionState === "closed")) {
            returnGuestToLogin("Ya no hay Host en la sala. Regresando al inicio de sesión.");
          }
        }, 3500);
      }
    } else if (st === "failed" || st === "closed") {
      els.statusDot.classList.remove("connected");
      els.connBadge.textContent = st === "failed" ? "Error de conexión" : "Desconectado";
      els.connBadge.className = "pill";
      if (guestWasConnectedToHost && !guestManualTeardown) {
        returnGuestToLogin("Ya no hay Host en la sala. Regresando al inicio de sesión.");
      } else if (st === "failed" && !guestManualTeardown) {
        const msg = "No se pudo conectar por P2P directo (revisa Firewall en la PC o usa un servidor TURN para datos móviles 4G/5G).";
        setJoinStatus("");
        setJoinError(msg);
        showToast(msg, true);
        teardownPeerConnection();
      }
    }
  };

  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const payload = {
      type: "ice",
      from: selfId,
      to: hostPeerId,
      candidate: JSON.stringify(e.candidate),
    };
    if (controlDC && controlDC.readyState === "open") {
      sendControl(payload);
    } else if (pendingLocalIce.length < 32) {
      pendingLocalIce.push(payload);
    }
  };

  pc.ontrack = (e) => {
    if (e.transceiver && (e.transceiver.direction === "sendonly" || e.transceiver.currentDirection === "inactive")) return;
    const stream = e.streams[0];
    if (!stream || !stream.id || stream.id === selfId || /^\{[0-9a-f-]+\}$/i.test(stream.id)) return;
    if (stream.id.endsWith("-screen")) {
      const ownerId = stream.id.slice(0, -"-screen".length);
      attachRemoteScreen(ownerId, e.track);
      return;
    }
    attachRemoteTrack(stream.id, e.track);
  };

  pc.ondatachannel = (e) => {
    if (e.channel.label === "control") {
      wireControlChannel(e.channel);
    } else if (e.channel.label === "probe") {
      e.channel.onmessage = () => { };
    }
  };

  // Attach any already-active local media tracks before initial SDP,
  // and keep missing media directions recvonly so empty senders never hijack
  // later screen-share tracks or render phantom black tiles.
  if (localStream) {
    for (const t of localStream.getTracks()) {
      const sender = pc.addTrack(t, localStream);
      if (t.kind === "audio") audioSender = sender;
      if (t.kind === "video") videoSender = sender;
    }
  }
  if (!audioSender) {
    pc.addTransceiver("audio", { direction: "recvonly" });
  }
  if (!videoSender) {
    pc.addTransceiver("video", { direction: "recvonly" });
  }
  if (screenStream) {
    const st = screenStream.getVideoTracks()[0];
    if (st) screenSender = pc.addTrack(st, screenStream);
  }
}

function wireControlChannel(dc) {
  controlDC = dc;
  try { dc.binaryType = "arraybuffer"; } catch (_) { }
  dc.onclose = () => {
    if (guestWasConnectedToHost && !guestManualTeardown) {
      returnGuestToLogin("Ya no hay Host en la sala. Regresando al inicio de sesión.");
    }
  };
  dc.onopen = () => {
    while (pendingLocalIce.length > 0) {
      const iceMsg = pendingLocalIce.shift();
      iceMsg.to = hostPeerId || iceMsg.to;
      sendControl(iceMsg);
    }
    sendControl({
      type: "metrics",
      from: selfId,
      name: guestNameValue,
      metrics: buildGuestMetrics(),
      peerList: [],
    });
    if (screenStream) {
      const st = screenStream.getVideoTracks()[0];
      if (st) {
        sendControl({
          type: "screen-track",
          from: selfId,
          trackId: st.id,
          streamId: screenStream.id,
        });
      }
    }
    if (!meetingStartedAt) meetingStartedAt = Date.now();
    if (typeof buildAndSendGuestModClaim === "function") buildAndSendGuestModClaim();
    if (typeof syncRecordingAndTimerUI === "function") syncRecordingAndTimerUI();
    if (typeof applyAutoJoinMedia === "function") applyAutoJoinMedia();
  };

  dc.onmessage = async (ev) => {
    let cm;
    try {
      let rawText = ev.data;
      if (rawText instanceof Blob) {
        rawText = await rawText.text();
      } else if (rawText instanceof ArrayBuffer) {
        rawText = new TextDecoder().decode(rawText);
      }
      cm = JSON.parse(rawText);
    } catch (_) {
      return;
    }

    switch (cm.type) {
      case "metrics":
        if (cm.from && cm.name) {
          peerNames.set(cm.from, cm.name);
        }
        if (cm.from && cm.metrics) {
          peerStatsMap.set(cm.from, cm.metrics);
        }
        if (cm.peerStats && typeof cm.peerStats === "object") {
          for (const [id, st] of Object.entries(cm.peerStats)) {
            if (st) peerStatsMap.set(id, st);
          }
        }
        if (cm.peerNames) {
          for (const [id, name] of Object.entries(cm.peerNames)) {
            if (name) {
              peerNames.set(id, name);
              recordGuestAttendance(id, name);
            }
          }
          const activeSet = new Set(Object.keys(cm.peerNames));
          for (const id of activeSet) {
            if (id && id !== selfId && !remoteCards.has(id)) {
              createRemoteCard(id);
            }
          }
          for (const [id, rec] of guestAttendance.entries()) {
            if (id !== selfId && !activeSet.has(id) && !rec.leftAt) {
              rec.leftAt = Date.now();
            }
          }
          let removedAny = false;
          for (const [id, entry] of remoteCards.entries()) {
            if (!activeSet.has(id)) {
              entry.card.remove();
              remoteCards.delete(id);
              removeRemoteScreen(id);
              removedAny = true;
            }
          }
          if (removedAny) refreshStageLayout();
        } else if (cm.from && cm.from !== selfId && !remoteCards.has(cm.from)) {
          createRemoteCard(cm.from);
        }
        updateRemoteLabels();
        break;

      case "ping":
        sendControl({
          type: "pong",
          from: selfId,
          to: cm.from,
          ts: cm.ts,
        });
        break;

      case "sdp":
        await handleControlSDP(cm);
        break;

      case "ice":
        if (cm.candidate && pc) {
          try {
            await pc.addIceCandidate(JSON.parse(cm.candidate));
          } catch (_) { }
        }
        break;

      case "chat":
        appendChatMessage({
          msgId: cm.msgId,
          from: cm.from,
          name: cm.name || peerNames.get(cm.from) || cm.from,
          text: cm.text,
          ts: cm.ts,
        });
        break;

      case "screen-stopped":
        removeRemoteScreen(cm.from);
        break;

      case "screen-annot":
        handleIncomingScreenAnnotation(cm);
        break;

      case "hand":
        if (cm.from) {
          if (cm.raised) {
            raisedHandPeers.set(cm.from, cm.ts || Date.now());
            if (cm.from !== selfId) showToast(`✋ ${cm.name || getRemoteDisplayName(cm.from)} levantó la mano`);
          } else {
            raisedHandPeers.delete(cm.from);
          }
          syncRaisedHandsUI();
        }
        break;

      case "wb":
        handleIncomingWhiteboard(cm);
        break;

      case "meeting":
        if (cm.ts && (!meetingStartedAt || cm.ts < meetingStartedAt)) {
          meetingStartedAt = cm.ts;
          syncRecordingAndTimerUI();
        }
        break;

      case "record":
        if (cm.from) {
          if (cm.recording) {
            remoteRecordingPeers.add(cm.from);
            if (cm.from !== selfId) showToast(`🔴 ${cm.name || getRemoteDisplayName(cm.from)} inició la grabación`);
          } else {
            remoteRecordingPeers.delete(cm.from);
            if (cm.from !== selfId) showToast(`⏹️ ${cm.name || getRemoteDisplayName(cm.from)} detuvo la grabación`);
          }
          syncRecordingAndTimerUI();
        }
        break;

      case "reaction":
        handleIncomingReaction(cm);
        break;

      case "caption":
        handleIncomingCaption(cm);
        break;

      case "file":
        handleIncomingFileChunk(cm);
        break;

      case "poll-create":
        if (cm.poll?.id) {
          guestPolls.set(cm.poll.id, cm.poll);
          renderGuestPolls();
          if (cm.from !== selfId) showToast(`📊 ${cm.poll.createdBy || getRemoteDisplayName(cm.from)} lanzó una encuesta`);
        }
        break;

      case "poll-vote":
        if (cm.poll?.id && typeof cm.optionIdx === "number" && cm.from) {
          const p = guestPolls.get(cm.poll.id);
          if (p) {
            if (!p.votes) p.votes = {};
            p.votes[cm.from] = cm.optionIdx;
            renderGuestPolls();
          }
        }
        break;

      case "waiting-room":
        if (cm.text === "pending") {
          els.waitingGuestOverlay?.classList.remove("hidden");
        } else if (cm.text === "admitted") {
          els.waitingGuestOverlay?.classList.add("hidden");
          showToast("✅ El anfitrión te admitió a la sala", true);
        } else if (cm.text === "rejected") {
          els.waitingGuestOverlay?.classList.add("hidden");
          showToast("✕ El anfitrión rechazó la solicitud de entrada", true);
          teardownPeerConnection();
        }
        break;

      case "moderate":
        handleIncomingGuestModeration(cm);
        break;

      case "mod-sync":
        if (Array.isArray(cm.modWhitelist)) guestWhitelist = cm.modWhitelist.map((e) => normalizeGuestEmail(e)).filter(Boolean);
        if (typeof cm.enabled === "boolean") guestHasModSecret = cm.enabled;
        if (Array.isArray(cm.moderators)) {
          guestModerators.clear();
          for (const id of cm.moderators) guestModerators.add(id);
        }
        if (cm.peerEmails && typeof cm.peerEmails === "object") {
          peerEmails.clear();
          for (const [id, em] of Object.entries(cm.peerEmails)) {
            if (em) peerEmails.set(id, String(em));
          }
        }
        spotlightPeerId = cm.spotlightPeerId || "";
        spotlightByName = cm.name || "";
        if (guestAuthMode === "email" && guestEmailValue && !modClaimSentForConn) {
          buildAndSendGuestModClaim();
        }
        syncGuestModerationUI(); refreshStageLayout();
        break;

      case "mod-claim-result":
        if (cm.to && cm.to !== selfId) break;
        lastModClaimCode = cm.text || "";
        if (cm.text === "verified") {
          modBannerDismissed = true;
          showToast(`🛡️ Permisos de moderación activados para ${cm.email || guestEmailValue}`, true);
        } else if (cm.text === "missing-secret") {
          modBannerDismissed = false;
          showToast("🔑 Tu correo está en la Whitelist. Ingresa la clave secreta de moderador.", true);
        } else if (cm.text === "invalid-secret") {
          modBannerDismissed = false;
          showToast("🔐 Tu correo está en la Whitelist, pero la clave de moderador es incorrecta.", true);
        } else if (cm.text === "secret-expired") {
          modBannerDismissed = false;
          showToast("⛔ La clave de moderador del Host caducó. Debe actualizar Izeri.", true);
        } else if (cm.text === "not-whitelisted") {
          modBannerDismissed = false;
          showToast("ℹ️ Tu correo no está en la Whitelist de moderación; entraste como participante.", false);
        }
        syncGuestModerationUI(); break;

      case "mod-recheck":
        buildAndSendGuestModClaim();
        break;

      case "room-lock":
        if (typeof cm.enabled === "boolean") {
          guestRoomLocked = cm.enabled;
          syncGuestModerationUI();
          showToast(guestRoomLocked ? "🔐 El anfitrión bloqueó la sala (candado)" : "🔓 La sala se abrió nuevamente");
        }
        break;

      case "countdown":
        guestCountdownEndsAtMs = Number(cm.countdownEndsAt || 0);
        guestCountdownBy = cm.name || "";
        guestCountdownNotified = false;
        renderGuestCountdownTicker();
        break;

      case "room-closed":
        returnGuestToLogin("El Host cerró la sala. Regresando al inicio de sesión.");
        break;
    }
  };
}

async function handleControlSDP(cm) {
  if (!pc || !cm.sdp) return;
  const polite = selfId < (cm.from || hostPeerId);
  try {
    if (cm.sdpKind === "offer") {
      const offerCollision = makingOffer || pc.signalingState !== "stable";
      ignoreOffer = !polite && offerCollision;
      sendControl({ type: "client-log", from: selfId, text: `offer recibido (state=${pc.signalingState}, collision=${offerCollision}, ignore=${ignoreOffer})` });
      if (ignoreOffer) return;

      if (offerCollision) {
        await Promise.all([
          pc.setLocalDescription({ type: "rollback" }),
          pc.setRemoteDescription({ type: "offer", sdp: cm.sdp }),
        ]);
      } else {
        await pc.setRemoteDescription({ type: "offer", sdp: cm.sdp });
      }
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      sendControl({
        type: "sdp",
        from: selfId,
        to: cm.from || hostPeerId,
        sdpKind: "answer",
        sdp: pc.localDescription.sdp,
      });
      sendControl({ type: "client-log", from: selfId, text: `answer enviado al Host (state=${pc.signalingState})` });
    } else if (cm.sdpKind === "answer") {
      if (pc.signalingState !== "have-local-offer") {
        sendControl({ type: "client-log", from: selfId, text: `answer ignorado en state=${pc.signalingState}` });
        return;
      }
      await pc.setRemoteDescription({ type: "answer", sdp: cm.sdp });
      sendControl({ type: "client-log", from: selfId, text: `answer aplicado OK (state=${pc.signalingState})` });
    }
  } catch (err) {
    console.warn("SDP renegotiation error:", err);
    sendControl({ type: "client-log", from: selfId, text: `ERROR SDP (${cm.sdpKind}): ${err?.message || err}` });
    showToast("Error renegociando conexión WebRTC: " + (err?.message || err), true);
  }
  if (pendingRenegotiate && !makingOffer && pc && pc.signalingState === "stable") {
    renegotiateWithHost().catch(() => { });
  }
}

async function renegotiateWithHost() {
  if (!pc || !controlDC || controlDC.readyState !== "open") {
    return;
  }
  if (makingOffer || pc.signalingState !== "stable") {
    pendingRenegotiate = true;
    sendControl({ type: "client-log", from: selfId, text: `renegociación pospuesta (state=${pc.signalingState}, making=${makingOffer})` });
    return;
  }
  pendingRenegotiate = false;
  makingOffer = true;
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendControl({
      type: "sdp",
      from: selfId,
      to: hostPeerId,
      sdpKind: "offer",
      sdp: pc.localDescription.sdp,
    });
    const dirs = pc.getTransceivers().map((t) => `${t.mid || "?"}:${t.direction}/${t.sender?.track ? "tx" : "0"}`).join(",");
    sendControl({ type: "client-log", from: selfId, text: `offer enviado (${dirs})` });
  } finally {
    makingOffer = false;
  }
  if (pendingRenegotiate && pc && pc.signalingState === "stable") {
    renegotiateWithHost().catch(() => { });
  }
}

function gatherICEComplete(peerConn, timeoutMs = 4000) {
  if (peerConn.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      peerConn.removeEventListener("icegatheringstatechange", onState);
      resolve();
    }
    function onState() {
      if (peerConn.iceGatheringState === "complete") done();
    }
    peerConn.addEventListener("icegatheringstatechange", onState);
  });
}

async function joinViaShortCode(code, password) {
  const { norm, topic, aesKey } = await PydoCrypto.deriveCodeKeys(code);
  const priv = PydoCrypto.randomPrivateKey();

  setupPeerConnection();
  wireControlChannel(pc.createDataChannel("control"));
  pc.createDataChannel("probe").onmessage = () => { };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await gatherICEComplete(pc, 4000);

  const authProof = await PydoCrypto.makeRoomAuthProof(password, "offer", selfId);
  const iceList = [];
  if (appSettings?.turnUrl && String(appSettings.turnUrl).trim()) {
    iceList.push({
      url: String(appSettings.turnUrl).trim(),
      username: String(appSettings.turnUser || "").trim(),
      password: String(appSettings.turnPass || ""),
    });
  }
  const reqPayload = {
    kind: "offer",
    roomId: "",
    peerId: selfId,
    name: guestNameValue,
    sdp: pc.localDescription.sdp,
    ice: iceList.length ? iceList : undefined,
    metrics: buildGuestMetrics(),
    authProof,
  };

  const sealedOffer = await PydoCrypto.encryptEnvelope(aesKey, { payload: reqPayload });
  const nostrEv = await PydoCrypto.buildSignedNostrEvent(priv, topic, sealedOffer);

  return new Promise((resolve, reject) => {
    let settled = false;
    const sockets = [];
    const timeout = setTimeout(() => {
      finishError(new Error(`Tiempo agotado esperando al anfitrión para "${norm}".`));
    }, 13000);

    function cleanup() {
      clearTimeout(timeout);
      for (const s of sockets) {
        try {
          s.close();
        } catch (_) { }
      }
    }

    function finishError(err) {
      if (settled) return;
      settled = true;
      cleanup();
      teardownPeerConnection();
      reject(err);
    }

    async function finishAnswer(ansPayload) {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        if (password.trim()) {
          const ok = await PydoCrypto.verifyRoomAuthProof(password, "answer", ansPayload.peerId, ansPayload.authProof);
          if (!ok) throw new Error("Contraseña de sala incorrecta o faltante.");
        }
        hostPeerId = ansPayload.peerId;
        if (ansPayload.name) peerNames.set(ansPayload.peerId, ansPayload.name);
        if (ansPayload.roomId) els.roomBadge.textContent = `Sala: ${ansPayload.roomId}`;
        if (Array.isArray(ansPayload.ice) && ansPayload.ice.length > 0 && pc?.setConfiguration) {
          try {
            pc.setConfiguration(buildGuestIceConfig(ansPayload.ice));
          } catch (_) { }
        }
        await pc.setRemoteDescription({ type: "answer", sdp: ansPayload.sdp });
        if (hostPeerId && hostPeerId !== selfId && !remoteCards.has(hostPeerId)) {
          createRemoteCard(hostPeerId);
          updateRemoteLabels();
        }
        resolve();
      } catch (err) {
        teardownPeerConnection();
        reject(err);
      }
    }

    let openCount = 0;
    let failCount = 0;

    for (const relayUrl of NOSTR_RELAYS) {
      const ws = new WebSocket(relayUrl);
      sockets.push(ws);

      ws.onopen = () => {
        openCount++;
        const subId = "join-" + topic.slice(0, 10);
        ws.send(JSON.stringify(["REQ", subId, {
          kinds: [20000],
          "#t": [topic],
          since: Math.floor(Date.now() / 1000) - 15,
        }]));
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(["EVENT", nostrEv]));
          }
        }, 160);
      };

      ws.onerror = () => {
        failCount++;
        if (failCount === NOSTR_RELAYS.length && openCount === 0) {
          finishError(new Error("No se pudo conectar a ningún relay público."));
        }
      };

      ws.onmessage = async (ev) => {
        if (settled) return;
        let frame;
        try {
          frame = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (!Array.isArray(frame) || frame[0] !== "EVENT" || !frame[2]?.content) return;
        try {
          const env = await PydoCrypto.decryptEnvelope(aesKey, frame[2].content);
          if (env.targetPeer && env.targetPeer !== selfId) return;
          if (env.error) {
            finishError(new Error(env.error));
            return;
          }
          if (env.payload?.kind === "answer") {
            await finishAnswer(env.payload);
          }
        } catch (_) { }
      };
    }
  });
}

async function generateManualAnswer(offerToken, password) {
  const offerPayload = await PydoCrypto.decodeInvite(offerToken);
  if (password.trim()) {
    const ok = await PydoCrypto.verifyRoomAuthProof(password, "offer", offerPayload.peerId, offerPayload.authProof);
    if (!ok) {
      throw new Error("Contraseña de sala incorrecta.");
    }
  }

  setupPeerConnection(Array.isArray(offerPayload.ice) ? offerPayload.ice : []);
  hostPeerId = offerPayload.peerId;
  if (offerPayload.name) peerNames.set(offerPayload.peerId, offerPayload.name);
  if (offerPayload.roomId) els.roomBadge.textContent = `Sala: ${offerPayload.roomId}`;

  await pc.setRemoteDescription({ type: "offer", sdp: offerPayload.sdp });
  if (hostPeerId && hostPeerId !== selfId && !remoteCards.has(hostPeerId)) {
    createRemoteCard(hostPeerId);
    updateRemoteLabels();
  }
  const ans = await pc.createAnswer();
  await pc.setLocalDescription(ans);
  await gatherICEComplete(pc, 4000);

  const authProof = await PydoCrypto.makeRoomAuthProof(password, "answer", selfId);
  return PydoCrypto.encodeInvite({
    kind: "answer",
    roomId: offerPayload.roomId || "",
    peerId: selfId,
    name: guestNameValue,
    sdp: pc.localDescription.sdp,
    metrics: buildGuestMetrics(),
    authProof,
  });
}

function getRemoteDisplayName(peerId) {
  return peerNames.get(peerId) || `Participante ${peerId.slice(0, 6)}`;
}

function updateSignalBars(el, rttMs, lossPct, prefix = "Señal") {
  if (!el) return;
  const rtt = Number(rttMs || 0);
  const loss = Number(lossPct || 0);
  let cls = "sig-good";
  if (loss >= 6 || rtt >= 320) cls = "sig-poor";
  else if (loss >= 2 || rtt >= 150) cls = "sig-fair";
  el.className = `sig-bars ${cls}`;
  el.title = `${prefix}: Latencia ${Math.round(rtt)} ms · Pérdida ${loss.toFixed(1)}%`;
}

async function toggleVideoPiP(videoEl) {
  if (!document.pictureInPictureEnabled) {
    showToast("Tu navegador no admite ventana flotante (PiP)", true);
    return;
  }
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
      return;
    }
    if (videoEl && videoEl.readyState >= 2 && videoEl.srcObject) {
      await videoEl.requestPictureInPicture();
    } else {
      showToast("No hay video activo para ventana flotante", true);
    }
  } catch (err) {
    showToast("No se pudo abrir ventana flotante: " + err.message, true);
  }
}

function recordGuestAttendance(id, name) {
  if (!id) return;
  const email = id === selfId ? guestEmailValue : (peerEmails.get(id) || "");
  const role = id === hostPeerId ? "Host" : (guestModerators.has(id) ? "Moderador" : ((id === selfId && guestAuthMode === "guest") ? "Invitado" : "Participante"));
  const cur = guestAttendance.get(id);
  if (cur) {
    if (name) cur.name = name;
    if (email) cur.email = email;
    cur.role = role;
    cur.leftAt = 0;
  } else {
    guestAttendance.set(id, { peerId: id, name: name || id, email, role, joinedAt: Date.now(), leftAt: 0 });
  }
}

function updateRemoteLabels() {
  recordGuestAttendance(selfId, guestNameValue);
  const selfStat = peerStatsMap.get(selfId);
  updateSignalBars(els.localSignalBars, selfStat?.rttMs || 25, selfStat?.packetLossPct || 0, "Tu señal");
  for (const [peerId, entry] of remoteCards.entries()) {
    const name = getRemoteDisplayName(peerId);
    const email = peerEmails.get(peerId) || "";
    recordGuestAttendance(peerId, name);
    entry.nameEl.textContent = name;
    entry.nameEl.title = email || "";
    entry.avatarCircle.textContent = initials(name);
    if (entry.roleTagEl) {
      const isTargetHost = peerId === hostPeerId;
      const isMod = !isTargetHost && guestModerators.has(peerId);
      entry.roleTagEl.style.display = (isTargetHost || isMod) ? "inline-block" : "none";
      if (isTargetHost) {
        entry.roleTagEl.textContent = "HOST";
      } else if (isMod) {
        entry.roleTagEl.innerHTML = '🛡️<span class="tag-mod-text"> MOD</span>';
      } else {
        entry.roleTagEl.textContent = "";
      }
      entry.roleTagEl.className = isTargetHost ? "tag host" : (isMod ? "tag mod" : "tag");
      entry.roleTagEl.title = email
        ? `${isTargetHost ? "Host" : (isMod ? "Moderador" : "Participante")} (${email})`
        : (isMod ? "Moderador" : "");
    }
    const ps = peerStatsMap.get(peerId);
    updateSignalBars(entry.sigBars, ps?.rttMs || 0, ps?.packetLossPct || 0, name);
  }
  for (const [ownerId, entry] of remoteScreens.entries()) {
    entry.titleEl.textContent = `Pantalla de ${getRemoteDisplayName(ownerId)}`;
  }
}

function createRemoteCard(peerId) {
  const displayName = getRemoteDisplayName(peerId);
  const card = document.createElement("div");
  card.className = "video-card";

  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;

  const placeholder = document.createElement("div");
  placeholder.className = "video-placeholder";
  const avatarCircle = document.createElement("div");
  avatarCircle.className = "avatar-circle";
  avatarCircle.textContent = initials(displayName);
  const avatarStatus = document.createElement("div");
  avatarStatus.className = "avatar-status";
  avatarStatus.textContent = "Sin cámara";
  placeholder.appendChild(avatarCircle);
  placeholder.appendChild(avatarStatus);

  const handBadge = document.createElement("div");
  handBadge.className = "hand-badge";
  handBadge.style.display = "none";
  handBadge.textContent = "✋ Mano";

  const modBar = document.createElement("div");
  modBar.className = "peer-mod-bar";
  const mkMod = (txt, title, cls = "mod-icon-btn") => {
    const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = txt; b.title = title; return b;
  };
  const btnModMute = mkMod("🔇", "Silenciar micrófono");
  const btnModLowerHand = mkMod("✋", "Bajar la mano"); btnModLowerHand.style.display = "none";
  const btnModSpotlight = mkMod("⭐", "Destacar para toda la sala");
  const btnModPromote = mkMod("🛡️", "Dar / quitar Co-anfitrión");
  const btnModKick = mkMod("🚫", "Expulsar de la sala", "mod-icon-btn is-danger");
  modBar.append(btnModMute, btnModLowerHand, btnModSpotlight, btnModPromote, btnModKick);

  btnModMute.onclick = (e) => {
    e.stopPropagation();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: peerId, modAction: "mute" });
    showToast(`🔇 Solicitud de silencio enviada a ${getRemoteDisplayName(peerId)}`);
  };
  btnModLowerHand.onclick = (e) => {
    e.stopPropagation();
    raisedHandPeers.delete(peerId); syncRaisedHandsUI();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: peerId, modAction: "lower-hand" });
  };
  btnModSpotlight.onclick = (e) => {
    e.stopPropagation();
    const next = spotlightPeerId === peerId ? "" : peerId;
    spotlightPeerId = next; spotlightByName = next ? guestNameValue : "";
    syncGuestModerationUI();
    refreshStageLayout();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: next, modAction: "spotlight" });
  };
btnModPromote.onclick = (e) => {
  e.stopPropagation();
  sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: peerId, modAction: "set-mod", enabled: !guestModerators.has(peerId) });
};
btnModKick.onclick = (e) => {
  e.stopPropagation();
  sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: peerId, modAction: "kick" });
};

const audio = document.createElement("audio");
audio.autoplay = true;

const label = document.createElement("div");
label.className = "video-label";

const left = document.createElement("div");
left.className = "video-label-left";
const nameEl = document.createElement("span");
nameEl.textContent = displayName;
const roleTagEl = document.createElement("span");
roleTagEl.className = "tag";
roleTagEl.style.display = "none";
const sigBars = document.createElement("span");
sigBars.className = "sig-bars sig-good";
sigBars.innerHTML = '<i class="b1"></i><i class="b2"></i><i class="b3"></i>';
left.append(nameEl, roleTagEl, sigBars);

const btnPipCard = document.createElement("button");
btnPipCard.type = "button";
btnPipCard.className = "pip-btn";
btnPipCard.textContent = "⧉";
btnPipCard.title = "Ventana flotante (PiP)";
btnPipCard.onclick = (e) => {
  e.stopPropagation();
  toggleVideoPiP(video);
};
if (!document.pictureInPictureEnabled) btnPipCard.style.display = "none";

const volWrap = document.createElement("div");
volWrap.className = "peer-vol";
const volLabel = document.createElement("span");
volLabel.textContent = "🔊";
volLabel.style.cursor = "pointer";
const volSlider = document.createElement("input");
volSlider.type = "range";
volSlider.min = "0";
volSlider.max = "100";
volSlider.value = "100";
volWrap.append(btnPipCard, volLabel, volSlider);

label.appendChild(left);
label.appendChild(volWrap);
card.appendChild(video);
card.appendChild(placeholder);
card.appendChild(handBadge);
card.appendChild(modBar);
card.appendChild(audio);
card.appendChild(label);
els.videoGrid.appendChild(card);

const entry = {
  card, video, audio, placeholder, handBadge, modBar,
  btnModMute, btnModLowerHand, btnModSpotlight, btnModPromote, btnModKick,
  avatarCircle, nameEl, roleTagEl, sigBars, peerVol: 1.0, videoStream: null, audioStream: null,
};
entry.applyVol = () => {
  const eff = Math.max(0, Math.min(1, masterVolume * entry.peerVol));
  audio.volume = eff;
  audio.muted = eff === 0;
  volLabel.textContent = eff === 0 ? "🔇" : "🔊";
};

volSlider.oninput = () => {
  entry.peerVol = parseInt(volSlider.value, 10) / 100;
  entry.applyVol();
  unlockAllAudio();
};
volLabel.onclick = () => {
  entry.peerVol = entry.peerVol > 0 ? 0 : 1.0;
  volSlider.value = String(Math.round(entry.peerVol * 100));
  entry.applyVol();
  unlockAllAudio();
};

entry.applyVol();
if (typeof applySpeakerDeviceToAudioEl === "function") applySpeakerDeviceToAudioEl(audio);
card.onclick = (ev) => {
  if (ev.target.closest(".peer-vol") || ev.target.closest("button")) return;
  pinnedCardEl = card;
  refreshStageLayout();
};
remoteCards.set(peerId, entry);
refreshStageLayout();
return entry;
}

function attachRemoteTrack(peerId, track) {
  let entry = remoteCards.get(peerId);
  if (!entry) entry = createRemoteCard(peerId);

  if (track.kind === "video") {
    entry.videoStream = new MediaStream([track]);
    entry.video.srcObject = entry.videoStream;
    entry.video.onplaying = () => entry.placeholder.classList.add("hidden");
    entry.video.play().catch(() => { });
    if (!track.muted) entry.placeholder.classList.add("hidden");
    track.onunmute = () => {
      entry.placeholder.classList.add("hidden");
      entry.video.play().catch(() => { });
    };
    track.onmute = () => entry.placeholder.classList.remove("hidden");
    track.onended = () => entry.placeholder.classList.remove("hidden");
  } else if (track.kind === "audio") {
    entry.audioStream = new MediaStream([track]);
    entry.audio.srcObject = entry.audioStream;
    entry.applyVol();
    entry.audio.play().catch(() => {
      els.btnUnlockAudio.style.display = "inline-flex";
    });
    attachRemoteAudioSpeakerDetector(entry);
  }
}

function attachRemoteAudioSpeakerDetector(entry) {
  if (!entry?.audioStream || entry._spkDet) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(entry.audioStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    entry._spkDet = setInterval(() => {
      if (!entry.card.isConnected) {
        clearInterval(entry._spkDet);
        ctx.close().catch(() => { });
        return;
      }
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      entry.card.classList.toggle("speaking", peak > 0.05);
    }, 180);
  } catch (_) { }
}

function attachRemoteScreen(ownerId, track) {
  let entry = remoteScreens.get(ownerId);
  if (!entry) {
    const card = document.createElement("div");
    card.className = "video-card screen-card";
    const viewport = document.createElement("div");
    viewport.className = "screen-viewport";
    const video = document.createElement("video");
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    const canvas = document.createElement("canvas");
    canvas.className = "screen-annot-canvas";
    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    viewport.append(video, canvas);

    const label = document.createElement("div");
    label.className = "video-label";
    const titleEl = document.createElement("span");
    titleEl.textContent = `Pantalla de ${getRemoteDisplayName(ownerId)}`;
    const rightWrap = document.createElement("div");
    rightWrap.className = "screen-label-actions";
    const btnScreenPip = document.createElement("button");
    btnScreenPip.type = "button";
    btnScreenPip.className = "pip-btn";
    btnScreenPip.textContent = "⧉ Flotante";
    btnScreenPip.onclick = (e) => { e.stopPropagation(); toggleVideoPiP(video); };
    if (!document.pictureInPictureEnabled) btnScreenPip.style.display = "none";
    const tag = document.createElement("span");
    tag.className = "tag host";
    tag.textContent = "Pantalla";
    rightWrap.append(btnScreenPip, tag);
    label.append(titleEl, rightWrap);
    card.append(viewport, audioEl, label);

    const controller = setupScreenViewport(card, viewport, video, canvas, ownerId);
    card.onclick = (ev) => {
      if (ev.target.closest("button") || ev.target.closest(".screen-toolbar")) return;
      if (controller.zoom > 1 || controller.annotMode !== "none") return;
      pinnedCardEl = card;
      refreshStageLayout();
    };
    els.videoGrid.prepend(card);
    entry = { card, video, audioEl, titleEl, audioStream: null, controller };
    entry.applyVol = () => {
      audioEl.volume = masterVolume;
      audioEl.muted = masterVolume === 0;
    };
    entry.applyVol();
    if (typeof applySpeakerDeviceToAudioEl === "function") applySpeakerDeviceToAudioEl(audioEl);
    remoteScreens.set(ownerId, entry);
    refreshStageLayout();
  }
  if (track.kind === "audio") {
    entry.audioStream = new MediaStream([track]);
    entry.audioEl.srcObject = entry.audioStream;
    entry.applyVol();
    entry.audioEl.play().catch(() => {
      els.btnUnlockAudio.style.display = "inline-flex";
    });
    return;
  }
  entry.video.srcObject = new MediaStream([track]);
  entry.video.play().catch(() => { });
  track.onended = () => removeRemoteScreen(ownerId);
}

function removeRemoteScreen(ownerId) {
  const entry = remoteScreens.get(ownerId);
  if (entry) {
    if (pinnedCardEl === entry.card) pinnedCardEl = null;
    entry.card.remove();
    remoteScreens.delete(ownerId);
    screenControllers.delete(ownerId);
    refreshStageLayout();
  }
}

function unlockAllAudio() {
  let blocked = false;
  for (const e of remoteCards.values()) {
    if (e.videoStream) e.video.play().catch(() => { });
    if (e.audioStream) e.audio.play().catch(() => { blocked = true; });
  }
  for (const e of remoteScreens.values()) {
    if (e.audioEl && e.audioStream) e.audioEl.play().catch(() => { blocked = true; });
  }
  if (!blocked) els.btnUnlockAudio.style.display = "none";
}

function appendChatMessage(msg) {
  if (!msg || !msg.text) return;
  if (msg.msgId) {
    if (seenChatIds.has(msg.msgId)) return;
    seenChatIds.add(msg.msgId);
  }
  const empty = els.chatMessages.querySelector(".list-empty");
  if (empty) empty.remove();

  const isSelf = msg.from === selfId;
  const box = document.createElement("div");
  box.className = isSelf ? "chat-msg self" : "chat-msg";
  const t = msg.ts ? new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const meta = document.createElement("div");
  meta.className = "chat-meta";
  meta.textContent = `${isSelf ? "Tú" : msg.name} · ${t}`;
  const body = document.createElement("div");
  body.textContent = msg.text;
  box.appendChild(meta);
  box.appendChild(body);
  els.chatMessages.appendChild(box);
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  if (typeof recordMeetingMinute === "function") {
    recordMeetingMinute(msg.ts || Date.now(), "chat", isSelf ? "Tú" : (msg.name || msg.from), msg.text);
  }

  if (!isSelf && els.chatDetails && !els.chatDetails.open) {
    unreadStageChat += 1;
    if (els.chatStageBadge) {
      els.chatStageBadge.textContent = String(unreadStageChat);
      els.chatStageBadge.style.display = "inline-block";
    }
    showToast(`${msg.name || "Chat"}: ${msg.text.slice(0, 60)}`);
  }
}

function sendChat() {
  const text = els.chatInput.value.trim();
  if (!text) return;
  if (!controlDC || controlDC.readyState !== "open") {
    showToast("Primero conéctate a una sala para chatear");
    return;
  }
  const msgId = randomId(6);
  const ts = Date.now();
  appendChatMessage({ msgId, from: selfId, name: guestNameValue, text, ts });
  sendControl({
    type: "chat",
    from: selfId,
    name: guestNameValue,
    msgId,
    text,
    ts,
  });
  els.chatInput.value = "";
}

function syncLocalMediaUI() {
  const aTrack = localStream ? localStream.getAudioTracks()[0] : null;
  const vTrack = localStream ? localStream.getVideoTracks()[0] : null;
  const micOn = !!(aTrack && aTrack.enabled);
  const camOn = !!(vTrack && vTrack.enabled);

  els.btnMic.classList.toggle("is-active", micOn);
  els.btnMic.classList.toggle("is-muted", !micOn);
  els.btnMicLabel.textContent = micOn ? "Silenciar mic" : "Activar mic";
  els.localMicIcon.textContent = micOn ? "🎙️" : "🔇";

  els.btnCam.classList.toggle("is-active", camOn);
  els.btnCam.classList.toggle("is-muted", !camOn);
  els.btnCamLabel.textContent = camOn ? "Apagar cámara" : "Encender cámara";
  els.localAvatar.classList.toggle("hidden", camOn);
  els.localAvatarCircle.textContent = initials(guestNameValue);
  els.localLabel.textContent = `${guestNameValue} (Tú)`;
  els.localLabel.title = guestEmailValue || "";
  if (els.prejoinVideo) {
    if (localStream && els.prejoinVideo.srcObject !== localStream) {
      els.prejoinVideo.srcObject = localStream;
    }
    els.prejoinVideo.play?.().catch(() => { });
  }
  if (els.prejoinCamOffLabel) els.prejoinCamOffLabel.classList.toggle("hidden", camOn);
  if (els.btnPrejoinMic) {
    els.btnPrejoinMic.textContent = micOn ? "🎙️ Mic ON" : "🔇 Mic OFF";
    els.btnPrejoinMic.classList.toggle("is-active", micOn);
  }
  if (els.btnPrejoinCam) {
    els.btnPrejoinCam.textContent = camOn ? "📷 Cám ON" : "📷 Cám OFF";
    els.btnPrejoinCam.classList.toggle("is-active", camOn);
  }
  if (els.dockSummaryState) {
    const handPart = localHandRaised ? " · ✋ Mano" : "";
    const recPart = typeof isRecordingActive !== "undefined" && isRecordingActive ? " · 🔴 REC" : "";
    const timerPart = typeof formatElapsedClock === "function" ? ` · ⏱️ ${formatElapsedClock(currentMeetingSeconds())}` : "";
    els.dockSummaryState.textContent = `${micOn ? "🎙️ Mic ON" : "🔇 Mic OFF"} · ${camOn ? "📷 Cam ON" : "📷 Cam OFF"}${handPart}${recPart}${timerPart}`;
  }
  if (typeof syncCfgVirtualBgPreview === "function") syncCfgVirtualBgPreview();
}

function buildAudioConstraints() {
  const c = {
    echoCancellation: appSettings.echoCancellation !== false,
    noiseSuppression: appSettings.noiseSuppression !== false,
    autoGainControl: appSettings.autoGainControl !== false,
  };
  if (appSettings.micDeviceId) c.deviceId = { exact: appSettings.micDeviceId };
  return c;
}
function buildVideoConstraints() {
  const c = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  if (appSettings.camDeviceId) c.deviceId = { exact: appSettings.camDeviceId };
  return c;
}
async function startMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: buildAudioConstraints(), video: false });
  if (!localStream) localStream = new MediaStream();
  const track = stream.getAudioTracks()[0];
  localStream.addTrack(track);
  els.localVideo.srcObject = localStream;
  startMicMeter(localStream);
  if (pc) {
    const trans = pc.getTransceivers().find((t) => t.receiver.track?.kind === "audio" && !t.sender.track && t.direction !== "recvonly");
    if (trans) {
      await trans.sender.replaceTrack(track);
      audioSender = trans.sender;
    } else {
      audioSender = pc.addTrack(track, localStream);
      await renegotiateWithHost();
    }
  }
  syncLocalMediaUI();
}

async function startCam() {
  const needAudio = !localStream || localStream.getAudioTracks().length === 0;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: needAudio ? buildAudioConstraints() : false,
    video: buildVideoConstraints(),
  });
  if (!localStream) localStream = new MediaStream();
  let addedNew = false;
  for (const track of stream.getTracks()) {
    let outTrack = track;
    if (track.kind === "video") {
      outTrack = await attachCameraTrackWithEffect(track, true);
    }
    localStream.addTrack(outTrack);
    if (pc) {
      const trans = pc.getTransceivers().find((t) => t.receiver.track?.kind === track.kind && !t.sender.track && t.direction !== "recvonly");
      if (trans) {
        await trans.sender.replaceTrack(outTrack);
        if (track.kind === "audio") audioSender = trans.sender;
        if (track.kind === "video") videoSender = trans.sender;
      } else {
        const sender = pc.addTrack(outTrack, localStream);
        if (track.kind === "audio") audioSender = sender;
        if (track.kind === "video") videoSender = sender;
        addedNew = true;
      }
    }
  }
  els.localVideo.srcObject = localStream;
  startMicMeter(localStream);
  if (addedNew) await renegotiateWithHost();
  syncLocalMediaUI();
}

function startMicMeter(stream) {
  if (!stream.getAudioTracks().length) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (!localStream) return;
      const t = localStream.getAudioTracks()[0];
      if (!t || !t.enabled) {
        els.localMicBar.style.width = "0%";
        if (els.cfgMicMeterBar) els.cfgMicMeterBar.style.width = "0%";
        if (els.prejoinMicBar) els.prejoinMicBar.style.width = "0%";
        els.localCard?.classList.remove("speaking");
        requestAnimationFrame(tick);
        return;
      }
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      const pct = Math.min(100, Math.round(peak * 220));
      els.localMicBar.style.width = `${pct}%`;
      if (els.cfgMicMeterBar) els.cfgMicMeterBar.style.width = `${pct}%`;
      if (els.prejoinMicBar) els.prejoinMicBar.style.width = `${pct}%`;
      els.localCard?.classList.toggle("speaking", pct > 12);
      requestAnimationFrame(tick);
    };
    tick();
  } catch (_) { }
}

els.btnMic.onclick = async () => {
  try {
    const aTrack = localStream ? localStream.getAudioTracks()[0] : null;
    if (!aTrack) {
      await startMic();
    } else {
      aTrack.enabled = !aTrack.enabled;
      syncLocalMediaUI();
    }
  } catch (err) {
    showToast("No se pudo abrir el micrófono: " + err.message);
  }
};

const handleCamToggle = async () => {
  try {
    const vTrack = localStream ? localStream.getVideoTracks()[0] : null;
    if (!vTrack) {
      await startCam();
    } else {
      vTrack.enabled = !vTrack.enabled;
      if (rawCamTrack) rawCamTrack.enabled = vTrack.enabled;
      syncLocalMediaUI();
    }
  } catch (err) {
    showToast("No se pudo abrir la cámara: " + err.message);
  }
};
els.btnCam.onclick = handleCamToggle;
els.btnQuickCam.onclick = handleCamToggle;

els.btnScreen.onclick = async () => {
  if (screenStream) {
    for (const t of screenStream.getTracks()) t.stop();
    screenStream = null;
    els.localScreenVideo.srcObject = null;
    els.localScreenCard.style.display = "none";
    els.localScreenCard.classList.add("is-compact");
    els.btnScreenLabel.textContent = "Compartir pantalla";
    els.btnScreen.classList.remove("is-sharing");
    document.body.classList.remove("sharing-screen");
    if (pinnedCardEl === els.localScreenCard) pinnedCardEl = null;
    refreshStageLayout();
    if (pc && (screenSender || screenAudioSender)) {
      if (screenSender) {
        const tr = pc.getTransceivers().find((t) => t.sender === screenSender);
        try { pc.removeTrack(screenSender); } catch (_) { }
        if (tr) { try { tr.direction = "inactive"; } catch (_) { } }
        screenSender = null;
      }
      if (screenAudioSender) {
        const tr = pc.getTransceivers().find((t) => t.sender === screenAudioSender);
        try { pc.removeTrack(screenAudioSender); } catch (_) { }
        if (tr) { try { tr.direction = "inactive"; } catch (_) { } }
        screenAudioSender = null;
      }
      await renegotiateWithHost();
    }
    sendControl({ type: "screen-stopped", from: selfId });
    return;
  }
  try {
    const wantAudio = !!els.chkShareAudio?.checked;
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: wantAudio });
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    if ("contentHint" in track) track.contentHint = "detail";
    screenStream = stream;
    els.localScreenVideo.srcObject = stream;
    els.localScreenCard.style.display = "block";
    const startCompact = appSettings.localPreviewCompact !== false;
    els.localScreenCard.classList.toggle("is-compact", startCompact);
    document.getElementById("btnToggleLocalPreview").textContent = startCompact ? "Ver vista previa" : "Ocultar vista previa";
    els.btnScreenLabel.textContent = "Dejar de compartir";
    els.btnScreen.classList.add("is-sharing");
    document.body.classList.add("sharing-screen");
    refreshStageLayout();
    track.onended = () => { if (screenStream) els.btnScreen.click(); };
    if (pc) {
      sendControl({ type: "screen-track", from: selfId, trackId: track.id, streamId: stream.id });
      const screenTrans = pc.addTransceiver(track, { direction: "sendonly", streams: [stream] });
      screenSender = screenTrans.sender;
      const sAudio = stream.getAudioTracks()[0];
      if (sAudio) {
        const saTrans = pc.addTransceiver(sAudio, { direction: "sendonly", streams: [stream] });
        screenAudioSender = saTrans.sender;
      }
      await renegotiateWithHost();
    }
  } catch (err) {
    if (err && err.name !== "NotAllowedError" && err.name !== "AbortError") {
      showToast("Error al compartir pantalla: " + (err.message || err), true);
    }
  }
};

els.masterVolume.oninput = () => {
  const val = parseInt(els.masterVolume.value, 10);
  masterVolume = val / 100;
  els.masterVolumeVal.textContent = `${val}%`;
  for (const e of remoteCards.values()) e.applyVol();
  for (const e of remoteScreens.values()) e.applyVol?.();
  unlockAllAudio();
};

els.btnUnlockAudio.onclick = unlockAllAudio;
document.addEventListener("pointerdown", unlockAllAudio);
els.btnSendChat.onclick = sendChat;
els.chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    sendChat();
  }
});

els.btnLeave.onclick = () => {
  returnGuestToLogin("Saliste de la reunión");
};

if (els.btnOpenJoin) {
  els.btnOpenJoin.onclick = () => {
    setJoinError("");
    setJoinStatus("");
    showGuestStep("choice");
    els.joinOverlay.classList.remove("hidden");
  };
}

document.querySelectorAll(".entry-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".entry-tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".entry-panel").forEach((p) => p.classList.toggle("active", p.id === `join-tab-${tab}`));
    setJoinError("");
  });
});

document.getElementById("btnToggleShortPass").onclick = (e) => {
  togglePasswordVisibility(els.shortPassIn, e.currentTarget);
};
if (els.btnToggleGuestModKey) {
  els.btnToggleGuestModKey.onclick = (e) => {
    togglePasswordVisibility(els.guestModKey, e.currentTarget);
  };
}

function normalizeGuestEmail(v) {
  return String(v || "").trim().toLowerCase();
}
function isValidEmailAddress(email) {
  const e = normalizeGuestEmail(email);
  const at = e.indexOf("@");
  if (at <= 0 || at !== e.lastIndexOf("@")) return false;
  const domain = e.slice(at + 1);
  return domain.includes(".") && !domain.startsWith(".") && !domain.endsWith(".") && !/\s/.test(e);
}
function showGuestStep(step) {
  if (els.guestStepChoice) els.guestStepChoice.classList.toggle("hidden", step !== "choice");
  if (els.guestStepLeft) els.guestStepLeft.classList.toggle("hidden", step !== "left");
  if (els.guestStepEmail) els.guestStepEmail.classList.toggle("hidden", step !== "email");
  if (els.guestStepConnect) els.guestStepConnect.classList.toggle("hidden", step !== "connect");
  if (els.guestStepGuest) els.guestStepGuest.classList.toggle("hidden", step !== "guest");
  const isModInvite = activeReservedInvite?.role === "mod";
  const isGuestInvite = activeReservedInvite?.role === "guest";
  if (els.guestPrejoinBox) {
    const showPJ = step === "connect" || step === "guest" || (step === "email" && isModInvite);
    els.guestPrejoinBox.classList.toggle("hidden", !showPJ);
    if (showPJ) syncLocalMediaUI();
  }
  const backGuestBtn = document.getElementById("btnGuestBackFromGuest");
  if (backGuestBtn) {
    backGuestBtn.style.display = isGuestInvite ? "none" : "";
  }
  const guestTopbar = document.getElementById("guestStepGuestTopbar");
  if (guestTopbar) {
    guestTopbar.classList.toggle("hidden", isGuestInvite);
  }
  const sitesSection = document.getElementById("landingSitesSection");
  if (sitesSection) {
    sitesSection.classList.toggle("hidden", step !== "choice");
  }
  const backEmailBtn = document.getElementById("btnGuestBackFromEmail");
  if (backEmailBtn) {
    backEmailBtn.style.display = isModInvite ? "none" : "";
  }
  const modKeyRow = document.getElementById("guestModKeyRow");
  if (modKeyRow) {
    modKeyRow.classList.toggle("hidden", isModInvite && Boolean(reservedModTokenValue));
  }
  const verifyEmailBtn = document.getElementById("btnGuestVerifyEmail");
  if (verifyEmailBtn) {
    verifyEmailBtn.textContent = (isModInvite && activeReservedInvite?.code)
      ? "🛡️ Entrar como moderador"
      : "Continuar →";
  }
  if (typeof renderGuestSavedRoomsUI === "function") {
    renderGuestSavedRoomsUI();
  }
  setJoinError("");
  setJoinStatus("");
}
if (els.btnPrejoinMic) els.btnPrejoinMic.onclick = () => els.btnMic?.click();
if (els.btnPrejoinCam) els.btnPrejoinCam.onclick = () => els.btnCam?.click();

function setGuestAuthMode(mode) {
  guestAuthMode = mode === "guest" ? "guest" : "email";
  localStorage.setItem("pydoit_guest_auth_mode", guestAuthMode);
  syncGuestModerationUI();
  if (typeof syncGuestReactionProfileIfNeeded === "function") {
    syncGuestReactionProfileIfNeeded();
  }
}
if (els.btnGuestModeEmail) {
  els.btnGuestModeEmail.onclick = () => {
    setGuestAuthMode("email");
    showGuestStep("email");
    els.guestEmail?.focus();
  };
}
if (els.btnGuestModeGuest) {
  els.btnGuestModeGuest.onclick = () => {
    setGuestAuthMode("guest");
    if (els.guestOnlyName && !els.guestOnlyName.value && els.guestName?.value) {
      els.guestOnlyName.value = els.guestName.value;
    }
    showGuestStep("guest");
    els.guestOnlyName?.focus();
  };
}
document.getElementById("btnGuestBackFromEmail")?.addEventListener("click", () => showGuestStep("choice"));
document.getElementById("btnGuestBackToEmail")?.addEventListener("click", () => showGuestStep("email"));
document.getElementById("btnGuestBackFromGuest")?.addEventListener("click", () => showGuestStep("choice"));
document.getElementById("btnToggleGuestOnlyPass")?.addEventListener("click", (e) => {
  togglePasswordVisibility(els.guestOnlyPass, e.currentTarget);
});

async function verifyAndAdvanceEmailGuest() {
  setGuestAuthMode("email");
  const { email, name } = readGuestProfile();
  if (!isValidEmailAddress(email)) {
    setJoinError("Escribe un correo electrónico válido.");
    els.guestEmail?.focus();
    return;
  }
  if (!name) {
    setJoinError("Escribe tu nombre para la llamada.");
    els.guestName?.focus();
    return;
  }
  if (els.guestVerifiedBadge) {
    els.guestVerifiedBadge.textContent = `📧 ${email}`;
  }
  if (typeof syncGuestReactionProfileIfNeeded === "function") {
    syncGuestReactionProfileIfNeeded();
  }
  if (activeReservedInvite?.role === "mod" && activeReservedInvite?.code) {
    const code = activeReservedInvite.code.trim();
    roomPassword = (els.shortPassIn?.value || activeReservedInvite.pass || "").trim();
    reservedModTokenValue = activeReservedInvite.modToken || reservedModTokenValue || "";
    const btn = document.getElementById("btnGuestVerifyEmail");
    if (btn) btn.disabled = true;
    setJoinError("");
    setJoinStatus("Conectando como moderador a la reunión reservada...");
    try {
      await joinViaShortCodeWithAutoWait(code, roomPassword, true);
    } catch (err) {
      setJoinStatus("");
      if (err?.message !== "__reserved_wait_cancelled__") setJoinError(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
    return;
  }
  showGuestStep("connect");
  els.shortCodeIn?.focus();
}
document.getElementById("btnGuestVerifyEmail")?.addEventListener("click", verifyAndAdvanceEmailGuest);
els.guestEmail?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verifyAndAdvanceEmailGuest(); } });
els.guestName?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verifyAndAdvanceEmailGuest(); } });
els.guestModKey?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); verifyAndAdvanceEmailGuest(); } });

async function joinAsOnlyGuestStep() {
  setGuestAuthMode("guest");
  const name = (els.guestOnlyName?.value || "").trim();
  const parsed = parseGuestReservedOrCodeInput(els.guestOnlyCode?.value);
  const code = parsed.code;
  roomPassword = (els.guestOnlyPass?.value || parsed.pass || "").trim();
  if (!name) {
    setJoinError("Escribe tu nombre de usuario.");
    els.guestOnlyName?.focus();
    return;
  }
  if (!code) {
    setJoinError("Escribe el código de la sala.");
    els.guestOnlyCode?.focus();
    return;
  }
  guestNameValue = name;
  guestEmailValue = "";
  guestModKeyValue = "";
  reservedModTokenValue = "";
  localStorage.setItem("pydoit_guest_name", name);
  if (typeof syncGuestReactionProfileIfNeeded === "function") {
    syncGuestReactionProfileIfNeeded();
  }
  syncLocalMediaUI();
  const btn = document.getElementById("btnGuestOnlyJoin");
  if (btn) btn.disabled = true;
  setJoinError("");
  const allowAutoWait = Boolean(activeReservedInvite && activeReservedInvite.code === code);
  setJoinStatus(allowAutoWait ? "Conectando a la reunión reservada..." : "Conectando como invitado...");
  try {
    await joinViaShortCodeWithAutoWait(code, roomPassword, allowAutoWait);
  } catch (err) {
    setJoinStatus("");
    if (err?.message !== "__reserved_wait_cancelled__") setJoinError(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}
document.getElementById("btnGuestOnlyJoin")?.addEventListener("click", joinAsOnlyGuestStep);
els.guestOnlyName?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); joinAsOnlyGuestStep(); } });
els.guestOnlyCode?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); joinAsOnlyGuestStep(); } });
els.guestOnlyPass?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); joinAsOnlyGuestStep(); } });

async function buildAndSendGuestModClaim() {
  if (!controlDC || controlDC.readyState !== "open") return;
  if (guestAuthMode === "guest") {
    modClaimSentForConn = true;
    sendControl({
      type: "mod-claim",
      from: selfId,
      name: guestNameValue,
      isGuest: true,
    });
    return;
  }
  if (!guestEmailValue) return;
  modClaimSentForConn = true;
  let modProof = "";
  let roomModProof = "";
  const secret = (guestModKeyValue || "").trim();
  if (secret && typeof PydoCrypto !== "undefined" && typeof PydoCrypto.makeRoomAuthProof === "function") {
    try {
      modProof = await PydoCrypto.makeRoomAuthProof(secret, `mod:${guestEmailValue}`, selfId);
    } catch (_) {
      modProof = "";
    }
  }
  const roomTok = (reservedModTokenValue || "").trim();
  if (roomTok && typeof PydoCrypto !== "undefined" && typeof PydoCrypto.makeRoomAuthProof === "function") {
    try {
      roomModProof = await PydoCrypto.makeRoomAuthProof(roomTok, "roommod", selfId);
    } catch (_) {
      roomModProof = "";
    }
  }
  sendControl({
    type: "mod-claim",
    from: selfId,
    name: guestNameValue,
    email: guestEmailValue,
    isGuest: false,
    modProof,
    roomModProof,
  });
}

function readGuestProfile() {
  const isGuest = guestAuthMode === "guest";
  const email = isGuest ? "" : normalizeGuestEmail(els.guestEmail ? els.guestEmail.value : guestEmailValue);
  const name = els.guestName.value.trim();
  guestModKeyValue = isGuest ? "" : (els.guestModKey ? els.guestModKey.value : guestModKeyValue).trim();
  if (els.cfgMyModKey && !isGuest && guestModKeyValue) els.cfgMyModKey.value = guestModKeyValue;
  const remember = !els.rememberGuestProfile || els.rememberGuestProfile.checked;
  guestEmailValue = isGuest ? "" : email;
  if (name) guestNameValue = name;
  if (remember) {
    if (!isGuest && email) localStorage.setItem("pydoit_guest_email", email);
    if (!isGuest) {
      if (guestModKeyValue) localStorage.setItem("pydoit_guest_mod_key", guestModKeyValue);
      else localStorage.removeItem("pydoit_guest_mod_key");
    }
    if (name) localStorage.setItem("pydoit_guest_name", name);
  } else {
    if (!isGuest) {
      localStorage.removeItem("pydoit_guest_email");
      localStorage.removeItem("pydoit_guest_mod_key");
    }
    localStorage.removeItem("pydoit_guest_name");
  }
  syncLocalMediaUI();
  return { isGuest, email, name };
}

els.btnJoinShort.onclick = async () => {
  const { isGuest, email, name } = readGuestProfile();
  const parsed = parseGuestReservedOrCodeInput(els.shortCodeIn.value);
  const code = parsed.code;
  roomPassword = (els.shortPassIn.value || parsed.pass || "").trim();
  if (parsed.role === "mod" && parsed.modToken) reservedModTokenValue = parsed.modToken;
  if (!isGuest && !isValidEmailAddress(email)) {
    setJoinError("Escribe un correo electrónico válido para iniciar sesión.");
    els.guestEmail?.focus();
    return;
  }
  if (!name) {
    setJoinError("Escribe tu nombre para entrar.");
    els.guestName.focus();
    return;
  }
  if (!code) {
    setJoinError("Escribe el código corto que te compartieron.");
    els.shortCodeIn.focus();
    return;
  }
  els.btnJoinShort.disabled = true;
  setJoinError("");
  const allowAutoWait = Boolean(activeReservedInvite && activeReservedInvite.code === code) || parsed.role === "mod";
  setJoinStatus("Conectando con la sala mediante enlace cifrado...");
  try {
    await joinViaShortCodeWithAutoWait(code, roomPassword, allowAutoWait);
  } catch (err) {
    setJoinStatus("");
    if (err?.message !== "__reserved_wait_cancelled__") setJoinError(err.message);
  } finally {
    els.btnJoinShort.disabled = false;
  }
};

els.shortCodeIn.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    els.btnJoinShort.click();
  }
});

els.btnGenAnswer.onclick = async () => {
  const { isGuest, email, name } = readGuestProfile();
  const offerTok = els.offerIn.value.trim();
  roomPassword = els.manualPassIn.value.trim();
  if (!isGuest && !isValidEmailAddress(email)) {
    setJoinError("Escribe un correo electrónico válido primero.");
    els.guestEmail?.focus();
    return;
  }
  if (!name) {
    setJoinError("Escribe tu nombre primero.");
    els.guestName.focus();
    return;
  }
  if (!offerTok) {
    setJoinError("Pega primero el código P2PMEET-OFFER: del anfitrión.");
    return;
  }
  els.btnGenAnswer.disabled = true;
  setJoinError("");
  setJoinStatus("Generando código de respuesta...");
  try {
    const ansTok = await generateManualAnswer(offerTok, roomPassword);
    els.answerOut.value = ansTok;
    els.btnCopyAnswer.disabled = false;
    setJoinStatus("Copia el código ANS y envíaselo al anfitrión para conectar.");
  } catch (err) {
    setJoinStatus("");
    setJoinError(err.message);
  } finally {
    els.btnGenAnswer.disabled = false;
  }
};

els.btnCopyAnswer.onclick = async () => {
  if (!els.answerOut.value) return;
  await navigator.clipboard.writeText(els.answerOut.value);
  const prev = els.btnCopyAnswer.textContent;
  els.btnCopyAnswer.textContent = "¡Copiado!";
  setTimeout(() => { els.btnCopyAnswer.textContent = prev; }, 1500);
};

if (els.guestEmail) els.guestEmail.value = guestEmailValue;
if (els.guestModKey && guestModKeyValue) els.guestModKey.value = guestModKeyValue;
const savedGuestName = localStorage.getItem("pydoit_guest_name") || "";
els.guestName.value = savedGuestName;
if (els.guestOnlyName) els.guestOnlyName.value = savedGuestName;
showGuestStep("choice");
function refreshStageLayout() {
  if (!els.stageSection || !els.videoGrid) return;
  els.stageSection.setAttribute("data-layout", currentLayoutMode);
  const visibleCards = Array.from(els.videoGrid.querySelectorAll(".video-card")).filter(
    (c) => c.style.display !== "none"
  );
  const fullScreenCards = visibleCards.filter(
    (c) => c.classList.contains("screen-card") && !c.classList.contains("is-compact")
  );
  const layoutCards = visibleCards.filter((c) => !c.classList.contains("is-compact"));
  els.stageSection.classList.toggle("has-screen", fullScreenCards.length > 0);
  els.stageSection.classList.toggle("single-tile", layoutCards.length <= 1);

  let featured = null;
  const globalSpotCard = spotlightPeerId
    ? (spotlightPeerId === selfId ? els.localCard : remoteCards.get(spotlightPeerId)?.card)
    : null;
  if (pinnedCardEl && layoutCards.includes(pinnedCardEl)) {
    featured = pinnedCardEl;
  } else if (fullScreenCards.length > 0) {
    featured = fullScreenCards[0];
  } else if (globalSpotCard && layoutCards.includes(globalSpotCard)) {
    featured = globalSpotCard;
  } else {
    featured =
      layoutCards.find((c) => c.id !== "localCard" && c.id !== "localScreenCard") ||
      layoutCards[0] ||
      null;
  }
  for (const c of visibleCards) {
    c.classList.toggle("is-featured", c === featured);
  }
  if (els.whiteboardCard && els.whiteboardCard.style.display !== "none" && typeof setWhiteboardToolsCollapsed === "function") {
    const wbIsFeatured = els.whiteboardCard.classList.contains("is-featured");
    if (wbLastFeaturedState !== wbIsFeatured) {
      wbLastFeaturedState = wbIsFeatured;
      setWhiteboardToolsCollapsed(!wbIsFeatured);
    }
  }
}

const screenControllers = new Map();

function setupScreenViewport(card, viewport, video, canvas, ownerId, isLocal = false) {
  const toolbar = document.createElement("div");
  toolbar.className = "screen-toolbar";

  const makeBtn = (txt, title) => {
    const b = document.createElement("button");
    b.className = "screen-tool-btn";
    b.type = "button";
    b.title = title;
    b.textContent = txt;
    return b;
  };
  const btnZoomOut = makeBtn("−", "Alejar");
  const btnZoomPct = makeBtn("100%", "Restablecer zoom");
  const btnZoomIn = makeBtn("+", "Acercar");
  const btnFit = makeBtn("Ajustar", "Alternar Ajustar / Llenar");
  const defaultCover = appSettings.screenFitDefault === "cover";
  viewport.classList.toggle("is-cover", defaultCover);
  btnFit.textContent = defaultCover ? "Llenar" : "Ajustar";
  const btnPointer = makeBtn("👆 Puntero", "Puntero láser en vivo");
  const btnDraw = makeBtn("✏️ Dibujar", "Dibujar temporalmente");
  const btnClear = makeBtn("🧹", "Limpiar trazos");
  const btnPiP = makeBtn("⧉ PiP", "Miniventana flotante");
  const btnFs = makeBtn("⛶", "Pantalla completa");
  toolbar.append(btnZoomOut, btnZoomPct, btnZoomIn, btnFit, btnPointer, btnDraw, btnClear, btnPiP, btnFs);
  card.appendChild(toolbar);

  const state = { zoom: 1, tx: 0, ty: 0, annotMode: "none", strokes: [], pointers: new Map(), animRunning: false };

  function applyTransform() {
    if (state.zoom <= 1) { state.zoom = 1; state.tx = 0; state.ty = 0; }
    const maxX = ((state.zoom - 1) * viewport.clientWidth) / 2;
    const maxY = ((state.zoom - 1) * viewport.clientHeight) / 2;
    state.tx = Math.max(-maxX, Math.min(maxX, state.tx));
    state.ty = Math.max(-maxY, Math.min(maxY, state.ty));
    const tr = `translate(${state.tx}px, ${state.ty}px) scale(${state.zoom})`;
    video.style.transform = tr;
    canvas.style.transform = tr;
    btnZoomPct.textContent = `${Math.round(state.zoom * 100)}%`;
    viewport.classList.toggle("can-pan", state.zoom > 1 && state.annotMode === "none");
  }
  function setZoom(next) { state.zoom = Math.max(1, Math.min(3, Math.round(next * 100) / 100)); applyTransform(); }
  function setAnnotMode(mode) {
    state.annotMode = state.annotMode === mode ? "none" : mode;
    btnPointer.classList.toggle("active", state.annotMode === "pointer");
    btnDraw.classList.toggle("active", state.annotMode === "draw");
    viewport.classList.toggle("annot-mode", state.annotMode !== "none");
    applyTransform();
  }

  btnZoomOut.onclick = (e) => { e.stopPropagation(); setZoom(state.zoom - 0.25); };
  btnZoomIn.onclick = (e) => { e.stopPropagation(); setZoom(state.zoom + 0.25); };
  btnZoomPct.onclick = (e) => { e.stopPropagation(); setZoom(1); };
  btnFit.onclick = (e) => {
    e.stopPropagation();
    const cover = viewport.classList.toggle("is-cover");
    btnFit.textContent = cover ? "Llenar" : "Ajustar";
  };
  btnPointer.onclick = (e) => { e.stopPropagation(); setAnnotMode("pointer"); };
  btnDraw.onclick = (e) => { e.stopPropagation(); setAnnotMode("draw"); };
  btnClear.onclick = (e) => {
    e.stopPropagation();
    state.strokes = [];
    drawFrame();
    sendScreenAnnot(ownerId, { action: "clear", x: 0, y: 0 });
  };
  btnPiP.onclick = async (e) => {
    e.stopPropagation();
    try {
      if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
      else if (document.pictureInPictureEnabled && video.requestPictureInPicture) await video.requestPictureInPicture();
      else showToast("Tu navegador no permite Miniventana aquí");
    } catch (err) { showToast("No se pudo abrir Miniventana: " + err.message); }
  };
  btnFs.onclick = (e) => {
    e.stopPropagation();
    if (document.fullscreenElement === card) document.exitFullscreen?.().catch(() => { });
    else card.requestFullscreen?.().catch(() => { });
  };

  viewport.addEventListener("wheel", (e) => {
    if (e.ctrlKey || state.zoom > 1) { e.preventDefault(); setZoom(state.zoom + (e.deltaY < 0 ? 0.2 : -0.2)); }
  }, { passive: false });
  viewport.addEventListener("dblclick", (e) => {
    if (state.annotMode !== "none") return;
    e.stopPropagation();
    setZoom(state.zoom > 1 ? 1 : 1.75);
  });

  let panning = false, panStartX = 0, panStartY = 0, panOrigX = 0, panOrigY = 0;
  viewport.addEventListener("pointerdown", (e) => {
    if (state.annotMode !== "none" || state.zoom <= 1) return;
    panning = true; panStartX = e.clientX; panStartY = e.clientY; panOrigX = state.tx; panOrigY = state.ty;
    viewport.classList.add("is-panning");
    viewport.setPointerCapture?.(e.pointerId);
  });
  viewport.addEventListener("pointermove", (e) => {
    if (!panning) return;
    state.tx = panOrigX + (e.clientX - panStartX);
    state.ty = panOrigY + (e.clientY - panStartY);
    applyTransform();
  });
  viewport.addEventListener("pointerup", () => { panning = false; viewport.classList.remove("is-panning"); });

  function toNormalized(clientX, clientY) {
    const cr = video.getBoundingClientRect();
    const localX = (clientX - cr.left) / state.zoom;
    const localY = (clientY - cr.top) / state.zoom;
    const baseW = cr.width / state.zoom;
    const baseH = cr.height / state.zoom;
    const vw = video.videoWidth || baseW || 16;
    const vh = video.videoHeight || baseH || 9;
    const cover = viewport.classList.contains("is-cover");
    const sc = cover ? Math.max(baseW / vw, baseH / vh) : Math.min(baseW / vw, baseH / vh);
    const rw = vw * sc, rh = vh * sc;
    const rx = (baseW - rw) / 2, ry = (baseH - rh) / 2;
    return { x: Math.max(0, Math.min(1, (localX - rx) / rw)), y: Math.max(0, Math.min(1, (localY - ry) / rh)) };
  }

  let drawing = false, lastPt = null, lastPointerSent = 0;
  canvas.addEventListener("pointerdown", (e) => {
    if (state.annotMode !== "draw") return;
    e.stopPropagation();
    drawing = true; lastPt = toNormalized(e.clientX, e.clientY);
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (state.annotMode === "pointer") {
      const now = performance.now();
      const pt = toNormalized(e.clientX, e.clientY);
      state.addAnnotation({ from: selfId, name: guestNameValue, annot: { action: "pointer", x: pt.x, y: pt.y } });
      if (now - lastPointerSent > 45) { lastPointerSent = now; sendScreenAnnot(ownerId, { action: "pointer", x: pt.x, y: pt.y }); }
      return;
    }
    if (state.annotMode === "draw" && drawing && lastPt) {
      const pt = toNormalized(e.clientX, e.clientY);
      const annot = { action: "stroke", x: lastPt.x, y: lastPt.y, x2: pt.x, y2: pt.y, color: "#38bdf8" };
      state.addAnnotation({ from: selfId, name: guestNameValue, annot });
      sendScreenAnnot(ownerId, annot);
      lastPt = pt;
    }
  });
  canvas.addEventListener("pointerup", () => { drawing = false; lastPt = null; });

  function drawFrame() {
    const w = canvas.clientWidth || viewport.clientWidth || 640;
    const h = canvas.clientHeight || viewport.clientHeight || 360;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    const vw = video.videoWidth || w || 16, vh = video.videoHeight || h || 9;
    const cover = viewport.classList.contains("is-cover");
    const sc = cover ? Math.max(w / vw, h / vh) : Math.min(w / vw, h / vh);
    const rw = vw * sc, rh = vh * sc, rx = (w - rw) / 2, ry = (h - rh) / 2;
    const now = Date.now();
    state.strokes = state.strokes.filter((s) => now - s.ts < 4200);
    for (const s of state.strokes) {
      ctx.strokeStyle = s.color || "#38bdf8";
      ctx.globalAlpha = Math.max(0, 1 - (now - s.ts) / 4200);
      ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(rx + s.x * rw, ry + s.y * rh); ctx.lineTo(rx + s.x2 * rw, ry + s.y2 * rh); ctx.stroke();
    }
    for (const [id, ptr] of state.pointers.entries()) {
      if (now - ptr.ts > 1800) { state.pointers.delete(id); continue; }
      const px = rx + ptr.x * rw, py = ry + ptr.y * rh;
      ctx.globalAlpha = Math.max(0, 1 - (now - ptr.ts) / 1800);
      ctx.fillStyle = "#f43f5e"; ctx.beginPath(); ctx.arc(px, py, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();
      if (ptr.name) {
        ctx.font = "600 11px system-ui, sans-serif"; ctx.fillStyle = "rgba(12,16,23,0.85)";
        const tw = ctx.measureText(ptr.name).width;
        ctx.fillRect(px + 10, py - 9, tw + 10, 18); ctx.fillStyle = "#f8fafc"; ctx.fillText(ptr.name, px + 15, py + 4);
      }
    }
    ctx.globalAlpha = 1;
    if (state.strokes.length > 0 || state.pointers.size > 0) requestAnimationFrame(drawFrame);
    else state.animRunning = false;
  }

  state.addAnnotation = (cm) => {
    const a = cm.annot;
    if (!a) return;
    if (a.action === "clear") { state.strokes = []; drawFrame(); return; }
    if (a.action === "pointer") state.pointers.set(cm.from || "peer", { x: a.x, y: a.y, name: cm.name || "", ts: Date.now() });
    else if (a.action === "stroke") state.strokes.push({ x: a.x, y: a.y, x2: a.x2, y2: a.y2, color: a.color, ts: Date.now() });
    if (!state.animRunning) { state.animRunning = true; requestAnimationFrame(drawFrame); }
  };

  screenControllers.set(isLocal ? "local" : ownerId, state);
  return state;
}

function sendScreenAnnot(targetOwnerId, annot) {
  const targetId = targetOwnerId && targetOwnerId !== "local" ? targetOwnerId : selfId;
  sendControl({ type: "screen-annot", from: selfId, name: guestNameValue, annot: { ...annot, targetId } });
}

function handleIncomingScreenAnnotation(cm) {
  if (!cm || !cm.annot) return;
  const target = cm.annot.targetId;
  if (target === selfId) screenControllers.get("local")?.addAnnotation(cm);
  const remoteEntry = target ? remoteScreens.get(target) : null;
  if (remoteEntry?.controller) { remoteEntry.controller.addAnnotation(cm); return; }
  for (const e of remoteScreens.values()) e.controller?.addAnnotation(cm);
}

setupScreenViewport(
  els.localScreenCard,
  els.localScreenCard.querySelector(".screen-viewport"),
  els.localScreenVideo,
  els.localScreenCanvas,
  "local",
  true
);

document.getElementById("btnToggleLocalPreview").onclick = () => {
  const compact = els.localScreenCard.classList.toggle("is-compact");
  document.getElementById("btnToggleLocalPreview").textContent = compact ? "Ver vista previa" : "Ocultar vista previa";
  refreshStageLayout();
};
document.getElementById("btnCollapseLocalPreview").onclick = () => {
  els.localScreenCard.classList.add("is-compact");
  document.getElementById("btnToggleLocalPreview").textContent = "Ver vista previa";
  refreshStageLayout();
};
document.getElementById("btnCompactStopShare").onclick = () => els.btnScreen.click();

function setLayoutMode(mode) {
  currentLayoutMode = mode || "auto";
  localStorage.setItem("pydoit_guest_layout", currentLayoutMode);
  if (currentLayoutMode === "conversations" && els.chatDetails) {
    els.chatDetails.open = true;
  }
  document.querySelectorAll(".layout-option").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.layoutMode === currentLayoutMode);
  });
  refreshStageLayout();
}

if (els.chatDetails) {
  els.chatDetails.addEventListener("toggle", () => {
    if (els.chatDetails.open) {
      unreadStageChat = 0;
      if (els.chatStageBadge) {
        els.chatStageBadge.style.display = "none";
        els.chatStageBadge.textContent = "0";
      }
      els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
    }
  });
}

els.btnLayout.onclick = () => els.layoutModal.classList.remove("hidden");
document.getElementById("btnCloseLayoutModal").onclick = () => els.layoutModal.classList.add("hidden");
els.layoutModal.onclick = (ev) => {
  if (ev.target === els.layoutModal) els.layoutModal.classList.add("hidden");
};
document.querySelectorAll(".layout-option").forEach((btn) => {
  btn.addEventListener("click", () => {
    setLayoutMode(btn.dataset.layoutMode);
    els.layoutModal.classList.add("hidden");
  });
});

setLayoutMode(currentLayoutMode);
syncLocalMediaUI();

function syncRaisedHandsUI() {
  const ordered = Array.from(raisedHandPeers.entries())
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map((e) => e[0]);

  const selfIdx = ordered.indexOf(selfId);
  localHandRaised = selfIdx >= 0;
  els.btnRaiseHand.classList.toggle("is-hand-up", localHandRaised);
  els.btnRaiseHandLabel.textContent = localHandRaised ? "Bajar mano" : "Levantar mano";
  els.localCard.classList.toggle("hand-raised", localHandRaised);
  if (localHandRaised) {
    els.localHandBadge.textContent = `✋ #${selfIdx + 1}`;
    els.localHandBadge.style.display = "block";
  } else {
    els.localHandBadge.style.display = "none";
  }

  for (const [peerId, entry] of remoteCards.entries()) {
    const idx = ordered.indexOf(peerId);
    const up = idx >= 0;
    entry.card.classList.toggle("hand-raised", up);
    if (entry.handBadge) {
      entry.handBadge.textContent = up ? `✋ #${idx + 1}` : "";
      entry.handBadge.style.display = up ? "block" : "none";
    }
    if (entry.btnModLowerHand) {
      entry.btnModLowerHand.style.display = (up && canGuestModerate()) ? "inline-flex" : "none";
    }
  }
  syncLocalMediaUI();
}

els.btnRaiseHand.onclick = () => {
  const next = !localHandRaised;
  if (next) raisedHandPeers.set(selfId, Date.now());
  else raisedHandPeers.delete(selfId);
  syncRaisedHandsUI();
  sendControl({ type: "hand", from: selfId, name: guestNameValue, raised: next, ts: Date.now() });
};

// --- Collaborative Whiteboard (Layered Vector + Shapes + Pages + Lock + Cursors) ---
const wbBgCtx = els.wbBgCanvas.getContext("2d");
const wbDrawCtx = els.wbDrawCanvas.getContext("2d");
const wbCursorCtx = els.wbCursorCanvas.getContext("2d");

function setWhiteboardToolsCollapsed(collapsed) {
  wbToolsCollapsed = Boolean(collapsed);
  if (els.whiteboardCard) els.whiteboardCard.classList.toggle("wb-tools-collapsed", wbToolsCollapsed);
  if (els.btnWbToolsToggle) {
    els.btnWbToolsToggle.setAttribute("aria-expanded", wbToolsCollapsed ? "false" : "true");
    els.btnWbToolsToggle.textContent = wbToolsCollapsed ? "🛠️ Herramientas ▸" : "🛠️ Herramientas ▾";
  }
}
if (els.btnWbToolsToggle) {
  els.btnWbToolsToggle.onclick = (e) => { e.stopPropagation(); setWhiteboardToolsCollapsed(!wbToolsCollapsed); };
}

function wbPeerColor(id) {
  const s = String(id || "x");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return WB_CURSOR_PALETTE[h % WB_CURSOR_PALETTE.length];
}
function wbGenOpId() {
  return `${selfId || "g"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
function isWbHost() {
  return Boolean(selfId && hostPeerId && selfId === hostPeerId);
}
function canEditWhiteboard() {
  return !wbLocked || isWbHost();
}
function ensureWbPageSlot(idx) {
  const target = Math.max(0, Math.min(19, idx || 0));
  while (wbPagesOps.length <= target) wbPagesOps.push([]);
  while (wbRedoStacks.length <= target) wbRedoStacks.push([]);
  if (target + 1 > wbPageCount) wbPageCount = target + 1;
}

function renderWhiteboardBg() {
  const w = WB_WIDTH, h = WB_HEIGHT, dark = wbBgMode === "dark";
  wbBgCtx.fillStyle = dark ? "#0f172a" : "#f8fafc";
  wbBgCtx.fillRect(0, 0, w, h);
  if (wbBgMode === "grid" || wbBgMode === "dark") {
    wbBgCtx.strokeStyle = dark ? "rgba(148, 163, 184, 0.14)" : "#e2e8f0";
    wbBgCtx.lineWidth = 1;
    wbBgCtx.beginPath();
    for (let x = 40; x < w; x += 40) { wbBgCtx.moveTo(x, 0); wbBgCtx.lineTo(x, h); }
    for (let y = 40; y < h; y += 40) { wbBgCtx.moveTo(0, y); wbBgCtx.lineTo(w, y); }
    wbBgCtx.stroke();
  } else if (wbBgMode === "dots") {
    wbBgCtx.fillStyle = "#cbd5e1";
    for (let x = 28; x < w; x += 32) {
      for (let y = 28; y < h; y += 32) {
        wbBgCtx.beginPath(); wbBgCtx.arc(x, y, 1.8, 0, Math.PI * 2); wbBgCtx.fill();
      }
    }
  }
}

function drawWbArrowHead(ctx, x1, y1, x2, y2, size) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(12, size * 3.2);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

function drawWhiteboardOpOnCtx(ctx, op) {
  const w = WB_WIDTH, h = WB_HEIGHT;
  const x1 = (op.x || 0) * w, y1 = (op.y || 0) * h;
  const x2 = (op.x2 ?? op.x ?? 0) * w, y2 = (op.y2 ?? op.y ?? 0) * h;
  const width = op.width || 5, color = op.color || "#0f172a";

  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (op.action === "eraser") {
    ctx.globalCompositeOperation = "destination-out";
    ctx.strokeStyle = "#000000"; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  } else if (op.action === "stroke" || op.action === "highlighter") {
    ctx.globalAlpha = op.action === "highlighter" ? (op.alpha || 0.34) : (op.alpha || 1);
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  } else if (op.action === "line") {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  } else if (op.action === "arrow") {
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    drawWbArrowHead(ctx, x1, y1, x2, y2, width);
  } else if (op.action === "rect") {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (op.action === "circle") {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.max(1, Math.abs(x2 - x1) / 2), Math.max(1, Math.abs(y2 - y1) / 2), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (op.action === "text" && op.text) {
    const fontSize = Math.max(18, Math.round(width * 4.4));
    ctx.fillStyle = color;
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(op.text, x1, y1);
  } else if (op.action === "image" && op.data) {
    let img = wbImageCache.get(op.data);
    if (!img) {
      img = new Image(); img.onload = () => renderWhiteboardDraw(); img.src = op.data;
      wbImageCache.set(op.data, img);
    }
    if (img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, x1, y1, Math.max(24, x2 - x1), Math.max(24, y2 - y1));
    }
  }
  ctx.restore();
}

function renderWhiteboardDraw() {
  wbDrawCtx.clearRect(0, 0, WB_WIDTH, WB_HEIGHT);
  ensureWbPageSlot(wbPageIdx);
  for (const op of (wbPagesOps[wbPageIdx] || [])) drawWhiteboardOpOnCtx(wbDrawCtx, op);
}

function renderWhiteboardOverlay() {
  wbCursorCtx.clearRect(0, 0, WB_WIDTH, WB_HEIGHT);
  if (wbDrawing && wbStartPt && wbPreviewPt && ["line", "arrow", "rect", "circle"].includes(wbTool)) {
    wbCursorCtx.save(); wbCursorCtx.setLineDash([7, 5]);
    drawWhiteboardOpOnCtx(wbCursorCtx, {
      action: wbTool, x: wbStartPt.x, y: wbStartPt.y, x2: wbPreviewPt.x, y2: wbPreviewPt.y,
      color: wbColor, width: parseFloat(els.wbSize?.value) || 5,
    });
    wbCursorCtx.restore();
  }
  const now = Date.now();
  for (const [peerId, cur] of wbCursors.entries()) {
    if (now - cur.ts > 3400) { wbCursors.delete(peerId); continue; }
    const cx = cur.x * WB_WIDTH, cy = cur.y * WB_HEIGHT;
    wbCursorCtx.save();
    wbCursorCtx.fillStyle = cur.color; wbCursorCtx.strokeStyle = "#fff"; wbCursorCtx.lineWidth = 2;
    wbCursorCtx.beginPath(); wbCursorCtx.arc(cx, cy, 5.5, 0, Math.PI * 2); wbCursorCtx.fill(); wbCursorCtx.stroke();
    const label = cur.name || "Participante";
    wbCursorCtx.font = "600 13px system-ui, sans-serif";
    const tw = wbCursorCtx.measureText(label).width;
    const px = Math.min(WB_WIDTH - tw - 16, cx + 10), py = Math.max(6, cy + 10);
    wbCursorCtx.fillStyle = "rgba(15, 23, 42, 0.86)";
    wbCursorCtx.beginPath();
    wbCursorCtx.roundRect?.(px, py, tw + 12, 22, 6);
    if (!wbCursorCtx.roundRect) wbCursorCtx.rect(px, py, tw + 12, 22);
    wbCursorCtx.fill();
    wbCursorCtx.fillStyle = "#f8fafc"; wbCursorCtx.textBaseline = "middle";
    wbCursorCtx.fillText(label, px + 6, py + 11);
    wbCursorCtx.restore();
  }
}
setInterval(() => {
  if (wbCursors.size > 0 && els.whiteboardCard.style.display !== "none") renderWhiteboardOverlay();
}, 500);

function syncWhiteboardPagesUI() {
  if (els.wbPageLabel) els.wbPageLabel.textContent = `${wbPageIdx + 1} / ${wbPageCount}`;
  if (els.btnWbPrevPage) els.btnWbPrevPage.disabled = wbPageIdx <= 0 || !canEditWhiteboard();
  if (els.btnWbNextPage) els.btnWbNextPage.disabled = wbPageIdx >= wbPageCount - 1 || !canEditWhiteboard();
}

function canCloseWhiteboard() {
  return canGuestModerate();
}

function syncWhiteboardLockUI() {
  const canEdit = canEditWhiteboard();
  const canClose = canCloseWhiteboard();
  const isOpen = els.whiteboardCard && els.whiteboardCard.style.display !== "none";
  els.whiteboardCard.classList.toggle("is-locked-guest", !canEdit);
  if (els.btnWbClose) els.btnWbClose.style.display = canClose ? "" : "none";
  if (els.btnWhiteboardLabel) {
    els.btnWhiteboardLabel.textContent = isOpen ? (canClose ? "Cerrar pizarra" : "Pizarra activa") : "Pizarra";
  }
  if (els.btnWbLock) {
    els.btnWbLock.textContent = wbLocked ? "🔒 Solo host" : "🔓 Todos";
    els.btnWbLock.classList.toggle("active", wbLocked);
    els.btnWbLock.disabled = !isWbHost();
  }
  if (els.wbLockBadge) {
    els.wbLockBadge.textContent = wbLocked ? "Solo anfitrión" : "En vivo";
    els.wbLockBadge.className = wbLocked ? "tag" : "tag host";
  }
  if (els.wbStatusNote) {
    els.wbStatusNote.textContent = !canEdit
      ? "Modo lectura · Solo el anfitrión puede editar"
      : "Pizarra colaborativa · Ctrl+Z deshacer · Ctrl+V pegar imagen";
  }
  document.querySelectorAll(".wb-tool, .wb-color").forEach((b) => { b.disabled = !canEdit; });
  [els.wbSize, els.wbBg, els.btnWbImage, els.btnWbUndo, els.btnWbRedo, els.btnWbClear, els.btnWbAddPage].forEach((el) => {
    if (el) el.disabled = !canEdit;
  });
  syncWhiteboardPagesUI();
}

function resetWhiteboardState() {
  wbPageIdx = 0; wbPageCount = 1; wbPagesOps = [[]]; wbRedoStacks = [[]];
  wbBgMode = "white"; wbLocked = false; wbCursors.clear();
  wbLastFeaturedState = null;
  if (els.wbBg) els.wbBg.value = "white";
  renderWhiteboardBg(); renderWhiteboardDraw(); renderWhiteboardOverlay();
  setWhiteboardVisible(false, false);
}

renderWhiteboardBg();
syncWhiteboardLockUI();

function sendWhiteboardOp(op) {
  sendControl({ type: "wb", from: selfId, name: guestNameValue, wb: op });
}

function setWhiteboardVisible(visible, broadcast = false) {
  if (!visible && broadcast && !canCloseWhiteboard()) {
    showToast("Solo el Host y los moderadores pueden cerrar la pizarra", true);
    return;
  }
  if (!visible) wbLastFeaturedState = null;
  els.whiteboardCard.style.display = visible ? "flex" : "none";
  els.btnWhiteboard.classList.toggle("is-sharing", visible);
  if (!visible && pinnedCardEl === els.whiteboardCard) pinnedCardEl = null;
  if (!visible && els.wbTextInput) els.wbTextInput.style.display = "none";
  refreshStageLayout();
  syncWhiteboardLockUI();
  if (broadcast) sendWhiteboardOp({ action: visible ? "open" : "close" });
}

function handleIncomingWhiteboard(cm) {
  const op = cm?.wb;
  if (!op) return;
  if (op.action === "open" || op.action === "close" || op.action === "lock" || op.action === "clear") {
    sendControl({ type: "client-log", from: selfId, text: `WB recibido: ${op.action}` });
  }
  if (op.action === "cursor") {
    if (cm.from && cm.from !== selfId) {
      wbCursors.set(cm.from, {
        x: op.x || 0, y: op.y || 0,
        name: cm.name || getRemoteDisplayName(cm.from),
        color: wbPeerColor(cm.from), ts: Date.now(),
      });
      renderWhiteboardOverlay();
    }
    return;
  }
  if (op.action === "open") {
    setWhiteboardVisible(true, false);
    if (cm.from && cm.from !== selfId) showToast(`🎨 ${cm.name || getRemoteDisplayName(cm.from)} abrió la pizarra`);
    return;
  }
  if (op.action === "close") { setWhiteboardVisible(false, false); return; }
  if (op.action === "lock") { wbLocked = Boolean(op.locked); syncWhiteboardLockUI(); return; }
  if (op.action === "bg") {
    wbBgMode = op.bg || "white";
    if (els.wbBg) els.wbBg.value = wbBgMode;
    renderWhiteboardBg();
    return;
  }
  if (op.action === "page") {
    if (typeof op.pages === "number" && op.pages >= 1) wbPageCount = Math.max(wbPageCount, Math.min(20, op.pages));
    wbPageIdx = Math.max(0, Math.min(19, op.page || 0));
    ensureWbPageSlot(wbPageIdx); syncWhiteboardPagesUI(); renderWhiteboardDraw();
    return;
  }
  if (op.action === "clear") {
    const p = op.page || 0; ensureWbPageSlot(p); wbPagesOps[p] = [];
    if (p === wbPageIdx) renderWhiteboardDraw();
    return;
  }
  if (op.action === "undo") {
    const p = op.page || 0; ensureWbPageSlot(p);
    wbPagesOps[p] = op.id ? wbPagesOps[p].filter((h) => h.id !== op.id) : (wbPagesOps[p].pop(), wbPagesOps[p]);
    if (p === wbPageIdx) renderWhiteboardDraw();
    return;
  }
  if (els.whiteboardCard.style.display === "none") setWhiteboardVisible(true, false);
  const p = op.page || 0;
  ensureWbPageSlot(p);
  wbPagesOps[p].push(op);
  if (p === wbPageIdx) drawWhiteboardOpOnCtx(wbDrawCtx, op);
  syncWhiteboardPagesUI();
}

function wbPoint(ev) {
  const rect = els.wbCursorCanvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height)),
  };
}
function selectWhiteboardTool(tool) {
  wbTool = tool || "pen";
  document.querySelectorAll(".wb-tool").forEach((b) => b.classList.toggle("active", b.dataset.wbTool === wbTool));
  if (els.wbTextInput && wbTool !== "text") els.wbTextInput.style.display = "none";
}
function commitWhiteboardText(pt, rawText) {
  const text = String(rawText || "").trim();
  if (!text || !canEditWhiteboard()) return;
  const op = { action: "text", id: wbGenOpId(), page: wbPageIdx, x: pt.x, y: pt.y, color: wbColor, width: parseFloat(els.wbSize?.value) || 5, text };
  ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
  drawWhiteboardOpOnCtx(wbDrawCtx, op); sendWhiteboardOp(op);
}
function openWhiteboardTextPrompt(pt) {
  if (!els.wbTextInput) return;
  wbPendingTextPt = pt; els.wbTextInput.value = "";
  els.wbTextInput.style.left = `${Math.min(82, pt.x * 100)}%`;
  els.wbTextInput.style.top = `${Math.min(88, pt.y * 100)}%`;
  els.wbTextInput.style.display = "block";
  setTimeout(() => els.wbTextInput.focus(), 10);
}
if (els.wbTextInput) {
  els.wbTextInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault(); const pt = wbPendingTextPt || { x: 0.1, y: 0.1 }; const v = els.wbTextInput.value;
      els.wbTextInput.style.display = "none"; wbPendingTextPt = null; commitWhiteboardText(pt, v);
    } else if (e.key === "Escape") { els.wbTextInput.style.display = "none"; wbPendingTextPt = null; }
  });
  els.wbTextInput.addEventListener("blur", () => {
    if (els.wbTextInput.style.display !== "none" && wbPendingTextPt) {
      const pt = wbPendingTextPt; const v = els.wbTextInput.value;
      els.wbTextInput.style.display = "none"; wbPendingTextPt = null; commitWhiteboardText(pt, v);
    }
  });
}

function wbUndo() {
  if (!canEditWhiteboard()) return;
  ensureWbPageSlot(wbPageIdx);
  const ops = wbPagesOps[wbPageIdx];
  if (!ops || ops.length === 0) return;
  const targetId = ops[ops.length - 1].id || "";
  const popped = [];
  if (targetId) {
    wbPagesOps[wbPageIdx] = ops.filter((o) => (o.id === targetId ? (popped.push(o), false) : true));
  } else { popped.push(ops.pop()); }
  wbRedoStacks[wbPageIdx].push(popped);
  renderWhiteboardDraw(); sendWhiteboardOp({ action: "undo", id: targetId, page: wbPageIdx });
}
function wbRedo() {
  if (!canEditWhiteboard()) return;
  ensureWbPageSlot(wbPageIdx);
  const group = wbRedoStacks[wbPageIdx].pop();
  if (!group || group.length === 0) return;
  for (const op of group) { wbPagesOps[wbPageIdx].push(op); drawWhiteboardOpOnCtx(wbDrawCtx, op); sendWhiteboardOp(op); }
}
function handleWhiteboardImageFile(file) {
  if (!file || !canEditWhiteboard()) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 640 / img.width, 400 / img.height);
      const cw = Math.max(32, Math.round(img.width * scale)), ch = Math.max(32, Math.round(img.height * scale));
      const off = document.createElement("canvas"); off.width = cw; off.height = ch;
      off.getContext("2d").drawImage(img, 0, 0, cw, ch);
      let dataUrl = off.toDataURL("image/webp", 0.78);
      if (dataUrl.length > 48000 || !dataUrl.startsWith("data:image/webp")) dataUrl = off.toDataURL("image/jpeg", 0.68);
      if (dataUrl.length > 56000) dataUrl = off.toDataURL("image/jpeg", 0.45);
      const normW = Math.min(0.68, cw / WB_WIDTH), normH = Math.min(0.72, (cw / WB_WIDTH) * (ch / cw) * (WB_WIDTH / WB_HEIGHT));
      const x1 = (1 - normW) / 2, y1 = (1 - normH) / 2;
      const op = { action: "image", id: wbGenOpId(), page: wbPageIdx, x: x1, y: y1, x2: x1 + normW, y2: y1 + normH, data: dataUrl };
      ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
      wbImageCache.set(dataUrl, img); renderWhiteboardDraw(); sendWhiteboardOp(op);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

els.wbCursorCanvas.addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  if (!canEditWhiteboard()) { showToast("🔒 La pizarra está bloqueada solo para el anfitrión"); return; }
  const pt = wbPoint(e);
  if (wbTool === "text") { openWhiteboardTextPrompt(pt); return; }
  wbDrawing = true; wbStartPt = pt; wbLastPt = pt; wbPreviewPt = pt; wbCurrentOpId = wbGenOpId();
  els.wbCursorCanvas.setPointerCapture?.(e.pointerId);
});
els.wbCursorCanvas.addEventListener("pointermove", (e) => {
  const pt = wbPoint(e);
  const now = Date.now();
  if (now - wbLastCursorSentAt > 55) { wbLastCursorSentAt = now; sendWhiteboardOp({ action: "cursor", x: pt.x, y: pt.y }); }
  if (!wbDrawing || !wbLastPt || !canEditWhiteboard()) return;
  if (["line", "arrow", "rect", "circle"].includes(wbTool)) { wbPreviewPt = pt; renderWhiteboardOverlay(); return; }
  const baseSize = parseFloat(els.wbSize?.value) || 5;
  const action = wbTool === "eraser" ? "eraser" : (wbTool === "highlighter" ? "highlighter" : "stroke");
  const op = {
    action, id: wbCurrentOpId, page: wbPageIdx, x: wbLastPt.x, y: wbLastPt.y, x2: pt.x, y2: pt.y,
    color: wbColor, width: action === "eraser" ? baseSize * 3.4 : (action === "highlighter" ? baseSize * 3.2 : baseSize),
    alpha: action === "highlighter" ? 0.34 : 1,
  };
  ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
  drawWhiteboardOpOnCtx(wbDrawCtx, op); sendWhiteboardOp(op); wbLastPt = pt;
});
els.wbCursorCanvas.addEventListener("pointerup", (e) => {
  if (!wbDrawing) return;
  const pt = wbPoint(e);
  if (canEditWhiteboard() && wbStartPt && ["line", "arrow", "rect", "circle"].includes(wbTool) && Math.hypot(pt.x - wbStartPt.x, pt.y - wbStartPt.y) > 0.005) {
    const op = { action: wbTool, id: wbCurrentOpId || wbGenOpId(), page: wbPageIdx, x: wbStartPt.x, y: wbStartPt.y, x2: pt.x, y2: pt.y, color: wbColor, width: parseFloat(els.wbSize?.value) || 5 };
    ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
    drawWhiteboardOpOnCtx(wbDrawCtx, op); sendWhiteboardOp(op);
  }
  wbDrawing = false; wbStartPt = null; wbLastPt = null; wbPreviewPt = null; renderWhiteboardOverlay();
});
els.whiteboardCard.onclick = (ev) => {
  if (ev.target.closest("button, select, input, .wb-toolbar, .wb-canvas-wrap")) return;
  pinnedCardEl = els.whiteboardCard; refreshStageLayout();
};

document.querySelectorAll(".wb-tool").forEach((btn) => {
  btn.addEventListener("click", (e) => { e.stopPropagation(); selectWhiteboardTool(btn.dataset.wbTool); });
});
document.querySelectorAll(".wb-color").forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation(); wbColor = btn.dataset.color;
    if (wbTool === "eraser") selectWhiteboardTool("pen");
    document.querySelectorAll(".wb-color").forEach((b) => b.classList.toggle("active", b === btn));
  });
});
if (els.wbBg) {
  els.wbBg.onchange = () => {
    if (!canEditWhiteboard()) return;
    wbBgMode = els.wbBg.value || "white";
    if (wbBgMode === "dark" && wbColor === "#0f172a") {
      wbColor = "#ffffff"; document.querySelectorAll(".wb-color").forEach((b) => b.classList.toggle("active", b.dataset.color === "#ffffff"));
    } else if (wbBgMode !== "dark" && wbColor === "#ffffff") {
      wbColor = "#0f172a"; document.querySelectorAll(".wb-color").forEach((b) => b.classList.toggle("active", b.dataset.color === "#0f172a"));
    }
    renderWhiteboardBg(); sendWhiteboardOp({ action: "bg", bg: wbBgMode });
  };
}
if (els.btnWbImage && els.wbImageInput) {
  els.btnWbImage.onclick = (e) => { e.stopPropagation(); if (canEditWhiteboard()) els.wbImageInput.click(); };
  els.wbImageInput.onchange = () => { const f = els.wbImageInput.files?.[0]; if (f) handleWhiteboardImageFile(f); els.wbImageInput.value = ""; };
}
document.addEventListener("paste", (e) => {
  if (els.whiteboardCard.style.display === "none" || !canEditWhiteboard()) return;
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea") return;
  for (const it of (e.clipboardData?.items || [])) {
    if (it.type && it.type.startsWith("image/")) {
      const f = it.getAsFile(); if (f) { e.preventDefault(); handleWhiteboardImageFile(f); break; }
    }
  }
});
document.addEventListener("keydown", (e) => {
  if (els.whiteboardCard.style.display === "none" || !canEditWhiteboard()) return;
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") { e.preventDefault(); wbUndo(); }
  else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) { e.preventDefault(); wbRedo(); }
});
if (els.btnWbUndo) els.btnWbUndo.onclick = (e) => { e.stopPropagation(); wbUndo(); };
if (els.btnWbRedo) els.btnWbRedo.onclick = (e) => { e.stopPropagation(); wbRedo(); };
function switchWhiteboardPage(nextIdx, nextCount = wbPageCount) {
  if (!canEditWhiteboard()) return;
  wbPageCount = Math.max(wbPageCount, Math.min(20, nextCount));
  wbPageIdx = Math.max(0, Math.min(wbPageCount - 1, nextIdx));
  ensureWbPageSlot(wbPageIdx); syncWhiteboardPagesUI(); renderWhiteboardDraw();
  sendWhiteboardOp({ action: "page", page: wbPageIdx, pages: wbPageCount });
}
if (els.btnWbPrevPage) els.btnWbPrevPage.onclick = (e) => { e.stopPropagation(); if (wbPageIdx > 0) switchWhiteboardPage(wbPageIdx - 1); };
if (els.btnWbNextPage) els.btnWbNextPage.onclick = (e) => { e.stopPropagation(); if (wbPageIdx < wbPageCount - 1) switchWhiteboardPage(wbPageIdx + 1); };
if (els.btnWbAddPage) els.btnWbAddPage.onclick = (e) => {
  e.stopPropagation();
  if (wbPageCount >= 20) { showToast("Máximo 20 páginas en la pizarra"); return; }
  switchWhiteboardPage(wbPageCount, wbPageCount + 1);
};
if (els.btnWbLock) {
  els.btnWbLock.onclick = (e) => {
    e.stopPropagation();
    if (!isWbHost()) return;
    wbLocked = !wbLocked; syncWhiteboardLockUI(); sendWhiteboardOp({ action: "lock", locked: wbLocked });
  };
}
els.btnWbClear.onclick = (e) => {
  e.stopPropagation(); if (!canEditWhiteboard()) return;
  ensureWbPageSlot(wbPageIdx);
  if ((wbPagesOps[wbPageIdx] || []).length > 0 && !els.btnWbClear.classList.contains("is-confirm")) {
    els.btnWbClear.classList.add("is-confirm"); els.btnWbClear.textContent = "¿Limpiar?";
    clearTimeout(wbClearArmedTimer);
    wbClearArmedTimer = setTimeout(() => { els.btnWbClear.classList.remove("is-confirm"); els.btnWbClear.textContent = "🗑️"; }, 2500);
    return;
  }
  clearTimeout(wbClearArmedTimer); els.btnWbClear.classList.remove("is-confirm"); els.btnWbClear.textContent = "🗑️";
  wbPagesOps[wbPageIdx] = []; wbRedoStacks[wbPageIdx] = []; renderWhiteboardDraw();
  sendWhiteboardOp({ action: "clear", page: wbPageIdx });
};
document.getElementById("btnWbSave").onclick = (e) => {
  e.stopPropagation();
  const out = document.createElement("canvas"); out.width = WB_WIDTH; out.height = WB_HEIGHT;
  const octx = out.getContext("2d"); octx.drawImage(els.wbBgCanvas, 0, 0); octx.drawImage(els.wbDrawCanvas, 0, 0);
  const a = document.createElement("a"); a.download = `pizarra-pydoit-p${wbPageIdx + 1}.png`; a.href = out.toDataURL("image/png"); a.click();
};
document.getElementById("btnWbFs").onclick = (e) => {
  e.stopPropagation();
  if (document.fullscreenElement === els.whiteboardCard) document.exitFullscreen?.().catch(() => { });
  else els.whiteboardCard.requestFullscreen?.().catch(() => { });
};
document.getElementById("btnWbClose").onclick = (e) => {
  e.stopPropagation();
  if (!canCloseWhiteboard()) {
    showToast("Solo el Host y los moderadores pueden cerrar la pizarra", true);
    return;
  }
  setWhiteboardVisible(false, true);
};
els.btnWhiteboard.onclick = () => {
  if (guestAuthMode === "guest") return;
  const open = els.whiteboardCard.style.display === "none";
  if (open) {
    setWhiteboardVisible(true, canEditWhiteboard());
  } else if (!canCloseWhiteboard()) {
    showToast("Solo el Host y los moderadores pueden cerrar la pizarra", true);
  } else {
    setWhiteboardVisible(false, true);
  }
};

// --- Meeting Duration Timer & Composite Meeting Recorder ---
function formatElapsedClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  const hrs = Math.floor(s / 3600), mins = Math.floor((s % 3600) / 60), secs = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}
function currentMeetingSeconds() {
  if (!meetingStartedAt || meetingStartedAt <= 0) return 0;
  return Math.max(0, Math.floor((Date.now() - meetingStartedAt) / 1000));
}
function currentRecordingSeconds() {
  if (!isRecordingActive) return 0;
  const live = !isRecordingPaused && recSegmentStartedAt > 0 ? Date.now() - recSegmentStartedAt : 0;
  return Math.max(0, Math.floor((recAccumulatedMs + live) / 1000));
}

function syncRecordingAndTimerUI() {
  if (els.meetingTimerBadge) {
    const secs = currentMeetingSeconds();
    els.meetingTimerBadge.textContent = `⏱️ ${formatElapsedClock(secs)}`;
    els.meetingTimerBadge.title = secs > 0 ? `Duración de la reunión: ${formatElapsedClock(secs)}` : "Inicia al conectarte a la sala";
  }
  const others = Array.from(remoteRecordingPeers).filter((id) => id !== selfId);
  const hideTopBar = guestAuthMode === "guest" || !canGuestModerate();
  if (els.recBadge) {
    if (hideTopBar) {
      els.recBadge.style.display = "none";
    } else if (isRecordingActive) {
      els.recBadge.style.display = "inline-flex";
      els.recBadge.textContent = `${isRecordingPaused ? "⏸️ PAUSA" : "🔴 REC"} ${formatElapsedClock(currentRecordingSeconds())}`;
    } else if (others.length > 0) {
      els.recBadge.style.display = "inline-flex";
      els.recBadge.textContent = `🔴 Grabando: ${others.map((id) => getRemoteDisplayName(id)).join(", ")}`;
    } else {
      els.recBadge.style.display = "none";
    }
  }
  if (els.btnRecord && els.btnRecordLabel) {
    els.btnRecord.classList.toggle("is-recording", isRecordingActive);
    els.btnRecordLabel.textContent = isRecordingActive ? `Detener (${formatElapsedClock(currentRecordingSeconds())})` : "Grabar";
  }
  if (els.btnRecordPause && els.btnRecordPauseLabel) {
    els.btnRecordPause.style.display = isRecordingActive ? "inline-flex" : "none";
    els.btnRecordPauseLabel.textContent = isRecordingPaused ? "Reanudar" : "Pausar";
  }
  if (els.dockSummaryState) {
    const micOn = Boolean(localStream?.getAudioTracks()[0]?.enabled);
    const camOn = Boolean(localStream?.getVideoTracks()[0]?.enabled);
    const handPart = localHandRaised ? " · ✋ Mano" : "";
    const recPart = isRecordingActive ? " · 🔴 REC" : "";
    els.dockSummaryState.textContent = `${micOn ? "🎙️ Mic ON" : "🔇 Mic OFF"} · ${camOn ? "📷 Cam ON" : "📷 Cam OFF"}${handPart}${recPart} · ⏱️ ${formatElapsedClock(currentMeetingSeconds())}`;
  }
}
setInterval(syncRecordingAndTimerUI, 1000);

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath(); ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr); ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr); ctx.arcTo(x, y, x + w, y, rr); ctx.closePath();
}
function drawFittedMedia(ctx, source, sw, sh, dx, dy, dw, dh, mode) {
  if (!source || !sw || !sh || dw <= 0 || dh <= 0) return;
  const scale = mode === "cover" ? Math.max(dw / sw, dh / sh) : Math.min(dw / sw, dh / sh);
  const rw = sw * scale, rh = sh * scale;
  ctx.drawImage(source, dx + (dw - rw) / 2, dy + (dh - rh) / 2, rw, rh);
}
function drawRecordingParticipantTile(ctx, tile, x, y, w, h) {
  ctx.save(); drawRoundedRectPath(ctx, x, y, w, h, 14); ctx.clip();
  ctx.fillStyle = "#0b111d"; ctx.fillRect(x, y, w, h);
  if (tile.hasVideo && tile.video && tile.video.videoWidth > 0) {
    drawFittedMedia(ctx, tile.video, tile.video.videoWidth, tile.video.videoHeight, x, y, w, h, "cover");
  } else {
    const r = Math.max(18, Math.min(44, Math.min(w, h) * 0.22));
    ctx.fillStyle = "#1d4ed8"; ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2 - 6, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = `700 ${Math.round(r * 0.72)}px system-ui, sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const init = (tile.name || "U").trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase() || "U";
    ctx.fillText(init, x + w / 2, y + h / 2 - 5);
  }
  const barH = Math.max(24, Math.min(34, h * 0.2));
  ctx.fillStyle = "rgba(9, 13, 22, 0.78)"; ctx.fillRect(x + 6, y + h - barH - 6, w - 12, barH);
  ctx.fillStyle = "#f8fafc"; ctx.font = `600 ${Math.max(11, Math.min(15, barH * 0.48))}px system-ui, sans-serif`;
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(tile.name || "Participante", x + 14, y + h - barH / 2 - 6, Math.max(20, w - 46));
  ctx.textAlign = "right"; ctx.fillText(tile.micOn ? "🎙️" : "🔇", x + w - 14, y + h - barH / 2 - 6);
  ctx.restore();
  ctx.save(); drawRoundedRectPath(ctx, x, y, w, h, 14);
  ctx.lineWidth = tile.speaking ? 3.5 : 1.5;
  ctx.strokeStyle = tile.speaking ? "#f59e0b" : "rgba(148, 163, 184, 0.28)";
  ctx.stroke(); ctx.restore();
}

function gatherRecordingParticipants() {
  const aTrack = localStream ? localStream.getAudioTracks()[0] : null;
  const vTrack = localStream ? localStream.getVideoTracks()[0] : null;
  const list = [{
    id: selfId, name: `${guestNameValue} (Tú)`, video: els.localVideo,
    hasVideo: Boolean(vTrack && vTrack.enabled && els.localVideo.videoWidth > 0),
    micOn: Boolean(aTrack && aTrack.enabled), speaking: els.localCard?.classList.contains("speaking"),
  }];
  for (const [peerId, entry] of remoteCards.entries()) {
    list.push({
      id: peerId, name: entry.nameEl?.textContent || getRemoteDisplayName(peerId), video: entry.video,
      hasVideo: Boolean(entry.video && entry.video.videoWidth > 0 && !entry.placeholder.classList.contains("hidden")),
      micOn: Boolean(entry.audioStream && entry.audioStream.getAudioTracks().some((t) => t.readyState === "live")),
      speaking: entry.card.classList.contains("speaking"),
    });
  }
  return list;
}

function pickRecordingStageFeature() {
  const wbVisible = els.whiteboardCard && els.whiteboardCard.style.display !== "none";
  if (wbVisible && pinnedCardEl === els.whiteboardCard) return { kind: "whiteboard", label: "Pizarra colaborativa" };
  if (screenStream && els.localScreenVideo && els.localScreenVideo.videoWidth > 0) {
    return { kind: "video", video: els.localScreenVideo, label: "Tu pantalla compartida" };
  }
  for (const [ownerId, entry] of remoteScreens.entries()) {
    if (entry.video && entry.video.videoWidth > 0) {
      return { kind: "video", video: entry.video, label: `Pantalla de ${getRemoteDisplayName(ownerId)}` };
    }
  }
  if (wbVisible) return { kind: "whiteboard", label: "Pizarra colaborativa" };
  return null;
}

function renderCompositeRecordingFrame() {
  if (!recCtx || !recCanvas) return;
  const W = recCanvas.width, H = recCanvas.height, pad = 14;
  recCtx.fillStyle = "#090d16"; recCtx.fillRect(0, 0, W, H);
  const tiles = gatherRecordingParticipants(), feature = pickRecordingStageFeature();
  if (feature) {
    const sideW = tiles.length > 0 ? 270 : 0, mainW = W - pad * 2 - (sideW > 0 ? sideW + pad : 0), mainH = H - pad * 2;
    recCtx.save(); drawRoundedRectPath(recCtx, pad, pad, mainW, mainH, 14); recCtx.clip();
    recCtx.fillStyle = feature.kind === "whiteboard" ? "#0f172a" : "#05070b"; recCtx.fillRect(pad, pad, mainW, mainH);
    if (feature.kind === "whiteboard") {
      drawFittedMedia(recCtx, els.wbBgCanvas, els.wbBgCanvas.width, els.wbBgCanvas.height, pad, pad, mainW, mainH, "contain");
      drawFittedMedia(recCtx, els.wbDrawCanvas, els.wbDrawCanvas.width, els.wbDrawCanvas.height, pad, pad, mainW, mainH, "contain");
      if (appSettings.recIncludeCursors !== false) {
        drawFittedMedia(recCtx, els.wbCursorCanvas, els.wbCursorCanvas.width, els.wbCursorCanvas.height, pad, pad, mainW, mainH, "contain");
      }
    } else {
      drawFittedMedia(recCtx, feature.video, feature.video.videoWidth, feature.video.videoHeight, pad, pad, mainW, mainH, "contain");
    }
    recCtx.fillStyle = "rgba(9, 13, 22, 0.78)"; recCtx.fillRect(pad + 10, pad + mainH - 36, Math.min(340, mainW - 20), 26);
    recCtx.fillStyle = "#f8fafc"; recCtx.font = "600 13px system-ui, sans-serif"; recCtx.textAlign = "left"; recCtx.textBaseline = "middle";
    recCtx.fillText(feature.label, pad + 20, pad + mainH - 23); recCtx.restore();
    recCtx.save(); drawRoundedRectPath(recCtx, pad, pad, mainW, mainH, 14);
    recCtx.lineWidth = 2; recCtx.strokeStyle = "rgba(59, 130, 246, 0.55)"; recCtx.stroke(); recCtx.restore();
    const shown = tiles.slice(0, 5), sx = pad + mainW + pad, gap = 10;
    const tileH = Math.floor((mainH - gap * Math.max(0, shown.length - 1)) / Math.max(1, shown.length));
    shown.forEach((tile, i) => drawRecordingParticipantTile(recCtx, tile, sx, pad + i * (tileH + gap), sideW, tileH));
    if (appSettings.recIncludeWatermark) drawRecordingWatermark(recCtx, W);
    return;
  }
  const count = tiles.length, cols = count <= 1 ? 1 : (count <= 4 ? 2 : 3), rows = Math.ceil(count / cols), gap = 12;
  const cellW = (W - pad * 2 - gap * (cols - 1)) / cols, cellH = (H - pad * 2 - gap * (rows - 1)) / rows;
  tiles.forEach((tile, idx) => drawRecordingParticipantTile(recCtx, tile, pad + (idx % cols) * (cellW + gap), pad + Math.floor(idx / cols) * (cellH + gap), cellW, cellH));
  if (appSettings.recIncludeWatermark) drawRecordingWatermark(recCtx, W);
}
function drawRecordingWatermark(ctx, canvasWidth) {
  const txt = `Izeri · ⏱️ ${formatElapsedClock(currentMeetingSeconds())}`;
  ctx.save(); ctx.font = "600 13px system-ui, sans-serif";
  const w = ctx.measureText(txt).width + 20;
  ctx.fillStyle = "rgba(9, 13, 22, 0.72)";
  drawRoundedRectPath(ctx, canvasWidth - w - 20, 20, w, 28, 8); ctx.fill();
  ctx.fillStyle = "#e2e8f0"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(txt, canvasWidth - w - 10, 34); ctx.restore();
}

function syncRecordingAudioTracks() {
  if (!recAudioCtx || !recAudioDest) return;
  if (recAudioCtx.state === "suspended") recAudioCtx.resume().catch(() => { });
  const liveTracks = [];
  const collect = (stream) => { if (!stream) return; for (const t of stream.getAudioTracks()) if (t.readyState === "live") liveTracks.push(t); };
  collect(localStream); collect(screenStream);
  for (const e of remoteCards.values()) collect(e.audioStream);
  for (const e of remoteScreens.values()) collect(e.audioStream);
  const liveIds = new Set(liveTracks.map((t) => t.id));
  for (const [id, node] of recConnectedTracks.entries()) {
    if (!liveIds.has(id)) { try { node.src.disconnect(); } catch (_) { } try { node.gain.disconnect(); } catch (_) { } recConnectedTracks.delete(id); }
  }
  for (const track of liveTracks) {
    if (recConnectedTracks.has(track.id)) continue;
    try {
      const src = recAudioCtx.createMediaStreamSource(new MediaStream([track]));
      const gain = recAudioCtx.createGain(); gain.gain.value = 1.0; src.connect(gain); gain.connect(recAudioDest);
      recConnectedTracks.set(track.id, { src, gain });
    } catch (_) { }
  }
}

function pickSupportedRecorderMime() {
  for (const m of ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}

function cleanupRecordingResources() {
  clearInterval(recRenderTimer); clearInterval(recAudioSyncTimer); recRenderTimer = null; recAudioSyncTimer = null;
  for (const node of recConnectedTracks.values()) { try { node.src.disconnect(); } catch (_) { } try { node.gain.disconnect(); } catch (_) { } }
  recConnectedTracks.clear();
  if (recKeepAliveOsc) { try { recKeepAliveOsc.stop(); } catch (_) { } recKeepAliveOsc = null; }
  if (recAudioCtx) { recAudioCtx.close().catch(() => { }); recAudioCtx = null; }
  recAudioDest = null;
  if (recActiveStream) { for (const t of recActiveStream.getTracks()) { try { t.stop(); } catch (_) { } } recActiveStream = null; }
  recCanvas = null; recCtx = null;
}

function startRecording() {
  if (isRecordingActive) return;
  if (typeof MediaRecorder === "undefined") { showToast("Tu navegador no soporta MediaRecorder para grabar"); return; }
  const is1080 = appSettings.recQuality === "1080p";
  recCanvas = document.createElement("canvas"); recCanvas.width = is1080 ? 1920 : 1280; recCanvas.height = is1080 ? 1080 : 720; recCtx = recCanvas.getContext("2d");
  renderCompositeRecordingFrame();
  recAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
  recAudioDest = recAudioCtx.createMediaStreamDestination();
  recKeepAliveOsc = recAudioCtx.createOscillator();
  const silentGain = recAudioCtx.createGain(); silentGain.gain.value = 0;
  recKeepAliveOsc.connect(silentGain); silentGain.connect(recAudioDest); recKeepAliveOsc.start();
  syncRecordingAudioTracks();
  const videoStream = recCanvas.captureStream(30);
  recActiveStream = new MediaStream([...videoStream.getVideoTracks(), ...recAudioDest.stream.getAudioTracks()]);
  recMimeType = pickSupportedRecorderMime();
  const targetBps = is1080 ? 4500000 : 2500000;
  try { recMediaRecorder = new MediaRecorder(recActiveStream, recMimeType ? { mimeType: recMimeType, videoBitsPerSecond: targetBps } : { videoBitsPerSecond: targetBps }); }
  catch (_) { recMimeType = ""; recMediaRecorder = new MediaRecorder(recActiveStream); }
  recChunks = [];
  recMediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
  recMediaRecorder.onstop = () => {
    const ext = recMimeType.includes("mp4") ? "mp4" : "webm";
    const blob = new Blob(recChunks, { type: recMimeType || `video/${ext}` }); recChunks = [];
    if (blob.size > 0) {
      const now = new Date(), pad = (n) => String(n).padStart(2, "0");
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = `pydoit-meet-${stamp}.${ext}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast("💾 Grabación guardada en tus descargas");
    }
    cleanupRecordingResources();
  };
  isRecordingActive = true; isRecordingPaused = false; recAccumulatedMs = 0; recSegmentStartedAt = Date.now();
  recRenderTimer = setInterval(() => { if (!isRecordingPaused) renderCompositeRecordingFrame(); }, 33);
  recAudioSyncTimer = setInterval(syncRecordingAudioTracks, 500);
  recMediaRecorder.start(1000);
  sendControl({ type: "record", from: selfId, name: guestNameValue, recording: true });
  syncRecordingAndTimerUI();
  showToast("🔴 Grabación iniciada (cámaras, pantalla, pizarra y audio)");
}

function stopRecording() {
  if (!isRecordingActive) return;
  isRecordingActive = false; isRecordingPaused = false; recAccumulatedMs = 0; recSegmentStartedAt = 0;
  sendControl({ type: "record", from: selfId, name: guestNameValue, recording: false });
  if (recMediaRecorder && recMediaRecorder.state !== "inactive") {
    try { recMediaRecorder.stop(); } catch (_) { cleanupRecordingResources(); }
  } else { cleanupRecordingResources(); }
  recMediaRecorder = null; syncRecordingAndTimerUI();
}

function togglePauseRecording() {
  if (!isRecordingActive || !recMediaRecorder) return;
  if (!isRecordingPaused && recMediaRecorder.state === "recording") {
    recAccumulatedMs += Date.now() - recSegmentStartedAt; recSegmentStartedAt = 0;
    isRecordingPaused = true; recMediaRecorder.pause?.();
  } else if (isRecordingPaused && recMediaRecorder.state === "paused") {
    recSegmentStartedAt = Date.now(); isRecordingPaused = false; recMediaRecorder.resume?.();
  }
  syncRecordingAndTimerUI();
}

if (els.btnRecord) {
  els.btnRecord.onclick = () => {
    if (guestAuthMode === "guest") return;
    if (isRecordingActive) stopRecording(); else startRecording();
  };
}
if (els.btnRecordPause) els.btnRecordPause.onclick = togglePauseRecording;
syncRecordingAndTimerUI();

// --- Settings Modal, Hot Device Switching, Speaker Sink & Keyboard Shortcuts ---
function saveAppSettings() {
  try { localStorage.setItem("pydoit_guest_settings", JSON.stringify(appSettings)); } catch (_) { }
}
function applySpeakerDeviceToAudioEl(audioEl) {
  if (!audioEl || typeof audioEl.setSinkId !== "function") return;
  audioEl.setSinkId(appSettings.speakerDeviceId || "").catch(() => { });
}
function applyVisualAndScreenSettings() {
  if (els.localVideo) els.localVideo.classList.toggle("is-unmirrored", !appSettings.mirrorLocalCam);
  for (const e of remoteCards.values()) applySpeakerDeviceToAudioEl(e.audio);
  for (const e of remoteScreens.values()) applySpeakerDeviceToAudioEl(e.audioEl);
  const cfgVbgVideo = document.getElementById("cfgVbgPreviewVideo");
  if (cfgVbgVideo) cfgVbgVideo.classList.toggle("is-unmirrored", !appSettings.mirrorLocalCam);
}
async function applyAutoJoinMedia() {
  if (localStream) return;
  try {
    if (appSettings.joinCamAuto) {
      await startCam();
      if (!appSettings.joinMicAuto && localStream) {
        const a = localStream.getAudioTracks()[0];
        if (a) a.enabled = false;
        syncLocalMediaUI();
      }
    } else if (appSettings.joinMicAuto) {
      await startMic();
    }
  } catch (_) { }
}
function syncSettingsModalInputs() {
  if (els.cfgEcho) els.cfgEcho.checked = appSettings.echoCancellation !== false;
  if (els.cfgNoise) els.cfgNoise.checked = appSettings.noiseSuppression !== false;
  if (els.cfgAgc) els.cfgAgc.checked = appSettings.autoGainControl !== false;
  if (els.cfgMirror) els.cfgMirror.checked = appSettings.mirrorLocalCam !== false;
  if (typeof syncVirtualBgPickerUI === "function") syncVirtualBgPickerUI();
  if (els.cfgCaptionLang) els.cfgCaptionLang.value = appSettings.captionLang || "es-MX";
  if (els.cfgJoinMicAuto) els.cfgJoinMicAuto.checked = Boolean(appSettings.joinMicAuto);
  if (els.cfgJoinCamAuto) els.cfgJoinCamAuto.checked = Boolean(appSettings.joinCamAuto);
  if (els.cfgRecQuality) els.cfgRecQuality.value = appSettings.recQuality || "720p";
  if (els.cfgRecWatermark) els.cfgRecWatermark.checked = Boolean(appSettings.recIncludeWatermark);
  if (els.cfgRecCursors) els.cfgRecCursors.checked = appSettings.recIncludeCursors !== false;
  if (els.cfgNotifyToasts) els.cfgNotifyToasts.checked = appSettings.notifyToasts !== false;
  if (els.cfgNotifySound) els.cfgNotifySound.checked = Boolean(appSettings.notifySound);
  if (els.cfgReactionSounds) els.cfgReactionSounds.checked = appSettings.reactionSounds !== false;
  if (els.cfgScreenFit) els.cfgScreenFit.value = appSettings.screenFitDefault || "contain";
  if (els.cfgLocalPreviewCompact) els.cfgLocalPreviewCompact.checked = appSettings.localPreviewCompact !== false;
  if (els.cfgEnableShortcuts) els.cfgEnableShortcuts.checked = appSettings.enableShortcuts !== false;
  if (els.cfgPushToTalk) els.cfgPushToTalk.checked = appSettings.pushToTalk !== false;
  if (els.cfgTurnUrl) els.cfgTurnUrl.value = appSettings.turnUrl || "";
  if (els.cfgTurnUser) els.cfgTurnUser.value = appSettings.turnUser || "";
  if (els.cfgTurnPass) els.cfgTurnPass.value = appSettings.turnPass || "";
}
async function populateMediaDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const fill = (sel, items, selected, label) => {
      if (!sel) return;
      sel.innerHTML = "";
      const def = document.createElement("option"); def.value = ""; def.textContent = "Predeterminado del sistema"; sel.appendChild(def);
      items.forEach((d, idx) => {
        const opt = document.createElement("option"); opt.value = d.deviceId;
        opt.textContent = d.label || `${label} ${idx + 1}`; sel.appendChild(opt);
      });
      sel.value = selected || ""; if (sel.value !== (selected || "")) sel.value = "";
    };
    fill(els.cfgCamSelect, list.filter((d) => d.kind === "videoinput"), appSettings.camDeviceId, "Cámara");
    fill(els.cfgMicSelect, list.filter((d) => d.kind === "audioinput"), appSettings.micDeviceId, "Micrófono");
    const canSink = typeof HTMLMediaElement.prototype.setSinkId === "function";
    fill(els.cfgSpeakerSelect, list.filter((d) => d.kind === "audiooutput"), appSettings.speakerDeviceId, "Altavoz");
    if (els.cfgSpeakerSelect) els.cfgSpeakerSelect.disabled = !canSink;
    if (els.cfgSpeakerHint) {
      els.cfgSpeakerHint.textContent = canSink
        ? "Se aplica a las voces y pantallas compartidas."
        : "Tu navegador usa siempre la salida predeterminada del sistema.";
    }
  } catch (_) { }
}
async function switchLocalAudioDeviceIfLive() {
  if (!localStream || localStream.getAudioTracks().length === 0) return;
  const oldTrack = localStream.getAudioTracks()[0], wasEnabled = oldTrack.enabled;
  try {
    const fresh = await navigator.mediaDevices.getUserMedia({ audio: buildAudioConstraints(), video: false });
    const newTrack = fresh.getAudioTracks()[0]; if (!newTrack) return;
    newTrack.enabled = wasEnabled; localStream.removeTrack(oldTrack); localStream.addTrack(newTrack); oldTrack.stop();
    if (audioSender) await audioSender.replaceTrack(newTrack).catch(() => { });
    startMicMeter(localStream); syncLocalMediaUI();
  } catch (err) { showToast("No se pudo cambiar el micrófono: " + err.message, true); }
}
async function switchLocalCameraDeviceIfLive() {
  if (!localStream || localStream.getVideoTracks().length === 0) return;
  const oldTrack = localStream.getVideoTracks()[0], wasEnabled = oldTrack.enabled;
  try {
    const fresh = await navigator.mediaDevices.getUserMedia({ video: buildVideoConstraints() });
    const rawNew = fresh.getVideoTracks()[0]; if (!rawNew) return;
    stopCameraEffectPipeline(true);
    const outTrack = await attachCameraTrackWithEffect(rawNew, wasEnabled);
    localStream.removeTrack(oldTrack); localStream.addTrack(outTrack);
    if (oldTrack !== rawCamTrack) oldTrack.stop();
    els.localVideo.srcObject = localStream;
    if (videoSender) await videoSender.replaceTrack(outTrack).catch(() => { });
    syncLocalMediaUI();
  } catch (err) { showToast("No se pudo cambiar la cámara: " + err.message, true); }
}
function playSpeakerTestTone() {
  try {
    const audio = new Audio(), ctx = new (window.AudioContext || window.webkitAudioContext)();
    const dest = ctx.createMediaStreamDestination(), osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.14);
    osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.28);
    gain.gain.setValueAtTime(0.14 * masterVolume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.55);
    osc.connect(gain); gain.connect(dest); audio.srcObject = dest.stream;
    applySpeakerDeviceToAudioEl(audio); audio.play().catch(() => { });
    osc.start(); osc.stop(ctx.currentTime + 0.56);
    setTimeout(() => { audio.srcObject = null; ctx.close().catch(() => { }); }, 700);
  } catch (_) { }
}
document.querySelectorAll(".settings-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const target = tab.dataset.settingsTab;
    document.querySelectorAll(".settings-tab").forEach((t) => t.classList.toggle("active", t === tab));
    document.querySelectorAll(".settings-panel").forEach((p) => p.classList.toggle("active", p.id === `cfgTab-${target}`));
  });
});
function closeSettingsModal() { els.settingsModal?.classList.add("hidden"); }
if (els.btnSettings && els.settingsModal) {
  els.btnSettings.onclick = () => { syncSettingsModalInputs(); populateMediaDevices(); els.settingsModal.classList.remove("hidden"); };
}
if (els.btnCloseSettingsModal) els.btnCloseSettingsModal.onclick = closeSettingsModal;
if (els.btnCfgDone) els.btnCfgDone.onclick = closeSettingsModal;
if (els.settingsModal) els.settingsModal.onclick = (ev) => { if (ev.target === els.settingsModal) closeSettingsModal(); };
if (els.btnCfgRefreshDevices) els.btnCfgRefreshDevices.onclick = () => populateMediaDevices();
if (els.btnCfgTestSound) els.btnCfgTestSound.onclick = playSpeakerTestTone;
if (els.cfgCamSelect) els.cfgCamSelect.onchange = () => { appSettings.camDeviceId = els.cfgCamSelect.value; saveAppSettings(); switchLocalCameraDeviceIfLive(); };
if (els.cfgMicSelect) els.cfgMicSelect.onchange = () => { appSettings.micDeviceId = els.cfgMicSelect.value; saveAppSettings(); switchLocalAudioDeviceIfLive(); };
if (els.cfgSpeakerSelect) els.cfgSpeakerSelect.onchange = () => { appSettings.speakerDeviceId = els.cfgSpeakerSelect.value; saveAppSettings(); applyVisualAndScreenSettings(); };
[[els.cfgEcho, "echoCancellation"], [els.cfgNoise, "noiseSuppression"], [els.cfgAgc, "autoGainControl"]].forEach(([el, k]) => {
  if (el) el.onchange = () => { appSettings[k] = el.checked; saveAppSettings(); switchLocalAudioDeviceIfLive(); };
});
if (els.cfgMirror) els.cfgMirror.onchange = () => { appSettings.mirrorLocalCam = els.cfgMirror.checked; saveAppSettings(); applyVisualAndScreenSettings(); };
[
  [els.cfgJoinMicAuto, "joinMicAuto"], [els.cfgJoinCamAuto, "joinCamAuto"],
  [els.cfgRecWatermark, "recIncludeWatermark"], [els.cfgRecCursors, "recIncludeCursors"],
  [els.cfgNotifyToasts, "notifyToasts"], [els.cfgNotifySound, "notifySound"], [els.cfgReactionSounds, "reactionSounds"],
  [els.cfgLocalPreviewCompact, "localPreviewCompact"], [els.cfgEnableShortcuts, "enableShortcuts"],
  [els.cfgPushToTalk, "pushToTalk"],
].forEach(([el, k]) => { if (el) el.onchange = () => { appSettings[k] = el.checked; saveAppSettings(); }; });
if (els.cfgRecQuality) els.cfgRecQuality.onchange = () => { appSettings.recQuality = els.cfgRecQuality.value || "720p"; saveAppSettings(); };
[
  [els.cfgTurnUrl, "turnUrl"],
  [els.cfgTurnUser, "turnUser"],
  [els.cfgTurnPass, "turnPass"],
].forEach(([el, k]) => {
  if (el) el.onchange = () => { appSettings[k] = el.value.trim(); saveAppSettings(); };
});
if (els.cfgScreenFit) els.cfgScreenFit.onchange = () => {
  appSettings.screenFitDefault = els.cfgScreenFit.value || "contain"; saveAppSettings();
  const cover = appSettings.screenFitDefault === "cover";
  document.querySelectorAll(".screen-viewport").forEach((vp) => vp.classList.toggle("is-cover", cover));
  document.querySelectorAll(".screen-toolbar button[title*='Ajustar']").forEach((b) => { b.textContent = cover ? "Llenar" : "Ajustar"; });
};
if (els.btnCfgReset) els.btnCfgReset.onclick = () => {
  appSettings = { ...DEFAULT_SETTINGS }; saveAppSettings(); syncSettingsModalInputs(); applyVisualAndScreenSettings(); populateMediaDevices();
  showToast("Configuración restablecida", true);
};
let guestPttHolding = false;
function releaseGuestPushToTalk() {
  if (!guestPttHolding) return;
  guestPttHolding = false;
  const aTrack = localStream?.getAudioTracks()[0];
  if (aTrack && aTrack.enabled) {
    aTrack.enabled = false;
    syncLocalMediaUI();
  }
}

document.addEventListener("keydown", (e) => {
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  const isTyping = tag === "input" || tag === "textarea" || tag === "select" || document.activeElement?.isContentEditable;
  if (e.code === "Space" && appSettings.pushToTalk !== false && els.joinOverlay.classList.contains("hidden") && !isTyping) {
    e.preventDefault();
    if (!e.repeat && !guestPttHolding) {
      const aTrack = localStream?.getAudioTracks()[0];
      if (aTrack) {
        if (!aTrack.enabled) {
          guestPttHolding = true;
          aTrack.enabled = true;
          syncLocalMediaUI();
          showToast("🎙️ Push-to-Talk activo (suelta Espacio para silenciar)");
        }
      } else {
        guestPttHolding = true;
        startMic().then(() => {
          if (!guestPttHolding) {
            const t = localStream?.getAudioTracks()[0];
            if (t) { t.enabled = false; syncLocalMediaUI(); }
          }
        }).catch(() => { guestPttHolding = false; });
      }
    }
    return;
  }

  if (!appSettings.enableShortcuts || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!els.joinOverlay.classList.contains("hidden")) return;
  if (isTyping) return;
  const k = e.key.toLowerCase();
  const isGuest = guestAuthMode === "guest";
  if (k === "m") { e.preventDefault(); els.btnMic.click(); }
  else if (k === "v") { e.preventDefault(); els.btnCam.click(); }
  else if (k === "h") { e.preventDefault(); els.btnRaiseHand.click(); }
  else if (k === "b" && !isGuest) { e.preventDefault(); els.btnWhiteboard.click(); }
  else if (k === "r" && !isGuest) { e.preventDefault(); els.btnRecord?.click(); }
  else if (k === "s" && !isGuest) { e.preventDefault(); els.btnCaptions?.click(); }
  else if (k === "c" && els.chatDetails) { e.preventDefault(); els.chatDetails.open = !els.chatDetails.open; }
  else if (k === "escape" && els.settingsModal && !els.settingsModal.classList.contains("hidden")) closeSettingsModal();
});
document.addEventListener("keyup", (e) => {
  if (e.code === "Space") releaseGuestPushToTalk();
});
window.addEventListener("blur", releaseGuestPushToTalk);

if (els.btnPiP) {
  els.btnPiP.onclick = () => {
    const activeScreen = Array.from(remoteScreens.values()).find((e) => e.video && e.stream);
    if (activeScreen) { toggleVideoPiP(activeScreen.video); return; }
    const spotEntry = spotlightPeerId && remoteCards.get(spotlightPeerId);
    if (spotEntry?.video && spotEntry.videoStream) { toggleVideoPiP(spotEntry.video); return; }
    const firstCam = Array.from(remoteCards.values()).find((e) => e.video && e.videoStream);
    toggleVideoPiP(firstCam ? firstCam.video : els.localVideo);
  };
  if (!document.pictureInPictureEnabled) els.btnPiP.style.display = "none";
}
applyVisualAndScreenSettings();
syncSettingsModalInputs();

// --- Camera Background Blur / Studio Pipeline (Local Canvas) ---
let rawCamTrack = null, camFxCanvas = null, camFxCtx = null, camFxTempCanvas = null, camFxTempCtx = null;
let camFxVideo = null, camFxTimer = null, camFxStream = null;

function stopCameraEffectPipeline(stopRaw = false) {
  clearInterval(camFxTimer); camFxTimer = null;
  if (camFxStream) { for (const t of camFxStream.getTracks()) { try { t.stop(); } catch (_) { } } camFxStream = null; }
  if (camFxVideo) { camFxVideo.pause(); camFxVideo.srcObject = null; camFxVideo = null; }
  camFxCanvas = null; camFxCtx = null; camFxTempCanvas = null; camFxTempCtx = null;
  if (stopRaw && rawCamTrack) { try { rawCamTrack.stop(); } catch (_) { } rawCamTrack = null; }
}
async function attachCameraTrackWithEffect(physicalTrack, enabled = true) {
  stopCameraEffectPipeline(false);
  rawCamTrack = physicalTrack; rawCamTrack.enabled = enabled;
  const mode = appSettings.camBgEffect || "none";
  if (mode === "none") return rawCamTrack;
  const W = 640, H = 360;
  camFxVideo = document.createElement("video"); camFxVideo.autoplay = true; camFxVideo.playsInline = true; camFxVideo.muted = true;
  camFxVideo.srcObject = new MediaStream([rawCamTrack]); camFxVideo.play().catch(() => { });
  camFxCanvas = document.createElement("canvas"); camFxCanvas.width = W; camFxCanvas.height = H; camFxCtx = camFxCanvas.getContext("2d");
  camFxTempCanvas = document.createElement("canvas"); camFxTempCanvas.width = W; camFxTempCanvas.height = H; camFxTempCtx = camFxTempCanvas.getContext("2d");

  const SW = 96, SH = 54;
  const segCanvas = document.createElement("canvas"); segCanvas.width = SW; segCanvas.height = SH;
  const segCtx = segCanvas.getContext("2d", { willReadFrequently: true });
  const maskCanvas = document.createElement("canvas"); maskCanvas.width = SW; maskCanvas.height = SH;
  const maskCtx = maskCanvas.getContext("2d");
  const maskImgData = maskCtx.createImageData(SW, SH);
  const emaMask = new Float32Array(SW * SH);
  let emaPrimed = false;
  const portraitPrior = new Float32Array(SW * SH);
  for (let py = 0; py < SH; py++) {
    const ny = py / SH;
    for (let px = 0; px < SW; px++) {
      const nx = px / SW;
      const hdX = (nx - 0.5) / 0.19, hdY = (ny - 0.35) / 0.25;
      const tdX = (nx - 0.5) / 0.42, tdY = (ny - 0.96) / 0.48;
      const d = Math.min(Math.sqrt(hdX * hdX + hdY * hdY), Math.sqrt(tdX * tdX + tdY * tdY));
      let p = 0;
      if (d <= 0.65) p = 1;
      else if (d < 1.25) p = 1 - (d - 0.65) / 0.6;
      portraitPrior[py * SW + px] = p;
    }
  }
  let activeBgImg = null;
  const selectedBg = BUILTIN_VIRTUAL_BGS.find((b) => b.id === mode) || loadCustomVirtualBgs().find((b) => b.id === mode) || null;
  if (selectedBg?.src) getOrLoadVbgImage(selectedBg.src).then((img) => { activeBgImg = img; }).catch(() => { });

  const draw = () => {
    if (!camFxCtx || !camFxVideo) return;
    if (!rawCamTrack || !rawCamTrack.enabled || camFxVideo.readyState < 2) {
      camFxCtx.fillStyle = "#090c11"; camFxCtx.fillRect(0, 0, W, H); return;
    }
    camFxCtx.save();
    if (selectedBg?.src && activeBgImg) {
      const iw = activeBgImg.naturalWidth || activeBgImg.width || W, ih = activeBgImg.naturalHeight || activeBgImg.height || H;
      const sc = Math.max(W / iw, H / ih);
      camFxCtx.drawImage(activeBgImg, (W - iw * sc) / 2, (H - ih * sc) / 2, iw * sc, ih * sc);
    } else if (mode === "soft-blur") {
      camFxCtx.filter = "blur(10px)"; camFxCtx.drawImage(camFxVideo, 0, 0, W, H);
    } else if (mode === "strong-blur") {
      camFxCtx.filter = "blur(22px)"; camFxCtx.drawImage(camFxVideo, 0, 0, W, H);
    } else {
      camFxCtx.filter = "blur(18px) brightness(0.32)"; camFxCtx.drawImage(camFxVideo, 0, 0, W, H);
    }
    camFxCtx.filter = "none"; camFxCtx.restore();

    segCtx.drawImage(camFxVideo, 0, 0, SW, SH);
    const pixels = segCtx.getImageData(0, 0, SW, SH).data;
    const bgSamples = [];
    for (let px = 4; px < SW - 4; px += 8) {
      const idx = (2 * SW + px) * 4;
      bgSamples.push([pixels[idx], pixels[idx + 1], pixels[idx + 2]]);
    }
    for (let py = 6; py < SH - 14; py += 6) {
      const iL = (py * SW + 3) * 4, iR = (py * SW + (SW - 4)) * 4;
      bgSamples.push([pixels[iL], pixels[iL + 1], pixels[iL + 2]], [pixels[iR], pixels[iR + 1], pixels[iR + 2]]);
    }
    const md = maskImgData.data;
    for (let i = 0; i < SW * SH; i++) {
      const p4 = i * 4, r = pixels[p4], g = pixels[p4 + 1], b = pixels[p4 + 2];
      let minDist = 999;
      for (let s = 0; s < bgSamples.length; s++) {
        const ref = bgSamples[s];
        const dist = Math.abs(r - ref[0]) + Math.abs(g - ref[1]) + Math.abs(b - ref[2]);
        if (dist < minDist) minDist = dist;
      }
      const colorFg = Math.max(0, Math.min(1, (minDist - 38) / 72));
      const prior = portraitPrior[i];
      let target;
      if (prior >= 0.78) target = Math.max(0.88, Math.min(1, 0.75 + colorFg * 0.25));
      else if (prior > 0.14) target = Math.max(0, Math.min(1, prior * 0.62 + colorFg * 0.58 - 0.14));
      else target = colorFg > 0.72 ? (colorFg - 0.62) * 1.4 : 0;
      emaMask[i] = emaPrimed ? emaMask[i] * 0.55 + target * 0.45 : target;
      md[p4] = 255; md[p4 + 1] = 255; md[p4 + 2] = 255;
      md[p4 + 3] = Math.round(Math.max(0, Math.min(1, emaMask[i])) * 255);
    }
    emaPrimed = true;
    maskCtx.putImageData(maskImgData, 0, 0);

    camFxTempCtx.save(); camFxTempCtx.clearRect(0, 0, W, H); camFxTempCtx.drawImage(camFxVideo, 0, 0, W, H);
    camFxTempCtx.globalCompositeOperation = "destination-in";
    camFxTempCtx.filter = "blur(4px)"; camFxTempCtx.drawImage(maskCanvas, 0, 0, W, H);
    camFxTempCtx.filter = "none"; camFxTempCtx.restore();
    camFxCtx.drawImage(camFxTempCanvas, 0, 0);
  };
  draw(); camFxTimer = setInterval(draw, 33); camFxStream = camFxCanvas.captureStream(30);
  const outTrack = camFxStream.getVideoTracks()[0]; outTrack.enabled = enabled; return outTrack;
}
async function applyCameraBgEffectLive() {
  if (!localStream) return;
  const cur = localStream.getVideoTracks()[0]; if (!cur && !rawCamTrack) return;
  const phys = rawCamTrack || cur, wasEnabled = cur ? cur.enabled : true;
  const out = await attachCameraTrackWithEffect(phys, wasEnabled);
  if (cur && cur !== out) {
    localStream.removeTrack(cur); if (cur !== phys) { try { cur.stop(); } catch (_) { } } localStream.addTrack(out);
  }
  els.localVideo.srcObject = localStream;
  if (videoSender) await videoSender.replaceTrack(out).catch(() => { });
  syncLocalMediaUI();
}
function loadCustomVirtualBgs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(VIRTUAL_BG_CUSTOM_LS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.id === "string" && typeof x.src === "string") : [];
  } catch (_) { return []; }
}
function saveCustomVirtualBgs(list) {
  try { localStorage.setItem(VIRTUAL_BG_CUSTOM_LS_KEY, JSON.stringify((list || []).slice(0, 8))); } catch (_) {}
}
function getOrLoadVbgImage(src) {
  if (vbgImageCache.has(src)) return Promise.resolve(vbgImageCache.get(src));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { vbgImageCache.set(src, img); resolve(img); };
    img.onerror = reject; img.src = src;
  });
}
function syncCfgVirtualBgPreview() {
  const pv = document.getElementById("cfgVbgPreviewVideo"), off = document.getElementById("cfgVbgPreviewOff");
  if (!pv || !off) return;
  const vTrack = localStream?.getVideoTracks()?.[0] || null;
  const active = !!(vTrack && vTrack.enabled);
  off.classList.toggle("hidden", active);
  if (active) {
    if (pv.srcObject !== localStream) pv.srcObject = localStream;
    pv.classList.toggle("is-unmirrored", !appSettings.mirrorLocalCam);
    pv.play?.().catch(() => { });
  } else if (pv.srcObject) pv.srcObject = null;
}
function selectVirtualBgOption(bgId) {
  appSettings.camBgEffect = bgId || "none";
  saveAppSettings(); syncVirtualBgPickerUI(); applyCameraBgEffectLive();
}
function syncVirtualBgPickerUI() {
  syncCfgVirtualBgPreview();
  const grid = document.getElementById("cfgVbgGrid"), badge = document.getElementById("cfgActiveBgBadge");
  const currentId = appSettings.camBgEffect || "none";
  const allBgs = [...BUILTIN_VIRTUAL_BGS, ...loadCustomVirtualBgs()];
  const activeObj = allBgs.find((b) => b.id === currentId) || BUILTIN_VIRTUAL_BGS[0];
  if (badge) badge.textContent = activeObj.label;
  if (!grid) return;
  grid.innerHTML = "";
  for (const bg of allBgs) {
    const tile = document.createElement("button");
    tile.type = "button"; tile.className = "vbg-tile" + (bg.id === currentId ? " is-selected" : "");
    if (bg.kind === "blur-soft") tile.classList.add("is-blur-soft");
    else if (bg.kind === "blur-strong") tile.classList.add("is-blur-strong");
    else if (bg.kind === "studio") tile.classList.add("is-studio");
    else if (bg.src) tile.style.backgroundImage = `url("${bg.src}")`;
    tile.title = bg.label; tile.onclick = () => selectVirtualBgOption(bg.id);
    const lbl = document.createElement("span"); lbl.className = "vbg-tile-label"; lbl.textContent = bg.label;
    tile.appendChild(lbl);
    if (bg.isCustom) {
      const rm = document.createElement("button"); rm.type = "button"; rm.className = "vbg-tile-remove";
      rm.textContent = "×"; rm.title = "Eliminar fondo";
      rm.onclick = (e) => {
        e.stopPropagation();
        saveCustomVirtualBgs(loadCustomVirtualBgs().filter((c) => c.id !== bg.id));
        if (appSettings.camBgEffect === bg.id) selectVirtualBgOption("none");
        else syncVirtualBgPickerUI();
      };
      tile.appendChild(rm);
    }
    grid.appendChild(tile);
  }
}
document.getElementById("btnCfgVbgStartCam")?.addEventListener("click", () => els.btnCam?.click());
const cfgVbgFileInput = document.getElementById("cfgVirtualBgFile");
document.getElementById("btnAddVirtualBg")?.addEventListener("click", () => cfgVbgFileInput?.click());
cfgVbgFileInput?.addEventListener("change", () => {
  const file = cfgVbgFileInput.files?.[0]; cfgVbgFileInput.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = 640; c.height = 360;
      const ctx = c.getContext("2d"), sc = Math.max(640 / img.width, 360 / img.height);
      ctx.drawImage(img, (640 - img.width * sc) / 2, (360 - img.height * sc) / 2, img.width * sc, img.height * sc);
      const customId = `custom-${Date.now()}`;
      const baseName = (file.name || "Mi fondo").replace(/\.[^.]+$/, "").slice(0, 18) || "Mi fondo";
      const list = [{ id: customId, label: baseName, kind: "image", src: c.toDataURL("image/jpeg", 0.84), isCustom: true }, ...loadCustomVirtualBgs()].slice(0, 8);
      saveCustomVirtualBgs(list); selectVirtualBgOption(customId); showToast(`🖼️ Fondo "${baseName}" agregado`, false);
    };
    img.src = String(reader.result || "");
  };
  reader.readAsDataURL(file);
});

// --- Reactions, Polls, Chunked Files, Live Captions & Minutes ---
function handleIncomingReaction(cm) {
  if (!cm?.emoji) return;
  const card = (cm.from && cm.from !== selfId) ? (remoteCards.get(cm.from)?.card || els.stageSection) : els.localCard;
  if (card) {
    const el = document.createElement("div"); el.className = "floating-reaction"; el.textContent = cm.emoji;
    card.appendChild(el); setTimeout(() => el.remove(), 2200);
  }
  playReactionSound(cm.emoji);
}
// --- Custom Reaction Presets & Profile Persistence ---

function sanitizeGuestReactionPresetList(list) {
  const out = [];
  const seen = new Set();
  for (const item of (Array.isArray(list) ? list : [])) {
    const emoji = String(item || "").trim();
    if (!emoji || emoji.length > 32 || seen.has(emoji)) continue;
    seen.add(emoji);
    out.push(emoji);
    if (out.length >= MAX_REACTION_PRESETS) break;
  }
  return out.length > 0 ? out : [...DEFAULT_REACTION_PRESETS];
}

function extractSingleGuestReactionEmoji(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (typeof Intl !== "undefined" && Intl.Segmenter) {
    const segs = Array.from(new Intl.Segmenter("es", { granularity: "grapheme" }).segment(s));
    return segs[0]?.segment || "";
  }
  return Array.from(s).slice(0, 2).join("");
}

function readAllGuestLocalProfileReactions() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GUEST_PROFILE_REACTIONS_LS_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeGuestLocalProfileReactions(profileKey, presets) {
  if (!profileKey) return;
  try {
    const map = readAllGuestLocalProfileReactions();
    map[profileKey] = sanitizeGuestReactionPresetList(presets);
    localStorage.setItem(GUEST_PROFILE_REACTIONS_LS_KEY, JSON.stringify(map));
  } catch (_) { }
}

function getActiveGuestReactionProfile() {
  const mode = typeof guestAuthMode !== "undefined" ? guestAuthMode : "guest";
  const email = String(guestEmailValue || els.guestEmail?.value || localStorage.getItem("pydoit_guest_email") || "")
    .trim()
    .toLowerCase();
  if (mode === "email" && email) {
    return { key: `email:${email}`, label: email, isGuest: false };
  }
  const gName = String(guestNameValue || els.guestOnlyName?.value || els.guestName?.value || localStorage.getItem("pydoit_guest_name") || "Invitado").trim();
  const norm = gName.toLowerCase() || "default";
  return { key: `guest:${norm}`, label: `Invitado: ${gName || "Usuario"}`, isGuest: true };
}

function renderGuestReactionTrayPresets() {
  const container = document.getElementById("reactionPresetBtns");
  if (!container) return;
  container.innerHTML = "";
  for (const emoji of activeGuestReactionPresets) {
    const btn = document.createElement("button");
    btn.className = "react-emoji-btn";
    btn.type = "button";
    btn.dataset.emoji = emoji;
    btn.textContent = emoji;
    btn.title = `Enviar ${emoji}`;
    btn.onclick = (e) => {
      e.stopPropagation();
      els.reactionTray?.classList.add("hidden");
      document.getElementById("reactionMorePopover")?.classList.add("hidden");
      handleIncomingReaction({ from: selfId, emoji });
      sendControl({ type: "reaction", from: selfId, name: guestNameValue, emoji });
    };
    container.appendChild(btn);
  }
}

function syncGuestReactionProfileIfNeeded() {
  const prof = getActiveGuestReactionProfile();
  const badge = document.getElementById("reactProfileBadge");
  if (badge) badge.textContent = prof.label;
  if (prof.key === loadedGuestReactionProfileKey) return;
  loadedGuestReactionProfileKey = prof.key;
  const map = readAllGuestLocalProfileReactions();
  activeGuestReactionPresets = map[prof.key]
    ? sanitizeGuestReactionPresetList(map[prof.key])
    : [...DEFAULT_REACTION_PRESETS];
  renderGuestReactionTrayPresets();
}

function migrateDocsGuestReactionProfileOnRename(oldKey, newName) {
  const norm = String(newName || "").trim().toLowerCase() || "default";
  const newKey = `guest:${norm}`;
  if (!oldKey || oldKey === newKey) return;
  const map = readAllGuestLocalProfileReactions();
  if (map[oldKey] && !map[newKey]) {
    writeGuestLocalProfileReactions(newKey, sanitizeGuestReactionPresetList(map[oldKey]));
  }
  loadedGuestReactionProfileKey = "";
  syncGuestReactionProfileIfNeeded();
}

(function initGuestReactionsCustomizer() {
  const wrap = document.querySelector(".reaction-picker-wrap");
  const tray = els.reactionTray;
  const toggleBtn = els.btnReactToggle;
  const moreBtn = document.getElementById("btnReactMore");
  const popover = document.getElementById("reactionMorePopover");
  const closeMoreBtn = document.getElementById("btnCloseReactMore");
  const themePrevBtn = document.getElementById("btnReactThemePrev");
  const themeNextBtn = document.getElementById("btnReactThemeNext");
  const themeTabs = document.getElementById("reactThemeTabs");
  const catalogGrid = document.getElementById("reactCatalogGrid");
  const customInput = document.getElementById("reactCustomInput");
  const customActionBtn = document.getElementById("btnReactCustomAction");
  const presetsTitle = document.getElementById("reactPresetsTitle");
  const toggleEditBtn = document.getElementById("btnToggleReactEdit");
  const slotsBar = document.getElementById("reactPresetSlots");
  const editActions = document.getElementById("reactEditActions");
  const resetBtn = document.getElementById("btnReactReset");
  const cancelBtn = document.getElementById("btnReactCancel");
  const saveBtn = document.getElementById("btnReactSaveProfile");
  const saveStatus = document.getElementById("reactSaveStatus");
  const pickerHint = document.getElementById("reactPickerHint");
  const profileBadge = document.getElementById("reactProfileBadge");

  if (!toggleBtn || !tray || !popover) return;

  let isEditing = false;
  let draftPresets = [...activeGuestReactionPresets];
  let selectedSlot = 0;
  let activeThemeId = REACTION_THEMES[0].id;

  function sendGuestEmojiReaction(emoji) {
    if (!emoji) return;
    tray.classList.add("hidden");
    popover.classList.add("hidden");
    handleIncomingReaction({ from: selfId, emoji });
    sendControl({ type: "reaction", from: selfId, name: guestNameValue, emoji });
  }

  function showSaveMsg(msg) {
    if (!saveStatus) return;
    saveStatus.textContent = msg;
    saveStatus.classList.toggle("hidden", !msg);
  }

  function applyEmojiToDraft(emoji) {
    const cleanEmoji = extractSingleGuestReactionEmoji(emoji);
    if (!cleanEmoji) return;
    const existingIdx = draftPresets.indexOf(cleanEmoji);
    if (selectedSlot >= draftPresets.length) {
      if (existingIdx >= 0) {
        selectedSlot = existingIdx;
      } else if (draftPresets.length < MAX_REACTION_PRESETS) {
        draftPresets.push(cleanEmoji);
        selectedSlot = draftPresets.length < MAX_REACTION_PRESETS ? draftPresets.length : draftPresets.length - 1;
      }
    } else {
      if (existingIdx >= 0 && existingIdx !== selectedSlot) {
        const prev = draftPresets[selectedSlot];
        draftPresets[selectedSlot] = cleanEmoji;
        draftPresets[existingIdx] = prev;
      } else {
        draftPresets[selectedSlot] = cleanEmoji;
      }
      if (selectedSlot + 1 < draftPresets.length) {
        selectedSlot += 1;
      }
    }
    showSaveMsg("");
    renderPopover();
  }

  function updateThemeArrows() {
    if (!themeTabs) return;
    const maxScroll = Math.max(0, themeTabs.scrollWidth - themeTabs.clientWidth);
    if (themePrevBtn) themePrevBtn.disabled = themeTabs.scrollLeft <= 2;
    if (themeNextBtn) themeNextBtn.disabled = themeTabs.scrollLeft >= maxScroll - 2;
  }

  function renderThemeTabs() {
    if (!themeTabs) return;
    const prevScroll = themeTabs.scrollLeft;
    themeTabs.innerHTML = "";
    let activeEl = null;
    for (const theme of REACTION_THEMES) {
      const tBtn = document.createElement("button");
      tBtn.type = "button";
      const isActive = theme.id === activeThemeId;
      tBtn.className = "react-theme-tab" + (isActive ? " active" : "");
      tBtn.textContent = theme.label;
      tBtn.setAttribute("role", "tab");
      tBtn.setAttribute("aria-selected", isActive ? "true" : "false");
      tBtn.onclick = (e) => {
        e.stopPropagation();
        activeThemeId = theme.id;
        renderThemeTabs();
        renderCatalog();
      };
      if (isActive) activeEl = tBtn;
      themeTabs.appendChild(tBtn);
    }
    themeTabs.scrollLeft = prevScroll;
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
    requestAnimationFrame(updateThemeArrows);
  }

  themePrevBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!themeTabs) return;
    themeTabs.scrollBy({ left: -130, behavior: "smooth" });
    setTimeout(updateThemeArrows, 220);
  });
  themeNextBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!themeTabs) return;
    themeTabs.scrollBy({ left: 130, behavior: "smooth" });
    setTimeout(updateThemeArrows, 220);
  });
  themeTabs?.addEventListener("scroll", updateThemeArrows);
  themeTabs?.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      themeTabs.scrollLeft += e.deltaY;
      updateThemeArrows();
    }
  }, { passive: false });

  function renderCatalog() {
    if (!catalogGrid) return;
    catalogGrid.innerHTML = "";
    const activeTheme = REACTION_THEMES.find((t) => t.id === activeThemeId) || REACTION_THEMES[0];
    for (const emoji of activeTheme.emojis) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "react-catalog-btn";
      b.textContent = emoji;
      b.title = isEditing ? `Usar ${emoji} en la casilla seleccionada` : `Enviar ${emoji}`;
      b.onclick = (e) => {
        e.stopPropagation();
        if (isEditing) applyEmojiToDraft(emoji);
        else sendGuestEmojiReaction(emoji);
      };
      catalogGrid.appendChild(b);
    }
  }

  function renderPresetSlots() {
    if (!slotsBar) return;
    slotsBar.innerHTML = "";
    const list = isEditing ? draftPresets : activeGuestReactionPresets;
    if (presetsTitle) {
      presetsTitle.textContent = `Predeterminadas (${list.length}/${MAX_REACTION_PRESETS})`;
    }
    list.forEach((emoji, idx) => {
      const slotWrap = document.createElement("div");
      slotWrap.className = "react-preset-slot-wrap";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "react-preset-slot" + (isEditing && selectedSlot === idx ? " is-selected" : "");
      btn.textContent = emoji;
      btn.title = isEditing ? `Casilla ${idx + 1}: toca para reemplazar` : `Enviar ${emoji}`;
      btn.onclick = (e) => {
        e.stopPropagation();
        if (isEditing) {
          selectedSlot = idx;
          renderPresetSlots();
        } else {
          sendGuestEmojiReaction(emoji);
        }
      };
      slotWrap.appendChild(btn);

      if (isEditing && list.length > 1) {
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "react-slot-remove";
        rm.textContent = "×";
        rm.title = "Quitar de predeterminadas";
        rm.onclick = (e) => {
          e.stopPropagation();
          draftPresets.splice(idx, 1);
          if (selectedSlot >= draftPresets.length) {
            selectedSlot = Math.max(0, draftPresets.length - 1);
          }
          showSaveMsg("");
          renderPresetSlots();
        };
        slotWrap.appendChild(rm);
      }
      slotsBar.appendChild(slotWrap);
    });

    if (isEditing && draftPresets.length < MAX_REACTION_PRESETS) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "react-preset-add-slot" + (selectedSlot >= draftPresets.length ? " is-selected" : "");
      addBtn.textContent = "+";
      addBtn.title = "Agregar una reacción predeterminada";
      addBtn.onclick = (e) => {
        e.stopPropagation();
        selectedSlot = draftPresets.length;
        renderPresetSlots();
      };
      slotsBar.appendChild(addBtn);
    }
  }

  function renderPopover() {
    const prof = getActiveGuestReactionProfile();
    if (profileBadge) profileBadge.textContent = prof.label;
    if (pickerHint) pickerHint.textContent = isEditing ? "Toca un emoji para asignarlo" : "Toca para enviar";
    if (customActionBtn) customActionBtn.textContent = isEditing ? "Usar" : "Enviar";
    if (toggleEditBtn) toggleEditBtn.classList.toggle("hidden", isEditing);
    if (editActions) editActions.classList.toggle("hidden", !isEditing);
    renderThemeTabs();
    renderCatalog();
    renderPresetSlots();
  }

  function openMorePopover() {
    syncGuestReactionProfileIfNeeded();
    isEditing = false;
    draftPresets = [...activeGuestReactionPresets];
    selectedSlot = 0;
    showSaveMsg("");
    tray.classList.add("hidden");
    popover.classList.remove("hidden");
    renderPopover();
  }

  function closeAllReactionsUI() {
    isEditing = false;
    tray.classList.add("hidden");
    popover.classList.add("hidden");
  }

  wrap?.addEventListener("click", (e) => e.stopPropagation());

  toggleBtn.onclick = (e) => {
    e.stopPropagation();
    syncGuestReactionProfileIfNeeded();
    popover.classList.add("hidden");
    isEditing = false;
    tray.classList.toggle("hidden");
  };

  moreBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    openMorePopover();
  });

  closeMoreBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeAllReactionsUI();
  });

  toggleEditBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    isEditing = true;
    draftPresets = [...activeGuestReactionPresets];
    selectedSlot = draftPresets.length < MAX_REACTION_PRESETS ? draftPresets.length : 0;
    showSaveMsg("");
    renderPopover();
  });

  cancelBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    isEditing = false;
    draftPresets = [...activeGuestReactionPresets];
    showSaveMsg("");
    renderPopover();
  });

  resetBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    draftPresets = [...DEFAULT_REACTION_PRESETS];
    selectedSlot = 0;
    showSaveMsg("");
    renderPopover();
  });

  saveBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const prof = getActiveGuestReactionProfile();
    const clean = sanitizeGuestReactionPresetList(draftPresets);
    activeGuestReactionPresets = clean;
    loadedGuestReactionProfileKey = prof.key;
    writeGuestLocalProfileReactions(prof.key, clean);
    renderGuestReactionTrayPresets();
    isEditing = false;
    renderPopover();
    showSaveMsg(`✅ Guardado en perfil (${prof.label})`);
  });

  function submitCustomEmojiInput() {
    const emoji = extractSingleGuestReactionEmoji(customInput?.value);
    if (!emoji) return;
    if (customInput) customInput.value = "";
    if (isEditing) applyEmojiToDraft(emoji);
    else sendGuestEmojiReaction(emoji);
  }

  customActionBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    submitCustomEmojiInput();
  });

  customInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitCustomEmojiInput();
    }
  });

  document.addEventListener("click", closeAllReactionsUI);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllReactionsUI();
  });

  syncGuestReactionProfileIfNeeded();
})();

const guestPolls = new Map();
function renderGuestPolls() {
  if (!els.pollsContainer) return;
  els.pollsContainer.innerHTML = "";
  for (const poll of guestPolls.values()) {
    const card = document.createElement("div"); card.className = "poll-card";
    const head = document.createElement("div"); head.className = "poll-header";
    const q = document.createElement("span"); q.textContent = `📊 ${poll.question}`;
    const total = Object.keys(poll.votes || {}).length;
    const meta = document.createElement("span"); meta.className = "poll-meta"; meta.textContent = `${total} voto${total === 1 ? "" : "s"}`;
    head.append(q, meta); card.appendChild(head);
    const counts = new Array((poll.options || []).length).fill(0);
    for (const v of Object.values(poll.votes || {})) if (v >= 0 && v < counts.length) counts[v]++;
    const myVote = poll.votes && Object.prototype.hasOwnProperty.call(poll.votes, selfId) ? poll.votes[selfId] : -1;
    (poll.options || []).forEach((optText, idx) => {
      const btn = document.createElement("button"); btn.type = "button";
      btn.className = idx === myVote ? "poll-opt-btn voted" : "poll-opt-btn";
      const pct = total > 0 ? Math.round((counts[idx] / total) * 100) : 0;
      const fill = document.createElement("div"); fill.className = "poll-opt-fill"; fill.style.width = `${pct}%`;
      const lbl = document.createElement("span"); lbl.className = "poll-opt-label"; lbl.textContent = (idx === myVote ? "✓ " : "") + optText;
      const stat = document.createElement("span"); stat.className = "poll-opt-pct"; stat.textContent = `${counts[idx]} (${pct}%)`;
      btn.append(fill, lbl, stat);
      btn.onclick = () => {
        if (!poll.votes) poll.votes = {};
        poll.votes[selfId] = idx; renderGuestPolls();
        sendControl({ type: "poll-vote", from: selfId, name: guestNameValue, poll: { id: poll.id }, optionIdx: idx });
      };
      card.appendChild(btn);
    });
    els.pollsContainer.appendChild(card);
  }
}
function updateGuestPollOptionRowsUI() {
  if (!els.pollOptionsList) return;
  const rows = Array.from(els.pollOptionsList.querySelectorAll(".poll-option-row"));
  rows.forEach((row, idx) => {
    const inp = row.querySelector(".poll-option-input");
    if (inp) inp.placeholder = `Opción ${idx + 1}`;
    const rm = row.querySelector(".poll-opt-remove");
    if (rm) rm.disabled = rows.length <= 2;
  });
  if (els.pollOptionsCount) els.pollOptionsCount.textContent = `${rows.length}/6 opciones`;
  if (els.btnAddPollOption) els.btnAddPollOption.disabled = rows.length >= 6;
}
function addGuestPollOptionRow(initialValue = "", focus = false) {
  if (!els.pollOptionsList) return null;
  if (els.pollOptionsList.querySelectorAll(".poll-option-row").length >= 6) return null;
  const row = document.createElement("div"); row.className = "poll-option-row";
  const inp = document.createElement("input");
  inp.type = "text"; inp.maxLength = 80; inp.className = "poll-option-input"; inp.value = initialValue;
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const inputs = Array.from(els.pollOptionsList.querySelectorAll(".poll-option-input"));
      const idx = inputs.indexOf(inp);
      if (idx >= 0 && idx + 1 < inputs.length) inputs[idx + 1].focus();
      else if (inputs.length < 6 && inp.value.trim()) addGuestPollOptionRow("", true);
      else els.btnLaunchPoll?.click();
    }
  });
  const rm = document.createElement("button");
  rm.type = "button"; rm.className = "btn subtle-btn poll-opt-remove"; rm.title = "Quitar opción"; rm.textContent = "✕";
  rm.onclick = () => {
    if (els.pollOptionsList.querySelectorAll(".poll-option-row").length <= 2) return;
    row.remove(); updateGuestPollOptionRowsUI();
  };
  row.append(inp, rm); els.pollOptionsList.appendChild(row); updateGuestPollOptionRowsUI();
  if (focus) inp.focus();
  return inp;
}
function resetGuestPollComposer() {
  if (els.pollQuestionIn) els.pollQuestionIn.value = "";
  if (els.pollOptionsList) {
    els.pollOptionsList.innerHTML = "";
    addGuestPollOptionRow("", false); addGuestPollOptionRow("", false);
  }
}
if (els.btnAddPollOption) els.btnAddPollOption.onclick = () => addGuestPollOptionRow("", true);
if (els.btnCreatePoll && els.pollComposer) {
  els.btnCreatePoll.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (guestAuthMode === "guest") return;
    if (els.chatDetails) els.chatDetails.open = true;
    const willOpen = els.pollComposer.classList.contains("hidden");
    els.pollComposer.classList.toggle("hidden", !willOpen);
    if (willOpen) {
      if (!els.pollOptionsList?.children.length) resetGuestPollComposer();
      els.pollQuestionIn?.focus();
    }
  };
}
if (els.btnCancelPoll) els.btnCancelPoll.onclick = () => { resetGuestPollComposer(); els.pollComposer?.classList.add("hidden"); };
if (els.btnLaunchPoll) {
  els.btnLaunchPoll.onclick = () => {
    const q = (els.pollQuestionIn?.value || "").trim();
    const opts = Array.from(els.pollOptionsList?.querySelectorAll(".poll-option-input") || [])
      .map((i) => i.value.trim()).filter(Boolean).slice(0, 6);
    if (!q) { showToast("Escribe la pregunta de la encuesta", true); els.pollQuestionIn?.focus(); return; }
    if (opts.length < 2) {
      showToast("Agrega al menos 2 opciones para lanzar la encuesta", true);
      const emptyOpt = Array.from(els.pollOptionsList?.querySelectorAll(".poll-option-input") || []).find((i) => !i.value.trim());
      emptyOpt?.focus();
      return;
    }
    const poll = { id: randomId(5), question: q, options: opts, votes: {}, createdBy: guestNameValue, creatorId: selfId };
    guestPolls.set(poll.id, poll); renderGuestPolls();
    sendControl({ type: "poll-create", from: selfId, name: guestNameValue, poll });
    resetGuestPollComposer(); els.pollComposer.classList.add("hidden");
  };
}

const incomingFileTransfers = new Map();
function formatBytesReadable(b) {
  return b < 1024 ? `${b} B` : (b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`);
}
function uint8ToBase64(bytes) {
  let bin = ""; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(bin);
}
function base64ToUint8(b64) {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
}
function detectChatImageMime(mime, fileName) {
  const m = String(mime || "").trim().toLowerCase();
  if (m.startsWith("image/")) return m;
  const name = String(fileName || "").trim().toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".gif")) return "image/gif";
  if (name.endsWith(".bmp")) return "image/bmp";
  if (name.endsWith(".avif")) return "image/avif";
  if (name.endsWith(".svg")) return "image/svg+xml";
  return "";
}

let chatLightboxEls = null;
function openChatImagePreview(url, fileName, sizeBytes) {
  if (!chatLightboxEls) {
    const wrap = document.createElement("div");
    wrap.className = "chat-lightbox hidden";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.innerHTML = `
      <div class="chat-lightbox-dialog">
        <div class="chat-lightbox-head">
          <span class="chat-lightbox-title"></span>
          <button type="button" class="btn subtle-btn chat-lightbox-close" title="Cerrar">✕</button>
        </div>
        <img class="chat-lightbox-img" alt="" />
        <div class="chat-lightbox-actions">
          <a class="btn primary chat-file-btn chat-lightbox-download" download>📥 Descargar imagen</a>
          <button type="button" class="btn subtle-btn chat-lightbox-close-btn">Cerrar</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const close = () => wrap.classList.add("hidden");
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    wrap.querySelector(".chat-lightbox-close")?.addEventListener("click", close);
    wrap.querySelector(".chat-lightbox-close-btn")?.addEventListener("click", close);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !wrap.classList.contains("hidden")) close(); });
    chatLightboxEls = {
      wrap,
      title: wrap.querySelector(".chat-lightbox-title"),
      img: wrap.querySelector(".chat-lightbox-img"),
      dl: wrap.querySelector(".chat-lightbox-download"),
    };
  }
  const label = `${fileName || "imagen"} (${formatBytesReadable(sizeBytes || 0)})`;
  chatLightboxEls.title.textContent = `🖼️ ${label}`;
  chatLightboxEls.img.src = url;
  chatLightboxEls.img.alt = fileName || "Vista previa de imagen";
  chatLightboxEls.dl.href = url;
  chatLightboxEls.dl.download = fileName || "imagen.png";
  chatLightboxEls.wrap.classList.remove("hidden");
}

function renderCompletedChatFileCard(card, f, url) {
  card.innerHTML = "";
  const imgMime = detectChatImageMime(f.mime, f.fileName);
  const safeName = f.fileName || (imgMime ? "imagen" : "archivo");
  if (imgMime) {
    card.classList.add("is-image");
    const previewWrap = document.createElement("div");
    previewWrap.className = "chat-image-preview-wrap";
    previewWrap.title = "Clic para ampliar vista previa";
    const img = document.createElement("img");
    img.className = "chat-image-thumb";
    img.src = url;
    img.alt = safeName;
    img.loading = "lazy";
    previewWrap.appendChild(img);
    previewWrap.onclick = () => openChatImagePreview(url, safeName, f.size);

    const footer = document.createElement("div");
    footer.className = "chat-file-footer";
    const metaName = document.createElement("div");
    metaName.className = "chat-file-meta-name";
    metaName.textContent = `🖼️ ${safeName} (${formatBytesReadable(f.size)})`;

    const actions = document.createElement("div");
    actions.className = "chat-file-actions";
    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = "btn subtle-btn chat-file-btn";
    viewBtn.textContent = "🔍 Ver";
    viewBtn.onclick = () => openChatImagePreview(url, safeName, f.size);

    const link = document.createElement("a");
    link.className = "btn primary chat-file-btn";
    link.href = url;
    link.download = safeName;
    link.textContent = "📥 Descargar";
    actions.append(viewBtn, link);
    footer.append(metaName, actions);
    card.append(previewWrap, footer);
    return;
  }
  const link = document.createElement("a"); link.className = "chat-file-link"; link.href = url; link.download = safeName;
  link.textContent = `📥 ${safeName} (${formatBytesReadable(f.size)})`; card.appendChild(link);
}

function handleIncomingFileChunk(cm) {
  const f = cm?.file; if (!f || !f.fileId) return;
  let tr = incomingFileTransfers.get(f.fileId);
  if (!tr) {
    const empty = els.chatMessages.querySelector(".list-empty"); if (empty) empty.remove();
    const isSelf = f.from === selfId;
    const box = document.createElement("div"); box.className = isSelf ? "chat-msg self" : "chat-msg";
    const meta = document.createElement("div"); meta.className = "chat-meta";
    meta.textContent = `${isSelf ? "Tú" : (f.name || getRemoteDisplayName(f.from))} · ${new Date(f.ts || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    const card = document.createElement("div"); card.className = "chat-file-card";
    const status = document.createElement("div"); status.className = "chat-file-progress";
    status.textContent = `📎 ${f.fileName} (${formatBytesReadable(f.size)}) — 0%`;
    card.appendChild(status); box.append(meta, card); els.chatMessages.appendChild(box); els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
    tr = { parts: new Array(f.total), received: 0, card, status, isSelf }; incomingFileTransfers.set(f.fileId, tr);
  }
  if (!tr.parts[f.idx]) {
    tr.parts[f.idx] = base64ToUint8(f.data); tr.received += 1;
    tr.status.textContent = `📎 ${f.fileName} (${formatBytesReadable(f.size)}) — ${Math.min(100, Math.round((tr.received / f.total) * 100))}%`;
  }
  if (tr.received >= f.total && !tr.done) {
    tr.done = true;
    const imgMime = detectChatImageMime(f.mime, f.fileName);
    const url = URL.createObjectURL(new Blob(tr.parts, { type: imgMime || f.mime || "application/octet-stream" }));
    tr.parts = null;
    renderCompletedChatFileCard(tr.card, f, url);
    recordMeetingMinute(f.ts || Date.now(), "file", tr.isSelf ? "Tú" : (f.name || f.from), `Compartió archivo: ${f.fileName} (${formatBytesReadable(f.size)})`);
    if (!tr.isSelf && els.chatDetails && !els.chatDetails.open) {
      unreadStageChat += 1;
      if (els.chatStageBadge) { els.chatStageBadge.textContent = String(unreadStageChat); els.chatStageBadge.style.display = "inline-block"; }
      showToast(`📎 ${f.name || "Participante"} envió ${f.fileName}`);
    }
  }
}
async function sendP2PChatFile(file) {
  if (!file) return;
  if (!controlDC || controlDC.readyState !== "open") { showToast("Primero conéctate a una sala para enviar archivos", true); return; }
  if (file.size > 8 * 1024 * 1024) { showToast("Límite máximo de 8 MB para envío P2P directo", true); return; }
  const buf = new Uint8Array(await file.arrayBuffer()), chunkBytes = 18 * 1024;
  const total = Math.max(1, Math.ceil(buf.length / chunkBytes)), fileId = `${selfId}-${Date.now().toString(36)}`, ts = Date.now();
  for (let i = 0; i < total; i++) {
    const fObj = { fileId, from: selfId, name: guestNameValue, fileName: file.name, mime: file.type || "application/octet-stream", size: file.size, idx: i, total, data: uint8ToBase64(buf.subarray(i * chunkBytes, (i + 1) * chunkBytes)), ts };
    handleIncomingFileChunk({ file: fObj });
    sendControl({ type: "file", from: selfId, name: guestNameValue, file: fObj });
    if (i + 1 < total) await new Promise((r) => setTimeout(r, 12));
  }
}
if (els.btnChatAttach && els.chatFileInput) {
  els.btnChatAttach.onclick = (e) => { e.preventDefault(); e.stopPropagation(); els.chatFileInput.click(); };
  els.chatFileInput.onchange = () => { const f = els.chatFileInput.files?.[0]; if (f) sendP2PChatFile(f); els.chatFileInput.value = ""; };
}

function recordMeetingMinute(ts, kind, author, text) {
  if (!text) return;
  meetingMinutes.push({ ts: ts || Date.now(), kind, author: author || "Participante", text });
  if (kind === "caption") renderTranscriptPanel();
}
function getCaptionTranscriptEntries() {
  return meetingMinutes.filter((m) => m.kind === "caption");
}
function formatTranscriptPlainText() {
  const entries = getCaptionTranscriptEntries();
  return entries.map((c) => `[${new Date(c.ts).toLocaleTimeString()}] ${c.author}: ${c.text}`).join("\n");
}
function renderTranscriptPanel() {
  const entries = getCaptionTranscriptEntries();
  const isGuest = typeof guestAuthMode !== "undefined" && guestAuthMode === "guest";
  const toggleBtn = document.getElementById("btnToggleTranscript");
  if (toggleBtn) {
    toggleBtn.classList.toggle("hidden", isGuest);
    toggleBtn.textContent = isTranscriptPanelOpen ? `📜 Ocultar transcripción (${entries.length})` : `📜 Transcripción (${entries.length})`;
  }
  const panel = document.getElementById("transcriptPanel"), body = document.getElementById("transcriptBody");
  if (!panel || !body) return;
  if (isGuest) { isTranscriptPanelOpen = false; panel.classList.add("hidden"); return; }
  panel.classList.toggle("hidden", !isTranscriptPanelOpen);
  if (!isTranscriptPanelOpen) return;
  body.innerHTML = "";
  if (entries.length === 0) {
    const empty = document.createElement("div"); empty.className = "list-empty";
    empty.textContent = "Aún no hay texto transcrito. Activa Subtítulos y habla para registrar aquí la conversación.";
    body.appendChild(empty); return;
  }
  for (const c of entries) {
    const row = document.createElement("div"); row.className = "transcript-entry";
    const tm = document.createElement("span"); tm.className = "transcript-time";
    tm.textContent = `[${new Date(c.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}]`;
    const auth = document.createElement("span"); auth.className = "transcript-author"; auth.textContent = `${c.author}:`;
    const txt = document.createElement("span"); txt.textContent = c.text;
    row.append(tm, auth, txt); body.appendChild(row);
  }
  body.scrollTop = body.scrollHeight;
}
function renderCaptionBar() {
  if (!els.captionBar) return;
  const wrap = document.getElementById("captionLinesWrap") || els.captionBar;
  const now = Date.now(), recent = liveCaptionsLog.filter((c) => now - c.ts < 8500).slice(-2);
  if (!captionsEnabled && recent.length === 0 && !interimCaptionText) {
    els.captionBar.style.display = "none"; wrap.innerHTML = ""; return;
  }
  els.captionBar.style.display = "flex"; wrap.innerHTML = "";
  if (recent.length === 0 && !interimCaptionText) {
    const statusLine = document.createElement("div");
    statusLine.className = "caption-status-hint" + (captionErrorText ? " is-error" : "");
    statusLine.textContent = captionErrorText
      ? `⚠️ ${captionErrorText}`
      : `💬 Subtítulos en vivo escuchando (${speechRec?.lang || appSettings.captionLang || "es-MX"})… Habla para ver el texto aquí.`;
    wrap.appendChild(statusLine);
  } else {
    for (const c of recent) {
      const line = document.createElement("div"), author = document.createElement("span");
      author.className = "caption-line-author"; author.textContent = `${c.name}:`;
      line.append(author, document.createTextNode(c.text)); wrap.appendChild(line);
    }
    if (interimCaptionText) {
      const line = document.createElement("div"); line.className = "caption-line interim";
      const author = document.createElement("span"); author.className = "caption-line-author"; author.textContent = `${guestNameValue}:`;
      line.append(author, document.createTextNode(interimCaptionText)); wrap.appendChild(line);
    }
  }
  renderTranscriptPanel();
}
setInterval(() => { if (els.captionBar && els.captionBar.style.display !== "none") renderCaptionBar(); }, 1500);
function handleIncomingCaption(cm) {
  if (!cm?.text) return;
  captionErrorText = "";
  const name = cm.from === selfId ? `${guestNameValue} (Tú)` : (cm.name || getRemoteDisplayName(cm.from));
  liveCaptionsLog.push({ name, text: cm.text, ts: cm.ts || Date.now() });
  if (liveCaptionsLog.length > 40) liveCaptionsLog.shift();
  recordMeetingMinute(cm.ts || Date.now(), "caption", name, cm.text); renderCaptionBar();
}
function startLiveCaptions() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { showToast("Tu navegador no soporta subtítulos por voz (usa Chrome/Edge)", true); return; }
  try {
    captionErrorText = "";
    speechRec = new SR(); speechRec.lang = appSettings.captionLang || "es-MX";
    speechRec.continuous = true; speechRec.interimResults = true;
    speechRec.onresult = (event) => {
      captionErrorText = "";
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i], tr = (res[0]?.transcript || "").trim(); if (!tr) continue;
        if (res.isFinal) {
          const ts = Date.now();
          handleIncomingCaption({ from: selfId, name: guestNameValue, text: tr, ts });
          sendControl({ type: "caption", from: selfId, name: guestNameValue, text: tr, ts });
        } else interim += (interim ? " " : "") + tr;
      }
      interimCaptionText = interim; renderCaptionBar();
    };
    speechRec.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        captionErrorText = "Permiso de micrófono o servicio de voz bloqueado por el navegador.";
        stopLiveCaptions(); showToast("Permite acceso al micrófono para subtítulos", true);
      } else if (ev.error === "network") {
        captionErrorText = "Este navegador no pudo conectarse al servicio de reconocimiento de voz (usa Google Chrome o Edge con internet).";
        renderCaptionBar();
      } else if (ev.error === "audio-capture") {
        captionErrorText = "No se detectó micrófono disponible para transcripción.";
        renderCaptionBar();
      }
    };
    speechRec.onend = () => { if (captionsEnabled && speechRec) { try { speechRec.start(); } catch (_) { } } };
    captionsEnabled = true; speechRec.start(); els.btnCaptions?.classList.add("is-sharing");
    if (els.btnCaptionsLabel) els.btnCaptionsLabel.textContent = "Subtítulos ON";
    renderCaptionBar();
    showToast("💬 Subtítulos en vivo activados");
  } catch (err) { captionsEnabled = false; renderCaptionBar(); showToast("No se pudo iniciar subtítulos: " + err.message, true); }
}
function stopLiveCaptions() {
  captionsEnabled = false; interimCaptionText = ""; captionErrorText = "";
  if (speechRec) { try { speechRec.onend = null; speechRec.stop(); } catch (_) { } speechRec = null; }
  els.btnCaptions?.classList.remove("is-sharing");
  if (els.btnCaptionsLabel) els.btnCaptionsLabel.textContent = "Subtítulos"; renderCaptionBar();
}
document.getElementById("btnToggleTranscript")?.addEventListener("click", (e) => {
  e.stopPropagation(); if (guestAuthMode === "guest") return;
  isTranscriptPanelOpen = !isTranscriptPanelOpen; renderTranscriptPanel();
});
document.getElementById("btnCloseTranscript")?.addEventListener("click", () => {
  isTranscriptPanelOpen = false; renderTranscriptPanel();
});
document.getElementById("btnCopyTranscript")?.addEventListener("click", async () => {
  const txt = formatTranscriptPlainText();
  if (!txt) { showToast("Aún no hay transcripción para copiar", true); return; }
  try { await navigator.clipboard.writeText(txt); showToast("📋 Transcripción copiada", false); }
  catch (_) { showToast("No se pudo copiar al portapapeles", true); }
});
document.getElementById("btnDownloadTranscript")?.addEventListener("click", () => {
  const txt = formatTranscriptPlainText();
  if (!txt) { showToast("Aún no hay transcripción para descargar", true); return; }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const blob = new Blob([txt], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `transcripcion-${stamp}.txt`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  showToast("💾 Transcripción descargada (.txt)", false);
});
if (els.btnCaptions) els.btnCaptions.onclick = () => { if (guestAuthMode === "guest") return; if (captionsEnabled) stopLiveCaptions(); else startLiveCaptions(); };
if (els.cfgCaptionLang) {
  els.cfgCaptionLang.onchange = () => {
    appSettings.captionLang = els.cfgCaptionLang.value || "es-MX"; saveAppSettings();
    if (captionsEnabled) { stopLiveCaptions(); startLiveCaptions(); }
  };
}
if (els.btnExportMinutes) {
  els.btnExportMinutes.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (guestAuthMode === "guest") return;
    const now = new Date();
    const lines = [
      `# Acta de Reunión — Izeri`, ``,
      `- **Fecha:** ${now.toLocaleString()}`,
      `- **Duración:** ${formatElapsedClock(currentMeetingSeconds())}`,
      `- **Participantes:** ${[guestNameValue, ...Array.from(peerNames.values())].join(", ")}`, ``,
    ];
    if (guestPolls.size > 0) {
      lines.push(`## Encuestas`);
      for (const p of guestPolls.values()) {
        lines.push(`### ${p.question}`);
        const counts = new Array(p.options.length).fill(0);
        for (const v of Object.values(p.votes || {})) if (v >= 0 && v < counts.length) counts[v]++;
        p.options.forEach((opt, idx) => lines.push(`- ${opt}: ${counts[idx]} votos`));
        lines.push(``);
      }
    }
    lines.push(`## Registro cronológico (Chat, Subtítulos y Archivos)`);
    if (meetingMinutes.length === 0) lines.push(`_Sin intervenciones registradas._`);
    else for (const item of meetingMinutes) {
      const t = new Date(item.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const tag = item.kind === "caption" ? "💬 Subtítulo" : (item.kind === "file" ? "📎 Archivo" : "💭 Chat");
      lines.push(`- **[${t}] [${tag}] ${item.author}:** ${item.text}`);
    }
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob), a = document.createElement("a"), pad = (n) => String(n).padStart(2, "0");
    a.href = url; a.download = `acta-pydoit-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.md`;
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 8000);
    showToast("📄 Acta descargada", true);
  };
}

// --- Shared Moderation for Web Guests (Whitelist + HMAC Secret) ---
function isGuestCoHost() {
  if (guestAuthMode === "guest") return false;
  return guestModerators.has(selfId) || (hostPeerId && selfId === hostPeerId);
}
function canGuestModerate() {
  return isGuestCoHost();
}
function syncGuestModeRestrictions(isGuestMode) {
  // Barra superior: para invitado o usuario web sin rol de moderador, ocultar todo menos el botón Salir.
  const hideTopBar = isGuestMode || !canGuestModerate();
  for (const el of [els.meetingTimerBadge, els.connBadge, els.roomBadge, document.getElementById("btnOpenJoin")]) {
    if (el) el.style.display = hideTopBar ? "none" : "";
  }
  if (hideTopBar && els.recBadge) els.recBadge.style.display = "none";

  // Controles de llamada: invitado no abre pizarra, graba ni genera subtítulos.
  if (els.btnWhiteboard) els.btnWhiteboard.style.display = isGuestMode ? "none" : "";
  if (els.btnRecord) els.btnRecord.style.display = isGuestMode ? "none" : "";
  if (els.btnCaptions) els.btnCaptions.style.display = isGuestMode ? "none" : "";
  if (isGuestMode && els.btnRecordPause) els.btnRecordPause.style.display = "none";

  // Chat: ocultar Encuesta, Acta y Asistencia al invitado.
  if (els.btnCreatePoll) els.btnCreatePoll.style.display = isGuestMode ? "none" : "";
  if (els.btnExportMinutes) els.btnExportMinutes.style.display = isGuestMode ? "none" : "";
  if (els.btnExportAttendance) els.btnExportAttendance.style.display = isGuestMode ? "none" : "";
  if (isGuestMode && els.pollComposer) els.pollComposer.classList.add("hidden");
  if (typeof renderTranscriptPanel === "function") renderTranscriptPanel();

  // Barra lateral: mostrar "Mi perfil" solo al invitado.
  const mainContainer = document.querySelector("main.container");
  const guestSidebar = document.getElementById("docsGuestSidebar");
  if (mainContainer) mainContainer.classList.toggle("has-guest-sidebar", isGuestMode);
  if (guestSidebar) guestSidebar.classList.toggle("hidden", !isGuestMode);
  const gpText = document.getElementById("guestProfileNameText");
  if (gpText) gpText.textContent = guestNameValue || "Invitado";
  const gpEdit = document.getElementById("guestProfileEditRow");
  const gpIn = document.getElementById("guestProfileNameInput");
  if (gpIn && gpEdit?.classList.contains("hidden")) gpIn.value = guestNameValue || "";

  if (isGuestMode) {
    if (typeof isRecordingActive !== "undefined" && isRecordingActive && typeof stopRecording === "function") {
      stopRecording();
    }
    if (typeof captionsEnabled !== "undefined" && captionsEnabled && typeof stopLiveCaptions === "function") {
      stopLiveCaptions();
    }
  }

  // Configuración: ocultar grabación, idioma de subtítulos y sus atajos.
  const recSec = document.getElementById("cfgRecordingSection");
  if (recSec) recSec.classList.toggle("hidden", isGuestMode);
  const capSec = document.getElementById("cfgCaptionLangSection");
  if (capSec) capSec.classList.toggle("hidden", isGuestMode);
  const recTabBtn = document.querySelector('.settings-tab[data-settings-tab="recording"]');
  if (recTabBtn) recTabBtn.textContent = isGuestMode ? "Conexión" : "Grabación";
  document.querySelectorAll('#cfgTab-shortcuts [data-guest-hide="true"]').forEach((el) => {
    el.classList.toggle("hidden", isGuestMode);
  });
}

function syncGuestModerationUI() {
  const isGuestMode = guestAuthMode === "guest";
  syncGuestModeRestrictions(isGuestMode);
  const canMod = canGuestModerate();
  const coHost = isGuestCoHost();
  const emailNorm = isGuestMode ? "" : normalizeGuestEmail(guestEmailValue);
  const inList = !!(emailNorm && guestWhitelist.includes(emailNorm));
  if (els.cfgGuestModeBox) els.cfgGuestModeBox.style.display = isGuestMode ? "block" : "none";
  if (els.cfgPeerModAuthBox) els.cfgPeerModAuthBox.style.display = isGuestMode ? "none" : "block";
  if (els.cfgReadonlyWhitelist) {
    els.cfgReadonlyWhitelist.value = guestWhitelist.length ? guestWhitelist.join("\n") : "Sin correos en la whitelist.";
  }
  if (els.cfgSelfIdentityStatus) {
    if (isGuestMode) {
      els.cfgSelfIdentityStatus.textContent = "Sesión: Modo Invitado (sin correo) · Sin permisos de Host ni moderación";
    } else if (!emailNorm) {
      els.cfgSelfIdentityStatus.textContent = "Inicia sesión con tu correo para ver tus permisos.";
    } else if (guestModerators.has(selfId)) {
      els.cfgSelfIdentityStatus.textContent = `Sesión: ${emailNorm} · 🛡️ Moderador verificado por Whitelist`;
    } else if (inList) {
      els.cfgSelfIdentityStatus.textContent = guestHasModSecret
        ? `Sesión: ${emailNorm} · ⚠️ Correo en Whitelist — falta validar clave secreta de moderador`
        : `Sesión: ${emailNorm} · ℹ️ Correo en Whitelist, pero el Host no ha configurado clave secreta`;
    } else {
      els.cfgSelfIdentityStatus.textContent = `Sesión: ${emailNorm} · 👤 Participante (correo no incluido en la Whitelist de moderación)`;
    }
  }
  if (els.cfgMyModKey && guestModKeyValue && document.activeElement !== els.cfgMyModKey) {
    els.cfgMyModKey.value = guestModKeyValue;
  }
  if (els.modClaimInlineKey && guestModKeyValue && document.activeElement !== els.modClaimInlineKey) {
    els.modClaimInlineKey.value = guestModKeyValue;
  }
  const dcOpen = Boolean(controlDC && controlDC.readyState === "open");
  if (els.modRoleBadge) {
    if (isGuestMode || !dcOpen || !emailNorm || !canMod) {
      els.modRoleBadge.classList.add("hidden");
    } else {
      els.modRoleBadge.classList.remove("hidden");
      els.modRoleBadge.classList.remove("is-verified", "is-needs-key", "is-participant");
      els.modRoleBadge.textContent = "🛡️ Moderador";
      els.modRoleBadge.classList.add("is-verified");
    }
  }
  if (els.modClaimBanner && els.modClaimBannerText && els.modClaimInlineForm) {
    const isMod = guestModerators.has(selfId);
    let showBanner = false;
    let showForm = false;
    let isInfoOnly = false;
    if (!isGuestMode && dcOpen && emailNorm && !isMod && !modBannerDismissed) {
      if (lastModClaimCode === "secret-expired") {
        showBanner = true;
        els.modClaimBannerText.textContent = "⛔ La clave de moderador del Host caducó. Solicita al Host actualizar Izeri.";
      } else if (inList && guestHasModSecret) {
        showBanner = true;
        showForm = true;
        els.modClaimBannerText.textContent = lastModClaimCode === "invalid-secret"
          ? `🔐 Clave incorrecta para ${emailNorm}. Ingresa la clave secreta de moderador:`
          : `🔑 Tu correo (${emailNorm}) está en la Whitelist. Ingresa la clave secreta para activar permisos de moderador:`;
      } else if (lastModClaimCode === "not-whitelisted") {
        showBanner = true;
        isInfoOnly = true;
        els.modClaimBannerText.textContent = `ℹ️ ${emailNorm} no está incluido en la Whitelist de moderación del Host (modo participante).`;
      }
    }
    els.modClaimBanner.classList.toggle("hidden", !showBanner);
    els.modClaimBanner.classList.toggle("is-info", isInfoOnly);
    els.modClaimInlineForm.classList.toggle("hidden", !showForm);
  }
  if (els.localModTag) {
    els.localModTag.style.display = guestModerators.has(selfId) ? "inline-block" : "none";
  }
  if (els.localModBar) {
    els.localModBar.style.display = canMod ? "flex" : "none";
    els.localModBar.classList.toggle("has-active", spotlightPeerId === selfId);
  }
  if (els.btnLocalSpotlight) els.btnLocalSpotlight.classList.toggle("is-active", spotlightPeerId === selfId);
  if (els.localCard) els.localCard.classList.toggle("is-global-spotlight", spotlightPeerId === selfId);

  if (els.spotlightBanner && els.spotlightBannerText) {
    if (spotlightPeerId) {
      const tName = spotlightPeerId === selfId ? `${guestNameValue} (Tú)` : getRemoteDisplayName(spotlightPeerId);
      const by = spotlightByName ? ` (por ${spotlightByName})` : "";
      els.spotlightBannerText.textContent = `⭐ ${tName} está destacado para toda la sala${by}`;
      els.spotlightBanner.style.display = "flex";
      if (els.btnClearSpotlight) els.btnClearSpotlight.style.display = canMod ? "inline-flex" : "none";
    } else {
      els.spotlightBanner.style.display = "none";
    }
  }
  updateRemoteLabels();
  for (const [peerId, entry] of remoteCards.entries()) {
    const isTargetHost = peerId === hostPeerId;
    const isSpot = spotlightPeerId === peerId;
    const isMod = guestModerators.has(peerId);
    entry.card.classList.toggle("is-global-spotlight", isSpot);
    if (entry.modBar) {
      entry.modBar.style.display = canMod ? "flex" : "none";
      entry.modBar.classList.toggle("has-active", isSpot);
    }
    if (entry.btnModSpotlight) entry.btnModSpotlight.classList.toggle("is-active", isSpot);
    if (entry.btnModLowerHand) entry.btnModLowerHand.style.display = (canMod && raisedHandPeers.has(peerId)) ? "inline-flex" : "none";
    if (entry.btnModPromote) {
      entry.btnModPromote.style.display = (coHost && !isTargetHost) ? "inline-flex" : "none";
      entry.btnModPromote.classList.toggle("is-active", isMod);
    }
    if (entry.btnModKick) entry.btnModKick.style.display = (canMod && !isTargetHost) ? "inline-flex" : "none";
  }
  if (typeof syncWhiteboardLockUI === "function") syncWhiteboardLockUI();
  if (typeof syncGuestModQuickControls === "function") syncGuestModQuickControls();
}
function handleIncomingGuestModeration(cm) {
  if (!cm?.modAction) return;
  const actor = cm.name || getRemoteDisplayName(cm.from);
  if (cm.modAction === "mute" && cm.targetId === selfId) {
    const aTrack = localStream?.getAudioTracks()[0];
    if (aTrack && aTrack.enabled) { aTrack.enabled = false; syncLocalMediaUI(); }
    showToast(`🔇 ${actor} silenció tu micrófono`, true);
  } else if (cm.modAction === "mute-all" && cm.from !== selfId) {
    const aTrack = localStream?.getAudioTracks()[0];
    if (aTrack && aTrack.enabled) { aTrack.enabled = false; syncLocalMediaUI(); }
    showToast(`🔇 ${actor} silenció todos los micrófonos`, true);
  } else if (cm.modAction === "lower-hand" && cm.targetId) {
    raisedHandPeers.delete(cm.targetId); syncRaisedHandsUI();
    if (cm.targetId === selfId) showToast(`✋ ${actor} bajó tu mano`);
  } else if (cm.modAction === "kick" && cm.targetId === selfId) {
    showToast(`🚫 ${actor} te expulsó de la sala`, true);
    teardownPeerConnection();
  } else if (cm.modAction === "set-mod" && cm.targetId === selfId) {
    showToast(cm.enabled ? `🛡️ ${actor} te nombró Co-anfitrión (Moderador)` : `🛡️ ${actor} retiró tu rol de moderador`, true);
  } else if (cm.modAction === "spotlight") {
    spotlightPeerId = cm.targetId || "";
    spotlightByName = cm.targetId ? actor : "";
    syncGuestModerationUI();
    refreshStageLayout();
  }
}
if (els.btnLocalSpotlight) {
  els.btnLocalSpotlight.onclick = (e) => {
    e.stopPropagation();
    const next = spotlightPeerId === selfId ? "" : selfId;
    spotlightPeerId = next; spotlightByName = next ? guestNameValue : "";
    syncGuestModerationUI();
    refreshStageLayout();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: next, modAction: "spotlight" });
  };
}
if (els.btnClearSpotlight) {
  els.btnClearSpotlight.onclick = () => {
    spotlightPeerId = ""; spotlightByName = "";
    syncGuestModerationUI();
    refreshStageLayout();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: "", modAction: "spotlight" });
  };
}
async function submitGuestModKey(rawKey) {
  if (guestAuthMode === "guest") {
    showToast("⚠️ En modo invitado no puedes usar permisos de moderación.", true);
    return;
  }
  const key = String(rawKey || "").trim();
  guestModKeyValue = key;
  if (els.guestModKey) els.guestModKey.value = key;
  if (els.cfgMyModKey) els.cfgMyModKey.value = key;
  if (els.modClaimInlineKey) els.modClaimInlineKey.value = key;
  if (!els.rememberGuestProfile || els.rememberGuestProfile.checked) {
    if (key) localStorage.setItem("pydoit_guest_mod_key", key);
    else localStorage.removeItem("pydoit_guest_mod_key");
  }
  if (!isValidEmailAddress(guestEmailValue)) {
    showToast("⚠️ Primero inicia sesión con tu correo electrónico.", true);
    return;
  }
  if (!controlDC || controlDC.readyState !== "open") {
    showToast("ℹ️ Conéctate a la sala para validar tus credenciales con el Host.", false);
    return;
  }
  await buildAndSendGuestModClaim();
}
if (els.btnVerifyModKey) {
  els.btnVerifyModKey.onclick = () => submitGuestModKey(els.cfgMyModKey?.value || "");
}
if (els.btnVerifyInlineModKey) {
  els.btnVerifyInlineModKey.onclick = () => submitGuestModKey(els.modClaimInlineKey?.value || "");
}
if (els.modClaimInlineKey) {
  els.modClaimInlineKey.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitGuestModKey(els.modClaimInlineKey.value);
    }
  });
}
if (els.btnToggleInlineModKey) {
  els.btnToggleInlineModKey.onclick = (e) => {
    togglePasswordVisibility(els.modClaimInlineKey, e.currentTarget);
  };
}
if (els.btnDismissModBanner) {
  els.btnDismissModBanner.onclick = () => {
    modBannerDismissed = true;
    syncGuestModerationUI();
  };
}
if (els.modRoleBadge) {
  els.modRoleBadge.onclick = () => {
    modBannerDismissed = false;
    syncGuestModerationUI();
    if (els.modClaimBanner && !els.modClaimBanner.classList.contains("hidden") && els.modClaimInlineForm && !els.modClaimInlineForm.classList.contains("hidden")) {
      els.modClaimInlineKey?.focus();
    } else if (typeof openSettingsModal === "function") {
      openSettingsModal("notifications");
    }
  };
}
if (els.btnGuestSwitchToEmail) {
  els.btnGuestSwitchToEmail.onclick = () => {
    if (els.settingsModal) els.settingsModal.classList.add("hidden");
    setGuestAuthMode("email");
    showGuestStep("email");
    els.joinOverlay?.classList.remove("hidden");
    els.guestEmail?.focus();
  };
}

const docsMainContainer = document.querySelector("main.container");
const btnDocsSidebarMenu = document.getElementById("btnDocsSidebarMenu");
function setDocsSidebarCollapsed(collapsed) {
  if (!docsMainContainer) return;
  docsMainContainer.classList.toggle("sidebar-collapsed", !!collapsed);
  if (btnDocsSidebarMenu) {
    btnDocsSidebarMenu.setAttribute("aria-expanded", collapsed ? "false" : "true");
    btnDocsSidebarMenu.title = collapsed ? "Expandir Mi perfil" : "Contraer Mi perfil";
  }
  localStorage.setItem("pydoit_guest_sidebar_collapsed", collapsed ? "1" : "0");
}
if (btnDocsSidebarMenu) {
  btnDocsSidebarMenu.onclick = () => {
    setDocsSidebarCollapsed(!docsMainContainer?.classList.contains("sidebar-collapsed"));
  };
  if (localStorage.getItem("pydoit_guest_sidebar_collapsed") === "1") {
    setDocsSidebarCollapsed(true);
  }
}

function setDocsGuestProfileEditMode(editing) {
  document.getElementById("guestProfileViewRow")?.classList.toggle("hidden", editing);
  document.getElementById("guestProfileEditRow")?.classList.toggle("hidden", !editing);
  if (editing) {
    const inp = document.getElementById("guestProfileNameInput");
    if (inp) {
      inp.value = guestNameValue || "";
      inp.focus();
      inp.select();
    }
  }
}

function saveDocsGuestProfileName() {
  const inp = document.getElementById("guestProfileNameInput");
  const name = (inp?.value || "").trim();
  if (!name) {
    showToast("Escribe un nombre de usuario", true);
    inp?.focus();
    return;
  }
  const oldProfileKey = typeof getActiveGuestReactionProfile === "function" ? getActiveGuestReactionProfile().key : "";
  guestNameValue = name;
  localStorage.setItem("pydoit_guest_name", name);
  if (typeof migrateDocsGuestReactionProfileOnRename === "function") {
    migrateDocsGuestReactionProfileOnRename(oldProfileKey, name);
  }
  if (els.guestOnlyName) els.guestOnlyName.value = name;
  if (els.guestName) els.guestName.value = name;
  const gpText = document.getElementById("guestProfileNameText");
  if (gpText) gpText.textContent = name;
  setDocsGuestProfileEditMode(false);
  syncLocalMediaUI();
  if (controlDC && controlDC.readyState === "open") {
    sendControl({
      type: "metrics",
      from: selfId,
      name: guestNameValue,
      metrics: buildGuestMetrics(),
      peerList: [],
    });
  }
  showToast("Nombre actualizado", true);
}

document.getElementById("btnGuestEditName")?.addEventListener("click", () => setDocsGuestProfileEditMode(true));
document.getElementById("btnGuestCancelName")?.addEventListener("click", () => setDocsGuestProfileEditMode(false));
document.getElementById("btnGuestSaveName")?.addEventListener("click", saveDocsGuestProfileName);
document.getElementById("guestProfileNameInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); saveDocsGuestProfileName(); }
  if (e.key === "Escape") { e.preventDefault(); setDocsGuestProfileEditMode(false); }
});

function renderGuestCountdownTicker() {
  if (!els.countdownBanner || !els.countdownBannerText) return;
  if (!guestCountdownEndsAtMs || guestCountdownEndsAtMs <= 0) {
    els.countdownBanner.classList.add("hidden");
    return;
  }
  const remSec = Math.max(0, Math.ceil((guestCountdownEndsAtMs - Date.now()) / 1000));
  const by = guestCountdownBy ? ` · por ${guestCountdownBy}` : "";
  if (remSec <= 0) {
    els.countdownBannerText.textContent = `⏰ ¡Tiempo cumplido! (00:00)${by}`;
    if (!guestCountdownNotified) {
      guestCountdownNotified = true;
      playCountdownBell();
      showToast("🔔 ¡Tiempo cumplido! El cronómetro llegó a 00:00", true);
    }
  } else {
    els.countdownBannerText.textContent = `⏳ ${formatElapsedClock(remSec)}${by}`;
  }
  els.countdownBanner.classList.remove("hidden");
  if (els.btnStopCountdown) {
    els.btnStopCountdown.style.display = canGuestModerate() ? "inline-flex" : "none";
  }
}
setInterval(renderGuestCountdownTicker, 500);

function syncGuestModQuickControls() {
  const canMod = canGuestModerate();
  if (els.modQuickBar) els.modQuickBar.classList.toggle("hidden", !canMod);
  if (els.btnRoomLockToggle) {
    els.btnRoomLockToggle.textContent = guestRoomLocked ? "🔐 Candado: Bloqueada" : "🔓 Candado: Abierta";
    els.btnRoomLockToggle.classList.toggle("is-active", guestRoomLocked);
  }
  renderGuestCountdownTicker();
}

if (els.btnMuteAll) {
  els.btnMuteAll.onclick = () => {
    if (!canGuestModerate()) return;
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, modAction: "mute-all" });
    showToast("🔇 Se silenciaron todos los micrófonos", true);
  };
}
if (els.btnRoomLockToggle) {
  els.btnRoomLockToggle.onclick = () => {
    if (!canGuestModerate()) return;
    guestRoomLocked = !guestRoomLocked;
    sendControl({ type: "room-lock", from: selfId, name: guestNameValue, enabled: guestRoomLocked });
    syncGuestModQuickControls();
    showToast(guestRoomLocked ? "🔐 Sala bloqueada" : "🔓 Sala abierta", true);
  };
}
function stepGuestCountdownMinutes(delta) {
  if (!els.countdownMinutesInput) return;
  let mins = parseInt(els.countdownMinutesInput.value || "5", 10);
  if (!Number.isFinite(mins)) mins = 5;
  mins = Math.max(1, Math.min(999, mins + delta));
  els.countdownMinutesInput.value = String(mins);
}
document.getElementById("btnCountdownMinus")?.addEventListener("click", () => stepGuestCountdownMinutes(-1));
document.getElementById("btnCountdownPlus")?.addEventListener("click", () => stepGuestCountdownMinutes(1));
if (els.btnStartCountdown) {
  els.btnStartCountdown.onclick = () => {
    if (!canGuestModerate()) return;
    let mins = parseInt(els.countdownMinutesInput?.value || "5", 10);
    if (!Number.isFinite(mins) || mins < 1) mins = 1;
    if (mins > 999) mins = 999;
    if (els.countdownMinutesInput) els.countdownMinutesInput.value = String(mins);
    guestCountdownEndsAtMs = Date.now() + mins * 60 * 1000;
    guestCountdownBy = guestNameValue;
    guestCountdownNotified = false;
    renderGuestCountdownTicker();
    sendControl({ type: "countdown", from: selfId, name: guestNameValue, countdownEndsAt: guestCountdownEndsAtMs });
  };
}
if (els.countdownMinutesInput) {
  els.countdownMinutesInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); els.btnStartCountdown?.click(); }
  });
}
if (els.btnStopCountdown) {
  els.btnStopCountdown.onclick = () => {
    if (!canGuestModerate()) return;
    guestCountdownEndsAtMs = 0;
    guestCountdownBy = "";
    renderGuestCountdownTicker();
    sendControl({ type: "countdown", from: selfId, name: guestNameValue, countdownEndsAt: 0 });
  };
}
if (els.btnExportAttendance) {
  els.btnExportAttendance.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (guestAuthMode === "guest") return;
    recordGuestAttendance(selfId, guestNameValue);
    const csvEscape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const fmtTime = (ms) => (ms > 0 ? new Date(ms).toLocaleTimeString() : "");
    const lines = [["Nombre", "Correo", "Rol", "Entrada", "Salida", "Estado"].map(csvEscape).join(",")];
    for (const r of guestAttendance.values()) {
      lines.push([r.name, r.email || "", r.role || "Participante", fmtTime(r.joinedAt), fmtTime(r.leftAt), r.leftAt > 0 ? "Salió" : "Presente"].map(csvEscape).join(","));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `asistencia-izeri.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
    showToast("📋 Lista de asistencia (.csv) descargada", true);
  };
}

// Enlace directo / reunión reservada (#invite=... / #mod=... / #code=...)
function decodeGuestB64UrlJson(token) {
  let b64 = String(token || "").trim().replaceAll("-", "+").replaceAll("_", "/");
  while (b64.length % 4 !== 0) b64 += "=";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function parseGuestReservedOrCodeInput(rawInput) {
  const s = String(rawInput || "").trim();
  if (!s) return { role: "", code: "", pass: "", room: "", modToken: "", scheduledAt: "" };
  try {
    let params = null;
    if (s.includes("#")) params = new URLSearchParams(s.slice(s.indexOf("#") + 1));
    else if (s.includes("?")) params = new URLSearchParams(s.slice(s.indexOf("?") + 1));
    else if (s.startsWith("invite=") || s.startsWith("mod=") || s.startsWith("code=")) params = new URLSearchParams(s);
    if (params) {
      const modTok = params.get("mod");
      if (modTok) {
        const d = decodeGuestB64UrlJson(modTok);
        return { role: "mod", code: String(d.code || "").trim(), pass: String(d.pass || ""), room: String(d.room || ""), modToken: String(d.modToken || ""), scheduledAt: String(d.at || "") };
      }
      const invTok = params.get("invite");
      if (invTok) {
        const d = decodeGuestB64UrlJson(invTok);
        return { role: "guest", code: String(d.code || "").trim(), pass: String(d.pass || ""), room: String(d.room || ""), modToken: "", scheduledAt: String(d.at || "") };
      }
      const codeOnly = params.get("code");
      if (codeOnly) return { role: "", code: codeOnly.trim(), pass: "", room: "", modToken: "", scheduledAt: "" };
    }
  } catch (_) { }
  if (s.includes("://") || s.includes("/")) {
    return { role: "", code: "", pass: "", room: "", modToken: "", scheduledAt: "" };
  }
  return { role: "", code: s, pass: "", room: "", modToken: "", scheduledAt: "" };
}

document.getElementById("btnCancelReservedWait")?.addEventListener("click", () => {
  reservedWaitCancelled = true;
  document.getElementById("reservedWaitBox")?.classList.add("hidden");
  setJoinStatus("");
});

async function joinViaShortCodeWithAutoWait(code, password, allowAutoWait = false) {
  const waitBox = document.getElementById("reservedWaitBox");
  const waitTxt = document.getElementById("reservedWaitText");
  reservedWaitCancelled = false;
  if (waitBox) waitBox.classList.add("hidden");
  try {
    return await joinViaShortCode(code, password);
  } catch (err) {
    const isTimeout = err && /Tiempo agotado/i.test(err.message || "");
    if (!allowAutoWait || !isTimeout) throw err;
    const roomLabel = activeReservedInvite?.room ? `«${activeReservedInvite.room}»` : `«${code}»`;
    let attempt = 1;
    while (!reservedWaitCancelled) {
      attempt++;
      if (waitBox) waitBox.classList.remove("hidden");
      for (let sec = 5; sec >= 1 && !reservedWaitCancelled; sec--) {
        if (waitTxt) waitTxt.textContent = `⏳ El anfitrión aún no inicia ${roomLabel}. Reintentando en ${sec}s (intento #${attempt})...`;
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (reservedWaitCancelled) break;
      if (waitTxt) waitTxt.textContent = `🔄 Buscando anfitrión para ${roomLabel} (intento #${attempt})...`;
      try {
        const res = await joinViaShortCode(code, password);
        if (waitBox) waitBox.classList.add("hidden");
        return res;
      } catch (retryErr) {
        if (!/Tiempo agotado/i.test(retryErr?.message || "")) {
          if (waitBox) waitBox.classList.add("hidden");
          throw retryErr;
        }
      }
    }
    if (waitBox) waitBox.classList.add("hidden");
    throw new Error("__reserved_wait_cancelled__");
  }
}

function applyReservedInviteFromURL(rawHref = window.location.href) {
  try {
    const parsed = parseGuestReservedOrCodeInput(rawHref);
    if (!parsed.code) return false;
    activeReservedInvite = parsed;
    if (els.shortCodeIn) els.shortCodeIn.value = parsed.code;
    if (els.guestOnlyCode) els.guestOnlyCode.value = parsed.code;
    if (parsed.pass) {
      if (els.shortPassIn) els.shortPassIn.value = parsed.pass;
      if (els.guestOnlyPass) els.guestOnlyPass.value = parsed.pass;
    }
    const whenTxt = parsed.scheduledAt
      ? ` · 📅 ${new Date(parsed.scheduledAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`
      : "";
    if (parsed.role === "mod") {
      reservedModTokenValue = parsed.modToken || "";
      const modBanner = document.getElementById("emailReservedBanner");
      if (modBanner) {
        modBanner.textContent = `🛡️ Invitación de Moderador para: ${parsed.room || parsed.code}${whenTxt}. Ingresa tu correo y nombre para entrar con permisos de moderación.`;
        modBanner.classList.add("is-mod");
        modBanner.classList.remove("hidden");
      }
      setGuestAuthMode("email");
      showGuestStep("email");
      if (els.guestEmail && !els.guestEmail.value) els.guestEmail.focus();
      else els.guestName?.focus();
      return true;
    }
    reservedModTokenValue = "";
    activeReservedInvite = { ...parsed, role: "guest" };
    const gBanner = document.getElementById("guestReservedBanner");
    if (gBanner) {
      gBanner.textContent = parsed.room
        ? `📅 Reunión reservada: ${parsed.room}${whenTxt}. Escribe tu nombre para entrar.`
        : `🔗 Código de sala: ${parsed.code}. Escribe tu nombre para entrar.`;
      gBanner.classList.remove("hidden");
    }
    setGuestAuthMode("guest");
    showGuestStep("guest");
    els.guestOnlyName?.focus();
    return true;
  } catch (_) {
    return false;
  }
}

document.getElementById("btnLandingContinue")?.addEventListener("click", () => {
  const inp = document.getElementById("landingLinkInput");
  const raw = (inp?.value || "").trim();
  if (!raw) {
    setJoinError("Pega primero el enlace de invitación o código de la reunión.");
    inp?.focus();
    return;
  }
  const applied = applyReservedInviteFromURL(raw);
  if (!applied) {
    setJoinError("Enlace o código no reconocido. Verifica la invitación que recibiste.");
    inp?.focus();
  }
});
document.getElementById("landingLinkInput")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    document.getElementById("btnLandingContinue")?.click();
  }
});
document.getElementById("btnRejoinActiveInvite")?.addEventListener("click", () => {
  if (!activeReservedInvite?.code) {
    showGuestStep("choice");
    return;
  }
  if (activeReservedInvite.role === "mod") {
    setGuestAuthMode("email");
    showGuestStep("email");
  } else {
    setGuestAuthMode("guest");
    showGuestStep("guest");
  }
});
document.getElementById("btnGoToLandingHome")?.addEventListener("click", () => {
  activeReservedInvite = null;
  reservedModTokenValue = "";
  document.getElementById("emailReservedBanner")?.classList.add("hidden");
  document.getElementById("guestReservedBanner")?.classList.add("hidden");
  const landingIn = document.getElementById("landingLinkInput");
  if (landingIn) landingIn.value = "";
  if (window.location.hash) {
    try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch (_) { window.location.hash = ""; }
  }
  showGuestStep("choice");
});

// PWA Service Worker + Botón Instalar App
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("./sw.js").catch(() => { });
}
let deferredPWAPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPWAPrompt = e;
  document.getElementById("pwaInstallRow")?.classList.remove("hidden");
});
document.getElementById("btnInstallPWA")?.addEventListener("click", async () => {
  if (!deferredPWAPrompt) return;
  deferredPWAPrompt.prompt();
  await deferredPWAPrompt.userChoice.catch(() => { });
  deferredPWAPrompt = null;
  document.getElementById("pwaInstallRow")?.classList.add("hidden");
});

syncGuestModerationUI();
syncGuestModQuickControls();
applyReservedInviteFromURL();

// --- Saved Rooms per Profile (Web Portal) ---

function sanitizeGuestSavedRoomsList(list) {
  const out = [];
  const seen = new Set();
  for (const item of (Array.isArray(list) ? list : [])) {
    if (!item || typeof item !== "object") continue;
    const code = String(item.code || "").trim().slice(0, 64);
    if (!code) continue;
    const key = code.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      code,
      label: String(item.label || code).trim().slice(0, 80) || code,
      password: String(item.password || "").trim(),
      updatedAt: Number(item.updatedAt) || Date.now(),
    });
    if (out.length >= MAX_GUEST_SAVED_ROOMS) break;
  }
  return out;
}

function readAllGuestSavedRooms() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GUEST_PROFILE_ROOMS_LS_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeGuestSavedRooms(profileKey, rooms) {
  if (!profileKey) return;
  try {
    const map = readAllGuestSavedRooms();
    map[profileKey] = sanitizeGuestSavedRoomsList(rooms);
    localStorage.setItem(GUEST_PROFILE_ROOMS_LS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function getGuestPortalEmailKey() {
  const email = String(guestEmailValue || els.guestEmail?.value || localStorage.getItem("pydoit_guest_email") || "")
    .trim().toLowerCase();
  return email ? `email:${email}` : "";
}

function saveRoomToGuestPortalProfile(profileKey, code, password) {
  if (!profileKey || !profileKey.startsWith("email:") || !code) return;
  const map = readAllGuestSavedRooms();
  const next = sanitizeGuestSavedRoomsList([
    { code, label: code, password: password || "", updatedAt: Date.now() },
    ...(map[profileKey] || []),
  ]);
  writeGuestSavedRooms(profileKey, next);
  renderGuestSavedRoomsUI();
}

function removeGuestPortalSavedRoom(profileKey, code) {
  if (!profileKey || !profileKey.startsWith("email:") || !code) return;
  const map = readAllGuestSavedRooms();
  const next = sanitizeGuestSavedRoomsList(map[profileKey] || []).filter(
    (r) => r.code.toLowerCase() !== code.toLowerCase()
  );
  writeGuestSavedRooms(profileKey, next);
  renderGuestSavedRoomsUI();
}

function populateGuestSavedRoomsBox(listId, boxId, countId, profileKey) {
  const listEl = document.getElementById(listId);
  const boxEl = document.getElementById(boxId);
  const countEl = document.getElementById(countId);
  if (!listEl) return;
  const map = readAllGuestSavedRooms();
  const rooms = (profileKey && profileKey.startsWith("email:")) ? sanitizeGuestSavedRoomsList(map[profileKey] || []) : [];
  if (boxEl) boxEl.classList.toggle("hidden", rooms.length === 0);
  if (countEl) countEl.textContent = rooms.length > 0 ? String(rooms.length) : "";
  listEl.innerHTML = "";
  for (const r of rooms) {
    const row = document.createElement("div");
    row.className = "saved-room-item";
    const info = document.createElement("div");
    info.className = "saved-room-info";
    const title = document.createElement("div");
    title.className = "saved-room-title";
    title.textContent = `⭐ ${r.label}`;
    const meta = document.createElement("div");
    meta.className = "saved-room-meta";
    meta.textContent = r.password ? `Código: ${r.code} · 🔒 Con clave` : `Código: ${r.code}`;
    info.append(title, meta);

    const actions = document.createElement("div");
    actions.className = "saved-room-actions";
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn primary";
    openBtn.textContent = "Entrar";
    openBtn.onclick = () => {
      if (els.shortCodeIn) els.shortCodeIn.value = r.code;
      if (els.shortPassIn) els.shortPassIn.value = r.password || "";
      els.btnJoinShort?.click();
    };
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn subtle";
    delBtn.textContent = "×";
    delBtn.title = "Quitar de guardadas";
    delBtn.onclick = () => removeGuestPortalSavedRoom(profileKey, r.code);
    actions.append(openBtn, delBtn);

    row.append(info, actions);
    listEl.appendChild(row);
  }
}

function renderGuestSavedRoomsUI() {
  populateGuestSavedRoomsBox(
    "guestEmailSavedRoomsList",
    "guestEmailSavedRoomsBox",
    "guestEmailSavedRoomsCount",
    getGuestPortalEmailKey()
  );
}

document.getElementById("btnSaveShortRoom")?.addEventListener("click", () => {
  if (guestAuthMode === "guest") {
    showToast("Los invitados no pueden guardar salas", true);
    return;
  }
  const profileKey = getGuestPortalEmailKey();
  const code = (els.shortCodeIn?.value || "").trim();
  if (!code) {
    setJoinError("Escribe el código corto antes de guardar.");
    els.shortCodeIn?.focus();
    return;
  }
  if (!profileKey) {
    setJoinError("Ingresa primero tu correo electrónico para guardar en tu perfil.");
    return;
  }
  saveRoomToGuestPortalProfile(profileKey, code, (els.shortPassIn?.value || "").trim());
  showToast(`⭐ Sala "${code}" guardada en tu perfil`, false);
});

renderGuestSavedRoomsUI();
