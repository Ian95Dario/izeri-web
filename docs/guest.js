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
let micMonitorTrack = null;
let lastMutedSpeakNoticeAt = 0;
let mutedSpeakStreak = 0;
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
  { id: "popular", label: "🔥 Populares", emojis: ["👍", "👏", "❤️", "😂", "🎉", "🙏", "🔥", "🚀", "💯", "🤩", "😍", "🙌", "💪", "✨", "🤝", "✅", "🥳", "😎", "🫶", "⭐", "🤯", "👀", "☕", "🏆", "🤣", "💡", "👌", "🎯", "⚡", "💖", "🫡", "🌟", "📌", "🤔", "💬", "🎊", "💥", "💎", "🌈", "👑"] },
  { id: "faces", label: "😊 Caras", emojis: ["😂", "🤣", "🤩", "😍", "🥳", "😎", "😅", "😄", "😊", "😇", "🤔", "🤨", "😮", "😲", "🤯", "🥺", "😢", "😭", "😤", "😴", "🤓", "🫠", "🫡", "🤫", "😁", "😆", "😉", "😋", "😜", "🤪", "😏", "😌", "🥱", "😬", "🙄", "😳", "🫣", "🤭", "🤗", "🥶"] },
  { id: "gestures", label: "👍 Gestos", emojis: ["👍", "👎", "👏", "🙏", "🙌", "💪", "🤝", "👀", "🫶", "👌", "✌️", "🤞", "🤟", "🤙", "👋", "🤚", "✋", "☝️", "👉", "🙋", "🤦", "🤷", "🫰", "🫡", "✊", "👊", "🤛", "🤜", "🖐️", "🖖", "🤌", "🤏", "👈", "👆", "👇", "✍️", "🫂", "🙅", "🙆", "🙇"] },
  { id: "meeting", label: "🗓️ Reunión", emojis: ["🙋", "✅", "❌", "❓", "❗", "💬", "🗣️", "🤫", "🔇", "🎙️", "🎧", "📷", "🖥️", "⏱️", "⏳", "📌", "📝", "📋", "📅", "🎯", "💡", "🧠", "☕", "🏃", "📢", "🔔", "🔕", "📊", "📈", "📉", "🗂️", "📎", "🔗", "🔐", "🔓", "💻", "⌨️", "🖨️", "📞", "🎥"] },
  { id: "hearts", label: "❤️ Corazones", emojis: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "🩷", "🩵", "💖", "💗", "💓", "💞", "💘", "💝", "❤️‍🔥", "🤗", "🥰", "😘", "💐", "🌹", "✨", "🩶", "❣️", "💟", "❤️‍🩹", "💌", "💋", "🌸", "🌺", "🌷", "🌼", "🌻", "🫶", "🫂", "🕊️", "🦋", "🌟"] },
  { id: "party", label: "🎉 Fiesta", emojis: ["🎉", "🎊", "🔥", "🚀", "💯", "🏆", "🥇", "🥈", "🥉", "🎖️", "🎯", "⭐", "🌟", "💫", "💥", "⚡", "🥂", "🍾", "🎵", "🎶", "🎈", "🎁", "🎂", "🪩", "🥳", "🎆", "🎇", "🧨", "🪄", "👑", "🎭", "🎪", "🥁", "🎸", "🎷", "🎺", "🎤", "🎧", "🪅", "🍹"] },
  { id: "work", label: "💼 Trabajo", emojis: ["✅", "❌", "⚠️", "💡", "🧠", "📌", "📍", "📝", "💻", "⌨️", "🖱️", "📊", "📈", "📉", "🔍", "🛠️", "⚙️", "🔒", "🔑", "📣", "📦", "🚀", "⏰", "🏁", "💼", "📁", "📂", "🗄️", "🧾", "📑", "📐", "📏", "🧮", "🧪", "🔬", "📡", "🔋", "🔌", "💾", "🌐"] },
  { id: "animals", label: "🐾 Animales", emojis: ["🐶", "🐱", "🦊", "🐼", "🐨", "🦁", "🐯", "🐸", "🐵", "🐧", "🦉", "🦅", "🦋", "🐝", "🐢", "🐙", "🐳", "🐬", "🦄", "🐲", "🦖", "🦩", "🐾", "🪶", "🐻", "🐰", "🐹", "🐭", "🦝", "🐺", "🐴", "🐮", "🐷", "🐤", "🦆", "🦢", "🦜", "🦀", "🐡", "🦈"] },
  { id: "food", label: "☕ Comida", emojis: ["☕", "🍵", "🧋", "🥤", "🧃", "🥐", "🥯", "🍕", "🍔", "🌮", "🌯", "🍣", "🍜", "🥗", "🍎", "🍓", "🍉", "🍇", "🍪", "🍩", "🍰", "🍫", "🍿", "🥂", "🥨", "🧀", "🥪", "🍟", "🌭", "🥞", "🧇", "🥓", "🍝", "🍛", "🍲", "🥑", "🥭", "🍍", "🧁", "🍦"] },
  { id: "sports", label: "⚽ Deportes", emojis: ["⚽", "🏀", "🏈", "⚾", "🎾", "🏐", "🏓", "🏸", "🥊", "🥋", "⛳", "🏹", "🎣", "🛹", "🚴", "🏊", "🏃", "🏋️", "🧘", "🎮", "🕹️", "♟️", "🎲", "🏆", "🥎", "🏉", "🎱", "🎳", "🏒", "🏑", "🥍", "🏏", "⛷️", "🏂", "🏄", "🧗", "🤸", "🏅", "🥇", "🧩"] },
  { id: "nature", label: "🌿 Naturaleza", emojis: ["🌿", "🌱", "🌲", "🌳", "🌴", "🌵", "🌸", "🌺", "🌻", "🌼", "🌷", "🍀", "🍁", "🌞", "🌤️", "🌈", "⛈️", "❄️", "🌊", "🔥", "🌙", "⭐", "🪐", "🌍", "🍂", "🌾", "🪴", "🍄", "🪨", "⛰️", "🌋", "🏝️", "🌅", "🌄", "🌌", "☁️", "🌧️", "⚡", "🌪️", "☄️"] },
  { id: "symbols", label: "✨ Símbolos", emojis: ["✨", "💯", "🔔", "🔕", "💬", "💭", "🆙", "🆕", "🆗", "🆘", "🔴", "🟢", "🟡", "🔵", "⬆️", "⬇️", "➡️", "⬅️", "🔄", "➕", "➖", "✖️", "✔️", "💎", "🟣", "🟠", "⚪", "⚫", "🔶", "🔷", "🔸", "🔹", "♻️", "✳️", "✴️", "❇️", "ℹ️", "⁉️", "‼️", "♾️"] },
];
const MAX_REACTION_PRESETS = 6;
const GUEST_PROFILE_REACTIONS_LS_KEY = "pydoit_guest_profile_reactions";
let activeGuestReactionPresets = [...DEFAULT_REACTION_PRESETS];
let loadedGuestReactionProfileKey = "";

const GUEST_PROFILE_ROOMS_LS_KEY = "pydoit_guest_profile_rooms";
const MAX_GUEST_SAVED_ROOMS = 20;

const meetingMinutes = [], liveCaptionsLog = [];
let captionsController = null, isTranscriptPanelOpen = false;
let guestCountdownEndsAtMs = 0;
let guestCountdownPausedSec = 0;
let guestCountdownBy = "";
let guestCountdownNotified = false;
let guestCountdownWarned30s = false;
let lastDoorSoundAt = 0;
let knownGuestPeerIds = null;

const DEFAULT_SETTINGS = {
  camDeviceId: "", micDeviceId: "", speakerDeviceId: "",
  echoCancellation: true, noiseSuppression: true, autoGainControl: true, mirrorLocalCam: true, camBgEffect: "none",
  joinMicAuto: false, joinCamAuto: false,
  recQuality: "720p", recIncludeWatermark: false, recIncludeCursors: true,
  notifyToasts: true, notifySound: false, reactionSounds: true,
  doorSounds: true, countdownWarn: true, followPresenter: false,
  captionLang: "es-MX", captionEngine: "auto", captionSttUrl: "", captionSttModel: "", captionSttKey: "",
  screenFitDefault: "contain", localPreviewCompact: true, videoQualityMode: "auto", screenShareMode: "detail", enableShortcuts: true, pushToTalk: true,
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
const peerAvatars = new Map();
const peerCamOff = new Set();
let lastSentGuestCamEnabled = null;
const AVATAR_PRESETS = [
  { id: "cat", emoji: "🐱", bg: "linear-gradient(135deg, #f59e0b, #ea580c)" },
  { id: "fox", emoji: "🦊", bg: "linear-gradient(135deg, #ef4444, #d97706)" },
  { id: "owl", emoji: "🦉", bg: "linear-gradient(135deg, #8b5cf6, #4f46e5)" },
  { id: "panda", emoji: "🐼", bg: "linear-gradient(135deg, #10b981, #0f766e)" },
  { id: "bot", emoji: "🤖", bg: "linear-gradient(135deg, #06b6d4, #2563eb)" },
  { id: "astro", emoji: "👩‍🚀", bg: "linear-gradient(135deg, #3b82f6, #7c3aed)" },
  { id: "dev", emoji: "💻", bg: "linear-gradient(135deg, #0ea5e9, #1d4ed8)" },
  { id: "star", emoji: "⭐", bg: "linear-gradient(135deg, #eab308, #ca8a04)" },
];
function sanitizeAvatarValue(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 49152) return "";
  if (/^preset:[a-z0-9_-]{1,20}$/.test(s)) return s;
  if (/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]{8,}$/.test(s)) return s;
  return "";
}
let myAvatarValue = sanitizeAvatarValue(localStorage.getItem("pydoit_guest_avatar") || "");
function isRemoteCamOff(peerId) {
  return Boolean(peerId && peerCamOff.has(peerId));
}
function syncRemoteVideoPlaceholder(peerId, entry) {
  if (!entry || !entry.placeholder) return;
  const camOff = isRemoteCamOff(peerId);
  const v = entry.video;
  const hasActiveFrames = Boolean(
    !camOff &&
    entry.videoStream &&
    entry.videoTrack &&
    entry.videoTrack.readyState !== "ended" &&
    !entry.videoTrack.muted &&
    v &&
    v.videoWidth > 0 &&
    v.videoHeight > 0
  );
  entry.placeholder.classList.toggle("hidden", hasActiveFrames);
  if (v) v.style.opacity = hasActiveFrames ? "" : "0";
}
function getPeerAvatar(peerId) {
  if (!peerId) return "";
  if (peerId === selfId) return myAvatarValue;
  return sanitizeAvatarValue(peerAvatars.get(peerId) || "");
}
function applyAvatarToEl(el, displayName, avatarVal) {
  if (!el) return;
  const clean = sanitizeAvatarValue(avatarVal);
  const cacheKey = `${clean}|${displayName || ""}`;
  if (el.dataset.avatarKey === cacheKey) return;
  el.dataset.avatarKey = cacheKey;
  el.textContent = "";
  el.style.background = "";
  el.classList.remove("is-preset");
  if (clean.startsWith("preset:")) {
    const id = clean.slice("preset:".length);
    const preset = AVATAR_PRESETS.find((p) => p.id === id);
    if (preset) {
      el.style.background = preset.bg;
      el.textContent = preset.emoji;
      el.classList.add("is-preset");
      return;
    }
  }
  if (clean.startsWith("data:image/")) {
    const img = document.createElement("img");
    img.className = "avatar-img";
    img.alt = "";
    img.onerror = () => {
      if (img.parentNode === el) {
        el.textContent = initials(displayName);
      }
    };
    img.src = clean;
    el.appendChild(img);
    return;
  }
  el.textContent = initials(displayName);
}
async function compressAvatarFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
    const sw = img.naturalWidth || img.width || 128;
    const sh = img.naturalHeight || img.height || 128;
    const side = Math.min(sw, sh);
    const sx = Math.max(0, Math.floor((sw - side) / 2));
    const sy = Math.max(0, Math.floor((sh - side) / 2));
    const tryEncode = (px, mime, q) => {
      const c = document.createElement("canvas"); c.width = px; c.height = px;
      c.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, px, px);
      return c.toDataURL(mime, q);
    };
    let out = tryEncode(96, "image/webp", 0.78);
    if (out.length > 12000 || !out.startsWith("data:image/webp")) out = tryEncode(96, "image/jpeg", 0.72);
    if (out.length > 12000) out = tryEncode(72, "image/jpeg", 0.62);
    if (out.length > 12000) out = tryEncode(64, "image/jpeg", 0.5);
    return sanitizeAvatarValue(out);
  } finally { URL.revokeObjectURL(url); }
}
function refreshAllAvatarsUI() {
  const selfName = guestNameValue || "Invitado";
  applyAvatarToEl(els.localAvatarCircle, selfName, myAvatarValue);
  applyAvatarToEl(document.getElementById("cfgAvatarPreview"), selfName, myAvatarValue);
  applyAvatarToEl(document.getElementById("btnGuestAvatarPick"), selfName, myAvatarValue);
  document.querySelectorAll("#cfgAvatarPresets [data-avatar-preset]").forEach((b) => {
    b.classList.toggle("is-selected", myAvatarValue === `preset:${b.dataset.avatarPreset}`);
  });
  const clearBtn = document.getElementById("btnClearAvatar");
  if (clearBtn) clearBtn.disabled = !myAvatarValue;
  for (const [peerId, entry] of remoteCards.entries()) {
    applyAvatarToEl(entry.avatarCircle, getRemoteDisplayName(peerId), getPeerAvatar(peerId));
    syncRemoteVideoPlaceholder(peerId, entry);
  }
  document.querySelectorAll("#chatMessages .chat-msg[data-sender-id]").forEach((msgEl) => {
    const avEl = msgEl.querySelector(".chat-msg-avatar");
    const sid = msgEl.dataset.senderId || "";
    const sname = msgEl.dataset.senderName || sid;
    applyAvatarToEl(avEl, sname, getPeerAvatar(sid));
  });
  if (document.getElementById("participantsModal") && !document.getElementById("participantsModal").classList.contains("hidden")) {
    renderGuestParticipantsModal(true);
  }
}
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
let wbStickyColor = "#fef08a", wbSelectedOpId = "", wbSelectDrag = null;
const wbLaserTrails = new Map();
let wbLastLaserSentAt = 0, wbLastViewportSentAt = 0, wbApplyingFollowViewport = false;
let latestSharedNotesText = "";
let latestSharedNotesList = [];
let guestPulseState = { active: false, topic: "", votes: {} };
let guestActionItems = [];
let guestAgendaItems = [];
let bpmnController = null;
let guestControlledMic = false;
const guestAllowedSpeakers = new Set();
let guestRouletteState = { active: false };
let guestBreakoutState = { active: false, mainCode: "", rooms: [], durationSec: 0, endsAt: 0, members: {} };
let guestMainRoomId = "";
let guestBreakoutTickId = null;
let focusModeEnabled = false;
const guestRouletteSpokenIds = new Set();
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
  cfgQualitySelect: document.getElementById("cfgQualitySelect"),
  cfgJoinMicAuto: document.getElementById("cfgJoinMicAuto"),
  cfgJoinCamAuto: document.getElementById("cfgJoinCamAuto"),
  cfgRecQuality: document.getElementById("cfgRecQuality"),
  cfgRecWatermark: document.getElementById("cfgRecWatermark"),
  cfgRecCursors: document.getElementById("cfgRecCursors"),
  cfgNotifyToasts: document.getElementById("cfgNotifyToasts"),
  cfgNotifySound: document.getElementById("cfgNotifySound"),
  cfgReactionSounds: document.getElementById("cfgReactionSounds"),
  cfgDoorSounds: document.getElementById("cfgDoorSounds"),
  cfgCountdownWarn: document.getElementById("cfgCountdownWarn"),
  cfgFollowPresenter: document.getElementById("cfgFollowPresenter"),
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
  cfgCaptionEngine: document.getElementById("cfgCaptionEngine"),
  cfgCaptionSttPreset: document.getElementById("cfgCaptionSttPreset"),
  cfgCaptionSttUrl: document.getElementById("cfgCaptionSttUrl"),
  cfgCaptionSttModel: document.getElementById("cfgCaptionSttModel"),
  cfgCaptionSttKey: document.getElementById("cfgCaptionSttKey"),
  localSignalBars: document.getElementById("localSignalBars"),
  countdownBanner: document.getElementById("countdownBanner"),
  countdownBannerText: document.getElementById("countdownBannerText"),
  btnPauseCountdown: document.getElementById("btnPauseCountdown"),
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
  btnLocalScreenSpotlight: document.getElementById("btnLocalScreenSpotlight"),
  btnLocalScreenSpotlightCompact: document.getElementById("btnLocalScreenSpotlightCompact"),
  btnWbSpotlight: document.getElementById("btnWbSpotlight"),
  btnBpmnSpotlight: document.getElementById("btnBpmnSpotlight"),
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
  chatDetails: document.getElementById("dockDetails"),
  dockDetails: document.getElementById("dockDetails"),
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

function playDoorSound(kind) {
  if (appSettings.doorSounds === false || focusModeEnabled) return;
  const nowMs = Date.now();
  if (nowMs - lastDoorSoundAt < 1400) return;
  lastDoorSoundAt = nowMs;
  try {
    const ctx = getSharedSfxAudioCtx();
    if (!ctx) return;
    if (kind === "join") {
      playToneStep(ctx, 523.25, 0, 0.11, 0.055, "sine");
      playToneStep(ctx, 659.25, 0.08, 0.16, 0.06, "sine");
    } else {
      playToneStep(ctx, 523.25, 0, 0.11, 0.05, "sine");
      playToneStep(ctx, 392.0, 0.09, 0.16, 0.045, "sine");
    }
  } catch (_) { }
}

function playCountdown30sWarn() {
  if (appSettings.countdownWarn === false) return;
  try {
    const ctx = getSharedSfxAudioCtx();
    if (!ctx) return;
    playToneStep(ctx, 783.99, 0, 0.14, 0.07, "sine");
    playToneStep(ctx, 987.77, 0.13, 0.22, 0.08, "sine");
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
    if (["🎉", "🥳", "🎊", "✨", "🚀", "🔥", "💯", "🏆", "🥇", "🥂", "🌟", "💥", "🎈", "🪩"].includes(e)) {
      playToneStep(ctx, 523.25, 0, 0.11, 0.06, "triangle");
      playToneStep(ctx, 659.25, 0.06, 0.11, 0.06, "triangle");
      playToneStep(ctx, 783.99, 0.12, 0.12, 0.06, "triangle");
      playToneStep(ctx, 1046.5, 0.18, 0.22, 0.07, "sine");
      return;
    }
    if (["❤️", "🧡", "💛", "💚", "💙", "💜", "🩷", "🩵", "🫶", "😍", "🤩", "🥰", "💖", "💗", "💞", "🙏", "💐", "🌹"].includes(e)) {
      playToneStep(ctx, 698.46, 0, 0.16, 0.06, "sine");
      playToneStep(ctx, 880, 0.07, 0.24, 0.065, "sine");
      return;
    }
    if (["😂", "🤣", "😅", "😜", "😄"].includes(e)) {
      playToneStep(ctx, 520, 0, 0.08, 0.06, "triangle", 780);
      playToneStep(ctx, 620, 0.08, 0.11, 0.06, "triangle", 940);
      return;
    }
    if (["👎", "😢", "😭", "🤦", "⚠️", "❌", "🆘"].includes(e)) {
      playToneStep(ctx, 392, 0, 0.12, 0.055, "sine", 330);
      playToneStep(ctx, 311, 0.1, 0.18, 0.055, "sine", 247);
      return;
    }
    playToneStep(ctx, 587.33, 0, 0.12, 0.06, "sine", 880);
  } catch (_) { }
}

function showToast(text, force = false) {
  if (appSettings.notifySound && (!focusModeEnabled || force)) playNotificationDing();
  if (!force && (focusModeEnabled || !appSettings.notifyToasts)) return;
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
  if (captionsController?.isEnabled()) {
    captionsController.stopLiveCaptions();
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

  for (const entry of remoteCards.values()) {
    if (entry.kfTimer) { clearInterval(entry.kfTimer); entry.kfTimer = null; }
    entry.card.remove();
  }
  remoteCards.clear();
  for (const entry of remoteScreens.values()) entry.card.remove();
  remoteScreens.clear();
  peerNames.clear();
  peerAvatars.clear();
  peerCamOff.clear();
  lastSentGuestCamEnabled = null;
  knownGuestPeerIds = null;
  latestSharedNotesText = "";
  latestSharedNotesList = [];
  guestPulseState = { active: false, topic: "", votes: {} };
  guestActionItems = [];
  guestAgendaItems = [];
  guestControlledMic = false;
  guestAllowedSpeakers.clear();
  guestRouletteState = { active: false };
  guestBreakoutState = { active: false, mainCode: "", rooms: [], durationSec: 0, endsAt: 0, members: {} };
  if (typeof syncGuestBreakoutVisibility === "function") syncGuestBreakoutVisibility();
  captionsController?.resetRoomState();
  bpmnController?.reset?.();
  try { micMonitorTrack?.stop(); } catch (_) { }
  micMonitorTrack = null;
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
  if (typeof guestCountdownEndsAtMs !== "undefined") { guestCountdownEndsAtMs = 0; guestCountdownPausedSec = 0; guestCountdownBy = ""; }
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
  guestMainRoomId = "";
  els.roomBadge.textContent = "Sala: -";
  els.roomBadge.title = "";
  els.btnLeave.disabled = true;
  const dockLeaveBtn = document.getElementById("btnDockLeave");
  if (dockLeaveBtn) dockLeaveBtn.disabled = true;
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
      const dockLeaveBtn = document.getElementById("btnDockLeave");
      if (dockLeaveBtn) dockLeaveBtn.disabled = false;
      els.joinOverlay.classList.add("hidden");
      setJoinError("");
      setJoinStatus("");
      showToast("Conectado a la llamada");
      unlockAllAudio();
      for (const delay of [400, 1500]) {
        setTimeout(() => {
          if (pc && controlDC && controlDC.readyState === "open") {
            sendControl({ type: "request-keyframe", from: selfId, targetId: "" });
            unlockAllAudio();
          }
        }, delay);
      }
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
    if (e.transceiver && (e.transceiver.direction === "sendonly" || e.transceiver.direction === "inactive")) return;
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
      if (t.kind === "video") {
        videoSender = sender;
        const tr = pc.getTransceivers?.().find((x) => x.sender === sender);
        preferTransceiverCodecs(tr, false);
      }
    }
  }
  if (!audioSender) {
    pc.addTransceiver("audio", { direction: "recvonly" });
  }
  if (!videoSender) {
    const vTr = pc.addTransceiver("video", { direction: "recvonly" });
    preferTransceiverCodecs(vTr, false);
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
    if (myAvatarValue) {
      sendControl({ type: "avatar-sync", from: selfId, name: guestNameValue, avatar: myAvatarValue });
    }
    const camEnabledNow = Boolean(localStream && localStream.getVideoTracks()[0]?.enabled);
    lastSentGuestCamEnabled = camEnabledNow;
    sendControl({ type: "cam-state", from: selfId, enabled: camEnabledNow });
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
    if (pendingRenegotiate && !makingOffer && pc && pc.signalingState === "stable") {
      renegotiateWithHost().catch(() => { });
    }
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
        if (typeof evaluateGuestVideoQuality === "function") evaluateGuestVideoQuality();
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
              if (entry.kfTimer) { clearInterval(entry.kfTimer); entry.kfTimer = null; }
              entry.card.remove();
              remoteCards.delete(id);
              peerCamOff.delete(id);
              captionsController?.removePeer(id);
              removeRemoteScreen(id);
              removedAny = true;
            }
          }
          if (removedAny) refreshStageLayout();
          const curPeerSet = new Set(Array.from(activeSet).filter((id) => id && id !== selfId));
          if (knownGuestPeerIds !== null) {
            let joined = false, left = false;
            for (const id of curPeerSet) if (!knownGuestPeerIds.has(id)) joined = true;
            for (const id of knownGuestPeerIds) if (!curPeerSet.has(id)) left = true;
            if (joined) playDoorSound("join");
            else if (left) playDoorSound("leave");
          }
          knownGuestPeerIds = curPeerSet;
        } else if (cm.from && cm.from !== selfId && !remoteCards.has(cm.from)) {
          createRemoteCard(cm.from);
        }
        updateRemoteLabels();
        if (typeof syncGuestParticipantsUI === "function") syncGuestParticipantsUI();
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
          room: cm.room || "",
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
        captionsController?.handleIncomingCaption(cm);
        break;

      case "caption-status":
        captionsController?.handleIncomingCaptionStatus(cm);
        break;

      case "caption-sync":
        captionsController?.syncRoomCaptionsState(Boolean(cm.enabled), true);
        break;

      case "file":
        handleIncomingFileChunk(cm);
        break;

      case "poll-create":
        if (cm.poll?.id) {
          const isNew = !guestPolls.has(cm.poll.id);
          guestPolls.set(cm.poll.id, cm.poll);
          renderGuestPolls();
          if (cm.from !== selfId) {
            showToast(`📊 ${cm.poll.createdBy || getRemoteDisplayName(cm.from)} lanzó una encuesta`);
            if (isNew) {
              rightCollabCollapsed = false;
              localStorage.setItem("izeri_right_collab_collapsed", "0");
              rightCollabTab = "polls";
              syncRightCollabUI();
            }
          }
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
          unlockAllAudio();
          for (const delay of [400, 1500]) {
            setTimeout(() => {
              if (pc && controlDC && controlDC.readyState === "open") {
                sendControl({ type: "request-keyframe", from: selfId, targetId: "" });
                unlockAllAudio();
              }
            }, delay);
          }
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
        if (cm.peerAvatars && typeof cm.peerAvatars === "object") {
          for (const [id, av] of Object.entries(cm.peerAvatars)) {
            if (!id || id === selfId) continue;
            const clean = sanitizeAvatarValue(av);
            if (clean) peerAvatars.set(id, clean);
          }
          refreshAllAvatarsUI();
        }
        if (Array.isArray(cm.modWhitelist)) guestWhitelist = cm.modWhitelist.map((e) => normalizeGuestEmail(e)).filter(Boolean);
        if (typeof cm.enabled === "boolean") guestHasModSecret = cm.enabled;
        if (Array.isArray(cm.moderators)) {
          guestModerators.clear();
          for (const id of cm.moderators) guestModerators.add(id);
        }
        if (typeof cm.controlledMic === "boolean") guestControlledMic = cm.controlledMic;
        if (Array.isArray(cm.allowedSpeakers)) {
          guestAllowedSpeakers.clear();
          for (const id of cm.allowedSpeakers) if (id) guestAllowedSpeakers.add(id);
        }
        if (typeof enforceGuestControlledMicLocal === "function") enforceGuestControlledMicLocal();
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
        if (cm.modAction === "pause") {
          guestCountdownEndsAtMs = 0;
          guestCountdownPausedSec = Math.max(0, Number(cm.durationSec || 0));
        } else if (Number(cm.countdownEndsAt || 0) > 0) {
          guestCountdownEndsAtMs = Number(cm.countdownEndsAt);
          guestCountdownPausedSec = 0;
          guestCountdownNotified = false;
          guestCountdownWarned30s = false;
        } else {
          guestCountdownEndsAtMs = 0;
          guestCountdownPausedSec = 0;
        }
        guestCountdownBy = cm.name || "";
        renderGuestCountdownTicker();
        if (typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
        break;

      case "shared-notes":
        if (cm.modAction) {
          if (typeof applyGuestSharedNoteMessage === "function") applyGuestSharedNoteMessage(cm);
        } else if (typeof syncSharedNotesUI === "function") {
          syncSharedNotesUI(latestSharedNotesList, cm.text || "", cm.name || "");
        }
        break;

      case "pulse":
        if (cm.modAction === "start") {
          guestPulseState = { active: true, topic: String(cm.text || "").trim(), votes: {} };
        } else if (cm.modAction === "clear") {
          guestPulseState = { active: false, topic: "", votes: {} };
        } else if (cm.modAction === "sync") {
          guestPulseState = { active: true, topic: String(cm.text || "").trim(), votes: { ...(cm.pulseVotes || {}) } };
        } else if (cm.modAction === "vote" && guestPulseState.active && cm.from) {
          const val = cm.text || "";
          if (!val || guestPulseState.votes[cm.from] === val) delete guestPulseState.votes[cm.from];
          else guestPulseState.votes[cm.from] = val;
        }
        if (typeof syncGuestPulseBannerUI === "function") syncGuestPulseBannerUI(guestPulseState);
        break;

      case "action-item":
        if (typeof applyGuestActionItemMessage === "function") applyGuestActionItemMessage(cm);
        break;

      case "agenda":
        if (typeof applyGuestAgendaMessage === "function") applyGuestAgendaMessage(cm);
        break;

      case "roulette":
        if (cm.modAction === "clear") guestRouletteState = { active: false };
        else guestRouletteState = cm.roulette || { active: true, winnerId: cm.targetId || "", winnerName: cm.name || "", remaining: Number(cm.durationSec || 0), by: cm.text || "" };
        if (typeof syncGuestRouletteBannerUI === "function") syncGuestRouletteBannerUI(guestRouletteState);
        break;

      case "breakouts":
        if (cm.modAction === "recall" || !cm.breakouts || (!cm.breakouts.active && cm.modAction !== "sync")) {
          const hadActive = Boolean(guestBreakoutState?.active);
          guestBreakoutState = { active: false, mainCode: guestBreakoutState.mainCode || "", rooms: [], durationSec: 0, endsAt: 0, members: {} };
          if (hadActive) {
            showToast(
              cm.text === "timeout"
                ? "⏰ Tiempo de sub-salas terminado. Regresando a la sala principal."
                : `📣 ${cm.name || "El Host"} cerró las sub-salas. Volviendo a sala principal.`,
              true
            );
            playCountdownBell();
          }
        } else {
          const wasActive = Boolean(guestBreakoutState?.active);
          guestBreakoutState = {
            active: Boolean(cm.breakouts.active),
            mainCode: cm.breakouts.mainCode || "",
            rooms: Array.isArray(cm.breakouts.rooms) ? cm.breakouts.rooms : [],
            durationSec: Number(cm.breakouts.durationSec || 0),
            endsAt: Number(cm.breakouts.endsAt || 0),
            members: { ...(cm.breakouts.members || {}) },
            by: cm.breakouts.by || "",
          };
          if (!wasActive && cm.modAction === "open") {
            showToast(`🚪 ${cm.name || "El Host"} abrió sub-salas de trabajo`, true);
          }
        }
        if (typeof syncGuestBreakoutVisibility === "function") syncGuestBreakoutVisibility();
        if (typeof syncGuestBreakoutBannerUI === "function") syncGuestBreakoutBannerUI(guestBreakoutState);
        break;

      case "bpmn":
        bpmnController?.applyRemote?.(cm.text || "");
        break;

      case "avatar-sync":
        if (cm.from && cm.from !== selfId) {
          const clean = sanitizeAvatarValue(cm.avatar);
          if (clean) peerAvatars.set(cm.from, clean);
          else peerAvatars.delete(cm.from);
          refreshAllAvatarsUI();
        }
        break;

      case "cam-state":
        if (cm.from && cm.from !== selfId && typeof cm.enabled === "boolean") {
          if (cm.enabled) peerCamOff.delete(cm.from);
          else peerCamOff.add(cm.from);
          syncRemoteVideoPlaceholder(cm.from, remoteCards.get(cm.from));
        }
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
        if (pc.signalingState === "have-local-offer") pendingRenegotiate = true;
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
    setTimeout(() => {
      if (pendingRenegotiate && !makingOffer && pc && pc.signalingState === "stable") {
        renegotiateWithHost().catch(() => { });
      }
    }, 30);
  }
}

async function renegotiateWithHost() {
  if (!pc || !controlDC || controlDC.readyState !== "open") {
    if (pc) pendingRenegotiate = true;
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
        if (ansPayload.roomId) guestMainRoomId = ansPayload.roomId;
        if (typeof syncGuestRoomBadge === "function") syncGuestRoomBadge();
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
  if (offerPayload.roomId) guestMainRoomId = offerPayload.roomId;
  if (typeof syncGuestRoomBadge === "function") syncGuestRoomBadge();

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
    applyAvatarToEl(entry.avatarCircle, name, getPeerAvatar(peerId));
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
  if (typeof isPeerHiddenByGuestBreakout === "function" && isPeerHiddenByGuestBreakout(peerId)) {
    card.style.display = "none";
  }

  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;

  const placeholder = document.createElement("div");
  placeholder.className = "video-placeholder";
  const avatarCircle = document.createElement("div");
  avatarCircle.className = "avatar-circle";
  applyAvatarToEl(avatarCircle, displayName, getPeerAvatar(peerId));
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
  const hiddenByBr = typeof isPeerHiddenByGuestBreakout === "function" && isPeerHiddenByGuestBreakout(peerId);
  const eff = Math.max(0, Math.min(1, masterVolume * entry.peerVol));
  audio.volume = eff;
  audio.muted = hiddenByBr || eff === 0;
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
    if (entry.kfTimer) { clearInterval(entry.kfTimer); entry.kfTimer = null; }
    entry.videoTrack = track;
    entry.videoStream = new MediaStream([track]);
    entry.video.srcObject = entry.videoStream;
    const syncPlaceholder = () => syncRemoteVideoPlaceholder(peerId, entry);
    entry.video.onloadeddata = syncPlaceholder;
    entry.video.onplaying = syncPlaceholder;
    entry.video.onresize = syncPlaceholder;
    entry.video.play().catch(() => { });
    syncPlaceholder();
    if (typeof syncGuestBreakoutVisibility === "function") syncGuestBreakoutVisibility();
    let kfTries = 0;
    entry.kfTimer = setInterval(() => {
      if (!entry.video.isConnected || entry.video.videoWidth > 0 || isRemoteCamOff(peerId) || track.readyState === "ended" || kfTries >= 8) {
        clearInterval(entry.kfTimer);
        entry.kfTimer = null;
        return;
      }
      kfTries += 1;
      entry.video.play().catch(() => { });
      sendControl({ type: "request-keyframe", from: selfId, targetId: peerId });
    }, 1200);
    track.onunmute = () => {
      entry.video.srcObject = entry.videoStream;
      entry.video.play().catch(() => { });
      syncPlaceholder();
    };
    track.onmute = syncPlaceholder;
    track.onended = () => {
      if (entry.kfTimer) { clearInterval(entry.kfTimer); entry.kfTimer = null; }
      entry.videoTrack = null;
      syncPlaceholder();
    };
  } else if (track.kind === "audio") {
    entry.audioStream = new MediaStream([track]);
    entry.audio.srcObject = entry.audioStream;
    entry.applyVol();
    const tryPlayAudio = () => {
      entry.audio.play().then(() => {
        unlockAllAudio();
      }).catch(() => {
        els.btnUnlockAudio.style.display = "inline-flex";
        showToast("🔇 Tu navegador bloqueó el audio entrante — haz clic en 'Activar sonido' o toca la pantalla", true);
      });
    };
    tryPlayAudio();
    track.onunmute = () => {
      entry.audio.srcObject = entry.audioStream;
      entry.applyVol();
      tryPlayAudio();
    };
    attachRemoteAudioSpeakerDetector(entry, track);
    captionsController?.syncDirectAudioSttMonitors();
  }
}

let sharedRemoteAudioAnalyserCtx = null;
function attachRemoteAudioSpeakerDetector(entry, track) {
  if (!entry || !track || entry._spkDet) return;
  try {
    if (!sharedRemoteAudioAnalyserCtx || sharedRemoteAudioAnalyserCtx.state === "closed") {
      sharedRemoteAudioAnalyserCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const ctx = sharedRemoteAudioAnalyserCtx;
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    entry._spkDet = setInterval(() => {
      if (!entry.card.isConnected) {
        clearInterval(entry._spkDet);
        try { src.disconnect(); } catch (_) { }
        return;
      }
      if (ctx.state === "suspended") return;
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      const isSpeaking = peak > 0.05;
      entry.card.classList.toggle("speaking", isSpeaking);
      if (isSpeaking && entry.peerId) {
        captionsController?.noteRemoteSpeaker(entry.peerId, getRemoteDisplayName(entry.peerId));
      }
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
    audioEl.playsInline = true;
    viewport.append(video, canvas);

    const label = document.createElement("div");
    label.className = "video-label";
    const titleEl = document.createElement("span");
    titleEl.textContent = `Pantalla de ${getRemoteDisplayName(ownerId)}`;
    const rightWrap = document.createElement("div");
    rightWrap.className = "screen-label-actions";
    const volWrap = document.createElement("label");
    volWrap.className = "screen-vol-wrap";
    volWrap.title = "Volumen individual de esta pantalla compartida";
    volWrap.onclick = (e) => e.stopPropagation();
    const volIcon = document.createElement("span"); volIcon.textContent = "🔊";
    const volRange = document.createElement("input");
    volRange.type = "range"; volRange.min = "0"; volRange.max = "100"; volRange.value = "100";
    volRange.className = "screen-vol-slider";
    volWrap.append(volIcon, volRange);
    const btnScreenPip = document.createElement("button");
    btnScreenPip.type = "button";
    btnScreenPip.className = "pip-btn";
    btnScreenPip.textContent = "⧉ Flotante";
    btnScreenPip.onclick = (e) => { e.stopPropagation(); toggleVideoPiP(video); };
    if (!document.pictureInPictureEnabled) btnScreenPip.style.display = "none";
    const btnScreenSpot = document.createElement("button");
    btnScreenSpot.type = "button";
    btnScreenSpot.className = "pip-btn screen-spot-btn";
    btnScreenSpot.textContent = "⭐ Destacar";
    btnScreenSpot.title = "Destacar esta pantalla para toda la sala";
    btnScreenSpot.style.display = canGuestModerate() ? "inline-flex" : "none";
    btnScreenSpot.onclick = (e) => {
      e.stopPropagation();
      const spotKey = `${ownerId}-screen`;
      const next = spotlightPeerId === spotKey ? "" : spotKey;
      spotlightPeerId = next; spotlightByName = next ? guestNameValue : "";
      syncGuestModerationUI();
      refreshStageLayout();
      sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: next, modAction: "spotlight" });
    };
    const tag = document.createElement("span");
    tag.className = "tag host";
    tag.textContent = "Pantalla";
    rightWrap.append(volWrap, btnScreenSpot, btnScreenPip, tag);
    label.append(titleEl, rightWrap);
    card.append(viewport, audioEl, label);

    const controller = setupScreenViewport(card, viewport, video, canvas, ownerId);
    card.onclick = (ev) => {
      if (ev.target.closest("button") || ev.target.closest(".screen-toolbar") || ev.target.closest(".screen-vol-wrap")) return;
      if (controller.zoom > 1 || controller.annotMode !== "none") return;
      pinnedCardEl = card;
      refreshStageLayout();
    };
    els.videoGrid.prepend(card);
    entry = { card, video, audioEl, titleEl, btnSpot: btnScreenSpot, audioStream: null, controller, screenVol: 1.0 };
    entry.applyVol = () => {
      const hiddenByBr = typeof isPeerHiddenByGuestBreakout === "function" && isPeerHiddenByGuestBreakout(ownerId);
      const vol = masterVolume * (entry.screenVol ?? 1.0);
      audioEl.volume = vol;
      audioEl.muted = hiddenByBr || vol === 0;
    };
    volRange.oninput = (e) => {
      e.stopPropagation();
      const val = parseInt(volRange.value, 10) / 100;
      entry.screenVol = Number.isFinite(val) ? val : 1.0;
      volIcon.textContent = entry.screenVol === 0 ? "🔇" : "🔊";
      entry.applyVol();
      unlockAllAudio();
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
    const tryPlayScreenAudio = () => {
      entry.audioEl.play().then(() => {
        unlockAllAudio();
      }).catch(() => {
        els.btnUnlockAudio.style.display = "inline-flex";
        showToast("🔇 Tu navegador bloqueó el audio de la pantalla — haz clic en 'Activar sonido' o toca la pantalla", true);
      });
    };
    tryPlayScreenAudio();
    track.onunmute = () => {
      entry.audioEl.srcObject = entry.audioStream;
      entry.applyVol();
      tryPlayScreenAudio();
    };
    track.onended = () => {
      entry.audioStream = null;
      entry.audioEl.srcObject = null;
    };
    return;
  }
  if (entry.kfTimer) { clearInterval(entry.kfTimer); entry.kfTimer = null; }
  entry.stream = new MediaStream([track]);
  entry.video.srcObject = entry.stream;
  const playScreen = () => { entry.video.play().catch(() => { }); };
  entry.video.onloadedmetadata = playScreen;
  entry.video.oncanplay = playScreen;
  playScreen();
  track.onunmute = () => {
    entry.video.srcObject = entry.stream;
    playScreen();
  };
  let kfTries = 0;
  entry.kfTimer = setInterval(() => {
    if (!entry.video.isConnected || entry.video.videoWidth > 0 || kfTries >= 12) {
      clearInterval(entry.kfTimer);
      entry.kfTimer = null;
      return;
    }
    kfTries += 1;
    playScreen();
    sendControl({ type: "request-keyframe", from: selfId, targetId: ownerId });
  }, 1500);
  track.onended = () => removeRemoteScreen(ownerId);
  if (typeof syncGuestBreakoutVisibility === "function") syncGuestBreakoutVisibility();
}

function removeRemoteScreen(ownerId) {
  const entry = remoteScreens.get(ownerId);
  if (entry) {
    if (entry.kfTimer) { clearInterval(entry.kfTimer); entry.kfTimer = null; }
    if (pinnedCardEl === entry.card) pinnedCardEl = null;
    entry.card.remove();
    remoteScreens.delete(ownerId);
    screenControllers.delete(ownerId);
    if (spotlightPeerId === `${ownerId}-screen`) {
      spotlightPeerId = "";
      spotlightByName = "";
      if (typeof syncGuestModerationUI === "function") syncGuestModerationUI();
    }
    refreshStageLayout();
  }
}

function unlockAllAudio() {
  try {
    const sfxCtx = getSharedSfxAudioCtx();
    if (sfxCtx && sfxCtx.state === "suspended") sfxCtx.resume().catch(() => { });
    if (sharedRemoteAudioAnalyserCtx && sharedRemoteAudioAnalyserCtx.state === "suspended") {
      sharedRemoteAudioAnalyserCtx.resume().catch(() => { });
    }
  } catch (_) { }
  let blocked = false;
  for (const e of remoteCards.values()) {
    if (e.videoStream) e.video.play().catch(() => { });
    if (e.audioStream) e.audio.play().catch(() => { blocked = true; });
  }
  for (const e of remoteScreens.values()) {
    if (e.audioEl && e.audioStream) e.audioEl.play().catch(() => { blocked = true; });
  }
  if (!blocked && els.btnUnlockAudio) els.btnUnlockAudio.style.display = "none";
}

for (const evName of ["pointerdown", "keydown", "touchstart"]) {
  window.addEventListener(evName, () => {
    const hasBlockedBtn = els.btnUnlockAudio && els.btnUnlockAudio.style.display !== "none";
    const ctxSuspended = sharedRemoteAudioAnalyserCtx && sharedRemoteAudioAnalyserCtx.state === "suspended";
    if (hasBlockedBtn || ctxSuspended || remoteCards.size > 0 || remoteScreens.size > 0) {
      unlockAllAudio();
    }
  }, { passive: true });
}

function getGuestBreakoutRoom() {
  return guestBreakoutState?.active ? (guestBreakoutState.members?.[selfId] || "") : "";
}

function syncGuestRoomBadge() {
  if (!els.roomBadge) return;
  const myRoom = getGuestBreakoutRoom();
  const activeRoomObj = myRoom ? (guestBreakoutState?.rooms || []).find((r) => r.code === myRoom) : null;
  const mainLabel = guestMainRoomId || "-";
  els.roomBadge.textContent = activeRoomObj ? `Sub-sala: ${activeRoomObj.name}` : `Sala: ${mainLabel}`;
  els.roomBadge.title = activeRoomObj ? `Sala principal: ${mainLabel}` : "";
}

function isPeerHiddenByGuestBreakout(peerId) {
  if (!guestBreakoutState?.active) return false;
  const myRoom = getGuestBreakoutRoom();
  const peerRoom = guestBreakoutState.members?.[peerId] || "";
  return peerRoom !== myRoom;
}

function syncGuestChatRoomFilter(curRoom = getGuestBreakoutRoom()) {
  if (!els.chatMessages) return;
  for (const el of els.chatMessages.querySelectorAll(".chat-msg")) {
    const r = el.dataset.room || "";
    el.classList.toggle("hidden", r !== (curRoom || ""));
  }
}

function syncGuestBreakoutVisibility() {
  const curRoom = getGuestBreakoutRoom();
  syncGuestRoomBadge();
  for (const [peerId, entry] of remoteCards.entries()) {
    const hide = isPeerHiddenByGuestBreakout(peerId);
    entry.card.style.display = hide ? "none" : "";
    if (hide && pinnedCardEl === entry.card) pinnedCardEl = null;
    entry.applyVol?.();
  }
  for (const [ownerId, entry] of remoteScreens.entries()) {
    const hide = isPeerHiddenByGuestBreakout(ownerId);
    entry.card.style.display = hide ? "none" : "";
    if (hide && pinnedCardEl === entry.card) pinnedCardEl = null;
    entry.applyVol?.();
  }
  syncGuestChatRoomFilter(curRoom);
  refreshStageLayout();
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
  const senderName = isSelf ? (guestNameValue || "Tú") : (msg.name || peerNames.get(msg.from) || msg.from);
  const box = document.createElement("div");
  const msgRoom = msg.room || "";
  box.dataset.room = msgRoom;
  box.dataset.senderId = msg.from || "";
  box.dataset.senderName = senderName;
  box.className = isSelf ? "chat-msg self" : "chat-msg";
  if (msgRoom !== getGuestBreakoutRoom()) box.classList.add("hidden");
  const t = msg.ts ? new Date(msg.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  const meta = document.createElement("div");
  meta.className = "chat-meta";
  const av = document.createElement("span");
  av.className = "chat-msg-avatar";
  applyAvatarToEl(av, senderName, getPeerAvatar(msg.from || ""));
  const metaTxt = document.createElement("span");
  metaTxt.textContent = `${isSelf ? "Tú" : msg.name} · ${t}`;
  meta.append(av, metaTxt);
  const body = document.createElement("div");
  body.textContent = msg.text;
  box.appendChild(meta);
  box.appendChild(body);
  els.chatMessages.appendChild(box);
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  if (typeof recordMeetingMinute === "function") {
    recordMeetingMinute(msg.ts || Date.now(), "chat", isSelf ? "Tú" : (msg.name || msg.from), msg.text);
  }

  if (!isSelf && (rightCollabCollapsed || rightCollabTab !== "chat")) {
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
  const room = getGuestBreakoutRoom();
  appendChatMessage({ msgId, from: selfId, name: guestNameValue, text, room, ts });
  sendControl({
    type: "chat",
    from: selfId,
    name: guestNameValue,
    msgId,
    text,
    room,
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
  const btnMicQuick = document.getElementById("btnMicQuick");
  if (btnMicQuick) {
    btnMicQuick.classList.toggle("is-active", micOn);
    btnMicQuick.classList.toggle("is-muted", !micOn);
  }
  els.btnMicLabel.textContent = micOn ? "Silenciar mic" : "Activar mic";
  els.localMicIcon.textContent = micOn ? "🎙️" : "🔇";

  els.btnCam.classList.toggle("is-active", camOn);
  els.btnCam.classList.toggle("is-muted", !camOn);
  const btnCamQuick = document.getElementById("btnCamQuick");
  if (btnCamQuick) {
    btnCamQuick.classList.toggle("is-active", camOn);
    btnCamQuick.classList.toggle("is-muted", !camOn);
  }
  els.btnCamLabel.textContent = camOn ? "Apagar cámara" : "Encender cámara";
  els.localAvatar.classList.toggle("hidden", camOn);
  if (controlDC && controlDC.readyState === "open" && lastSentGuestCamEnabled !== camOn) {
    lastSentGuestCamEnabled = camOn;
    sendControl({ type: "cam-state", from: selfId, enabled: camOn });
  }
  refreshAllAvatarsUI();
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
const GUEST_QUALITY_PRESETS = {
  ultra: { profile: "ultra", maxWidth: 1920, maxHeight: 1080, maxFps: 30, maxBitrateKbps: 2500, scaleDownBy: 1.0 },
  high: { profile: "high", maxWidth: 1280, maxHeight: 720, maxFps: 30, maxBitrateKbps: 1500, scaleDownBy: 1.0 },
  medium: { profile: "medium", maxWidth: 854, maxHeight: 480, maxFps: 24, maxBitrateKbps: 650, scaleDownBy: 1.5 },
  low: { profile: "low", maxWidth: 640, maxHeight: 360, maxFps: 15, maxBitrateKbps: 280, scaleDownBy: 2.0 },
};
let guestCurrentQuality = { ...GUEST_QUALITY_PRESETS.high };
let guestQualityChangedAt = 0;

function preferTransceiverCodecs(transceiver, preferH264) {
  if (typeof transceiver?.setCodecPreferences !== "function" || typeof RTCRtpSender === "undefined" || !RTCRtpSender.getCapabilities) return;
  const caps = RTCRtpSender.getCapabilities("video")?.codecs || [];
  if (!caps.length) return;
  const h264Hi = caps.filter((c) => /h264/i.test(c.mimeType) && /42e01f|42001f/i.test(c.sdpFmtpLine || ""));
  const h264Other = caps.filter((c) => /h264/i.test(c.mimeType) && !/42e01f|42001f/i.test(c.sdpFmtpLine || ""));
  const vp8 = caps.filter((c) => /vp8/i.test(c.mimeType));
  const rtx = caps.filter((c) => /rtx/i.test(c.mimeType));
  const preferred = preferH264
    ? [...h264Hi, ...h264Other, ...vp8, ...rtx]
    : [...vp8, ...h264Hi, ...h264Other, ...rtx];
  if (preferred.length > 0) {
    try { transceiver.setCodecPreferences(preferred); } catch (_) { }
  }
}

async function applySenderParams(sender, maxBitrateKbps, maxFramerate, scaleDownBy, degradationPreference) {
  if (!sender || typeof sender.getParameters !== "function") return;
  const params = sender.getParameters();
  if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
  params.encodings[0].maxBitrate = maxBitrateKbps * 1000;
  params.encodings[0].maxFramerate = maxFramerate;
  if (scaleDownBy && scaleDownBy >= 1.0) params.encodings[0].scaleResolutionDownBy = scaleDownBy;
  if (degradationPreference) params.degradationPreference = degradationPreference;
  try {
    await sender.setParameters(params);
  } catch (_) {
    if (degradationPreference) {
      delete params.degradationPreference;
      await sender.setParameters(params);
    }
  }
}

async function applyGuestScreenShareQuality(sender, track, baseQuality) {
  if (!sender && !track) return;
  const mode = appSettings.screenShareMode === "motion" ? "motion" : "detail";
  if (track && "contentHint" in track) track.contentHint = mode;
  const targetFps = mode === "motion" ? 30 : 15;
  const profile = baseQuality?.profile || "high";
  const targetKbps = profile === "low"
    ? (mode === "motion" ? 1600 : 1200)
    : (profile === "medium" ? (mode === "motion" ? 2200 : 1600) : (mode === "motion" ? 2800 : 2200));
  const degPref = mode === "detail" ? "maintain-resolution" : "balanced";
  if (track && typeof track.applyConstraints === "function") {
    await track.applyConstraints({
      width: { ideal: 1920, max: 1920 },
      height: { ideal: 1080, max: 1080 },
      frameRate: { ideal: targetFps, max: targetFps },
    }).catch(() => { });
  }
  if (sender) await applySenderParams(sender, targetKbps, targetFps, 1.0, degPref).catch(() => { });
}

async function applyGuestVideoQuality(q = guestCurrentQuality) {
  if (!q) return;
  if (localStream) {
    const camTrack = localStream.getVideoTracks()[0];
    if (camTrack) {
      if ("contentHint" in camTrack) camTrack.contentHint = "motion";
      if (typeof camTrack.applyConstraints === "function") {
        await camTrack.applyConstraints({
          width: { ideal: q.maxWidth },
          height: { ideal: q.maxHeight },
          frameRate: { ideal: q.maxFps },
        }).catch(() => { });
      }
    }
  }
  if (videoSender) {
    await applySenderParams(videoSender, q.maxBitrateKbps, q.maxFps, q.scaleDownBy, "maintain-framerate").catch(() => { });
  }
  if (screenSender || screenStream) {
    const sTrack = screenStream?.getVideoTracks?.()[0] || null;
    await applyGuestScreenShareQuality(screenSender, sTrack, q).catch(() => { });
  }
}

function evaluateGuestVideoQuality(forceImmediate = false) {
  const mode = appSettings.videoQualityMode || "auto";
  let next;
  if (mode !== "auto" && GUEST_QUALITY_PRESETS[mode]) {
    next = { ...GUEST_QUALITY_PRESETS[mode] };
  } else {
    const m = peerStatsMap.get(selfId) || {};
    const loss = Number(m.packetLossPct || 0);
    const rtt = Number(m.rttMs || 0);
    const up = Number(m.uploadMbps || 0);
    const jit = Number(m.jitterMs || 0);
    if (loss >= 6.0 || rtt >= 300 || (up > 0 && up < 2.0)) next = { ...GUEST_QUALITY_PRESETS.low };
    else if (loss >= 2.0 || rtt >= 150 || (up > 0 && up < 5.0) || jit >= 35) next = { ...GUEST_QUALITY_PRESETS.medium };
    else next = { ...GUEST_QUALITY_PRESETS.high };
    const rank = { low: 1, medium: 2, high: 3, ultra: 4 };
    if (!forceImmediate && guestCurrentQuality && rank[next.profile] > rank[guestCurrentQuality.profile]) {
      if (Date.now() - guestQualityChangedAt < 8000) next = guestCurrentQuality;
    }
  }
  if (next.profile !== guestCurrentQuality?.profile || forceImmediate) {
    guestCurrentQuality = next;
    guestQualityChangedAt = Date.now();
    applyGuestVideoQuality(next).catch(() => { });
  }
}

function buildVideoConstraints() {
  const highRes = (guestCurrentQuality?.maxHeight || 0) >= 1080 || appSettings.videoQualityMode === "ultra";
  const c = {
    width: { ideal: highRes ? 1920 : 1280 },
    height: { ideal: highRes ? 1080 : 720 },
    frameRate: { ideal: 30 },
  };
  if (appSettings.camDeviceId) c.deviceId = { exact: appSettings.camDeviceId };
  return c;
}
async function attachLocalTrackToPeer(kind, track, stream) {
  if (!pc) return false;
  const trans = pc.getTransceivers().find(
    (t) => !t.stopped && !t.sender?.track && (t.receiver?.track?.kind === kind || t.sender?.track?.kind === kind)
  );
  if (trans) {
    await trans.sender.replaceTrack(track);
    if (kind === "audio") audioSender = trans.sender;
    if (kind === "video") {
      videoSender = trans.sender;
      preferTransceiverCodecs(trans, false);
    }
    const curDir = trans.currentDirection || trans.direction;
    if (trans.direction !== "sendrecv" && trans.direction !== "sendonly") {
      trans.direction = "sendrecv";
    }
    return curDir !== "sendrecv" && curDir !== "sendonly";
  }
  const sender = pc.addTrack(track, stream);
  if (kind === "audio") audioSender = sender;
  if (kind === "video") {
    videoSender = sender;
    const tr = pc.getTransceivers?.().find((t) => t.sender === sender);
    preferTransceiverCodecs(tr, false);
  }
  return true;
}

async function startMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: buildAudioConstraints(), video: false });
  if (!localStream) localStream = new MediaStream();
  const track = stream.getAudioTracks()[0];
  localStream.addTrack(track);
  els.localVideo.srcObject = localStream;
  startMicMeter(localStream);
  if (await attachLocalTrackToPeer("audio", track, localStream)) {
    await renegotiateWithHost();
  }
  syncLocalMediaUI();
  captionsController?.syncDirectAudioSttMonitors();
  captionsController?.maybeEnsureBackgroundSpeechCaptions();
}

async function startCam() {
  const needAudio = !localStream || localStream.getAudioTracks().length === 0;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: needAudio ? buildAudioConstraints() : false,
    video: buildVideoConstraints(),
  });
  if (!localStream) localStream = new MediaStream();
  let needsRenegotiate = false;
  for (const track of stream.getTracks()) {
    let outTrack = track;
    if (track.kind === "video") {
      outTrack = await attachCameraTrackWithEffect(track, true);
    }
    localStream.addTrack(outTrack);
    if (await attachLocalTrackToPeer(track.kind, outTrack, localStream)) {
      needsRenegotiate = true;
    }
  }
  els.localVideo.srcObject = localStream;
  startMicMeter(localStream);
  if (needsRenegotiate) await renegotiateWithHost();
  evaluateGuestVideoQuality(true);
  syncLocalMediaUI();
  captionsController?.syncDirectAudioSttMonitors();
  captionsController?.maybeEnsureBackgroundSpeechCaptions();
}

let micMeterAudioCtx = null;
let micMeterRafId = 0;

function startMicMeter(stream) {
  if (!stream.getAudioTracks().length) return;
  if (micMeterRafId) {
    cancelAnimationFrame(micMeterRafId);
    micMeterRafId = 0;
  }
  if (micMeterAudioCtx) {
    try { micMeterAudioCtx.close().catch(() => { }); } catch (_) { }
    micMeterAudioCtx = null;
  }
  try { micMonitorTrack?.stop(); } catch (_) { }
  micMonitorTrack = null;
  mutedSpeakStreak = 0;
  try {
    const rawAudio = stream.getAudioTracks()[0];
    if (rawAudio && typeof rawAudio.clone === "function") {
      try {
        micMonitorTrack = rawAudio.clone();
        micMonitorTrack.enabled = true;
      } catch (_) {
        micMonitorTrack = null;
      }
    }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    micMeterAudioCtx = ctx;
    const meterStream = micMonitorTrack ? new MediaStream([micMonitorTrack]) : stream;
    const src = ctx.createMediaStreamSource(meterStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (!localStream || micMeterAudioCtx !== ctx) return;
      const t = localStream.getAudioTracks()[0];
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      const pct = Math.min(100, Math.round(peak * 220));
      if (!t || !t.enabled) {
        els.localMicBar.style.width = "0%";
        if (els.cfgMicMeterBar) els.cfgMicMeterBar.style.width = "0%";
        if (els.prejoinMicBar) els.prejoinMicBar.style.width = "0%";
        els.localCard?.classList.remove("speaking");
        if (t && !t.enabled && micMonitorTrack?.readyState === "live" && micMonitorTrack.enabled) {
          if (pct > 18) {
            mutedSpeakStreak++;
            const now = Date.now();
            if (mutedSpeakStreak >= 6 && now - lastMutedSpeakNoticeAt > 14000) {
              lastMutedSpeakNoticeAt = now;
              mutedSpeakStreak = 0;
              showToast("🎙️ Tu micrófono está silenciado — pulsa M o Activar mic para hablar");
            }
          } else {
            mutedSpeakStreak = 0;
          }
        }
        micMeterRafId = requestAnimationFrame(tick);
        return;
      }
      mutedSpeakStreak = 0;
      els.localMicBar.style.width = `${pct}%`;
      if (els.cfgMicMeterBar) els.cfgMicMeterBar.style.width = `${pct}%`;
      if (els.prejoinMicBar) els.prejoinMicBar.style.width = `${pct}%`;
      if (pct > 12) captionsController?.noteLocalSpeaking();
      els.localCard?.classList.toggle("speaking", pct > 12);
      micMeterRafId = requestAnimationFrame(tick);
    };
    tick();
  } catch (_) { }
}

els.btnMic.onclick = async () => {
  try {
    const aTrack = localStream ? localStream.getAudioTracks()[0] : null;
    const tryingEnable = !aTrack || !aTrack.enabled;
    if (tryingEnable && typeof canGuestUnmuteMic === "function" && !canGuestUnmuteMic()) {
      showToast("✋ 'Dar la palabra' está activo: levanta la mano y espera permiso para hablar", true);
      return;
    }
    if (!aTrack) {
      await startMic();
    } else {
      aTrack.enabled = !aTrack.enabled;
      syncLocalMediaUI();
      captionsController?.syncDirectAudioSttMonitors();
      if (aTrack.enabled) captionsController?.maybeEnsureBackgroundSpeechCaptions();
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
    document.getElementById("btnShareQuick")?.classList.remove("is-sharing");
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
    const wantAudio = els.chkShareAudio ? !!els.chkShareAudio.checked : true;
    const sup = navigator.mediaDevices.getSupportedConstraints?.() || {};
    const displayAudioCfg = {
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
    };
    if (sup.restrictOwnAudio) displayAudioCfg.restrictOwnAudio = true;
    const targetFps = appSettings.screenShareMode === "motion" ? 30 : 15;
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
          frameRate: { ideal: targetFps, max: targetFps },
        },
        audio: wantAudio ? displayAudioCfg : false,
      });
    } catch (audioCfgErr) {
      if (wantAudio && audioCfgErr && (audioCfgErr.name === "OverconstrainedError" || audioCfgErr.name === "TypeError")) {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: targetFps } },
          audio: { echoCancellation: true },
        }).catch(() => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: targetFps } }, audio: true }));
      } else {
        throw audioCfgErr;
      }
    }
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    if ("contentHint" in track) track.contentHint = appSettings.screenShareMode === "motion" ? "motion" : "detail";
    if (wantAudio && stream.getAudioTracks().length === 0) {
      showToast("ℹ️ Pantalla compartida sin audio (en el selector elige pestaña o 'Toda la pantalla' con audio del sistema)", true);
    } else if (wantAudio && track.getSettings?.().displaySurface === "monitor" && !sup.restrictOwnAudio) {
      showToast("💡 Compartiendo audio de toda la pantalla: si notas eco de la llamada, comparte solo la 'Pestaña' del contenido", true);
    }
    screenStream = stream;
    els.localScreenVideo.srcObject = stream;
    els.localScreenCard.style.display = "block";
    const startCompact = appSettings.localPreviewCompact !== false;
    els.localScreenCard.classList.toggle("is-compact", startCompact);
    document.getElementById("btnToggleLocalPreview").textContent = startCompact ? "Ver vista previa" : "Ocultar vista previa";
    els.btnScreenLabel.textContent = "Dejar de compartir";
    els.btnScreen.classList.add("is-sharing");
    document.getElementById("btnShareQuick")?.classList.add("is-sharing");
    document.body.classList.add("sharing-screen");
    refreshStageLayout();
    track.onended = () => { if (screenStream) els.btnScreen.click(); };
    if (pc) {
      sendControl({ type: "screen-track", from: selfId, trackId: track.id, streamId: stream.id });
      const screenTrans = pc.addTransceiver(track, { direction: "sendonly", streams: [stream] });
      preferTransceiverCodecs(screenTrans, false);
      screenSender = screenTrans.sender;
      const sAudio = stream.getAudioTracks()[0];
      if (sAudio) {
        const saTrans = pc.addTransceiver(sAudio, { direction: "sendonly", streams: [stream] });
        screenAudioSender = saTrans.sender;
      }
      await renegotiateWithHost();
      applyGuestScreenShareQuality(screenSender, track, guestCurrentQuality).catch(() => { });
    }
  } catch (err) {
    if (err && err.name !== "NotAllowedError" && err.name !== "AbortError") {
      showToast("Error al compartir pantalla: " + (err.message || err), true);
    }
  }
};

let lastNonZeroMasterVol = 100;
function applyGuestMasterVolumeValue(val) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(val) ? Math.round(val) : 100));
  if (clamped > 0) lastNonZeroMasterVol = clamped;
  masterVolume = clamped / 100;
  if (els.masterVolume) els.masterVolume.value = String(clamped);
  if (els.masterVolumeVal) els.masterVolumeVal.textContent = `${clamped}%`;
  const volBtn = document.getElementById("btnVolumeToggle");
  if (volBtn) volBtn.title = `Volumen general (${clamped}%)`;
  const iconEl = document.getElementById("volumeIconSpan");
  if (iconEl) iconEl.textContent = clamped === 0 ? "🔇" : (clamped < 50 ? "🔉" : "🔊");
  const muteBtn = document.getElementById("btnQuickMuteRoom");
  if (muteBtn) muteBtn.textContent = clamped === 0 ? "Activar" : "Silenciar";
  for (const e of remoteCards.values()) e.applyVol();
  for (const e of remoteScreens.values()) e.applyVol?.();
  unlockAllAudio();
}

let dockIconsOnly = localStorage.getItem("izeri_dock_icons") === "1";
function syncDockViewModeUI() {
  const dock = document.getElementById("dockDetails");
  const btn = document.getElementById("btnDockViewMode");
  if (dock) dock.classList.toggle("dock-icons-only", dockIconsOnly);
  if (btn) {
    btn.classList.toggle("active", dockIconsOnly);
    btn.title = dockIconsOnly ? "Mostrar texto en controles de llamada" : "Cambiar controles a solo iconos";
  }
}
document.getElementById("btnDockViewMode")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  dockIconsOnly = !dockIconsOnly;
  localStorage.setItem("izeri_dock_icons", dockIconsOnly ? "1" : "0");
  syncDockViewModeUI();
});
syncDockViewModeUI();

els.masterVolume.oninput = () => {
  applyGuestMasterVolumeValue(parseInt(els.masterVolume.value, 10));
};
document.getElementById("btnQuickMuteRoom")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const cur = parseInt(els.masterVolume?.value || "100", 10);
  applyGuestMasterVolumeValue(cur === 0 ? (lastNonZeroMasterVol || 100) : 0);
});
document.getElementById("btnDockLeave")?.addEventListener("click", () => {
  els.btnLeave?.click();
});

els.btnUnlockAudio.onclick = unlockAllAudio;
document.addEventListener("pointerdown", unlockAllAudio);
document.addEventListener("touchstart", unlockAllAudio, { passive: true });
document.addEventListener("keydown", unlockAllAudio);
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
const MAX_SIDEBAR_CAMS = 5;
let camSidebarOffset = 0;
let camRollLastCard = null;

function positionCamRollFloats() {
  const nextBtn = document.getElementById("btnCamRollNext");
  if (!nextBtn || nextBtn.classList.contains("hidden") || !camRollLastCard || !camRollLastCard.offsetHeight) return;
  nextBtn.style.top = `${Math.max(24, camRollLastCard.offsetTop + camRollLastCard.offsetHeight - 13)}px`;
}

function syncSidebarCamRoll(layoutCards, featured, isSidebarMode) {
  const prevBtn = document.getElementById("btnCamRollPrev");
  const nextBtn = document.getElementById("btnCamRollNext");
  for (const c of els.videoGrid?.querySelectorAll(".video-card") || []) {
    c.classList.remove("cam-roll-hidden");
  }
  camRollLastCard = null;
  if (!isSidebarMode) {
    camSidebarOffset = 0;
    prevBtn?.classList.add("hidden");
    nextBtn?.classList.add("hidden");
    return;
  }
  const sidebarCards = layoutCards.filter((c) => c !== featured);
  const total = sidebarCards.length;
  if (total <= MAX_SIDEBAR_CAMS) {
    camSidebarOffset = 0;
    prevBtn?.classList.add("hidden");
    nextBtn?.classList.add("hidden");
    return;
  }
  const maxOffset = total - MAX_SIDEBAR_CAMS;
  camSidebarOffset = Math.max(0, Math.min(camSidebarOffset, maxOffset));
  for (let i = 0; i < total; i++) {
    if (i < camSidebarOffset || i >= camSidebarOffset + MAX_SIDEBAR_CAMS) {
      sidebarCards[i].classList.add("cam-roll-hidden");
    }
  }
  const above = camSidebarOffset;
  const below = maxOffset - camSidebarOffset;
  if (prevBtn) {
    prevBtn.classList.toggle("hidden", above <= 0);
    prevBtn.textContent = `▲ +${above}`;
    prevBtn.title = `Ver cámara anterior (${above} arriba)`;
  }
  if (nextBtn) {
    nextBtn.classList.toggle("hidden", below <= 0);
    nextBtn.textContent = `▼ +${below}`;
    nextBtn.title = `Ver siguiente cámara (${below} abajo)`;
  }
  camRollLastCard = sidebarCards[Math.min(total - 1, camSidebarOffset + MAX_SIDEBAR_CAMS - 1)] || null;
  positionCamRollFloats();
  requestAnimationFrame(positionCamRollFloats);
}

document.getElementById("btnCamRollPrev")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (camSidebarOffset > 0) {
    camSidebarOffset -= 1;
    refreshStageLayout();
  }
});
document.getElementById("btnCamRollNext")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  camSidebarOffset += 1;
  refreshStageLayout();
});
els.videoGrid?.addEventListener("wheel", (e) => {
  if (e.target.closest("#whiteboardCard, #bpmnCard")) return;
  if (!e.target.closest(".cam-roll-float, .video-card:not(.is-featured):not(.is-compact)")) return;
  if (!els.videoGrid.querySelector(".video-card.cam-roll-hidden")) return;
  if (Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  camSidebarOffset += e.deltaY > 0 ? 1 : -1;
  refreshStageLayout();
}, { passive: false });
function syncStageRowHeight() {
  const row = document.getElementById("stageVideoRow");
  if (!row || !els.videoGrid) return;
  const h = els.videoGrid.offsetHeight;
  const floorH = Math.min(Math.max(460, window.innerHeight - 230), 680);
  if (h > 0) row.style.setProperty("--stage-grid-h", `${Math.max(h, floorH)}px`);
}
if (typeof ResizeObserver === "function" && els.videoGrid) {
  new ResizeObserver(() => {
    syncStageRowHeight();
    positionCamRollFloats();
  }).observe(els.videoGrid);
}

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
  const globalSpotCard = !spotlightPeerId ? null : (
    spotlightPeerId === "whiteboard" ? els.whiteboardCard :
    spotlightPeerId === "bpmn" ? document.getElementById("bpmnCard") :
    spotlightPeerId.endsWith("-screen")
      ? (() => {
        const ownerId = spotlightPeerId.slice(0, -"-screen".length);
        return ownerId === selfId ? els.localScreenCard : remoteScreens.get(ownerId)?.card;
      })()
      : (spotlightPeerId === selfId ? els.localCard : remoteCards.get(spotlightPeerId)?.card)
  );
  if (pinnedCardEl && layoutCards.includes(pinnedCardEl)) {
    featured = pinnedCardEl;
  } else if (globalSpotCard && layoutCards.includes(globalSpotCard)) {
    featured = globalSpotCard;
  } else if (fullScreenCards.length > 0) {
    featured = fullScreenCards[0];
  } else {
    featured =
      layoutCards.find((c) => c.classList.contains("roulette-winner")) ||
      layoutCards.find((c) => c.id !== "localCard" && c.id !== "localScreenCard") ||
      layoutCards[0] ||
      null;
  }
  for (const c of visibleCards) {
    c.classList.toggle("is-featured", c === featured);
  }
  const isSidebarMode = layoutCards.length > 1 && (currentLayoutMode === "sidebar" || (currentLayoutMode === "auto" && fullScreenCards.length > 0));
  if (!isSidebarMode && currentLayoutMode !== "conversations" && currentLayoutMode !== "spotlight" && layoutCards.length > 0 && layoutCards.length <= 4) {
    const cols = layoutCards.length === 1 ? "1" : (layoutCards.length === 3 ? "3" : "2");
    els.videoGrid.setAttribute("data-grid-cols", cols);
  } else {
    els.videoGrid.removeAttribute("data-grid-cols");
  }
  syncSidebarCamRoll(layoutCards, featured, isSidebarMode);
  if (els.whiteboardCard && els.whiteboardCard.style.display !== "none" && typeof setWhiteboardToolsCollapsed === "function") {
    const wbIsFeatured = els.whiteboardCard.classList.contains("is-featured");
    if (wbLastFeaturedState !== wbIsFeatured) {
      wbLastFeaturedState = wbIsFeatured;
      setWhiteboardToolsCollapsed(!wbIsFeatured);
    }
  }
  const bpmnCardEl = document.getElementById("bpmnCard");
  if (bpmnCardEl && bpmnCardEl.style.display !== "none" && bpmnController?.syncFeaturedLayout) {
    bpmnController.syncFeaturedLayout(bpmnCardEl.classList.contains("is-featured"));
  }
  syncStageRowHeight();
  requestAnimationFrame(syncStageRowHeight);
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
  if (currentLayoutMode === "conversations") {
    rightCollabCollapsed = false;
    rightCollabTab = "chat";
    localStorage.setItem("izeri_right_collab_collapsed", "0");
    if (typeof syncRightCollabUI === "function") syncRightCollabUI();
  }
  document.querySelectorAll(".layout-option").forEach((btn) => {
    btn.classList.toggle("selected", btn.dataset.layoutMode === currentLayoutMode);
  });
  refreshStageLayout();
}

let camSidebarCollapsed = localStorage.getItem("izeri_cam_sidebar_collapsed") === "1";
function syncCamSidebarTab() {
  const btn = document.getElementById("btnToggleCamSidebar");
  if (els.stageSection) els.stageSection.classList.toggle("cam-sidebar-collapsed", camSidebarCollapsed);
  if (btn) {
    btn.textContent = camSidebarCollapsed ? "‹" : "›";
    btn.title = camSidebarCollapsed ? "Mostrar cámaras de la barra lateral" : "Minimizar cámaras de la barra lateral";
    btn.setAttribute("aria-expanded", camSidebarCollapsed ? "false" : "true");
  }
}
document.getElementById("btnToggleCamSidebar")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  camSidebarCollapsed = !camSidebarCollapsed;
  localStorage.setItem("izeri_cam_sidebar_collapsed", camSidebarCollapsed ? "1" : "0");
  syncCamSidebarTab();
});
syncCamSidebarTab();

let leftToolsIconsOnly = localStorage.getItem("izeri_left_tools_icons") === "1";
let leftToolsCollapsed = localStorage.getItem("izeri_left_tools_collapsed") === "1";
function syncLeftToolsRailUI() {
  const row = document.getElementById("stageVideoRow");
  const toggleBtn = document.getElementById("btnToggleLeftTools");
  const modeBtn = document.getElementById("btnLeftToolsViewMode");
  const modeLabel = document.getElementById("leftToolsModeLabel");
  if (row) {
    row.classList.toggle("left-tools-icons-only", leftToolsIconsOnly);
    row.classList.toggle("left-tools-collapsed", leftToolsCollapsed);
  }
  if (modeBtn) {
    modeBtn.title = leftToolsIconsOnly ? "Cambiar vista a iconos con texto" : "Cambiar vista a solo iconos";
  }
  if (modeLabel) {
    modeLabel.textContent = leftToolsIconsOnly ? "Con texto" : "Solo iconos";
  }
  if (toggleBtn) {
    toggleBtn.textContent = leftToolsCollapsed ? "›" : "‹";
    toggleBtn.title = leftToolsCollapsed ? "Mostrar panel de herramientas" : "Ocultar panel de herramientas";
    toggleBtn.setAttribute("aria-expanded", leftToolsCollapsed ? "false" : "true");
  }
  if (typeof positionCamRollFloats === "function") requestAnimationFrame(positionCamRollFloats);
}
document.getElementById("btnLeftToolsViewMode")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  leftToolsIconsOnly = !leftToolsIconsOnly;
  localStorage.setItem("izeri_left_tools_icons", leftToolsIconsOnly ? "1" : "0");
  syncLeftToolsRailUI();
});
document.getElementById("btnToggleLeftTools")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  leftToolsCollapsed = !leftToolsCollapsed;
  localStorage.setItem("izeri_left_tools_collapsed", leftToolsCollapsed ? "1" : "0");
  syncLeftToolsRailUI();
});
syncLeftToolsRailUI();

let rightCollabIconsOnly = localStorage.getItem("izeri_right_collab_icons") === "1";
let rightCollabCollapsed = localStorage.getItem("izeri_right_collab_collapsed") === "1";
let rightCollabTab = null; // null | "chat" | "notes" | "tasks" | "agenda"

function clearGuestUnreadStageChat() {
  unreadStageChat = 0;
  if (els.chatStageBadge) {
    els.chatStageBadge.style.display = "none";
    els.chatStageBadge.textContent = "0";
  }
  if (els.chatMessages) els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

function syncRightCollabUI() {
  const row = document.getElementById("stageVideoRow");
  const drawer = document.getElementById("rightCollabDrawer");
  const titleEl = document.getElementById("rightCollabDrawerTitle");
  const toggleBtn = document.getElementById("btnToggleRightCollab");
  const modeBtn = document.getElementById("btnRightCollabViewMode");
  const modeLabel = document.getElementById("rightCollabModeLabel");
  const showDrawer = !rightCollabCollapsed && Boolean(rightCollabTab);
  if (row) {
    row.classList.toggle("right-collab-icons-only", rightCollabIconsOnly);
    row.classList.toggle("right-collab-collapsed", rightCollabCollapsed);
  }
  if (drawer) drawer.classList.toggle("hidden", !showDrawer);
  if (modeBtn) {
    modeBtn.title = rightCollabIconsOnly ? "Cambiar vista a iconos con texto" : "Cambiar vista a solo iconos";
  }
  if (modeLabel) {
    modeLabel.textContent = rightCollabIconsOnly ? "Con texto" : "Solo iconos";
  }
  if (toggleBtn) {
    toggleBtn.textContent = rightCollabCollapsed ? "‹" : "›";
    toggleBtn.title = rightCollabCollapsed ? "Mostrar panel derecho (Chat, Notas, Tareas, Agenda)" : "Ocultar panel derecho";
    toggleBtn.setAttribute("aria-expanded", rightCollabCollapsed ? "false" : "true");
  }
  const titles = { chat: "💬 Chat", notes: "📝 Notas", tasks: "✅ Tareas", agenda: "🗂️ Agenda", polls: "📊 Encuestas" };
  if (titleEl && rightCollabTab) titleEl.textContent = titles[rightCollabTab] || "";
  const tabs = [
    ["chat", "btnTabChatView", "chatPaneView"],
    ["notes", "btnTabNotesView", "sharedNotesPaneView"],
    ["tasks", "btnTabTasksView", "tasksPaneView"],
    ["agenda", "btnTabAgendaView", "agendaPaneView"],
    ["polls", "btnCreatePoll", "pollsPaneView"],
  ];
  for (const [id, btnId, paneId] of tabs) {
    const isActive = showDrawer && rightCollabTab === id;
    document.getElementById(btnId)?.classList.toggle("active", isActive);
    document.getElementById(paneId)?.classList.toggle("hidden", !isActive);
  }
  if (showDrawer && rightCollabTab === "polls" && guestAuthMode !== "guest") {
    if (!els.pollOptionsList?.children.length && typeof resetGuestPollComposer === "function") resetGuestPollComposer();
  }
  if (showDrawer && rightCollabTab === "chat") clearGuestUnreadStageChat();
  if (!rightCollabIconsOnly || rightCollabCollapsed) closeRightCountdownPopover();
  syncStageRowHeight();
  requestAnimationFrame(() => { syncStageRowHeight(); positionCamRollFloats(); positionRightCountdownPopover(); });
}

document.getElementById("btnRightCollabViewMode")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  rightCollabIconsOnly = !rightCollabIconsOnly;
  localStorage.setItem("izeri_right_collab_icons", rightCollabIconsOnly ? "1" : "0");
  syncRightCollabUI();
});
document.getElementById("btnToggleRightCollab")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  rightCollabCollapsed = !rightCollabCollapsed;
  localStorage.setItem("izeri_right_collab_collapsed", rightCollabCollapsed ? "1" : "0");
  syncRightCollabUI();
});
document.getElementById("btnCloseRightCollabDrawer")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  rightCollabTab = null;
  syncRightCollabUI();
});
for (const [btnId, tabKey] of [
  ["btnTabChatView", "chat"],
  ["btnTabNotesView", "notes"],
  ["btnTabTasksView", "tasks"],
  ["btnTabAgendaView", "agenda"],
]) {
  document.getElementById(btnId)?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    rightCollabCollapsed = false;
    localStorage.setItem("izeri_right_collab_collapsed", "0");
    rightCollabTab = rightCollabTab === tabKey ? null : tabKey;
    syncRightCollabUI();
  });
}
syncRightCollabUI();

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
  if (typeof renderGuestHandQueueBanner === "function") renderGuestHandQueueBanner(ordered);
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
let wbZoom = 1, wbViewX = 0, wbViewY = 0, wbPanning = false, wbPanDragStart = null, wbRenderRaf = 0;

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

function applyWbCtxCamera(ctx) {
  ctx.setTransform(wbZoom, 0, 0, wbZoom, wbViewX * WB_WIDTH, wbViewY * WB_HEIGHT);
}
function drawWbOpOnDrawCanvas(op) {
  wbDrawCtx.save(); applyWbCtxCamera(wbDrawCtx); drawWhiteboardOpOnCtx(wbDrawCtx, op); wbDrawCtx.restore();
}
function wbWorldToScreenPct(wx, wy) {
  return { leftPct: (wx * wbZoom + wbViewX) * 100, topPct: (wy * wbZoom + wbViewY) * 100 };
}

function renderWhiteboardBg() {
  const w = WB_WIDTH, h = WB_HEIGHT, dark = wbBgMode === "dark";
  wbBgCtx.save();
  wbBgCtx.setTransform(1, 0, 0, 1, 0, 0);
  wbBgCtx.fillStyle = dark ? "#0f172a" : "#f8fafc";
  wbBgCtx.fillRect(0, 0, w, h);
  const offX = wbViewX * w, offY = wbViewY * h;
  if (wbBgMode === "grid" || wbBgMode === "dark") {
    let step = 40 * wbZoom;
    while (step < 18) step *= 2;
    const startX = ((offX % step) + step) % step, startY = ((offY % step) + step) % step;
    wbBgCtx.strokeStyle = dark ? "rgba(148, 163, 184, 0.14)" : "#e2e8f0";
    wbBgCtx.lineWidth = 1;
    wbBgCtx.beginPath();
    for (let x = startX; x < w; x += step) { wbBgCtx.moveTo(x, 0); wbBgCtx.lineTo(x, h); }
    for (let y = startY; y < h; y += step) { wbBgCtx.moveTo(0, y); wbBgCtx.lineTo(w, y); }
    wbBgCtx.stroke();
  } else if (wbBgMode === "dots") {
    let step = 32 * wbZoom;
    while (step < 16) step *= 2;
    const startX = ((offX % step) + step) % step, startY = ((offY % step) + step) % step;
    const r = Math.max(1.1, Math.min(2.6, 1.8 * wbZoom));
    wbBgCtx.fillStyle = "#cbd5e1";
    for (let x = startX; x < w; x += step) {
      for (let y = startY; y < h; y += step) {
        wbBgCtx.beginPath(); wbBgCtx.arc(x, y, r, 0, Math.PI * 2); wbBgCtx.fill();
      }
    }
  }
  wbBgCtx.restore();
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
  } else if (op.action === "rrect") {
    const rx = Math.min(x1, x2), ry = Math.min(y1, y2), rw = Math.max(8, Math.abs(x2 - x1)), rh = Math.max(8, Math.abs(y2 - y1));
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx, ry, rw, rh, Math.min(18, Math.min(rw, rh) * 0.22));
    else ctx.rect(rx, ry, rw, rh);
    ctx.stroke();
  } else if (op.action === "diamond") {
    const rx = Math.min(x1, x2), ry = Math.min(y1, y2), rw = Math.max(12, Math.abs(x2 - x1)), rh = Math.max(12, Math.abs(y2 - y1));
    const cx = rx + rw / 2, cy = ry + rh / 2;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    ctx.moveTo(cx, ry); ctx.lineTo(rx + rw, cy); ctx.lineTo(cx, ry + rh); ctx.lineTo(rx, cy); ctx.closePath(); ctx.stroke();
  } else if (op.action === "sticky") {
    const rx = Math.min(x1, x2), ry = Math.min(y1, y2), rw = Math.max(110, Math.abs(x2 - x1)), rh = Math.max(90, Math.abs(y2 - y1));
    ctx.shadowColor = "rgba(2, 6, 23, 0.28)"; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
    ctx.fillStyle = op.color || "#fef08a";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(rx, ry, rw, rh, 10);
    else ctx.rect(rx, ry, rw, rh);
    ctx.fill();
    ctx.shadowColor = "transparent"; ctx.strokeStyle = "rgba(15, 23, 42, 0.18)"; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = "rgba(15, 23, 42, 0.10)"; ctx.beginPath();
    ctx.moveTo(rx + rw - 16, ry + rh); ctx.lineTo(rx + rw, ry + rh - 16); ctx.lineTo(rx + rw - 16, ry + rh - 16); ctx.closePath(); ctx.fill();
    const txt = String(op.text || "").trim();
    if (txt) {
      const fSize = Math.max(13, Math.min(20, Math.round(rh * 0.13))), lineH = Math.round(fSize * 1.25);
      ctx.fillStyle = "#0f172a"; ctx.font = `600 ${fSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
      ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.save(); ctx.beginPath();
      ctx.rect(rx + 8, ry + 8, Math.max(10, rw - 16), Math.max(10, rh - 16)); ctx.clip();
      const lines = typeof wrapWbTableCellLines === "function" ? wrapWbTableCellLines(ctx, txt, Math.max(20, rw - 20)) : [txt];
      let ty = ry + 12;
      for (const ln of lines) { if (ty + fSize > ry + rh - 8) break; ctx.fillText(ln, rx + 10, ty); ty += lineH; }
      ctx.restore();
    }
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
  } else if (op.action === "table") {
    drawWhiteboardTableOp(ctx, op);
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
  wbDrawCtx.save();
  wbDrawCtx.setTransform(1, 0, 0, 1, 0, 0);
  wbDrawCtx.clearRect(0, 0, WB_WIDTH, WB_HEIGHT);
  ensureWbPageSlot(wbPageIdx);
  applyWbCtxCamera(wbDrawCtx);
  for (const op of (wbPagesOps[wbPageIdx] || [])) drawWhiteboardOpOnCtx(wbDrawCtx, op);
  wbDrawCtx.restore();
}

function renderWhiteboardOverlay() {
  wbCursorCtx.save();
  wbCursorCtx.setTransform(1, 0, 0, 1, 0, 0);
  wbCursorCtx.clearRect(0, 0, WB_WIDTH, WB_HEIGHT);
  if (wbDrawing && wbStartPt && wbPreviewPt && ["line", "arrow", "rect", "rrect", "diamond", "circle", "table", "sticky"].includes(wbTool)) {
    wbCursorCtx.save();
    applyWbCtxCamera(wbCursorCtx);
    wbCursorCtx.setLineDash([7 / wbZoom, 5 / wbZoom]);
    const previewOp = {
      action: wbTool, x: wbStartPt.x, y: wbStartPt.y, x2: wbPreviewPt.x, y2: wbPreviewPt.y,
      color: wbTool === "sticky" ? wbStickyColor : wbColor, width: parseFloat(els.wbSize?.value) || 5,
    };
    if (wbTool === "table") {
      const cfg = getWbTableConfig();
      previewOp.data = JSON.stringify({ rows: cfg.rows, cols: cfg.cols, header: cfg.header, cells: [] });
    }
    drawWhiteboardOpOnCtx(wbCursorCtx, previewOp);
    wbCursorCtx.restore();
  }
  if (wbSelectedOpId) {
    const selBounds = getWbGroupBounds(wbPageIdx, wbSelectedOpId);
    if (selBounds) {
      const sx1 = (selBounds.x * wbZoom + wbViewX) * WB_WIDTH, sy1 = (selBounds.y * wbZoom + wbViewY) * WB_HEIGHT;
      const sw = (selBounds.x2 - selBounds.x) * wbZoom * WB_WIDTH, sh = (selBounds.y2 - selBounds.y) * wbZoom * WB_HEIGHT;
      wbCursorCtx.save(); wbCursorCtx.strokeStyle = "#3b82f6"; wbCursorCtx.lineWidth = 2; wbCursorCtx.setLineDash([5, 4]);
      wbCursorCtx.strokeRect(sx1 - 3, sy1 - 3, sw + 6, sh + 6); wbCursorCtx.setLineDash([]);
      if (selBounds.resizable) {
        wbCursorCtx.fillStyle = "#3b82f6"; wbCursorCtx.strokeStyle = "#ffffff"; wbCursorCtx.lineWidth = 1.5;
        wbCursorCtx.fillRect(sx1 + sw - 4, sy1 + sh - 4, 11, 11); wbCursorCtx.strokeRect(sx1 + sw - 4, sy1 + sh - 4, 11, 11);
      }
      wbCursorCtx.restore();
    }
  }
  const nowLaser = Date.now();
  for (const [lid, pts] of wbLaserTrails.entries()) {
    const fresh = pts.filter((p) => nowLaser - p.ts < 1450);
    if (fresh.length === 0) { wbLaserTrails.delete(lid); continue; }
    wbLaserTrails.set(lid, fresh);
    wbCursorCtx.save(); applyWbCtxCamera(wbCursorCtx); wbCursorCtx.lineCap = "round";
    for (let i = 1; i < fresh.length; i++) {
      const prev = fresh[i - 1], cur = fresh[i];
      if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 0.25) continue;
      const life = Math.max(0, 1 - (nowLaser - cur.ts) / 1450);
      wbCursorCtx.strokeStyle = cur.color || "#ef4444"; wbCursorCtx.globalAlpha = life * 0.9;
      wbCursorCtx.lineWidth = (5 * life + 2) / wbZoom; wbCursorCtx.beginPath();
      wbCursorCtx.moveTo(prev.x * WB_WIDTH, prev.y * WB_HEIGHT); wbCursorCtx.lineTo(cur.x * WB_WIDTH, cur.y * WB_HEIGHT); wbCursorCtx.stroke();
    }
    const head = fresh[fresh.length - 1];
    wbCursorCtx.globalAlpha = Math.max(0.15, 1 - (nowLaser - head.ts) / 1450); wbCursorCtx.fillStyle = "#ffffff";
    wbCursorCtx.shadowColor = head.color || "#ef4444"; wbCursorCtx.shadowBlur = 12;
    wbCursorCtx.beginPath(); wbCursorCtx.arc(head.x * WB_WIDTH, head.y * WB_HEIGHT, 6 / wbZoom, 0, Math.PI * 2); wbCursorCtx.fill();
    wbCursorCtx.restore();
  }
  const now = Date.now();
  for (const [peerId, cur] of wbCursors.entries()) {
    if (now - cur.ts > 3400) { wbCursors.delete(peerId); continue; }
    const cx = (cur.x * wbZoom + wbViewX) * WB_WIDTH, cy = (cur.y * wbZoom + wbViewY) * WB_HEIGHT;
    if (cx < -60 || cy < -60 || cx > WB_WIDTH + 60 || cy > WB_HEIGHT + 60) continue;
    wbCursorCtx.save();
    wbCursorCtx.fillStyle = cur.color; wbCursorCtx.strokeStyle = "#fff"; wbCursorCtx.lineWidth = 2;
    wbCursorCtx.beginPath(); wbCursorCtx.arc(cx, cy, 5.5, 0, Math.PI * 2); wbCursorCtx.fill(); wbCursorCtx.stroke();
    const label = cur.name || "Participante";
    wbCursorCtx.font = "600 13px system-ui, sans-serif";
    const tw = wbCursorCtx.measureText(label).width;
    const px = Math.min(WB_WIDTH - tw - 16, Math.max(6, cx + 10)), py = Math.max(6, Math.min(WB_HEIGHT - 28, cy + 10));
    wbCursorCtx.fillStyle = "rgba(15, 23, 42, 0.86)";
    wbCursorCtx.beginPath();
    wbCursorCtx.roundRect?.(px, py, tw + 12, 22, 6);
    if (!wbCursorCtx.roundRect) wbCursorCtx.rect(px, py, tw + 12, 22);
    wbCursorCtx.fill();
    wbCursorCtx.fillStyle = "#f8fafc"; wbCursorCtx.textBaseline = "middle";
    wbCursorCtx.fillText(label, px + 6, py + 11);
    wbCursorCtx.restore();
  }
  wbCursorCtx.restore();
}
setInterval(() => {
  if ((wbCursors.size > 0 || wbLaserTrails.size > 0) && els.whiteboardCard.style.display !== "none") renderWhiteboardOverlay();
}, 90);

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
  document.querySelectorAll(".wb-tool, .wb-color").forEach((b) => {
    b.disabled = !canEdit && b.dataset.wbTool !== "pan";
  });
  [els.wbSize, els.wbBg, els.btnWbImage, els.btnWbUndo, els.btnWbRedo, els.btnWbClear, els.btnWbAddPage,
    document.getElementById("wbTableRows"), document.getElementById("wbTableCols"), document.getElementById("wbTableHeader")
  ].forEach((el) => {
    if (el) el.disabled = !canEdit;
  });
  if (!canEdit && typeof closeWbCellEditor === "function") closeWbCellEditor(false);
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
  if (!visible && typeof closeWbCellEditor === "function") closeWbCellEditor(false);
  if (!visible && typeof resetWbViewport === "function") resetWbViewport();
  refreshStageLayout();
  syncWhiteboardLockUI();
  if (broadcast) sendWhiteboardOp({ action: visible ? "open" : "close" });
  if (!visible && broadcast && spotlightPeerId === "whiteboard" && canGuestModerate()) {
    spotlightPeerId = ""; spotlightByName = "";
    syncGuestModerationUI();
    refreshStageLayout();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: "", modAction: "spotlight" });
  }
}

function handleIncomingWhiteboard(cm) {
  const op = cm?.wb;
  if (!op) return;
  if (op.action === "open" || op.action === "close" || op.action === "lock" || op.action === "clear") {
    sendControl({ type: "client-log", from: selfId, text: `WB recibido: ${op.action}` });
  }
  if (op.action === "laser") {
    const lid = cm.from || "peer";
    const arr = wbLaserTrails.get(lid) || [];
    arr.push({ x: op.x || 0, y: op.y || 0, color: op.color || "#ef4444", ts: Date.now() });
    if (arr.length > 48) arr.shift();
    wbLaserTrails.set(lid, arr);
    renderWhiteboardOverlay();
    return;
  }
  if (op.action === "viewport") {
    if (cm.from !== selfId && appSettings.followPresenter && !wbPanning && !wbDrawing) {
      wbApplyingFollowViewport = true;
      try {
        if (typeof op.page === "number" && op.page >= 0 && op.page < 20 && op.page !== wbPageIdx) {
          wbPageIdx = op.page; ensureWbPageSlot(wbPageIdx); syncWhiteboardPagesUI();
        }
        wbZoom = Math.max(0.4, Math.min(4.0, Number(op.x2) || 1));
        wbViewX = Number(op.x) || 0; wbViewY = Number(op.y) || 0;
        scheduleWbViewportRender();
      } finally { wbApplyingFollowViewport = false; }
    }
    return;
  }
  if (op.action === "delete") {
    const p = op.page || 0; ensureWbPageSlot(p);
    if (op.id) {
      wbPagesOps[p] = wbPagesOps[p].filter((h) => h.id !== op.id);
      if (wbSelectedOpId === op.id) wbSelectedOpId = "";
    }
    if (p === wbPageIdx) { renderWhiteboardDraw(); renderWhiteboardOverlay(); }
    return;
  }
  if (op.action === "sticky-text") {
    const p = op.page || 0; ensureWbPageSlot(p);
    for (let i = wbPagesOps[p].length - 1; i >= 0; i--) {
      if (wbPagesOps[p][i].action === "sticky" && wbPagesOps[p][i].id === op.id) { wbPagesOps[p][i].text = op.text || ""; break; }
    }
    if (p === wbPageIdx) renderWhiteboardDraw();
    return;
  }
  if (op.action === "transform") {
    const p = op.page || 0; ensureWbPageSlot(p);
    applyWbTransformOp(p, op);
    if (p === wbPageIdx) { renderWhiteboardDraw(); renderWhiteboardOverlay(); }
    return;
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
    if (typeof closeWbCellEditor === "function") closeWbCellEditor(false);
    if (typeof op.pages === "number" && op.pages >= 1) wbPageCount = Math.max(wbPageCount, Math.min(20, op.pages));
    wbPageIdx = Math.max(0, Math.min(19, op.page || 0));
    ensureWbPageSlot(wbPageIdx); syncWhiteboardPagesUI(); renderWhiteboardDraw();
    return;
  }
  if (op.action === "clear") {
    if (typeof closeWbCellEditor === "function") closeWbCellEditor(false);
    const p = op.page || 0; ensureWbPageSlot(p); wbPagesOps[p] = [];
    if (p === wbPageIdx) renderWhiteboardDraw();
    return;
  }
  if (op.action === "undo") {
    if (typeof closeWbCellEditor === "function") closeWbCellEditor(false);
    const p = op.page || 0; ensureWbPageSlot(p);
    wbPagesOps[p] = op.id ? wbPagesOps[p].filter((h) => h.id !== op.id) : (wbPagesOps[p].pop(), wbPagesOps[p]);
    if (p === wbPageIdx) renderWhiteboardDraw();
    return;
  }
  if (op.action === "table-cell") {
    if (els.whiteboardCard.style.display === "none") setWhiteboardVisible(true, false);
    const p = op.page || 0;
    if (applyWbTableCellOpToPage(p, op) && p === wbPageIdx) renderWhiteboardDraw();
    return;
  }
  if (els.whiteboardCard.style.display === "none") setWhiteboardVisible(true, false);
  const p = op.page || 0;
  ensureWbPageSlot(p);
  wbPagesOps[p].push(op);
  if (p === wbPageIdx) drawWbOpOnDrawCanvas(op);
  syncWhiteboardPagesUI();
}

function wbPoint(ev) {
  const rect = els.wbCursorCanvas.getBoundingClientRect();
  const sx = (ev.clientX - rect.left) / Math.max(1, rect.width);
  const sy = (ev.clientY - rect.top) / Math.max(1, rect.height);
  return { x: (sx - wbViewX) / wbZoom, y: (sy - wbViewY) / wbZoom };
}
function selectWhiteboardTool(tool) {
  wbTool = tool || "pen";
  document.querySelectorAll(".wb-tool").forEach((b) => b.classList.toggle("active", b.dataset.wbTool === wbTool));
  if (els.whiteboardCard) els.whiteboardCard.classList.toggle("is-pan-tool", wbTool === "pan");
  if (els.wbTextInput && wbTool !== "text") els.wbTextInput.style.display = "none";
  document.getElementById("wbTableConfigBar")?.classList.toggle("hidden", wbTool !== "table");
  document.getElementById("wbStickyColorBar")?.classList.toggle("hidden", wbTool !== "sticky");
  if (wbTool !== "select" && wbSelectedOpId) { wbSelectedOpId = ""; renderWhiteboardOverlay(); }
  if (wbTool !== "table" && wbTool !== "text" && wbTool !== "sticky" && typeof closeWbCellEditor === "function") {
    closeWbCellEditor(true);
  }
}

// --- Whiteboard Zoom & Pan (Infinite World Camera) ---
const wbCanvasWrapEl = document.getElementById("wbCanvasWrap");
const btnWbZoomInEl = document.getElementById("btnWbZoomIn");
const btnWbZoomOutEl = document.getElementById("btnWbZoomOut");
const btnWbZoomResetEl = document.getElementById("btnWbZoomReset");

function syncWbZoomControls() {
  if (btnWbZoomResetEl) btnWbZoomResetEl.textContent = `${Math.round(wbZoom * 100)}%`;
  if (btnWbZoomOutEl) btnWbZoomOutEl.disabled = wbZoom <= 0.4;
  if (btnWbZoomInEl) btnWbZoomInEl.disabled = wbZoom >= 4.0;
}
function broadcastWbViewportIfPresenter() {
  if (wbApplyingFollowViewport || !canEditWhiteboard()) return;
  if (!els.whiteboardCard || els.whiteboardCard.style.display === "none") return;
  const now = Date.now();
  if (now - wbLastViewportSentAt < 120) return;
  wbLastViewportSentAt = now;
  sendWhiteboardOp({ action: "viewport", x: wbViewX, y: wbViewY, x2: wbZoom, page: wbPageIdx });
}
function scheduleWbViewportRender() {
  syncWbZoomControls();
  broadcastWbViewportIfPresenter();
  if (wbRenderRaf) return;
  wbRenderRaf = requestAnimationFrame(() => {
    wbRenderRaf = 0;
    renderWhiteboardBg(); renderWhiteboardDraw(); renderWhiteboardOverlay();
  });
}
function setWbZoom(nextZoom, clientX = null, clientY = null) {
  if (typeof closeWbCellEditor === "function" && wbActiveCellEdit) closeWbCellEditor(true);
  if (els.wbTextInput && els.wbTextInput.style.display !== "none") els.wbTextInput.style.display = "none";
  const clamped = Math.max(0.4, Math.min(4.0, Math.round(nextZoom * 100) / 100));
  if (wbCanvasWrapEl) {
    const rect = wbCanvasWrapEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const anchorX = clientX !== null ? (clientX - rect.left) / rect.width : 0.5;
      const anchorY = clientY !== null ? (clientY - rect.top) / rect.height : 0.5;
      const worldX = (anchorX - wbViewX) / wbZoom, worldY = (anchorY - wbViewY) / wbZoom;
      wbZoom = clamped;
      wbViewX = anchorX - worldX * wbZoom; wbViewY = anchorY - worldY * wbZoom;
      scheduleWbViewportRender();
      return;
    }
  }
  wbZoom = clamped; scheduleWbViewportRender();
}
function resetWbViewport() {
  if (typeof closeWbCellEditor === "function" && wbActiveCellEdit) closeWbCellEditor(true);
  if (els.wbTextInput && els.wbTextInput.style.display !== "none") els.wbTextInput.style.display = "none";
  wbZoom = 1; wbViewX = 0; wbViewY = 0; syncWbZoomControls();
  renderWhiteboardBg(); renderWhiteboardDraw(); renderWhiteboardOverlay();
}
btnWbZoomOutEl?.addEventListener("click", (e) => { e.stopPropagation(); setWbZoom(wbZoom - 0.25); });
btnWbZoomInEl?.addEventListener("click", (e) => { e.stopPropagation(); setWbZoom(wbZoom + 0.25); });
btnWbZoomResetEl?.addEventListener("click", (e) => { e.stopPropagation(); resetWbViewport(); });
wbCanvasWrapEl?.addEventListener("wheel", (e) => {
  e.preventDefault(); e.stopPropagation();
  const factor = e.deltaY < 0 ? 1.15 : (1 / 1.15);
  setWbZoom(wbZoom * factor, e.clientX, e.clientY);
}, { passive: false });
els.wbCursorCanvas.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); });
syncWbZoomControls();

// --- Editable Whiteboard Tables ---
let wbActiveCellEdit = null;
const wbCellEditorEl = document.getElementById("wbCellEditor");

function clampWbInt(v, min, max, fallback) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function getWbTableConfig() {
  return {
    rows: clampWbInt(document.getElementById("wbTableRows")?.value, 1, 12, 3),
    cols: clampWbInt(document.getElementById("wbTableCols")?.value, 1, 10, 3),
    header: document.getElementById("wbTableHeader")?.checked !== false,
  };
}

function parseWbTableData(raw) {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : (raw || {});
    const rows = clampWbInt(parsed.rows, 1, 12, 3);
    const cols = clampWbInt(parsed.cols, 1, 10, 3);
    const header = parsed.header !== false;
    const cells = Array.from({ length: rows }, (_, r) => {
      const srcRow = Array.isArray(parsed.cells?.[r]) ? parsed.cells[r] : [];
      return Array.from({ length: cols }, (_, c) => String(srcRow[c] ?? ""));
    });
    return { rows, cols, header, cells };
  } catch (_) {
    return { rows: 3, cols: 3, header: true, cells: Array.from({ length: 3 }, () => ["", "", ""]) };
  }
}

function getWbTableRectPx(op) {
  const x1 = (op.x || 0) * WB_WIDTH, y1 = (op.y || 0) * WB_HEIGHT;
  const x2 = (op.x2 ?? op.x ?? 0) * WB_WIDTH, y2 = (op.y2 ?? op.y ?? 0) * WB_HEIGHT;
  return { rx: Math.min(x1, x2), ry: Math.min(y1, y2), rw: Math.max(120, Math.abs(x2 - x1)), rh: Math.max(72, Math.abs(y2 - y1)) };
}

function hexToRgbaWb(hex, alpha) {
  const clean = String(hex || "").replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(37, 99, 235, ${alpha})`;
  return `rgba(${parseInt(clean.slice(0, 2), 16)}, ${parseInt(clean.slice(2, 4), 16)}, ${parseInt(clean.slice(4, 6), 16)}, ${alpha})`;
}

function wrapWbTableCellLines(ctx, text, maxW) {
  const paragraphs = String(text || "").split(/\r?\n/);
  const out = [];
  for (const para of paragraphs) {
    if (!para) { out.push(""); continue; }
    let line = "";
    for (const w of para.split(/\s+/)) {
      const cand = line ? `${line} ${w}` : w;
      if (ctx.measureText(cand).width <= maxW) {
        line = cand;
      } else {
        if (line) out.push(line);
        if (ctx.measureText(w).width <= maxW) {
          line = w;
        } else {
          let chunk = "";
          for (const ch of w) {
            if (ctx.measureText(chunk + ch).width > maxW && chunk) { out.push(chunk); chunk = ch; }
            else { chunk += ch; }
          }
          line = chunk;
        }
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function drawWhiteboardTableOp(ctx, op) {
  const tbl = parseWbTableData(op.data);
  const { rx, ry, rw, rh } = getWbTableRectPx(op);
  const cellW = rw / tbl.cols, cellH = rh / tbl.rows;
  const strokeColor = op.color || "#0f172a";
  const isLightInk = strokeColor.toLowerCase() === "#ffffff";
  ctx.save();
  ctx.fillStyle = isLightInk ? "rgba(15, 23, 42, 0.90)" : "rgba(255, 255, 255, 0.94)";
  ctx.fillRect(rx, ry, rw, rh);
  if (tbl.header) {
    ctx.fillStyle = isLightInk ? "rgba(59, 130, 246, 0.28)" : hexToRgbaWb(strokeColor, 0.14);
    ctx.fillRect(rx, ry, rw, cellH);
  }
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(1.5, Math.min(4, (op.width || 4) * 0.45));
  ctx.strokeRect(rx, ry, rw, rh);
  ctx.beginPath();
  for (let c = 1; c < tbl.cols; c++) { ctx.moveTo(rx + c * cellW, ry); ctx.lineTo(rx + c * cellW, ry + rh); }
  for (let r = 1; r < tbl.rows; r++) { ctx.moveTo(rx, ry + r * cellH); ctx.lineTo(rx + rw, ry + r * cellH); }
  ctx.stroke();

  const fontSize = Math.max(12, Math.min(18, Math.round(cellH * 0.34)));
  const lineH = Math.round(fontSize * 1.25);
  ctx.fillStyle = isLightInk ? "#f8fafc" : "#0f172a";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  for (let r = 0; r < tbl.rows; r++) {
    ctx.font = `${tbl.header && r === 0 ? "700" : "500"} ${fontSize}px system-ui, -apple-system, Segoe UI, sans-serif`;
    for (let c = 0; c < tbl.cols; c++) {
      const val = tbl.cells[r]?.[c] || "";
      if (!val) continue;
      const cx = rx + c * cellW, cy = ry + r * cellH;
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx + 2, cy + 2, Math.max(4, cellW - 4), Math.max(4, cellH - 4));
      ctx.clip();
      const lines = wrapWbTableCellLines(ctx, val, Math.max(16, cellW - 16));
      let ty = cy + Math.max(6, (cellH - lines.length * lineH) / 2);
      for (const ln of lines) {
        if (ty + fontSize > cy + cellH - 2) break;
        ctx.fillText(ln, cx + 8, ty);
        ty += lineH;
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

function applyWbTableCellOpToPage(pageIdx, cellOp) {
  ensureWbPageSlot(pageIdx);
  const ops = wbPagesOps[pageIdx] || [];
  let patch = null;
  try { patch = JSON.parse(cellOp.data || "{}"); } catch (_) { return false; }
  const r = Number(patch.row), c = Number(patch.col);
  if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0) return false;
  for (let i = ops.length - 1; i >= 0; i--) {
    if (ops[i].action === "table" && ops[i].id === cellOp.id) {
      const tbl = parseWbTableData(ops[i].data);
      if (r >= tbl.rows || c >= tbl.cols) return false;
      tbl.cells[r][c] = String(patch.text ?? "");
      ops[i].data = JSON.stringify(tbl);
      return true;
    }
  }
  return false;
}

function findWbTableHit(pt) {
  ensureWbPageSlot(wbPageIdx);
  const ops = wbPagesOps[wbPageIdx] || [];
  const px = pt.x * WB_WIDTH, py = pt.y * WB_HEIGHT;
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    if (op.action !== "table") continue;
    const { rx, ry, rw, rh } = getWbTableRectPx(op);
    if (px >= rx && px <= rx + rw && py >= ry && py <= ry + rh) {
      const tbl = parseWbTableData(op.data);
      const cellW = rw / tbl.cols, cellH = rh / tbl.rows;
      const col = Math.max(0, Math.min(tbl.cols - 1, Math.floor((px - rx) / cellW)));
      const row = Math.max(0, Math.min(tbl.rows - 1, Math.floor((py - ry) / cellH)));
      return { tableOp: op, tbl, row, col, rx, ry, rw, rh, cellW, cellH };
    }
  }
  return null;
}

function closeWbCellEditor(commit = true) {
  if (!wbCellEditorEl) return;
  const active = wbActiveCellEdit;
  wbActiveCellEdit = null;
  wbCellEditorEl.style.display = "none";
  if (!commit || !active || !canEditWhiteboard()) return;
  const nextText = wbCellEditorEl.value.trimEnd();
  if (nextText === active.prevText) return;
  if (active.mode === "sticky") {
    const ops = wbPagesOps[active.page] || [];
    for (let i = ops.length - 1; i >= 0; i--) {
      if (ops[i].action === "sticky" && ops[i].id === active.tableId) { ops[i].text = nextText; break; }
    }
    if (active.page === wbPageIdx) renderWhiteboardDraw();
    sendWhiteboardOp({ action: "sticky-text", id: active.tableId, page: active.page, text: nextText });
    return;
  }
  const cellOp = {
    action: "table-cell", id: active.tableId, page: active.page,
    data: JSON.stringify({ row: active.row, col: active.col, text: nextText }),
  };
  if (applyWbTableCellOpToPage(active.page, cellOp) && active.page === wbPageIdx) renderWhiteboardDraw();
  sendWhiteboardOp(cellOp);
}

function openWbStickyEditor(stickyOp) {
  if (!wbCellEditorEl || !stickyOp || !canEditWhiteboard()) return;
  closeWbCellEditor(true);
  const x1 = Math.min(stickyOp.x || 0, stickyOp.x2 ?? stickyOp.x ?? 0), y1 = Math.min(stickyOp.y || 0, stickyOp.y2 ?? stickyOp.y ?? 0);
  const x2 = Math.max(stickyOp.x || 0, stickyOp.x2 ?? stickyOp.x ?? 0), y2 = Math.max(stickyOp.y || 0, stickyOp.y2 ?? stickyOp.y ?? 0);
  const rw = Math.max(110 / WB_WIDTH, x2 - x1), rh = Math.max(90 / WB_HEIGHT, y2 - y1);
  const screenPos = wbWorldToScreenPct(x1, y1);
  const prevText = stickyOp.text || "";
  wbActiveCellEdit = { mode: "sticky", tableId: stickyOp.id, page: wbPageIdx, prevText };
  wbCellEditorEl.value = prevText;
  wbCellEditorEl.style.left = `${Math.max(0, Math.min(86, screenPos.leftPct))}%`;
  wbCellEditorEl.style.top = `${Math.max(0, Math.min(86, screenPos.topPct))}%`;
  wbCellEditorEl.style.width = `${Math.max(10, rw * wbZoom * 100)}%`;
  wbCellEditorEl.style.height = `${Math.max(10, rh * wbZoom * 100)}%`;
  wbCellEditorEl.style.display = "block";
  setTimeout(() => { wbCellEditorEl.focus(); wbCellEditorEl.select?.(); }, 10);
}

function findWbStickyHit(pt) {
  ensureWbPageSlot(wbPageIdx);
  const ops = wbPagesOps[wbPageIdx] || [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    if (op.action !== "sticky") continue;
    const x1 = Math.min(op.x || 0, op.x2 ?? op.x ?? 0), y1 = Math.min(op.y || 0, op.y2 ?? op.y ?? 0);
    const x2 = Math.max(x1 + 110 / WB_WIDTH, op.x2 ?? op.x ?? 0), y2 = Math.max(y1 + 90 / WB_HEIGHT, op.y2 ?? op.y ?? 0);
    if (pt.x >= x1 && pt.x <= x2 && pt.y >= y1 && pt.y <= y2) return op;
  }
  return null;
}

function getWbGroupBounds(pageIdx, opId) {
  const ops = wbPagesOps[pageIdx] || [], matches = ops.filter((o) => o.id === opId);
  if (matches.length === 0) return null;
  const first = matches[0];
  if (matches.length === 1 && !["stroke", "highlighter", "eraser"].includes(first.action)) {
    let x = Math.min(first.x || 0, first.x2 ?? first.x ?? 0), y = Math.min(first.y || 0, first.y2 ?? first.y ?? 0);
    let x2 = Math.max(first.x || 0, first.x2 ?? first.x ?? 0), y2 = Math.max(first.y || 0, first.y2 ?? first.y ?? 0);
    if (first.action === "text") {
      const fSize = Math.max(18, Math.round((first.width || 5) * 4.4));
      x2 = x + Math.max(0.08, ((first.text || "Texto").length * fSize * 0.56) / WB_WIDTH);
      y2 = y + (fSize * 1.3) / WB_HEIGHT;
    } else if (first.action === "table") {
      const { rx, ry, rw, rh } = getWbTableRectPx(first);
      x = rx / WB_WIDTH; y = ry / WB_HEIGHT; x2 = (rx + rw) / WB_WIDTH; y2 = (ry + rh) / WB_HEIGHT;
    } else if (first.action === "sticky") {
      x2 = Math.max(x + 110 / WB_WIDTH, x2); y2 = Math.max(y + 90 / WB_HEIGHT, y2);
    }
    return { x, y, x2, y2, op: first, resizable: first.action !== "text" };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const m of matches) {
    minX = Math.min(minX, m.x || 0, m.x2 ?? m.x ?? 0); minY = Math.min(minY, m.y || 0, m.y2 ?? m.y ?? 0);
    maxX = Math.max(maxX, m.x || 0, m.x2 ?? m.x ?? 0); maxY = Math.max(maxY, m.y || 0, m.y2 ?? m.y ?? 0);
  }
  return { x: minX - 0.012, y: minY - 0.012, x2: maxX + 0.012, y2: maxY + 0.012, op: first, resizable: false };
}

function findWbElementHit(pt) {
  ensureWbPageSlot(wbPageIdx);
  if (wbSelectedOpId) {
    const sel = getWbGroupBounds(wbPageIdx, wbSelectedOpId);
    if (sel && sel.resizable && Math.abs((pt.x - sel.x2) * wbZoom * WB_WIDTH) <= 14 && Math.abs((pt.y - sel.y2) * wbZoom * WB_HEIGHT) <= 14) {
      return { opId: wbSelectedOpId, bounds: sel, handle: "se" };
    }
  }
  const ops = wbPagesOps[wbPageIdx] || [], seen = new Set();
  for (let i = ops.length - 1; i >= 0; i--) {
    const id = ops[i].id;
    if (!id || seen.has(id) || ops[i].action === "eraser") continue;
    seen.add(id);
    const b = getWbGroupBounds(wbPageIdx, id);
    if (b && pt.x >= b.x - 0.01 && pt.x <= b.x2 + 0.01 && pt.y >= b.y - 0.01 && pt.y <= b.y2 + 0.01) {
      return { opId: id, bounds: b, handle: "move" };
    }
  }
  return null;
}

function applyWbTransformOp(pageIdx, op) {
  const ops = wbPagesOps[pageIdx] || [];
  let delta = null;
  if (op.data) { try { delta = JSON.parse(op.data); } catch (_) { } }
  const dx = Number(delta?.dx || 0), dy = Number(delta?.dy || 0);
  for (const h of ops) {
    if (h.id !== op.id) continue;
    if (["stroke", "highlighter", "eraser"].includes(h.action)) { h.x += dx; h.y += dy; h.x2 += dx; h.y2 += dy; }
    else if (h.action === "text") { h.x += dx; h.y += dy; }
    else { h.x = op.x; h.y = op.y; h.x2 = op.x2; h.y2 = op.y2; }
  }
}

function deleteSelectedWbElement() {
  if (!wbSelectedOpId || !canEditWhiteboard()) return false;
  const targetId = wbSelectedOpId; wbSelectedOpId = ""; ensureWbPageSlot(wbPageIdx);
  const popped = [];
  wbPagesOps[wbPageIdx] = wbPagesOps[wbPageIdx].filter((o) => (o.id === targetId ? (popped.push(o), false) : true));
  if (popped.length > 0) wbRedoStacks[wbPageIdx].push(popped);
  renderWhiteboardDraw(); renderWhiteboardOverlay();
  sendWhiteboardOp({ action: "delete", id: targetId, page: wbPageIdx });
  return true;
}

function openWbCellEditor(hit) {
  if (!wbCellEditorEl || !hit || !canEditWhiteboard()) return;
  closeWbCellEditor(true);
  const { tableOp, tbl, row, col, rx, ry, cellW, cellH } = hit;
  const prevText = tbl.cells[row]?.[col] || "";
  const screenPos = wbWorldToScreenPct((rx + col * cellW) / WB_WIDTH, (ry + row * cellH) / WB_HEIGHT);
  wbActiveCellEdit = { tableId: tableOp.id, page: wbPageIdx, row, col, rows: tbl.rows, cols: tbl.cols, prevText };
  wbCellEditorEl.value = prevText;
  wbCellEditorEl.style.left = `${Math.max(0, Math.min(92, screenPos.leftPct))}%`;
  wbCellEditorEl.style.top = `${Math.max(0, Math.min(92, screenPos.topPct))}%`;
  wbCellEditorEl.style.width = `${Math.max(8, ((cellW * wbZoom) / WB_WIDTH) * 100)}%`;
  wbCellEditorEl.style.height = `${Math.max(6, ((cellH * wbZoom) / WB_HEIGHT) * 100)}%`;
  wbCellEditorEl.style.display = "block";
  setTimeout(() => { wbCellEditorEl.focus(); wbCellEditorEl.select?.(); }, 10);
}

if (wbCellEditorEl) {
  wbCellEditorEl.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); closeWbCellEditor(false); }
    else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); closeWbCellEditor(true); }
    else if (e.key === "Tab") {
      e.preventDefault();
      const cur = wbActiveCellEdit;
      if (!cur) return;
      const total = cur.rows * cur.cols;
      const flat = (cur.row * cur.cols + cur.col + (e.shiftKey ? -1 : 1) + total) % total;
      const nextRow = Math.floor(flat / cur.cols), nextCol = flat % cur.cols, tblId = cur.tableId;
      closeWbCellEditor(true);
      const tblOp = (wbPagesOps[wbPageIdx] || []).find((o) => o.action === "table" && o.id === tblId);
      if (tblOp) {
        const tbl = parseWbTableData(tblOp.data);
        const { rx, ry, rw, rh } = getWbTableRectPx(tblOp);
        openWbCellEditor({ tableOp: tblOp, tbl, row: nextRow, col: nextCol, rx, ry, rw, rh, cellW: rw / tbl.cols, cellH: rh / tbl.rows });
      }
    }
  });
  wbCellEditorEl.addEventListener("blur", () => { if (wbActiveCellEdit) closeWbCellEditor(true); });
}
function commitWhiteboardText(pt, rawText) {
  const text = String(rawText || "").trim();
  if (!text || !canEditWhiteboard()) return;
  const op = { action: "text", id: wbGenOpId(), page: wbPageIdx, x: pt.x, y: pt.y, color: wbColor, width: parseFloat(els.wbSize?.value) || 5, text };
  ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
  drawWbOpOnDrawCanvas(op); sendWhiteboardOp(op);
}
function openWhiteboardTextPrompt(pt) {
  if (!els.wbTextInput) return;
  wbPendingTextPt = pt; els.wbTextInput.value = "";
  const screenPos = wbWorldToScreenPct(pt.x, pt.y);
  els.wbTextInput.style.left = `${Math.max(2, Math.min(82, screenPos.leftPct))}%`;
  els.wbTextInput.style.top = `${Math.max(2, Math.min(88, screenPos.topPct))}%`;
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
  for (const op of group) { wbPagesOps[wbPageIdx].push(op); drawWbOpOnDrawCanvas(op); sendWhiteboardOp(op); }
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
      const x1 = (0.5 - wbViewX) / wbZoom - normW / 2, y1 = (0.5 - wbViewY) / wbZoom - normH / 2;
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
  if (e.button === 1 || wbTool === "pan") {
    e.preventDefault();
    if (wbActiveCellEdit) closeWbCellEditor(true);
    if (els.wbTextInput && els.wbTextInput.style.display !== "none") els.wbTextInput.style.display = "none";
    const rect = els.wbCursorCanvas.getBoundingClientRect();
    wbPanning = true;
    wbPanDragStart = { x: e.clientX, y: e.clientY, origViewX: wbViewX, origViewY: wbViewY, w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
    els.whiteboardCard?.classList.add("is-panning");
    els.wbCursorCanvas.setPointerCapture?.(e.pointerId);
    return;
  }
  if (!canEditWhiteboard()) { showToast("🔒 La pizarra está bloqueada solo para el anfitrión"); return; }
  const pt = wbPoint(e);
  if (wbActiveCellEdit) closeWbCellEditor(true);
  if (wbTool === "select") {
    const elHit = findWbElementHit(pt);
    wbSelectedOpId = elHit ? elHit.opId : "";
    renderWhiteboardOverlay();
    if (elHit) {
      wbSelectDrag = { opId: elHit.opId, mode: elHit.handle, startPt: pt, orig: { ...elHit.bounds }, lastDx: 0, lastDy: 0 };
      els.wbCursorCanvas.setPointerCapture?.(e.pointerId);
    }
    return;
  }
  if (wbTool === "table" || wbTool === "text" || wbTool === "sticky") {
    const hit = findWbTableHit(pt);
    if (hit) { openWbCellEditor(hit); return; }
    const sHit = findWbStickyHit(pt);
    if (sHit) { openWbStickyEditor(sHit); return; }
  }
  if (wbTool === "text") { openWhiteboardTextPrompt(pt); return; }
  wbDrawing = true; wbStartPt = pt; wbLastPt = pt; wbPreviewPt = pt; wbCurrentOpId = wbGenOpId();
  if (wbTool === "laser") {
    const arr = wbLaserTrails.get("self") || [];
    arr.push({ x: pt.x, y: pt.y, color: "#ef4444", ts: Date.now() });
    wbLaserTrails.set("self", arr);
    sendWhiteboardOp({ action: "laser", x: pt.x, y: pt.y, color: "#ef4444" });
    renderWhiteboardOverlay();
  }
  els.wbCursorCanvas.setPointerCapture?.(e.pointerId);
});
els.wbCursorCanvas.addEventListener("pointermove", (e) => {
  if (wbPanning && wbPanDragStart) {
    wbViewX = wbPanDragStart.origViewX + (e.clientX - wbPanDragStart.x) / wbPanDragStart.w;
    wbViewY = wbPanDragStart.origViewY + (e.clientY - wbPanDragStart.y) / wbPanDragStart.h;
    scheduleWbViewportRender();
    return;
  }
  const pt = wbPoint(e);
  if (wbSelectDrag && canEditWhiteboard()) {
    const dx = pt.x - wbSelectDrag.startPt.x, dy = pt.y - wbSelectDrag.startPt.y, o = wbSelectDrag.orig;
    if (wbSelectDrag.mode === "se" && o.resizable) {
      const nextX2 = Math.max(o.x + 0.05, o.x2 + dx), nextY2 = Math.max(o.y + 0.05, o.y2 + dy);
      applyWbTransformOp(wbPageIdx, { id: wbSelectDrag.opId, x: o.x, y: o.y, x2: nextX2, y2: nextY2 });
      wbSelectDrag.pendingRect = { x: o.x, y: o.y, x2: nextX2, y2: nextY2 };
    } else {
      const incDx = dx - wbSelectDrag.lastDx, incDy = dy - wbSelectDrag.lastDy;
      wbSelectDrag.lastDx = dx; wbSelectDrag.lastDy = dy;
      const nx1 = o.x + dx, ny1 = o.y + dy, nx2 = o.x2 + dx, ny2 = o.y2 + dy;
      applyWbTransformOp(wbPageIdx, { id: wbSelectDrag.opId, x: nx1, y: ny1, x2: nx2, y2: ny2, data: JSON.stringify({ dx: incDx, dy: incDy }) });
      wbSelectDrag.pendingRect = { x: nx1, y: ny1, x2: nx2, y2: ny2, totalDx: dx, totalDy: dy };
    }
    renderWhiteboardDraw(); renderWhiteboardOverlay();
    return;
  }
  const now = Date.now();
  if (now - wbLastCursorSentAt > 55) { wbLastCursorSentAt = now; sendWhiteboardOp({ action: "cursor", x: pt.x, y: pt.y }); }
  if (!wbDrawing || !wbLastPt || !canEditWhiteboard()) return;
  if (wbTool === "laser") {
    const arr = wbLaserTrails.get("self") || [];
    arr.push({ x: pt.x, y: pt.y, color: "#ef4444", ts: Date.now() });
    if (arr.length > 48) arr.shift();
    wbLaserTrails.set("self", arr);
    renderWhiteboardOverlay();
    if (now - wbLastLaserSentAt > 35) { wbLastLaserSentAt = now; sendWhiteboardOp({ action: "laser", x: pt.x, y: pt.y, color: "#ef4444" }); }
    return;
  }
  if (["line", "arrow", "rect", "rrect", "diamond", "circle", "table", "sticky"].includes(wbTool)) { wbPreviewPt = pt; renderWhiteboardOverlay(); return; }
  const baseSize = parseFloat(els.wbSize?.value) || 5;
  const action = wbTool === "eraser" ? "eraser" : (wbTool === "highlighter" ? "highlighter" : "stroke");
  const op = {
    action, id: wbCurrentOpId, page: wbPageIdx, x: wbLastPt.x, y: wbLastPt.y, x2: pt.x, y2: pt.y,
    color: wbColor, width: action === "eraser" ? baseSize * 3.4 : (action === "highlighter" ? baseSize * 3.2 : baseSize),
    alpha: action === "highlighter" ? 0.34 : 1,
  };
  ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
  drawWbOpOnDrawCanvas(op); sendWhiteboardOp(op); wbLastPt = pt;
});
els.wbCursorCanvas.addEventListener("pointerup", (e) => {
  if (wbPanning) {
    wbPanning = false; wbPanDragStart = null;
    els.whiteboardCard?.classList.remove("is-panning");
    return;
  }
  if (wbSelectDrag) {
    const pr = wbSelectDrag.pendingRect;
    if (pr && canEditWhiteboard()) {
      sendWhiteboardOp({ action: "transform", id: wbSelectDrag.opId, page: wbPageIdx, x: pr.x, y: pr.y, x2: pr.x2, y2: pr.y2, data: JSON.stringify({ dx: pr.totalDx || 0, dy: pr.totalDy || 0 }) });
    }
    wbSelectDrag = null;
    return;
  }
  if (!wbDrawing) return;
  const pt = wbPoint(e);
  if (wbTool === "laser") { wbDrawing = false; wbStartPt = null; wbLastPt = null; wbPreviewPt = null; return; }
  if (canEditWhiteboard() && wbStartPt && wbTool === "sticky") {
    const dist = Math.hypot(pt.x - wbStartPt.x, pt.y - wbStartPt.y);
    let x1 = wbStartPt.x, y1 = wbStartPt.y, x2 = pt.x, y2 = pt.y;
    if (dist < 0.04) { x2 = x1 + 0.16; y2 = y1 + 0.20; }
    const op = { action: "sticky", id: wbCurrentOpId || wbGenOpId(), page: wbPageIdx, x: Math.min(x1, x2), y: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2), color: wbStickyColor, text: "" };
    ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
    drawWbOpOnDrawCanvas(op); sendWhiteboardOp(op);
    openWbStickyEditor(op);
  } else if (canEditWhiteboard() && wbStartPt && wbTool === "table") {
    const cfg = getWbTableConfig();
    const dist = Math.hypot(pt.x - wbStartPt.x, pt.y - wbStartPt.y);
    let x1 = wbStartPt.x, y1 = wbStartPt.y, x2 = pt.x, y2 = pt.y;
    if (dist < 0.04) {
      const defW = 0.46, defH = Math.min(0.56, Math.max(0.24, cfg.rows * 0.07));
      x1 = wbStartPt.x; y1 = wbStartPt.y; x2 = x1 + defW; y2 = y1 + defH;
    }
    const cells = Array.from({ length: cfg.rows }, (_, r) =>
      Array.from({ length: cfg.cols }, (_, c) => (cfg.header && r === 0 ? `Col ${c + 1}` : ""))
    );
    const op = {
      action: "table", id: wbCurrentOpId || wbGenOpId(), page: wbPageIdx,
      x: Math.min(x1, x2), y: Math.min(y1, y2), x2: Math.max(x1, x2), y2: Math.max(y1, y2),
      color: wbColor, width: parseFloat(els.wbSize?.value) || 5,
      data: JSON.stringify({ rows: cfg.rows, cols: cfg.cols, header: cfg.header, cells }),
    };
    ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
    drawWbOpOnDrawCanvas(op); sendWhiteboardOp(op);
    const { rx, ry, rw, rh } = getWbTableRectPx(op);
    const tbl = parseWbTableData(op.data);
    openWbCellEditor({ tableOp: op, tbl, row: 0, col: 0, rx, ry, rw, rh, cellW: rw / tbl.cols, cellH: rh / tbl.rows });
  } else if (canEditWhiteboard() && wbStartPt && ["line", "arrow", "rect", "rrect", "diamond", "circle"].includes(wbTool) && Math.hypot(pt.x - wbStartPt.x, pt.y - wbStartPt.y) > 0.005) {
    const op = { action: wbTool, id: wbCurrentOpId || wbGenOpId(), page: wbPageIdx, x: wbStartPt.x, y: wbStartPt.y, x2: pt.x, y2: pt.y, color: wbColor, width: parseFloat(els.wbSize?.value) || 5 };
    ensureWbPageSlot(wbPageIdx); wbPagesOps[wbPageIdx].push(op); wbRedoStacks[wbPageIdx] = [];
    drawWbOpOnDrawCanvas(op); sendWhiteboardOp(op);
  }
  wbDrawing = false; wbStartPt = null; wbLastPt = null; wbPreviewPt = null; renderWhiteboardOverlay();
});
els.wbCursorCanvas.addEventListener("dblclick", (e) => {
  e.stopPropagation();
  if (wbTool === "pan" || !canEditWhiteboard()) return;
  const pt = wbPoint(e);
  const hit = findWbTableHit(pt);
  if (hit) { openWbCellEditor(hit); return; }
  const sHit = findWbStickyHit(pt);
  if (sHit) openWbStickyEditor(sHit);
});
els.wbCursorCanvas.addEventListener("pointercancel", () => {
  wbPanning = false; wbPanDragStart = null;
  els.whiteboardCard?.classList.remove("is-panning");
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
  const a = document.createElement("a"); a.download = `pizarra-izeri-p${wbPageIdx + 1}.png`; a.href = out.toDataURL("image/png"); a.click();
};
document.getElementById("btnWbCopy")?.addEventListener("click", async (e) => {
  e.stopPropagation();
  try {
    const out = document.createElement("canvas"); out.width = WB_WIDTH; out.height = WB_HEIGHT;
    const octx = out.getContext("2d"); octx.drawImage(els.wbBgCanvas, 0, 0); octx.drawImage(els.wbDrawCanvas, 0, 0);
    const blob = await new Promise((res) => out.toBlob(res, "image/png"));
    if (blob && navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      showToast("📋 Pizarra copiada al portapapeles");
    } else {
      showToast("Usa 💾 PNG si tu navegador bloquea copiar imágenes al portapapeles", true);
    }
  } catch (err) { showToast("No se pudo copiar la pizarra: " + (err?.message || err), true); }
});
document.getElementById("btnWbExportAll")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const pageImgs = [];
  const offBg = document.createElement("canvas"); offBg.width = WB_WIDTH; offBg.height = WB_HEIGHT;
  const bCtx = offBg.getContext("2d"); bCtx.fillStyle = wbBgMode === "dark" ? "#0f172a" : "#f8fafc"; bCtx.fillRect(0, 0, WB_WIDTH, WB_HEIGHT);
  const off = document.createElement("canvas"); off.width = WB_WIDTH; off.height = WB_HEIGHT;
  const octx = off.getContext("2d");
  for (let p = 0; p < wbPageCount; p++) {
    const ops = wbPagesOps[p] || [];
    if (ops.length === 0 && wbPageCount > 1 && p !== wbPageIdx) continue;
    octx.setTransform(1, 0, 0, 1, 0, 0); octx.drawImage(offBg, 0, 0);
    for (const op of ops) drawWhiteboardOpOnCtx(octx, op);
    pageImgs.push({ num: p + 1, src: off.toDataURL("image/png") });
  }
  const htmlDoc = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Pizarra Izeri (${pageImgs.length} páginas)</title><style>@page{size:landscape;margin:8mm;}body{margin:0;font-family:system-ui,sans-serif;background:#fff;color:#0f172a;}.pg{page-break-after:always;text-align:center;margin-bottom:10px;}.pg:last-child{page-break-after:auto;}img{max-width:100%;height:auto;border:1px solid #cbd5e1;border-radius:6px;}h3{margin:4px 0 6px;font-size:12px;color:#475569;}</style></head><body>${pageImgs.map((pg) => `<div class="pg"><h3>Izeri · Pizarra página ${pg.num}</h3><img src="${pg.src}"/></div>`).join("")}</body></html>`;
  const frame = document.createElement("iframe"); frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  frame.onload = () => {
    try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch (_) { }
    setTimeout(() => frame.remove(), 4000);
  };
  frame.srcdoc = htmlDoc;
  showToast(`📑 Preparando PDF con ${pageImgs.length} página(s)...`);
});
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
  if (els.cfgCaptionEngine) els.cfgCaptionEngine.value = appSettings.captionEngine || "auto";
  if (els.cfgCaptionSttUrl) els.cfgCaptionSttUrl.value = appSettings.captionSttUrl || "";
  if (els.cfgCaptionSttModel) els.cfgCaptionSttModel.value = appSettings.captionSttModel || "";
  if (els.cfgCaptionSttKey) els.cfgCaptionSttKey.value = appSettings.captionSttKey || "";
  captionsController?.syncCaptionSttSettingsUI();
  if (els.cfgQualitySelect) els.cfgQualitySelect.value = appSettings.videoQualityMode || "auto";
  if (els.cfgJoinMicAuto) els.cfgJoinMicAuto.checked = Boolean(appSettings.joinMicAuto);
  if (els.cfgJoinCamAuto) els.cfgJoinCamAuto.checked = Boolean(appSettings.joinCamAuto);
  if (els.cfgRecQuality) els.cfgRecQuality.value = appSettings.recQuality || "720p";
  if (els.cfgRecWatermark) els.cfgRecWatermark.checked = Boolean(appSettings.recIncludeWatermark);
  if (els.cfgRecCursors) els.cfgRecCursors.checked = appSettings.recIncludeCursors !== false;
  if (els.cfgNotifyToasts) els.cfgNotifyToasts.checked = appSettings.notifyToasts !== false;
  if (els.cfgNotifySound) els.cfgNotifySound.checked = Boolean(appSettings.notifySound);
  if (els.cfgReactionSounds) els.cfgReactionSounds.checked = appSettings.reactionSounds !== false;
  if (els.cfgDoorSounds) els.cfgDoorSounds.checked = appSettings.doorSounds !== false;
  if (els.cfgCountdownWarn) els.cfgCountdownWarn.checked = appSettings.countdownWarn !== false;
  if (els.cfgFollowPresenter) els.cfgFollowPresenter.checked = Boolean(appSettings.followPresenter);
  document.getElementById("btnWbFollow")?.classList.toggle("active", Boolean(appSettings.followPresenter));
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
    evaluateGuestVideoQuality(true);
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
function updateGuestLocalAvatar(nextVal) {
  myAvatarValue = sanitizeAvatarValue(nextVal);
  localStorage.setItem("pydoit_guest_avatar", myAvatarValue);
  refreshAllAvatarsUI();
  if (controlDC && controlDC.readyState === "open") {
    sendControl({ type: "avatar-sync", from: selfId, name: guestNameValue, avatar: myAvatarValue });
  }
}
(() => {
  const presetsBox = document.getElementById("cfgAvatarPresets");
  if (presetsBox && !presetsBox.children.length) {
    for (const p of AVATAR_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "avatar-preset-btn";
      btn.dataset.avatarPreset = p.id;
      btn.style.background = p.bg;
      btn.textContent = p.emoji;
      btn.title = `Avatar ${p.id}`;
      btn.onclick = () => updateGuestLocalAvatar(`preset:${p.id}`);
      presetsBox.appendChild(btn);
    }
  }
  const fileIn = document.getElementById("cfgAvatarFile");
  document.getElementById("btnUploadAvatar")?.addEventListener("click", () => fileIn?.click());
  fileIn?.addEventListener("change", async () => {
    const f = fileIn.files?.[0];
    fileIn.value = "";
    if (!f) return;
    try {
      const dataUrl = await compressAvatarFile(f);
      if (!dataUrl) { showToast("No se pudo procesar la imagen seleccionada", true); return; }
      updateGuestLocalAvatar(dataUrl);
      showToast("📷 Imagen de perfil actualizada", true);
    } catch (_) { showToast("Error cargando imagen de perfil", true); }
  });
  document.getElementById("btnClearAvatar")?.addEventListener("click", () => {
    updateGuestLocalAvatar("");
    showToast("Imagen de perfil quitada", true);
  });
  document.getElementById("btnGuestAvatarPick")?.addEventListener("click", () => {
    document.querySelector('.settings-tab[data-settings-tab="devices"]')?.click();
    els.btnSettings?.click();
  });
  refreshAllAvatarsUI();
})();
if (els.btnSettings && els.settingsModal) {
  els.btnSettings.onclick = () => { syncSettingsModalInputs(); populateMediaDevices(); refreshAllAvatarsUI(); els.settingsModal.classList.remove("hidden"); };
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
  [els.cfgDoorSounds, "doorSounds"], [els.cfgCountdownWarn, "countdownWarn"], [els.cfgFollowPresenter, "followPresenter"],
  [els.cfgLocalPreviewCompact, "localPreviewCompact"], [els.cfgEnableShortcuts, "enableShortcuts"],
  [els.cfgPushToTalk, "pushToTalk"],
].forEach(([el, k]) => { if (el) el.onchange = () => { appSettings[k] = el.checked; saveAppSettings(); }; });
if (els.cfgQualitySelect) {
  els.cfgQualitySelect.onchange = () => {
    appSettings.videoQualityMode = els.cfgQualitySelect.value || "auto";
    saveAppSettings();
    evaluateGuestVideoQuality(true);
  };
}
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
      if (typeof canGuestUnmuteMic === "function" && !canGuestUnmuteMic()) {
        showToast("✋ 'Dar la palabra' está activo: levanta la mano y espera permiso para hablar", true);
        return;
      }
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
  else if (k === "c") {
    e.preventDefault();
    if (!rightCollabCollapsed && rightCollabTab === "chat") {
      rightCollabTab = null;
    } else {
      rightCollabCollapsed = false;
      localStorage.setItem("izeri_right_collab_collapsed", "0");
      rightCollabTab = "chat";
    }
    syncRightCollabUI();
  }
  else if (k === "f" && !isGuest) { e.preventDefault(); if (typeof toggleGuestFocusMode === "function") toggleGuestFocusMode(); }
  else if (k === "escape" && els.settingsModal && !els.settingsModal.classList.contains("hidden")) closeSettingsModal();
});
document.addEventListener("keyup", (e) => {
  if (e.code === "Space") releaseGuestPushToTalk();
});
window.addEventListener("blur", releaseGuestPushToTalk);

if (els.btnPiP) {
  els.btnPiP.onclick = () => {
    if (spotlightPeerId && spotlightPeerId.endsWith("-screen")) {
      const ownerId = spotlightPeerId.slice(0, -"-screen".length);
      const spotScr = ownerId === selfId ? els.localScreenVideo : remoteScreens.get(ownerId)?.video;
      if (spotScr && spotScr.srcObject) { toggleVideoPiP(spotScr); return; }
    }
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
  if ("contentHint" in rawCamTrack) rawCamTrack.contentHint = "motion";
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
    let maxLuma = 0;
    for (let i = 0; i < SW * SH; i++) {
      const p4 = i * 4;
      const luma = (pixels[p4] + pixels[p4 + 1] + pixels[p4 + 2]) / 3;
      if (luma > maxLuma) maxLuma = luma;
    }
    const frameDark = maxLuma < 20;
    for (let i = 0; i < SW * SH; i++) {
      let target = 0;
      if (!frameDark) {
        const p4 = i * 4, r = pixels[p4], g = pixels[p4 + 1], b = pixels[p4 + 2];
        let minDist = 999;
        for (let s = 0; s < bgSamples.length; s++) {
          const ref = bgSamples[s];
          const dist = Math.abs(r - ref[0]) + Math.abs(g - ref[1]) + Math.abs(b - ref[2]);
          if (dist < minDist) minDist = dist;
        }
        const colorFg = Math.max(0, Math.min(1, (minDist - 26) / 62));
        const prior = portraitPrior[i];
        const weighted = colorFg * (0.65 + 0.55 * prior);
        target = Math.max(0, Math.min(1, (weighted - 0.16) / 0.52));
      }
      emaMask[i] = emaPrimed ? emaMask[i] * 0.55 + target * 0.45 : target;
      const p4 = i * 4;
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
  if (!cm?.emoji || focusModeEnabled) return;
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
  const count = guestPolls.size;
  const badge = document.getElementById("pollsCountBadge");
  if (badge) {
    badge.style.display = count > 0 ? "inline-flex" : "none";
    badge.textContent = String(count);
  }
  document.getElementById("pollsEmptyHint")?.classList.toggle("hidden", count > 0);
  if (els.btnCreatePoll) {
    const isGuestMode = guestAuthMode === "guest";
    els.btnCreatePoll.style.display = (isGuestMode && count === 0) ? "none" : "";
  }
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
if (els.btnCreatePoll) {
  els.btnCreatePoll.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const isGuestMode = guestAuthMode === "guest";
    const hasPolls = guestPolls.size > 0;
    if (isGuestMode && !hasPolls) return;
    rightCollabCollapsed = false;
    localStorage.setItem("izeri_right_collab_collapsed", "0");
    rightCollabTab = rightCollabTab === "polls" ? null : "polls";
    syncRightCollabUI();
    if (rightCollabTab === "polls" && !isGuestMode) {
      const det = document.getElementById("pollEditorDetails");
      if (det && !hasPolls) det.open = true;
      if (!els.pollOptionsList?.children.length) resetGuestPollComposer();
      if (det?.open) els.pollQuestionIn?.focus();
    }
  };
}
if (els.btnCancelPoll) {
  els.btnCancelPoll.onclick = () => {
    resetGuestPollComposer();
    const det = document.getElementById("pollEditorDetails");
    if (guestPolls.size > 0) {
      if (det) det.open = false;
    } else if (rightCollabTab === "polls") {
      rightCollabTab = null;
      syncRightCollabUI();
    }
  };
}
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
    resetGuestPollComposer();
    const det = document.getElementById("pollEditorDetails");
    if (det) det.open = false;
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
    if (!tr.isSelf && (rightCollabCollapsed || rightCollabTab !== "chat")) {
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
  const st = captionsController ? captionsController.getBarState() : { enabled: false, directStt: false, lang: appSettings.captionLang || "es-MX", errorText: "", interimText: "", interimAuthor: "", unsupportedPeers: "" };
  if (!st.enabled && recent.length === 0 && !st.interimText) {
    els.captionBar.style.display = "none"; wrap.innerHTML = ""; return;
  }
  els.captionBar.style.display = "flex"; wrap.innerHTML = "";
  if (recent.length === 0 && !st.interimText) {
    const statusLine = document.createElement("div");
    statusLine.className = "caption-status-hint" + (st.errorText ? " is-error" : "");
    if (st.errorText) {
      statusLine.textContent = `⚠️ ${st.errorText}`;
    } else if (st.directStt) {
      statusLine.textContent = `🎙️ Whisper STT escuchando audio directo por participante (${appSettings.captionLang || "es-MX"})…`;
    } else {
      statusLine.textContent = `💬 Subtítulos escuchando (${st.lang})${st.unsupportedPeers ? ` · Sin soporte WebSpeech en: ${st.unsupportedPeers}` : ""}…`;
    }
    wrap.appendChild(statusLine);
  } else {
    for (const c of recent) {
      const line = document.createElement("div"), author = document.createElement("span");
      author.className = "caption-line-author"; author.textContent = `${c.name}:`;
      line.append(author, document.createTextNode(c.text)); wrap.appendChild(line);
    }
    if (st.interimText) {
      const line = document.createElement("div"); line.className = "caption-line interim";
      const author = document.createElement("span"); author.className = "caption-line-author"; author.textContent = `${st.interimAuthor || guestNameValue}:`;
      line.append(author, document.createTextNode(st.interimText)); wrap.appendChild(line);
    }
  }
  renderTranscriptPanel();
}
setInterval(() => { if (els.captionBar && els.captionBar.style.display !== "none") renderCaptionBar(); }, 1500);

captionsController = typeof window.createIzeriCaptions === "function"
  ? window.createIzeriCaptions({
      proxyUrl: "",
      getSettings: () => appSettings,
      selfId: () => selfId,
      selfName: () => guestNameValue,
      getPeerName: (id) => getRemoteDisplayName(id),
      hasOtherPeers: () => peerNames.size > 0,
      getLocalStream: () => localStream,
      getRemoteAudioEntries: () => Array.from(remoteCards.entries()).map(([id, entry]) => ({ id, name: getRemoteDisplayName(id), audioStream: entry.audioStream })),
      canModerate: () => canGuestModerate(),
      sendCaption: (speakerId, speakerName, text, ts) => {
        captionsController.handleIncomingCaption({ from: speakerId, name: speakerName, text, ts });
        sendControl({ type: "caption", from: speakerId, name: speakerName, text, ts });
      },
      sendCaptionSync: (enabled) => {
        sendControl({ type: "caption-sync", from: selfId, name: guestNameValue, enabled });
      },
      sendCaptionStatus: (status) => {
        if (controlDC && controlDC.readyState === "open") {
          try { sendControl({ type: "caption-status", from: selfId, name: guestNameValue, text: status }); } catch (_) { }
        }
      },
      pushLogAndMinute: (name, text, ts) => {
        liveCaptionsLog.push({ name, text, ts });
        if (liveCaptionsLog.length > 40) liveCaptionsLog.shift();
        recordMeetingMinute(ts, "caption", name, text);
      },
      onRender: renderCaptionBar,
      onToggleUI: (active) => {
        els.btnCaptions?.classList.toggle("is-sharing", active);
        if (els.btnCaptionsLabel) els.btnCaptionsLabel.textContent = active ? "Subtítulos ON" : "Subtítulos";
      },
      showToast: (msg, isErr) => showToast(msg, !!isErr),
    })
  : null;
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
if (els.btnCaptions) els.btnCaptions.onclick = () => { if (guestAuthMode === "guest") return; if (captionsController?.isEnabled()) captionsController.stopLiveCaptions(); else captionsController?.startLiveCaptions(); };
if (captionsController && typeof window.bindIzeriCaptionSettings === "function") {
  window.bindIzeriCaptionSettings(els, () => appSettings, saveAppSettings, captionsController);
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
    const hasLegacyNotes = latestSharedNotesText.trim().length > 0;
    if (latestSharedNotesList.length > 0 || hasLegacyNotes) {
      lines.push(`## Notas compartidas`, ``);
      for (const n of latestSharedNotesList) {
        const who = n.by || "Moderador";
        const t = n.ts ? ` (${new Date(n.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : "";
        lines.push(`- **${who}${t}:** ${n.text}`);
      }
      if (hasLegacyNotes) lines.push(``, latestSharedNotesText.trim());
      lines.push(``);
    }
    if (guestAgendaItems.length > 0) {
      lines.push(`## Agenda`);
      for (const a of guestAgendaItems) {
        const mark = a.status === "done" ? "✅" : (a.status === "active" ? "▶" : "⏳");
        const mins = a.minutes > 0 ? ` (${a.minutes} min)` : "";
        const spk = a.speaker ? ` — _Expositor:_ ${a.speaker}` : "";
        lines.push(`- ${mark} ${a.title}${mins}${spk}`);
      }
      lines.push(``);
    }
    if (guestActionItems.length > 0) {
      lines.push(`## Acuerdos y tareas`);
      for (const it of guestActionItems) {
        const who = it.assignee ? ` — _Responsable:_ ${it.assignee}` : "";
        const dates = (it.startDate || it.endDate)
          ? ` — _Fechas:_ ${it.startDate || "..."} → ${it.endDate || "..."}`
          : "";
        lines.push(`- [${it.done ? "x" : " "}] ${it.text}${who}${dates}`);
      }
      lines.push(``);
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
  for (const el of [
    els.meetingTimerBadge,
    els.connBadge,
    els.roomBadge,
    document.getElementById("participantsBadge"),
    document.getElementById("btnOpenJoin"),
  ]) {
    if (el) el.style.display = hideTopBar ? "none" : "";
  }
  if (hideTopBar && els.recBadge) els.recBadge.style.display = "none";

  // Controles de llamada: invitado no abre pizarra, procesos BPMN, graba, subtítulos ni enfoque.
  if (els.btnWhiteboard) els.btnWhiteboard.style.display = isGuestMode ? "none" : "";
  const bpmnBtn = document.getElementById("btnOpenBpmn");
  if (bpmnBtn) bpmnBtn.style.display = isGuestMode ? "none" : "";
  if (els.btnRecord) els.btnRecord.style.display = isGuestMode ? "none" : "";
  if (els.btnCaptions) els.btnCaptions.style.display = isGuestMode ? "none" : "";
  const focusBtn = document.getElementById("btnFocusMode");
  if (focusBtn) focusBtn.style.display = isGuestMode ? "none" : "";
  if (isGuestMode && focusModeEnabled && typeof toggleGuestFocusMode === "function") toggleGuestFocusMode(false);
  if (isGuestMode && els.btnRecordPause) els.btnRecordPause.style.display = "none";

  // Controles de reunión: ocultar pestaña Reunión (Encuesta, Acta y Asistencia) al invitado.
  if (typeof syncGuestDockControlsTabUI === "function") syncGuestDockControlsTabUI(canGuestModerate(), !isGuestMode);
  if (els.btnCreatePoll) els.btnCreatePoll.style.display = (isGuestMode && guestPolls.size === 0) ? "none" : "";
  if (els.btnExportMinutes) els.btnExportMinutes.style.display = isGuestMode ? "none" : "";
  if (els.btnExportAttendance) els.btnExportAttendance.style.display = isGuestMode ? "none" : "";
  document.getElementById("pollEditorDetails")?.classList.toggle("hidden", isGuestMode);
  if (isGuestMode && guestPolls.size === 0 && rightCollabTab === "polls") {
    rightCollabTab = null;
    syncRightCollabUI();
  }
  if (typeof renderTranscriptPanel === "function") renderTranscriptPanel();
  if (typeof syncGuestParticipantsUI === "function") syncGuestParticipantsUI();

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
    if (captionsController?.isEnabled()) {
      captionsController.stopLiveCaptions();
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
  const localScreenSpotKey = `${selfId}-screen`;
  const isLocalScreenSpot = spotlightPeerId === localScreenSpotKey;
  if (els.localScreenCard) els.localScreenCard.classList.toggle("is-global-spotlight", isLocalScreenSpot);
  for (const btn of [els.btnLocalScreenSpotlight, els.btnLocalScreenSpotlightCompact]) {
    if (!btn) continue;
    btn.style.display = canMod ? "inline-flex" : "none";
    btn.classList.toggle("is-active", isLocalScreenSpot);
    btn.textContent = isLocalScreenSpot ? "⭐ Destacada" : "⭐ Destacar";
  }
  for (const [ownerId, entry] of remoteScreens.entries()) {
    const scrSpot = spotlightPeerId === `${ownerId}-screen`;
    entry.card?.classList.toggle("is-global-spotlight", scrSpot);
    if (entry.btnSpot) {
      entry.btnSpot.style.display = canMod ? "inline-flex" : "none";
      entry.btnSpot.classList.toggle("is-active", scrSpot);
      entry.btnSpot.textContent = scrSpot ? "⭐ Destacada" : "⭐ Destacar";
    }
  }
  const isWbSpot = spotlightPeerId === "whiteboard";
  if (els.whiteboardCard) els.whiteboardCard.classList.toggle("is-global-spotlight", isWbSpot);
  if (els.btnWbSpotlight) {
    els.btnWbSpotlight.style.display = canMod ? "inline-flex" : "none";
    els.btnWbSpotlight.classList.toggle("is-active", isWbSpot);
    els.btnWbSpotlight.textContent = isWbSpot ? "⭐ Destacada" : "⭐ Destacar";
  }
  const bpmnCardElSpot = document.getElementById("bpmnCard");
  const isBpmnSpot = spotlightPeerId === "bpmn";
  if (bpmnCardElSpot) bpmnCardElSpot.classList.toggle("is-global-spotlight", isBpmnSpot);
  if (els.btnBpmnSpotlight) {
    els.btnBpmnSpotlight.style.display = canMod ? "inline-flex" : "none";
    els.btnBpmnSpotlight.classList.toggle("is-active", isBpmnSpot);
    els.btnBpmnSpotlight.textContent = isBpmnSpot ? "⭐ Destacada" : "⭐ Destacar";
  }
  if (window._lastGuestSpotId !== spotlightPeerId) {
    window._lastGuestSpotId = spotlightPeerId;
    if (spotlightPeerId) pinnedCardEl = null;
  }

  if (els.spotlightBanner && els.spotlightBannerText) {
    if (spotlightPeerId) {
      let targetDesc = "";
      if (spotlightPeerId === "whiteboard") {
        targetDesc = "La pizarra está destacada para toda la sala";
      } else if (spotlightPeerId === "bpmn") {
        targetDesc = "El diagrama de procesos (BPMN) está destacado para toda la sala";
      } else if (spotlightPeerId.endsWith("-screen")) {
        const ownerId = spotlightPeerId.slice(0, -"-screen".length);
        targetDesc = ownerId === selfId
          ? "Tu pantalla compartida está destacada para toda la sala"
          : `La pantalla de ${getRemoteDisplayName(ownerId)} está destacada para toda la sala`;
      } else {
        const tName = spotlightPeerId === selfId ? `${guestNameValue} (Tú)` : getRemoteDisplayName(spotlightPeerId);
        targetDesc = `${tName} está destacado para toda la sala`;
      }
      const by = spotlightByName ? ` (por ${spotlightByName})` : "";
      els.spotlightBannerText.textContent = `⭐ ${targetDesc}${by}`;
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
  } else if (cm.modAction === "controlled-mic") {
    guestControlledMic = Boolean(cm.enabled);
    if (!guestControlledMic) guestAllowedSpeakers.clear();
    if (typeof enforceGuestControlledMicLocal === "function") enforceGuestControlledMicLocal();
    syncGuestModerationUI();
    syncRaisedHandsUI();
    showToast(guestControlledMic
      ? `🎤 ${actor} activó "Dar la palabra": levanta la mano para pedir micrófono`
      : `🎤 ${actor} desactivó "Dar la palabra": micrófono libre`, true);
  } else if (cm.modAction === "allow-speak" && cm.targetId) {
    guestAllowedSpeakers.add(cm.targetId);
    syncRaisedHandsUI();
    if (cm.targetId === selfId) showToast(`🎤 ${actor} te dio la palabra: ya puedes activar tu micrófono`, true);
  } else if (cm.modAction === "revoke-speak" && cm.targetId) {
    guestAllowedSpeakers.delete(cm.targetId);
    if (cm.targetId === selfId) {
      if (typeof enforceGuestControlledMicLocal === "function") enforceGuestControlledMicLocal(true);
      showToast(`🔇 ${actor} cerró tu turno de palabra`, true);
    }
    syncRaisedHandsUI();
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
const toggleGuestLocalScreenSpotlight = (e) => {
  e.stopPropagation();
  const spotKey = `${selfId}-screen`;
  const next = spotlightPeerId === spotKey ? "" : spotKey;
  spotlightPeerId = next; spotlightByName = next ? guestNameValue : "";
  syncGuestModerationUI();
  refreshStageLayout();
  sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: next, modAction: "spotlight" });
};
if (els.btnLocalScreenSpotlight) els.btnLocalScreenSpotlight.onclick = toggleGuestLocalScreenSpotlight;
if (els.btnLocalScreenSpotlightCompact) els.btnLocalScreenSpotlightCompact.onclick = toggleGuestLocalScreenSpotlight;
const toggleGuestToolSpotlight = (key) => (e) => {
  e.stopPropagation();
  const next = spotlightPeerId === key ? "" : key;
  spotlightPeerId = next; spotlightByName = next ? guestNameValue : "";
  if (next) pinnedCardEl = null;
  syncGuestModerationUI();
  refreshStageLayout();
  sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: next, modAction: "spotlight" });
};
if (els.btnWbSpotlight) els.btnWbSpotlight.onclick = toggleGuestToolSpotlight("whiteboard");
if (els.btnBpmnSpotlight) els.btnBpmnSpotlight.onclick = toggleGuestToolSpotlight("bpmn");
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
document.querySelector("#docsGuestSidebar .tab-btn")?.addEventListener("click", () => {
  if (docsMainContainer?.classList.contains("sidebar-collapsed")) setDocsSidebarCollapsed(false);
});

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
    if (myAvatarValue) {
      sendControl({ type: "avatar-sync", from: selfId, name: guestNameValue, avatar: myAvatarValue });
    }
    const camEnabledNow = Boolean(localStream && localStream.getVideoTracks()[0]?.enabled);
    lastSentGuestCamEnabled = camEnabledNow;
    sendControl({ type: "cam-state", from: selfId, enabled: camEnabledNow });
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

function getGuestTimerState() {
  if (guestCountdownEndsAtMs > 0) return guestCountdownEndsAtMs <= Date.now() ? "finished" : "running";
  if (guestCountdownPausedSec > 0) return "paused";
  return "idle";
}

function updateGuestAgendaTimerBadge(mode, text) {
  const badge = document.getElementById("agendaTimerBadge");
  if (!badge) return;
  badge.classList.remove("is-paused", "is-finished", "hidden");
  if (mode === "idle") {
    badge.classList.add("hidden");
    badge.textContent = "";
    return;
  }
  if (mode === "paused") badge.classList.add("is-paused");
  if (mode === "finished") badge.classList.add("is-finished");
  badge.textContent = text;
}

function renderGuestCountdownTicker() {
  if (!els.countdownBanner || !els.countdownBannerText) return;
  const canMod = canGuestModerate();
  const hasActiveAgenda = Array.isArray(guestAgendaItems) && guestAgendaItems.some((a) => a.status === "active");
  if ((!guestCountdownEndsAtMs || guestCountdownEndsAtMs <= 0) && (!guestCountdownPausedSec || guestCountdownPausedSec <= 0)) {
    updateGuestAgendaTimerBadge("idle", "");
    els.countdownBanner.classList.add("hidden");
    return;
  }
  const by = guestCountdownBy ? ` · por ${guestCountdownBy}` : "";
  if (guestCountdownEndsAtMs <= 0 && guestCountdownPausedSec > 0) {
    const pausedClock = formatElapsedClock(guestCountdownPausedSec);
    updateGuestAgendaTimerBadge("paused", `⏸️ ${pausedClock}`);
    if (hasActiveAgenda) {
      els.countdownBanner.classList.add("hidden");
      return;
    }
    els.countdownBannerText.textContent = `⏸️ Pausado: ${pausedClock}${by}`;
    els.countdownBanner.classList.remove("hidden");
    if (els.btnPauseCountdown) {
      els.btnPauseCountdown.textContent = "▶ Reanudar";
      els.btnPauseCountdown.style.display = canMod ? "inline-flex" : "none";
    }
    if (els.btnStopCountdown) {
      els.btnStopCountdown.style.display = canMod ? "inline-flex" : "none";
    }
    return;
  }
  const remSec = Math.max(0, Math.ceil((guestCountdownEndsAtMs - Date.now()) / 1000));
  if (remSec <= 0) {
    updateGuestAgendaTimerBadge("finished", "⏰ 00:00 ¡Tiempo cumplido!");
    if (!guestCountdownNotified) {
      guestCountdownNotified = true;
      playCountdownBell();
      showToast("🔔 ¡Tiempo cumplido! El cronómetro llegó a 00:00", true);
      if (hasActiveAgenda && typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
    }
    if (hasActiveAgenda) {
      els.countdownBanner.classList.add("hidden");
      return;
    }
    els.countdownBannerText.textContent = `⏰ ¡Tiempo cumplido! (00:00)${by}`;
    if (els.btnPauseCountdown) els.btnPauseCountdown.style.display = "none";
  } else {
    const remClock = formatElapsedClock(remSec);
    updateGuestAgendaTimerBadge("running", `⏳ ${remClock}`);
    if (remSec <= 30 && !guestCountdownWarned30s) {
      guestCountdownWarned30s = true;
      playCountdown30sWarn();
      showToast("⏳ Quedan 30 segundos en el cronómetro", true);
    }
    if (hasActiveAgenda) {
      els.countdownBanner.classList.add("hidden");
      return;
    }
    els.countdownBannerText.textContent = `⏳ ${remClock}${by}`;
    if (els.btnPauseCountdown) {
      els.btnPauseCountdown.textContent = "⏸️ Pausar";
      els.btnPauseCountdown.style.display = canMod ? "inline-flex" : "none";
    }
  }
  els.countdownBanner.classList.remove("hidden");
  if (els.btnStopCountdown) {
    els.btnStopCountdown.style.display = canMod ? "inline-flex" : "none";
  }
}
setInterval(renderGuestCountdownTicker, 500);

function syncGuestDockControlsTabUI(canMod) {
  const show = Boolean(canMod);
  els.modQuickBar?.classList.toggle("hidden", !show);
  document.getElementById("rightCountdownBox")?.classList.toggle("hidden", !show);
  document.getElementById("btnRightCountdownTrigger")?.classList.toggle("hidden", !show);
  if (!show) closeRightCountdownPopover();
}

function syncGuestModQuickControls() {
  const canMod = canGuestModerate();
  syncGuestDockControlsTabUI(canMod);
  const btnCtrlMic = document.getElementById("btnControlledMic");
  if (btnCtrlMic) {
    const lbl = document.getElementById("btnControlledMicLabel");
    if (lbl) lbl.textContent = guestControlledMic ? "Dar palabra: ON" : "Dar palabra: OFF";
    btnCtrlMic.classList.toggle("is-active", guestControlledMic);
  }
  for (const id of ["btnStartPulse", "btnStartRoulette", "btnOpenBreakouts"]) {
    const el = document.getElementById(id);
    if (el) el.style.display = canMod ? "" : "none";
  }
  if (typeof syncSharedNotesUI === "function") syncSharedNotesUI(latestSharedNotesList, latestSharedNotesText, "");
  if (typeof syncGuestPulseBannerUI === "function") syncGuestPulseBannerUI(guestPulseState);
  if (typeof syncGuestActionItemsUI === "function") syncGuestActionItemsUI(guestActionItems);
  if (typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
  if (typeof syncGuestRouletteBannerUI === "function") syncGuestRouletteBannerUI(guestRouletteState);
  if (typeof syncGuestBreakoutBannerUI === "function") syncGuestBreakoutBannerUI(guestBreakoutState);
  bpmnController?.syncPermissions?.();
  if (els.btnRoomLockToggle) {
    const lockIcon = document.getElementById("btnRoomLockIcon");
    const lockLabel = document.getElementById("btnRoomLockLabel");
    if (lockIcon) lockIcon.textContent = guestRoomLocked ? "🔐" : "🔓";
    if (lockLabel) lockLabel.textContent = guestRoomLocked ? "Candado: Bloqueada" : "Candado: Abierta";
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
function syncGuestRightCountdownMiniBadge() {
  const badge = document.getElementById("rightCountdownMiniBadge");
  if (!badge || !els.countdownMinutesInput) return;
  let mins = parseInt(els.countdownMinutesInput.value || "5", 10);
  if (!Number.isFinite(mins)) mins = 5;
  mins = Math.max(1, Math.min(999, mins));
  badge.textContent = `${mins}m`;
}
function closeRightCountdownPopover() {
  const box = document.getElementById("rightCountdownBox");
  const btn = document.getElementById("btnRightCountdownTrigger");
  if (box) {
    box.classList.remove("popover-open");
    box.style.left = "";
    box.style.top = "";
  }
  btn?.classList.remove("active");
}
function positionRightCountdownPopover() {
  const box = document.getElementById("rightCountdownBox");
  const btn = document.getElementById("btnRightCountdownTrigger");
  if (!box || !btn || !box.classList.contains("popover-open")) return;
  const rect = btn.getBoundingClientRect();
  const boxW = box.offsetWidth || 176;
  const boxH = box.offsetHeight || 126;
  const left = Math.max(8, Math.round(rect.left - boxW - 10));
  const top = Math.max(8, Math.min(window.innerHeight - boxH - 8, Math.round(rect.top + rect.height / 2 - boxH / 2)));
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
}
document.getElementById("btnRightCountdownTrigger")?.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  const box = document.getElementById("rightCountdownBox");
  const btn = document.getElementById("btnRightCountdownTrigger");
  if (!box || box.classList.contains("hidden")) return;
  const opening = !box.classList.contains("popover-open");
  box.classList.toggle("popover-open", opening);
  btn?.classList.toggle("active", opening);
  if (opening) {
    requestAnimationFrame(() => positionRightCountdownPopover());
  } else {
    closeRightCountdownPopover();
  }
});
document.addEventListener("click", (e) => {
  const box = document.getElementById("rightCountdownBox");
  if (!box || !box.classList.contains("popover-open")) return;
  if (box.contains(e.target) || e.target.closest("#btnRightCountdownTrigger")) return;
  closeRightCountdownPopover();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeRightCountdownPopover();
});
window.addEventListener("resize", positionRightCountdownPopover);
function stepGuestCountdownMinutes(delta) {
  if (!els.countdownMinutesInput) return;
  let mins = parseInt(els.countdownMinutesInput.value || "5", 10);
  if (!Number.isFinite(mins)) mins = 5;
  mins = Math.max(1, Math.min(999, mins + delta));
  els.countdownMinutesInput.value = String(mins);
  syncGuestRightCountdownMiniBadge();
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
    syncGuestRightCountdownMiniBadge();
    closeRightCountdownPopover();
    guestCountdownEndsAtMs = Date.now() + mins * 60 * 1000;
    guestCountdownPausedSec = 0;
    guestCountdownBy = guestNameValue;
    guestCountdownNotified = false;
    guestCountdownWarned30s = false;
    renderGuestCountdownTicker();
    if (typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
    sendControl({ type: "countdown", from: selfId, name: guestNameValue, modAction: "start", countdownEndsAt: guestCountdownEndsAtMs, durationSec: mins * 60 });
    showToast(`⏳ Cuenta regresiva iniciada (${mins} min)`, true);
  };
}
if (els.countdownMinutesInput) {
  els.countdownMinutesInput.addEventListener("input", syncGuestRightCountdownMiniBadge);
  els.countdownMinutesInput.addEventListener("change", syncGuestRightCountdownMiniBadge);
  els.countdownMinutesInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); els.btnStartCountdown?.click(); }
  });
}
syncGuestRightCountdownMiniBadge();
if (els.btnPauseCountdown) {
  els.btnPauseCountdown.onclick = () => {
    if (!canGuestModerate()) return;
    if (guestCountdownEndsAtMs > 0) {
      const remSec = Math.max(1, Math.ceil((guestCountdownEndsAtMs - Date.now()) / 1000));
      guestCountdownEndsAtMs = 0;
      guestCountdownPausedSec = remSec;
      guestCountdownBy = guestCountdownBy || guestNameValue;
      renderGuestCountdownTicker();
      if (typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
      sendControl({ type: "countdown", from: selfId, name: guestNameValue, modAction: "pause", durationSec: remSec });
    } else if (guestCountdownPausedSec > 0) {
      const remSec = guestCountdownPausedSec;
      guestCountdownEndsAtMs = Date.now() + remSec * 1000;
      guestCountdownPausedSec = 0;
      guestCountdownBy = guestNameValue;
      guestCountdownNotified = false;
      guestCountdownWarned30s = false;
      renderGuestCountdownTicker();
      if (typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
      sendControl({ type: "countdown", from: selfId, name: guestNameValue, modAction: "resume", countdownEndsAt: guestCountdownEndsAtMs, durationSec: remSec });
    }
  };
}
if (els.btnStopCountdown) {
  els.btnStopCountdown.onclick = () => {
    if (!canGuestModerate()) return;
    guestCountdownEndsAtMs = 0;
    guestCountdownPausedSec = 0;
    guestCountdownBy = "";
    renderGuestCountdownTicker();
    if (typeof syncGuestAgendaUI === "function") syncGuestAgendaUI(guestAgendaItems);
    sendControl({ type: "countdown", from: selfId, name: guestNameValue, modAction: "stop", countdownEndsAt: 0 });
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
  navigator.serviceWorker.register("./sw.js").then((reg) => { try { reg.update(); } catch (_) { } }).catch(() => { });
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

// --- UX Streamlining: Participants Modal, Quick Device Pickers & Chat Menus (Web Portal) ---
function syncGuestDockMoreDot() {
  const dot = document.getElementById("dockMoreDot");
  if (!dot) return;
  const focusOn = typeof focusModeEnabled !== "undefined" && !!focusModeEnabled;
  const pipOn = Boolean(document.pictureInPictureElement);
  dot.classList.toggle("hidden", !(focusOn || pipOn));
}

function renderGuestParticipantsModal(force = false) {
  const list = document.getElementById("participantsModalList");
  if (!list) return;
  const rows = [];
  const aTrack = localStream ? localStream.getAudioTracks()[0] : null;
  const vTrack = localStream ? localStream.getVideoTracks()[0] : null;
  const selfLabel = guestNameValue || "Invitado";
  rows.push({
    peerId: selfId,
    name: `${selfLabel} (Tú)`,
    initials: initials(selfLabel),
    avatar: myAvatarValue,
    role: guestAuthMode === "guest" ? "Invitado" : (selfId === hostPeerId ? "HOST" : (guestModerators.has(selfId) ? "MOD" : "Participante")),
    roleClass: guestAuthMode === "guest" ? "guest" : (selfId === hostPeerId ? "host" : ""),
    hand: localHandRaised,
    micText: aTrack && aTrack.enabled ? "🎙️" : "🔇",
    camText: vTrack && vTrack.enabled ? "📷" : "",
  });
  for (const [id, name] of peerNames.entries()) {
    if (!id || id === selfId) continue;
    const isH = id === hostPeerId;
    const isM = !isH && guestModerators.has(id);
    rows.push({
      peerId: id,
      name: name || `Participante ${id.slice(0, 6)}`,
      initials: initials(name || id),
      avatar: getPeerAvatar(id),
      role: isH ? "HOST" : (isM ? "MOD" : "Participante"),
      roleClass: isH ? "host" : "",
      hand: raisedHandPeers.has(id),
      canGrantSpeak: canGuestModerate() && guestControlledMic && !isH && !isM,
      allowedSpeak: guestAllowedSpeakers.has(id),
      micText: "",
      camText: "",
    });
  }
  const key = JSON.stringify(rows);
  if (!force && list.dataset.renderKey === key) return;
  list.dataset.renderKey = key;
  list.innerHTML = "";
  for (const r of rows) {
    const row = document.createElement("div");
    row.className = "participant-row";
    const info = document.createElement("div");
    info.className = "participant-info";
    const av = document.createElement("span");
    av.className = "participant-avatar";
    applyAvatarToEl(av, r.name, r.avatar);
    const nm = document.createElement("span");
    nm.className = "participant-name";
    nm.textContent = r.name;
    info.append(av, nm);
    const badges = document.createElement("div");
    badges.className = "participant-badges";
    if (r.canGrantSpeak && r.peerId) {
      const sp = document.createElement("button");
      sp.type = "button";
      sp.className = "btn subtle-btn";
      sp.style.cssText = "padding:2px 7px;font-size:0.72rem;min-height:22px";
      sp.textContent = r.allowedSpeak ? "🔇 Quitar palabra" : "🎤 Dar palabra";
      sp.onclick = () => {
        const nextAction = r.allowedSpeak ? "revoke-speak" : "allow-speak";
        if (nextAction === "allow-speak") guestAllowedSpeakers.add(r.peerId);
        else guestAllowedSpeakers.delete(r.peerId);
        sendControl({ type: "moderate", from: selfId, name: guestNameValue, modAction: nextAction, targetId: r.peerId });
        renderGuestParticipantsModal();
        syncRaisedHandsUI();
      };
      badges.appendChild(sp);
    }
    if (r.hand) {
      const h = document.createElement("span");
      h.className = "tag";
      h.textContent = "✋";
      badges.appendChild(h);
    }
    if (r.micText) {
      const m = document.createElement("span");
      m.className = "tag";
      m.textContent = r.micText;
      badges.appendChild(m);
    }
    if (r.camText) {
      const c = document.createElement("span");
      c.className = "tag";
      c.textContent = r.camText;
      badges.appendChild(c);
    }
    const roleTag = document.createElement("span");
    roleTag.className = `tag ${r.roleClass}`.trim();
    roleTag.textContent = r.role;
    badges.appendChild(roleTag);
    row.append(info, badges);
    list.appendChild(row);
  }
}

function syncGuestParticipantsUI() {
  const count = 1 + Array.from(peerNames.keys()).filter((id) => id && id !== selfId).length;
  const countEl = document.getElementById("participantsCount");
  if (countEl) countEl.textContent = String(count);
  const modal = document.getElementById("participantsModal");
  if (modal && !modal.classList.contains("hidden")) renderGuestParticipantsModal();
}

(() => {
  const pBadge = document.getElementById("participantsBadge");
  const pModal = document.getElementById("participantsModal");
  const pClose = document.getElementById("btnCloseParticipantsModal");
  const closePModal = () => pModal?.classList.add("hidden");
  pBadge?.addEventListener("click", () => {
    renderGuestParticipantsModal(true);
    pModal?.classList.remove("hidden");
  });
  pClose?.addEventListener("click", closePModal);
  pModal?.addEventListener("click", (ev) => { if (ev.target === pModal) closePModal(); });

  const micQuickBtn = document.getElementById("btnMicQuick");
  const micMenu = document.getElementById("micQuickMenu");
  const camQuickBtn = document.getElementById("btnCamQuick");
  const camMenu = document.getElementById("camQuickMenu");
  const shareQuickBtn = document.getElementById("btnShareQuick");
  const shareMenu = document.getElementById("shareQuickMenu");
  const volumeToggleBtn = document.getElementById("btnVolumeToggle");
  const volumePop = document.getElementById("volumePopover");
  const dockMoreBtn = document.getElementById("btnDockMore");
  const dockMorePop = document.getElementById("dockMorePopover");
  const chatEmojiBtn = document.getElementById("btnChatEmoji");
  const chatEmojiPop = document.getElementById("chatEmojiPopover");

  const closeAllDockMenus = (exceptEl = null) => {
    [
      [micMenu, micQuickBtn],
      [camMenu, camQuickBtn],
      [shareMenu, shareQuickBtn],
      [volumePop, volumeToggleBtn],
      [dockMorePop, dockMoreBtn],
      [chatEmojiPop, chatEmojiBtn],
    ].forEach(([pop, btn]) => {
      if (pop && pop !== exceptEl) {
        pop.classList.add("hidden");
        btn?.setAttribute("aria-expanded", "false");
      }
    });
  };
  shareQuickBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = shareMenu?.classList.contains("hidden");
    closeAllDockMenus(opening ? shareMenu : null);
    if (shareMenu) {
      shareMenu.classList.toggle("hidden", !opening);
      shareQuickBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    }
  });
  function syncGuestShareModeMenuUI() {
    const mode = appSettings.screenShareMode === "motion" ? "motion" : "detail";
    shareMenu?.querySelectorAll("[data-share-mode]").forEach((btn) => {
      const active = btn.dataset.shareMode === mode;
      btn.classList.toggle("is-selected", active);
      const ck = btn.querySelector(".dock-share-check");
      if (ck) ck.textContent = active ? "✓" : "";
    });
  }
  shareMenu?.querySelectorAll("[data-share-mode]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      appSettings.screenShareMode = btn.dataset.shareMode === "motion" ? "motion" : "detail";
      saveAppSettings();
      syncGuestShareModeMenuUI();
      if (screenSender || screenStream) {
        const sTrack = screenStream?.getVideoTracks?.()[0] || null;
        applyGuestScreenShareQuality(screenSender, sTrack, guestCurrentQuality).catch(() => { });
      }
      showToast(appSettings.screenShareMode === "motion" ? "🎬 Pantalla optimizada para video fluido (30 fps)" : "📄 Pantalla optimizada para texto nítido (15 fps)", true);
      closeAllDockMenus();
    });
  });
  syncGuestShareModeMenuUI();
  volumeToggleBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = volumePop?.classList.contains("hidden");
    closeAllDockMenus(opening ? volumePop : null);
    if (volumePop) {
      volumePop.classList.toggle("hidden", !opening);
      volumeToggleBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    }
  });

  function addMenuHeading(menu, text) {
    const h = document.createElement("div");
    h.className = "dock-menu-title";
    h.textContent = text;
    menu.appendChild(h);
  }
  function addMenuButton(menu, label, selected, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "dock-menu-item" + (selected ? " is-selected" : "");
    const sp = document.createElement("span");
    sp.className = "dock-menu-item-label";
    sp.textContent = label;
    const ck = document.createElement("span");
    ck.textContent = selected ? "✓" : "";
    b.append(sp, ck);
    b.onclick = (e) => {
      e.stopPropagation();
      onClick();
      closeAllDockMenus();
    };
    menu.appendChild(b);
  }

  micQuickBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const opening = micMenu?.classList.contains("hidden");
    closeAllDockMenus(opening ? micMenu : null);
    if (!opening || !micMenu) return;
    micMenu.innerHTML = "";
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === "audioinput");
      const speakers = list.filter((d) => d.kind === "audiooutput");
      addMenuHeading(micMenu, "🎙️ Micrófono");
      addMenuButton(micMenu, "Predeterminado del sistema", !appSettings.micDeviceId, () => {
        appSettings.micDeviceId = "";
        saveAppSettings();
        if (els.cfgMicSelect) els.cfgMicSelect.value = "";
        switchLocalAudioDeviceIfLive();
      });
      mics.forEach((d, idx) => {
        addMenuButton(micMenu, d.label || `Micrófono ${idx + 1}`, appSettings.micDeviceId === d.deviceId, () => {
          appSettings.micDeviceId = d.deviceId;
          saveAppSettings();
          if (els.cfgMicSelect) els.cfgMicSelect.value = d.deviceId;
          switchLocalAudioDeviceIfLive();
        });
      });
      if (speakers.length > 0 && "setSinkId" in HTMLMediaElement.prototype) {
        const sep = document.createElement("div");
        sep.className = "dock-menu-sep";
        micMenu.appendChild(sep);
        addMenuHeading(micMenu, "🔊 Altavoces");
        addMenuButton(micMenu, "Predeterminado del sistema", !appSettings.speakerDeviceId, () => {
          appSettings.speakerDeviceId = "";
          saveAppSettings();
          if (els.cfgSpeakerSelect) els.cfgSpeakerSelect.value = "";
          applyVisualAndScreenSettings();
        });
        speakers.forEach((d, idx) => {
          addMenuButton(micMenu, d.label || `Salida ${idx + 1}`, appSettings.speakerDeviceId === d.deviceId, () => {
            appSettings.speakerDeviceId = d.deviceId;
            saveAppSettings();
            if (els.cfgSpeakerSelect) els.cfgSpeakerSelect.value = d.deviceId;
            applyVisualAndScreenSettings();
          });
        });
      }
    } catch (_) {
      addMenuHeading(micMenu, "No se pudieron listar dispositivos");
    }
    micMenu.classList.remove("hidden");
    micQuickBtn.setAttribute("aria-expanded", "true");
  });

  camQuickBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const opening = camMenu?.classList.contains("hidden");
    closeAllDockMenus(opening ? camMenu : null);
    if (!opening || !camMenu) return;
    camMenu.innerHTML = "";
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === "videoinput");
      addMenuHeading(camMenu, "📷 Cámara");
      addMenuButton(camMenu, "Predeterminada del sistema", !appSettings.camDeviceId, () => {
        appSettings.camDeviceId = "";
        saveAppSettings();
        if (els.cfgCamSelect) els.cfgCamSelect.value = "";
        switchLocalCameraDeviceIfLive();
      });
      cams.forEach((d, idx) => {
        addMenuButton(camMenu, d.label || `Cámara ${idx + 1}`, appSettings.camDeviceId === d.deviceId, () => {
          appSettings.camDeviceId = d.deviceId;
          saveAppSettings();
          if (els.cfgCamSelect) els.cfgCamSelect.value = d.deviceId;
          switchLocalCameraDeviceIfLive();
        });
      });
    } catch (_) { }
    const sep = document.createElement("div");
    sep.className = "dock-menu-sep";
    camMenu.appendChild(sep);
    addMenuHeading(camMenu, "🖼️ Fondo virtual rápido");
    const bgs = typeof BUILTIN_VIRTUAL_BGS !== "undefined"
      ? [...BUILTIN_VIRTUAL_BGS, ...(typeof loadCustomVirtualBgs === "function" ? loadCustomVirtualBgs() : [])].slice(0, 8)
      : [];
    for (const bg of bgs) {
      addMenuButton(camMenu, bg.label, (appSettings.camBgEffect || "none") === bg.id, () => {
        if (typeof selectVirtualBgOption === "function") selectVirtualBgOption(bg.id);
      });
    }
    camMenu.classList.remove("hidden");
    camQuickBtn.setAttribute("aria-expanded", "true");
  });

  dockMoreBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = dockMorePop?.classList.contains("hidden");
    closeAllDockMenus(opening ? dockMorePop : null);
    if (dockMorePop) {
      dockMorePop.classList.toggle("hidden", !opening);
      dockMoreBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    }
  });
  dockMorePop?.addEventListener("click", (e) => {
    if (e.target.closest("button")) {
      closeAllDockMenus();
      setTimeout(syncGuestDockMoreDot, 50);
    }
  });

  if (chatEmojiPop && els.chatInput) {
    const emojis = ["👍", "👏", "❤️", "😂", "🎉", "🙌", "🔥", "✅", "👀", "🤝", "🚀", "💯", "😮", "🙏", "🤔", "💡", "⭐", "😅"];
    for (const em of emojis) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chat-emoji-item";
      btn.textContent = em;
      btn.onclick = (e) => {
        e.stopPropagation();
        const inp = els.chatInput;
        const start = typeof inp.selectionStart === "number" ? inp.selectionStart : inp.value.length;
        const end = typeof inp.selectionEnd === "number" ? inp.selectionEnd : inp.value.length;
        inp.value = inp.value.slice(0, start) + em + inp.value.slice(end);
        inp.focus();
        try { inp.setSelectionRange(start + em.length, start + em.length); } catch (_) { }
        closeAllDockMenus();
      };
      chatEmojiPop.appendChild(btn);
    }
  }
  chatEmojiBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = chatEmojiPop?.classList.contains("hidden");
    closeAllDockMenus(opening ? chatEmojiPop : null);
    if (chatEmojiPop) {
      chatEmojiPop.classList.toggle("hidden", !opening);
      chatEmojiBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".dock-split, #dockMoreWrap, .chat-emoji-wrap, .volume-popover-wrap")) {
      closeAllDockMenus();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeAllDockMenus();
      closePModal();
    }
    if ((e.key === "Delete" || e.key === "Backspace") && els.whiteboardCard && els.whiteboardCard.style.display !== "none" && wbSelectedOpId) {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag !== "input" && tag !== "textarea" && tag !== "select") {
        e.preventDefault();
        deleteSelectedWbElement();
      }
    }
  });
  setInterval(syncGuestDockMoreDot, 900);
})();

// --- Sticky Swatches, Follow Presenter, Shared Notes & Quick Pulse (Web Portal) ---
function applyGuestSharedNoteMessage(cm) {
  const act = cm.modAction;
  if (act === "sync") {
    latestSharedNotesList = Array.isArray(cm.notes) ? [...cm.notes] : [];
  } else if (act === "add") {
    const clean = String(cm.text || "").trim().slice(0, 4000);
    if (!clean) return;
    latestSharedNotesList.push({
      id: cm.id || `note-${Date.now()}`,
      text: clean,
      by: cm.name || "Moderador",
      ts: Number(cm.ts || Date.now()),
    });
  } else if (act === "delete") {
    latestSharedNotesList = latestSharedNotesList.filter((n) => n.id !== cm.id);
  }
  syncSharedNotesUI(latestSharedNotesList, latestSharedNotesText, cm.name || "");
}

function formatGuestSharedNotesMarkdown(list, legacyText) {
  const out = [`# Notas de la reunión — Izeri`, ``];
  for (const n of (Array.isArray(list) ? list : [])) {
    const who = n.by || "Moderador";
    const t = n.ts ? ` (${new Date(n.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})` : "";
    out.push(`- **${who}${t}:** ${n.text}`);
  }
  if (String(legacyText || "").trim()) {
    if (out.length > 2) out.push(``);
    out.push(String(legacyText).trim());
  }
  out.push(``);
  return out.join("\n");
}

function syncSharedNotesUI(notesList, legacyText, by) {
  latestSharedNotesList = Array.isArray(notesList) ? notesList : [];
  latestSharedNotesText = String(legacyText || "");
  const composer = document.getElementById("sharedNotesComposer");
  const meta = document.getElementById("sharedNotesMeta");
  const dot = document.getElementById("notesModifiedDot");
  const listBox = document.getElementById("sharedNotesList");
  const canEditNotes = guestAuthMode !== "guest" && canGuestModerate();
  if (composer) composer.classList.toggle("hidden", !canEditNotes);
  if (meta) {
    meta.textContent = !canEditNotes
      ? `Solo lectura · ${latestSharedNotesList.length} nota${latestSharedNotesList.length === 1 ? "" : "s"} · Se incluyen en Acta (.md)`
      : `Notas colaborativas (${latestSharedNotesList.length}) · Se incluyen en Acta (.md)`;
  }
  const hasAny = latestSharedNotesList.length > 0 || Boolean(latestSharedNotesText.trim());
  if (dot) dot.classList.toggle("hidden", !hasAny);
  if (!listBox) return;
  const key = JSON.stringify({ list: latestSharedNotesList, legacy: latestSharedNotesText, by: by || "", canEditNotes });
  if (listBox.dataset.renderKey === key) return;
  listBox.dataset.renderKey = key;
  listBox.innerHTML = "";
  if (!hasAny) {
    listBox.innerHTML = `<div class="list-empty">Sin notas registradas todavía.</div>`;
    return;
  }
  for (const n of latestSharedNotesList) {
    const card = document.createElement("div");
    card.className = "shared-note-card";
    const body = document.createElement("div");
    body.className = "shared-note-body";
    body.textContent = n.text || "";
    const foot = document.createElement("div");
    foot.className = "shared-note-foot";
    const info = document.createElement("span");
    const t = n.ts ? ` · ${new Date(n.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
    info.textContent = `👤 ${n.by || "Moderador"}${t}`;
    foot.appendChild(info);
    if (canEditNotes && n.id) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn subtle-btn";
      del.style.cssText = "padding:1px 6px;font-size:0.72rem";
      del.textContent = "🗑️";
      del.title = "Eliminar nota";
      del.onclick = () => {
        const cm = { type: "shared-notes", from: selfId, name: guestNameValue, modAction: "delete", id: n.id };
        applyGuestSharedNoteMessage(cm);
        sendControl(cm);
      };
      foot.appendChild(del);
    }
    card.append(body, foot);
    listBox.appendChild(card);
  }
  if (latestSharedNotesText.trim()) {
    const card = document.createElement("div");
    card.className = "shared-note-card";
    const body = document.createElement("div");
    body.className = "shared-note-body";
    body.textContent = latestSharedNotesText;
    const foot = document.createElement("div");
    foot.className = "shared-note-foot";
    const info = document.createElement("span");
    info.textContent = `👤 ${by || "Moderador"}`;
    foot.appendChild(info);
    card.append(body, foot);
    listBox.appendChild(card);
  }
}

function syncGuestPulseBannerUI(pulse) {
  const banner = document.getElementById("pulseBanner");
  if (!banner) return;
  const canMod = canGuestModerate();
  const pulseKey = JSON.stringify({ pulse: pulse || null, selfId: selfId || "", canMod });
  if (banner.dataset.renderKey === pulseKey) return;
  banner.dataset.renderKey = pulseKey;
  if (!pulse || !pulse.active) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
    return;
  }
  const votes = pulse.votes || {};
  let yesN = 0, noN = 0, qN = 0;
  for (const v of Object.values(votes)) {
    if (v === "yes") yesN++;
    else if (v === "no") noN++;
    else if (v === "q") qN++;
  }
  const myVote = selfId ? votes[selfId] : "";
  banner.innerHTML = "";
  const titleEl = document.createElement("span");
  titleEl.style.fontWeight = "600";
  titleEl.textContent = `⚡ ${pulse.topic || "Pulso rápido"}`;
  const actions = document.createElement("div");
  actions.className = "pulse-actions";
  [
    ["yes", `👍 Sí (${yesN})`],
    ["no", `👎 No (${noN})`],
    ["q", `❓ Duda (${qN})`],
  ].forEach(([code, lbl]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pulse-btn" + (myVote === code ? " is-voted" : "");
    b.textContent = lbl;
    b.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!guestPulseState.active) return;
      if (guestPulseState.votes[selfId] === code) delete guestPulseState.votes[selfId];
      else guestPulseState.votes[selfId] = code;
      syncGuestPulseBannerUI(guestPulseState);
      sendControl({ type: "pulse", from: selfId, name: guestNameValue, modAction: "vote", text: code });
    };
    actions.appendChild(b);
  });
  if (canMod) {
    const cls = document.createElement("button");
    cls.type = "button";
    cls.className = "btn subtle-btn";
    cls.textContent = "✕ Cerrar";
    cls.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      guestPulseState = { active: false, topic: "", votes: {} };
      syncGuestPulseBannerUI(guestPulseState);
      sendControl({ type: "pulse", from: selfId, name: guestNameValue, modAction: "clear" });
    };
    actions.appendChild(cls);
  }
  banner.append(titleEl, actions);
  banner.classList.remove("hidden");
}

(() => {
  document.querySelectorAll(".wb-sticky-swatch").forEach((sw) => {
    sw.addEventListener("click", (e) => {
      e.stopPropagation();
      wbStickyColor = sw.dataset.stickyColor || "#fef08a";
      document.querySelectorAll(".wb-sticky-swatch").forEach((b) => b.classList.toggle("active", b === sw));
    });
  });

  const btnFollow = document.getElementById("btnWbFollow");
  if (btnFollow) {
    btnFollow.classList.toggle("active", Boolean(appSettings.followPresenter));
    btnFollow.onclick = (e) => {
      e.stopPropagation();
      appSettings.followPresenter = !appSettings.followPresenter;
      saveAppSettings();
      btnFollow.classList.toggle("active", appSettings.followPresenter);
      if (els.cfgFollowPresenter) els.cfgFollowPresenter.checked = appSettings.followPresenter;
      showToast(appSettings.followPresenter ? "🎯 Siguiendo vista del presentador en la pizarra" : "🎯 Vista libre en la pizarra");
    };
  }

  const notesInp = document.getElementById("sharedNotesInput");
  const submitSharedNote = () => {
    if (guestAuthMode === "guest" || !canGuestModerate() || !notesInp) return;
    const text = notesInp.value.trim();
    if (!text) return;
    const cm = {
      type: "shared-notes",
      from: selfId,
      name: guestNameValue,
      modAction: "add",
      id: `note-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      text,
      ts: Date.now(),
    };
    applyGuestSharedNoteMessage(cm);
    sendControl(cm);
    notesInp.value = "";
  };
  document.getElementById("btnAddNote")?.addEventListener("click", submitSharedNote);
  notesInp?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitSharedNote();
    }
  });
  document.getElementById("btnDownloadNotes")?.addEventListener("click", () => {
    if (latestSharedNotesList.length === 0 && !latestSharedNotesText.trim()) { showToast("Aún no hay notas escritas"); return; }
    const md = formatGuestSharedNotesMarkdown(latestSharedNotesList, latestSharedNotesText);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `notas-izeri.md`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 6000);
  });

  document.getElementById("btnStartPulse")?.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!canGuestModerate()) return;
    guestPulseState = { active: true, topic: "¿De acuerdo / cómo vamos?", votes: {} };
    syncGuestPulseBannerUI(guestPulseState);
    sendControl({ type: "pulse", from: selfId, name: guestNameValue, modAction: "start", text: guestPulseState.topic });
  });
})();

// --- 6 Meeting Tools (Web Portal): Controlled Mic, Action Items, Agenda, Roulette, Focus Mode & Breakouts ---
function canGuestUnmuteMic() {
  if (!guestControlledMic || canGuestModerate()) return true;
  return Boolean(selfId && guestAllowedSpeakers.has(selfId));
}

function enforceGuestControlledMicLocal(revoked = false) {
  if (!canGuestUnmuteMic() || revoked) {
    const aTrack = localStream?.getAudioTracks()[0];
    if (aTrack && aTrack.enabled) {
      aTrack.enabled = false;
      syncLocalMediaUI();
    }
  }
}

function renderGuestHandQueueBanner(ordered) {
  const qBanner = document.getElementById("handQueueBanner");
  if (!qBanner) return;
  if (!Array.isArray(ordered) || ordered.length === 0) {
    if (qBanner.dataset.renderKey !== "") {
      qBanner.dataset.renderKey = "";
      qBanner.classList.add("hidden");
      qBanner.innerHTML = "";
    }
    return;
  }
  const canMod = canGuestModerate();
  const key = JSON.stringify({
    ordered,
    canMod,
    guestControlledMic,
    selfId,
    allowed: Array.from(guestAllowedSpeakers),
    names: ordered.map((pid) => (pid === selfId ? `${guestNameValue || "Tú"} (Tú)` : getRemoteDisplayName(pid))),
  });
  if (qBanner.dataset.renderKey === key) return;
  qBanner.dataset.renderKey = key;
  qBanner.innerHTML = "";
  const title = document.createElement("span");
  title.textContent = "✋ Orden de turnos:";
  qBanner.appendChild(title);
  ordered.forEach((pid, idx) => {
    const chip = document.createElement("span");
    chip.className = "hand-queue-chip";
    const nm = pid === selfId ? `${guestNameValue || "Tú"} (Tú)` : getRemoteDisplayName(pid);
    chip.appendChild(document.createTextNode(`#${idx + 1} ${nm}`));
    if (canMod) {
      if (guestControlledMic && pid !== selfId) {
        const canSpeak = guestAllowedSpeakers.has(pid);
        const sp = document.createElement("button");
        sp.type = "button";
        sp.className = "btn subtle-btn";
        sp.style.cssText = "padding:0 5px;font-size:0.7rem;min-height:18px";
        sp.textContent = canSpeak ? "🔇" : "🎤";
        sp.title = canSpeak ? `Quitar palabra a ${nm}` : `Dar palabra a ${nm}`;
        sp.onclick = () => {
          const act = canSpeak ? "revoke-speak" : "allow-speak";
          if (act === "allow-speak") guestAllowedSpeakers.add(pid);
          else guestAllowedSpeakers.delete(pid);
          syncRaisedHandsUI();
          sendControl({ type: "moderate", from: selfId, name: guestNameValue, modAction: act, targetId: pid });
        };
        chip.appendChild(sp);
      }
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "btn subtle-btn";
      rm.style.cssText = "padding:0 5px;font-size:0.7rem;min-height:18px";
      rm.textContent = "✕";
      rm.title = `Bajar mano de ${nm}`;
      rm.onclick = () => {
        raisedHandPeers.delete(pid);
        syncRaisedHandsUI();
        sendControl({ type: "moderate", from: selfId, modAction: "lower-hand", targetId: pid });
      };
      chip.appendChild(rm);
    }
    qBanner.appendChild(chip);
  });
  qBanner.classList.remove("hidden");
}

function toggleGuestFocusMode(explicit) {
  focusModeEnabled = typeof explicit === "boolean" ? explicit : !focusModeEnabled;
  document.body.classList.toggle("focus-mode", focusModeEnabled);
  document.getElementById("focusBadge")?.classList.toggle("hidden", !focusModeEnabled);
  const btn = document.getElementById("btnFocusMode");
  const lbl = document.getElementById("btnFocusModeLabel");
  if (btn) btn.classList.toggle("is-active", focusModeEnabled);
  if (lbl) lbl.textContent = focusModeEnabled ? "Salir enfoque" : "Enfoque";
  showToast(focusModeEnabled ? "🔕 Modo Enfoque activo: avisos y burbujas silenciados (F)" : "🔔 Modo Enfoque desactivado", true);
}

function applyGuestActionItemMessage(cm) {
  const act = cm.modAction;
  if (act === "sync") {
    guestActionItems = Array.isArray(cm.actionItems) ? [...cm.actionItems] : [];
  } else if (act === "add") {
    const clean = String(cm.text || "").trim().slice(0, 280);
    if (!clean) return;
    guestActionItems.push({
      id: cm.id || `act-${Date.now()}`,
      text: clean,
      assignee: String(cm.targetId || ""),
      startDate: String(cm.startDate || "").trim(),
      endDate: String(cm.endDate || "").trim(),
      done: false,
      by: cm.name || "",
    });
  } else if (act === "toggle") {
    guestActionItems = guestActionItems.map((it) => (it.id === cm.id ? { ...it, done: typeof cm.enabled === "boolean" ? cm.enabled : !it.done } : it));
  } else if (act === "delete") {
    guestActionItems = guestActionItems.filter((it) => it.id !== cm.id);
  }
  syncGuestActionItemsUI(guestActionItems);
}

function syncGuestActionItemsUI(items) {
  const canEdit = guestAuthMode !== "guest" && canGuestModerate();
  const list = Array.isArray(items) ? items : [];
  const pendingCount = list.filter((it) => !it.done).length;
  const badge = document.getElementById("tasksCountBadge");
  if (badge) {
    badge.textContent = String(pendingCount);
    badge.style.display = pendingCount > 0 ? "inline-flex" : "none";
  }
  const meta = document.getElementById("tasksMeta");
  if (meta) {
    meta.textContent = canEdit
      ? "Acuerdos y responsables · Se incluyen en el Acta (.md)"
      : "Solo lectura · Acuerdos definidos por Host/Moderadores";
  }
  document.getElementById("tasksEditorDetails")?.classList.toggle("hidden", !canEdit);
  document.getElementById("tasksComposer")?.classList.toggle("hidden", !canEdit);

  const sel = document.getElementById("taskAssigneeSelect");
  if (sel && !sel.matches(":focus")) {
    const prev = sel.value;
    const names = [guestNameValue || "Tú", ...Array.from(peerNames.values()).filter(Boolean)];
    sel.innerHTML = `<option value="">Sin asignar</option>`;
    for (const nm of Array.from(new Set(names))) {
      const opt = document.createElement("option");
      opt.value = nm; opt.textContent = nm;
      sel.appendChild(opt);
    }
    if (Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
  }

  const box = document.getElementById("tasksList");
  if (!box) return;
  const tasksKey = JSON.stringify({ list, canEdit });
  if (box.dataset.renderKey === tasksKey) return;
  box.dataset.renderKey = tasksKey;
  if (list.length === 0) {
    box.innerHTML = `<div class="list-empty">Sin acuerdos registrados todavía.</div>`;
    return;
  }
  box.innerHTML = "";
  for (const it of list) {
    const row = document.createElement("div");
    row.className = "meeting-item-row is-task-row" + (it.done ? " is-done" : "");
    const main = document.createElement("label");
    main.className = "meeting-item-main";
    const chk = document.createElement("input");
    chk.type = "checkbox"; chk.checked = Boolean(it.done); chk.disabled = !canEdit;
    chk.onchange = () => {
      const cm = { type: "action-item", from: selfId, name: guestNameValue, modAction: "toggle", id: it.id, enabled: chk.checked };
      applyGuestActionItemMessage(cm);
      sendControl(cm);
    };
    const txt = document.createElement("span");
    txt.className = "meeting-item-title"; txt.textContent = it.text; txt.title = it.text;
    main.append(chk, txt); row.appendChild(main);

    const actions = document.createElement("div");
    actions.className = "meeting-item-actions";
    if (it.startDate || it.endDate) {
      const fmtD = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);
      const dTag = document.createElement("span");
      dTag.className = "tag";
      if (it.startDate && it.endDate) dTag.textContent = `📅 ${fmtD(it.startDate)} → ${fmtD(it.endDate)}`;
      else if (it.startDate) dTag.textContent = `📅 Inicio: ${fmtD(it.startDate)}`;
      else dTag.textContent = `📅 Fin: ${fmtD(it.endDate)}`;
      actions.appendChild(dTag);
    }
    if (it.assignee) {
      const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = `👤 ${it.assignee}`;
      actions.appendChild(tag);
    }
    if (canEdit) {
      const del = document.createElement("button");
      del.type = "button"; del.className = "btn subtle-btn";
      del.style.cssText = "padding:2px 6px;font-size:0.74rem"; del.textContent = "🗑️";
      del.onclick = () => {
        const cm = { type: "action-item", from: selfId, name: guestNameValue, modAction: "delete", id: it.id };
        applyGuestActionItemMessage(cm);
        sendControl(cm);
      };
      actions.appendChild(del);
    }
    row.appendChild(actions); box.appendChild(row);
  }
}

const AGENDA_TEMPLATES = {
  standup: [
    { title: "Qué se logró ayer", minutes: 5, speaker: "Equipo" },
    { title: "Plan de hoy", minutes: 5, speaker: "Equipo" },
    { title: "Bloqueos y apoyo", minutes: 5, speaker: "Anfitrión" },
  ],
  planning: [
    { title: "Revisión de métricas", minutes: 10, speaker: "Anfitrión" },
    { title: "Prioridades de la semana", minutes: 15, speaker: "Líder de proyecto" },
    { title: "Asignación de tareas y fechas", minutes: 15, speaker: "Equipo" },
    { title: "Dudas y cierre", minutes: 5, speaker: "Anfitrión" },
  ],
  client: [
    { title: "Contexto y estado actual", minutes: 5, speaker: "Anfitrión" },
    { title: "Demostración y entregables", minutes: 15, speaker: "Expositor" },
    { title: "Comentarios y ajustes", minutes: 5, speaker: "Cliente" },
    { title: "Próximos pasos y acuerdos", minutes: 5, speaker: "Anfitrión" },
  ],
  retro: [
    { title: "¿Qué salió bien?", minutes: 10, speaker: "Equipo" },
    { title: "¿Qué podemos mejorar?", minutes: 15, speaker: "Equipo" },
    { title: "Acuerdos de mejora", minutes: 10, speaker: "Anfitrión" },
    { title: "Cierre", minutes: 5, speaker: "Anfitrión" },
  ],
};

function normalizeGuestAgendaPreloadList(rawItems) {
  const out = [];
  for (const raw of (Array.isArray(rawItems) ? rawItems : [])) {
    const title = String(raw?.title ?? raw?.tema ?? raw?.topic ?? "").trim().slice(0, 160);
    if (!title) continue;
    const minsRaw = parseInt(raw?.minutes ?? raw?.minutos ?? raw?.duration ?? 0, 10);
    const minutes = Number.isFinite(minsRaw) ? Math.max(0, Math.min(180, minsRaw)) : 0;
    const speaker = String(raw?.speaker ?? raw?.expositor ?? raw?.presenter ?? "").trim().slice(0, 80);
    out.push({
      id: `ag-${Date.now()}-${out.length}-${Math.floor(Math.random() * 999)}`,
      title,
      minutes,
      speaker,
      status: out.length === 0 ? "active" : "pending",
    });
    if (out.length >= 40) break;
  }
  return out;
}

function parseGuestAgendaUploadContent(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "").trim();
  if (!text) return [];
  if (text.startsWith("[") || text.startsWith("{")) {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : (parsed?.agenda || parsed?.items || []);
    return normalizeGuestAgendaPreloadList(arr);
  }
  const splitDelimLine = (line, delim) => {
    const cols = [];
    let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === delim && !inQ) {
        cols.push(cur.trim()); cur = "";
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length === 0) return [];
  const sample = lines[0];
  const delim = sample.includes(";") ? ";" : (sample.includes("\t") ? "\t" : ",");
  const rows = [];
  lines.forEach((line, idx) => {
    const cols = splitDelimLine(line, delim);
    if (idx === 0 && /^(tema|t[ií]tulo|topic|title)$/i.test(cols[0] || "")) return;
    if (!cols[0]) return;
    rows.push({ title: cols[0], minutes: cols[1], speaker: cols[2] || "" });
  });
  return normalizeGuestAgendaPreloadList(rows);
}

function downloadGuestAgendaTemplateCSV() {
  const csv = [
    "Tema,Minutos,Expositor",
    '"Bienvenida y objetivos",5,"Anfitrión"',
    '"Revisión de avances",15,"Ana López"',
    '"Acuerdos y próximos pasos",10,"Equipo"',
    "",
  ].join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = "plantilla-agenda-izeri.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 6000);
  showToast("📥 Plantilla CSV de agenda descargada", true);
}

function applyGuestAgendaMessage(cm) {
  const act = cm.modAction;
  if (act === "sync") {
    guestAgendaItems = normalizeGuestAgendaPreloadList(cm.agenda || []);
  } else if (act === "add") {
    const clean = String(cm.text || "").trim().slice(0, 160);
    if (!clean) return;
    const hasActive = guestAgendaItems.some((a) => a.status === "active");
    guestAgendaItems.push({
      id: cm.id || `ag-${Date.now()}`,
      title: clean,
      minutes: Number(cm.durationSec || 0),
      speaker: String(cm.targetId || "").trim().slice(0, 80),
      status: hasActive ? "pending" : "active",
    });
  } else if (act === "activate") {
    guestAgendaItems = guestAgendaItems.map((a) => (a.id === cm.id ? { ...a, status: "active" } : (a.status === "active" ? { ...a, status: "done" } : a)));
  } else if (act === "next") {
    const curIdx = guestAgendaItems.findIndex((a) => a.status === "active");
    if (curIdx >= 0) guestAgendaItems[curIdx].status = "done";
    const nextIdx = guestAgendaItems.findIndex((a, i) => i > curIdx && a.status !== "done");
    if (nextIdx >= 0) guestAgendaItems[nextIdx].status = "active";
  } else if (act === "done") {
    guestAgendaItems = guestAgendaItems.map((a) => (a.id === cm.id ? { ...a, status: a.status === "done" ? "pending" : "done" } : a));
  } else if (act === "delete") {
    guestAgendaItems = guestAgendaItems.filter((a) => a.id !== cm.id);
  }
  syncGuestAgendaUI(guestAgendaItems);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function startGuestAgendaTopicAndTimer(item) {
  if (guestAuthMode === "guest" || !canGuestModerate() || !item) return;
  if (item.status !== "active") {
    const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "activate", id: item.id };
    applyGuestAgendaMessage(cm);
    sendControl(cm);
  }
  const mins = Number(item.minutes || 0);
  if (mins > 0) {
    guestCountdownEndsAtMs = Date.now() + mins * 60 * 1000;
    guestCountdownPausedSec = 0;
    guestCountdownBy = guestNameValue;
    guestCountdownNotified = false;
    guestCountdownWarned30s = false;
    renderGuestCountdownTicker();
    syncGuestAgendaUI(guestAgendaItems);
    sendControl({ type: "countdown", from: selfId, name: guestNameValue, modAction: "start", countdownEndsAt: guestCountdownEndsAtMs, durationSec: mins * 60 });
    showToast(`⏳ Tema "${item.title}" iniciado (${mins} min)`, true);
  } else {
    showToast(`🗂️ Tema "${item.title}" iniciado`, true);
  }
}

function syncGuestAgendaUI(items) {
  const canEdit = guestAuthMode !== "guest" && canGuestModerate();
  const list = Array.isArray(items) ? items : [];
  const timerState = getGuestTimerState();
  document.getElementById("agendaModifiedDot")?.classList.toggle("hidden", list.length === 0);
  document.getElementById("agendaEditorDetails")?.classList.toggle("hidden", !canEdit);
  document.getElementById("agendaToolsRow")?.classList.toggle("hidden", !canEdit);
  document.getElementById("agendaComposer")?.classList.toggle("hidden", !canEdit);
  const spkList = document.getElementById("agendaSpeakerOptions");
  if (spkList) {
    const names = [guestNameValue || "", ...Array.from(peerNames.values()).filter(Boolean)];
    const uniq = Array.from(new Set(names.filter(Boolean)));
    const spkKey = uniq.join("|");
    if (spkList.dataset.renderKey !== spkKey) {
      spkList.dataset.renderKey = spkKey;
      spkList.innerHTML = "";
      for (const nm of uniq) {
        const opt = document.createElement("option");
        opt.value = nm;
        spkList.appendChild(opt);
      }
    }
  }
  const nextBtn = document.getElementById("btnNextAgenda");
  if (nextBtn) nextBtn.style.display = canEdit && list.length > 0 ? "inline-flex" : "none";
  const meta = document.getElementById("agendaMeta");
  if (meta) meta.textContent = canEdit ? "Orden del día sincronizado" : "Orden del día (solo lectura)";

  const activeItem = list.find((a) => a.status === "active");
  const banner = document.getElementById("agendaNowBanner");
  if (banner) {
    const bannerKey = JSON.stringify({ activeItem: activeItem || null, canEdit, timerState });
    if (banner.dataset.renderKey !== bannerKey) {
      banner.dataset.renderKey = bannerKey;
      if (!activeItem) {
        banner.classList.add("hidden"); banner.innerHTML = "";
      } else {
        banner.innerHTML = "";
        const txt = document.createElement("span");
        txt.className = "agenda-now-info";
        txt.innerHTML = `🗂️ <strong>Tema actual:</strong> ${escapeHtml(activeItem.title)}<span id="agendaTimerBadge" class="tag agenda-timer-tag hidden"></span>${activeItem.minutes > 0 ? ` <span class="tag">${activeItem.minutes} min</span>` : ""}${activeItem.speaker ? ` <span class="tag">🎤 ${escapeHtml(activeItem.speaker)}</span>` : ""}`;
        banner.appendChild(txt);
        if (canEdit) {
          const acts = document.createElement("div");
          acts.className = "pulse-actions";
          if (timerState === "running") {
            const pb = document.createElement("button"); pb.type = "button"; pb.className = "btn subtle-btn"; pb.textContent = "⏸️ Pausar";
            pb.onclick = () => els.btnPauseCountdown?.click();
            acts.appendChild(pb);
          } else if (timerState === "paused") {
            const rb = document.createElement("button"); rb.type = "button"; rb.className = "btn subtle-btn"; rb.textContent = "▶ Reanudar";
            rb.onclick = () => els.btnPauseCountdown?.click();
            acts.appendChild(rb);
          } else if (Number(activeItem.minutes || 0) > 0) {
            const sb = document.createElement("button"); sb.type = "button"; sb.className = "btn subtle-btn"; sb.textContent = timerState === "finished" ? "↺ Reiniciar" : "▶ Iniciar tema";
            sb.onclick = () => startGuestAgendaTopicAndTimer(activeItem);
            acts.appendChild(sb);
          }
          if (timerState !== "idle") {
            const stb = document.createElement("button"); stb.type = "button"; stb.className = "btn subtle-btn"; stb.textContent = "✕ Detener";
            stb.onclick = () => els.btnStopCountdown?.click();
            acts.appendChild(stb);
          }
          const b = document.createElement("button"); b.type = "button"; b.className = "btn subtle-btn"; b.textContent = "⏭️ Siguiente";
          b.onclick = () => {
            const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "next" };
            applyGuestAgendaMessage(cm); sendControl(cm);
          };
          acts.appendChild(b);
          banner.appendChild(acts);
        }
        banner.classList.remove("hidden");
      }
      renderGuestCountdownTicker();
    }
  }

  const box = document.getElementById("agendaList");
  if (!box) return;
  const agKey = JSON.stringify({ list, canEdit, timerState });
  if (box.dataset.renderKey === agKey) return;
  box.dataset.renderKey = agKey;
  if (list.length === 0) {
    box.innerHTML = `<div class="list-empty">Aún no hay temas en la agenda.</div>`;
    return;
  }
  box.innerHTML = "";
  for (const a of list) {
    const row = document.createElement("div");
    row.className = "meeting-item-row is-agenda-row" + (a.status === "active" ? " is-active" : (a.status === "done" ? " is-done" : ""));
    const main = document.createElement("div"); main.className = "meeting-item-main";
    const icon = document.createElement("span"); icon.textContent = a.status === "active" ? "▶" : (a.status === "done" ? "✅" : "⏳");
    const titleEl = document.createElement("span"); titleEl.className = "meeting-item-title"; titleEl.textContent = a.title; titleEl.title = a.title;
    main.append(icon, titleEl); row.appendChild(main);
    const actions = document.createElement("div"); actions.className = "meeting-item-actions";
    if (a.speaker) { const sTag = document.createElement("span"); sTag.className = "tag"; sTag.textContent = `🎤 ${a.speaker}`; actions.appendChild(sTag); }
    if (a.minutes > 0) { const mTag = document.createElement("span"); mTag.className = "tag"; mTag.textContent = `${a.minutes}m`; actions.appendChild(mTag); }
    if (canEdit) {
      if (a.status === "active" && timerState === "running") {
        const pb = document.createElement("button"); pb.type = "button"; pb.className = "btn subtle-btn";
        pb.style.cssText = "padding:2px 7px;font-size:0.74rem"; pb.textContent = "⏸️ Pausar"; pb.title = "Pausar cronómetro";
        pb.onclick = () => els.btnPauseCountdown?.click();
        actions.appendChild(pb);
      } else if (a.status === "active" && timerState === "paused") {
        const rb = document.createElement("button"); rb.type = "button"; rb.className = "btn subtle-btn";
        rb.style.cssText = "padding:2px 7px;font-size:0.74rem"; rb.textContent = "▶ Reanudar"; rb.title = "Reanudar cronómetro";
        rb.onclick = () => els.btnPauseCountdown?.click();
        actions.appendChild(rb);
      } else if (a.status !== "active" || Number(a.minutes || 0) > 0) {
        const pb = document.createElement("button"); pb.type = "button"; pb.className = "btn subtle-btn";
        pb.style.cssText = "padding:2px 7px;font-size:0.74rem"; pb.textContent = "▶ Iniciar";
        pb.title = Number(a.minutes || 0) > 0 ? "Iniciar tema y comenzar cronómetro" : "Iniciar tema";
        pb.onclick = () => startGuestAgendaTopicAndTimer(a);
        actions.appendChild(pb);
      }
      const db = document.createElement("button"); db.type = "button"; db.className = "btn subtle-btn";
      db.style.cssText = "padding:2px 6px;font-size:0.74rem"; db.textContent = "✓";
      db.onclick = () => { const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "done", id: a.id }; applyGuestAgendaMessage(cm); sendControl(cm); };
      const rb = document.createElement("button"); rb.type = "button"; rb.className = "btn subtle-btn";
      rb.style.cssText = "padding:2px 6px;font-size:0.74rem"; rb.textContent = "🗑️";
      rb.onclick = () => { const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "delete", id: a.id }; applyGuestAgendaMessage(cm); sendControl(cm); };
      actions.append(db, rb);
    }
    row.appendChild(actions); box.appendChild(row);
  }
}

function spinGuestRouletteLocal() {
  if (!canGuestModerate()) return;
  const pool = [
    { id: selfId, name: guestNameValue || "Tú" },
    ...Array.from(peerNames.entries()).filter(([id]) => id && id !== selfId).map(([id, name]) => ({ id, name: name || id })),
  ].filter((x) => x.id);
  if (pool.length === 0) return;
  let candidates = pool.filter((x) => !guestRouletteSpokenIds.has(x.id));
  if (candidates.length === 0) {
    guestRouletteSpokenIds.clear(); candidates = pool;
    showToast("🎲 Nueva ronda: todos ya participaron", true);
  }
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  guestRouletteSpokenIds.add(pick.id);
  const remaining = Math.max(0, candidates.length - 1);
  guestRouletteState = { active: true, winnerId: pick.id, winnerName: pick.name, remaining, by: guestNameValue };
  syncGuestRouletteBannerUI(guestRouletteState);
  sendControl({ type: "roulette", from: selfId, modAction: "spin", targetId: pick.id, name: pick.name, durationSec: remaining, text: guestNameValue, roulette: guestRouletteState });
}

function syncGuestRouletteBannerUI(r) {
  const banner = document.getElementById("rouletteBanner");
  const canMod = canGuestModerate();
  const rKey = JSON.stringify({ active: Boolean(r && r.active), winnerId: r?.winnerId || "", winnerName: r?.winnerName || "", remaining: Number(r?.remaining || 0), canMod });
  if (banner && banner.dataset.renderKey === rKey) return;
  if (banner) banner.dataset.renderKey = rKey;
  const prevWinnerCard = document.querySelector(".video-card.roulette-winner");
  document.querySelectorAll(".video-card.roulette-winner").forEach((c) => c.classList.remove("roulette-winner"));
  if (!banner) return;
  if (!r || !r.active) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
    if (prevWinnerCard) refreshStageLayout();
    return;
  }
  const nextWinnerCard = r.winnerId === selfId ? els.localCard : remoteCards.get(r.winnerId)?.card;
  nextWinnerCard?.classList.add("roulette-winner");
  if (prevWinnerCard !== nextWinnerCard) refreshStageLayout();

  banner.innerHTML = "";
  const txt = document.createElement("span");
  txt.innerHTML = `🎯 <strong>¿Quién sigue?:</strong> ${escapeHtml(r.winnerName || "Participante")} <span class="tag">Faltan ${Number(r.remaining || 0)}</span>`;
  banner.appendChild(txt);
  if (canMod) {
    const acts = document.createElement("div"); acts.className = "pulse-actions";
    const again = document.createElement("button"); again.type = "button"; again.className = "btn subtle-btn"; again.textContent = "🎲 Siguiente";
    again.onclick = spinGuestRouletteLocal;
    const clr = document.createElement("button"); clr.type = "button"; clr.className = "btn subtle-btn"; clr.textContent = "✕ Cerrar";
    clr.onclick = () => { guestRouletteState = { active: false }; syncGuestRouletteBannerUI(guestRouletteState); sendControl({ type: "roulette", from: selfId, modAction: "clear" }); };
    acts.append(again, clr); banner.appendChild(acts);
  }
  banner.classList.remove("hidden");
}

function generateGuestShortCode() {
  const alpha = "abcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 12; i++) {
    if (i === 4 || i === 8) out += "-";
    out += alpha[Math.floor(Math.random() * alpha.length)];
  }
  return out;
}

function formatGuestBreakoutRemaining(endsAtMs) {
  const sec = Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function moveGuestToBreakoutRoom(targetRoom) {
  if (!guestBreakoutState?.active) return;
  if (!guestBreakoutState.members) guestBreakoutState.members = {};
  if (targetRoom) guestBreakoutState.members[selfId] = targetRoom;
  else delete guestBreakoutState.members[selfId];
  syncGuestBreakoutVisibility();
  syncGuestBreakoutBannerUI(guestBreakoutState);
  sendControl({ type: "breakouts", from: selfId, name: guestNameValue, modAction: "move", targetId: targetRoom || "" });
}

function updateGuestBreakoutTickerText() {
  const br = guestBreakoutState;
  const badge = document.getElementById("breakoutTimerBadge");
  if (!br || !br.active || !br.endsAt) {
    if (guestBreakoutTickId) { clearInterval(guestBreakoutTickId); guestBreakoutTickId = null; }
    return;
  }
  if (badge) badge.textContent = `⏱ ${formatGuestBreakoutRemaining(br.endsAt)}`;
  if (Date.now() >= br.endsAt) {
    if (guestBreakoutTickId) { clearInterval(guestBreakoutTickId); guestBreakoutTickId = null; }
    guestBreakoutState = { active: false, mainCode: br.mainCode || "", rooms: [], durationSec: 0, endsAt: 0, members: {} };
    syncGuestBreakoutVisibility();
    syncGuestBreakoutBannerUI(guestBreakoutState);
    if (canGuestModerate()) {
      sendControl({ type: "breakouts", from: selfId, name: guestNameValue, modAction: "recall", text: "timeout" });
    }
    showToast("⏰ Tiempo de sub-salas terminado. Regresando a la sala principal.", true);
    playCountdownBell();
  }
}

function syncGuestBreakoutBannerUI(br) {
  const banner = document.getElementById("breakoutBanner");
  const recallBtn = document.getElementById("btnRecallBreakouts");
  if (recallBtn) recallBtn.disabled = !br || !br.active;
  if (!banner) return;
  const canMod = canGuestModerate();
  const myRoom = br?.active ? (br.members?.[selfId] || "") : "";
  const brKey = JSON.stringify({ br: br || null, canMod, myRoom });
  if (banner.dataset.renderKey === brKey) {
    updateGuestBreakoutTickerText();
    return;
  }
  banner.dataset.renderKey = brKey;
  if (!br || !br.active || !Array.isArray(br.rooms) || br.rooms.length === 0) {
    if (guestBreakoutTickId) { clearInterval(guestBreakoutTickId); guestBreakoutTickId = null; }
    banner.classList.add("hidden"); banner.innerHTML = ""; return;
  }
  banner.innerHTML = "";
  const counts = new Map();
  for (const roomCode of Object.values(br.members || {})) {
    if (roomCode) counts.set(roomCode, (counts.get(roomCode) || 0) + 1);
  }
  const activeRoomObj = myRoom ? br.rooms.find((r) => r.code === myRoom) : null;
  const title = document.createElement("span");
  title.innerHTML = activeRoomObj
    ? `🚪 <strong>En sub-sala: ${escapeHtml(activeRoomObj.name)}</strong>`
    : `📍 <strong>Sala principal</strong> · Sub-salas activas`;
  if (br.endsAt > 0) {
    const tBadge = document.createElement("span");
    tBadge.id = "breakoutTimerBadge";
    tBadge.className = "tag";
    tBadge.style.marginLeft = "6px";
    tBadge.textContent = `⏱ ${formatGuestBreakoutRemaining(br.endsAt)}`;
    title.appendChild(tBadge);
    if (!guestBreakoutTickId) {
      guestBreakoutTickId = setInterval(updateGuestBreakoutTickerText, 1000);
    }
  }
  const row = document.createElement("div"); row.className = "breakout-rooms-row";
  if (myRoom) {
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "btn subtle-btn";
    backBtn.textContent = "🏠 Volver a principal";
    backBtn.onclick = () => {
      moveGuestToBreakoutRoom("");
      showToast("🏠 Regresando a la sala principal", true);
    };
    row.appendChild(backBtn);
  }
  for (const r of br.rooms) {
    const b = document.createElement("button"); b.type = "button";
    const isHere = myRoom === r.code;
    b.className = isHere ? "pulse-btn is-active" : "pulse-btn";
    const cnt = counts.get(r.code) || 0;
    b.textContent = cnt > 0 ? `🚪 ${r.name || r.code} (${cnt})` : `🚪 ${r.name || r.code}`;
    b.title = isHere ? `Ya estás en ${r.name || "esta sub-sala"}` : `Entrar inmediatamente a ${r.name || "sub-sala"}`;
    b.disabled = isHere;
    b.onclick = () => {
      moveGuestToBreakoutRoom(r.code);
      showToast(`🚪 Entraste a "${r.name || r.code}"`, true);
    };
    row.appendChild(b);
  }
  if (canGuestModerate()) {
    const recall = document.createElement("button"); recall.type = "button"; recall.className = "btn subtle-btn"; recall.textContent = "📣 Cerrar y reunir";
    recall.onclick = () => {
      guestBreakoutState = { active: false, mainCode: guestBreakoutState.mainCode || "", rooms: [], durationSec: 0, endsAt: 0, members: {} };
      syncGuestBreakoutVisibility();
      syncGuestBreakoutBannerUI(guestBreakoutState);
      sendControl({ type: "breakouts", from: selfId, name: guestNameValue, modAction: "recall" });
      showToast("📣 Sub-salas cerradas: se avisó a todos regresar", true);
    };
    row.appendChild(recall);
  }
  banner.append(title, row); banner.classList.remove("hidden");
}

(() => {
  document.getElementById("btnControlledMic")?.addEventListener("click", () => {
    if (!canGuestModerate()) return;
    guestControlledMic = !guestControlledMic;
    if (!guestControlledMic) guestAllowedSpeakers.clear();
    syncGuestModerationUI();
    syncRaisedHandsUI();
    sendControl({ type: "moderate", from: selfId, name: guestNameValue, modAction: "controlled-mic", enabled: guestControlledMic });
  });

  document.getElementById("btnFocusMode")?.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (guestAuthMode === "guest") return;
    toggleGuestFocusMode();
  });

  const addTask = () => {
    if (guestAuthMode === "guest" || !canGuestModerate()) return;
    const inp = document.getElementById("taskInput");
    const sel = document.getElementById("taskAssigneeSelect");
    const sInp = document.getElementById("taskStartDate");
    const eInp = document.getElementById("taskEndDate");
    const text = (inp?.value || "").trim();
    if (!text) return;
    const startDate = (sInp?.value || "").trim();
    const endDate = (eInp?.value || "").trim();
    if (startDate && endDate && endDate < startDate) {
      showToast("⚠️ La fecha de fin no puede ser anterior a la fecha de inicio", true);
      return;
    }
    const cm = {
      type: "action-item",
      from: selfId,
      name: guestNameValue,
      modAction: "add",
      id: `act-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      text,
      targetId: sel?.value || "",
      startDate,
      endDate,
    };
    applyGuestActionItemMessage(cm);
    sendControl(cm);
    if (inp) inp.value = "";
    if (sInp) sInp.value = "";
    if (eInp) eInp.value = "";
  };
  document.getElementById("btnAddTask")?.addEventListener("click", addTask);
  document.getElementById("taskInput")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addTask(); } });

  const addAgenda = () => {
    if (guestAuthMode === "guest" || !canGuestModerate()) return;
    const inp = document.getElementById("agendaTitleInput");
    const spkInp = document.getElementById("agendaSpeakerInput");
    const minsInp = document.getElementById("agendaMinutesInput");
    const title = (inp?.value || "").trim();
    if (!title) return;
    const speaker = (spkInp?.value || "").trim();
    const mins = Math.max(0, Math.min(180, parseInt(minsInp?.value || "10", 10) || 0));
    const cm = {
      type: "agenda",
      from: selfId,
      name: guestNameValue,
      modAction: "add",
      id: `ag-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      text: title,
      targetId: speaker,
      durationSec: mins,
    };
    applyGuestAgendaMessage(cm);
    sendControl(cm);
    if (inp) inp.value = "";
    if (spkInp) spkInp.value = "";
  };
  const stepAgendaMins = (delta) => {
    const minsInp = document.getElementById("agendaMinutesInput");
    if (!minsInp) return;
    let v = parseInt(minsInp.value || "10", 10);
    if (!Number.isFinite(v)) v = 10;
    minsInp.value = String(Math.max(0, Math.min(180, v + delta)));
  };
  document.getElementById("btnAgendaMinMinus")?.addEventListener("click", () => stepAgendaMins(-1));
  document.getElementById("btnAgendaMinPlus")?.addEventListener("click", () => stepAgendaMins(1));
  document.getElementById("btnAddAgenda")?.addEventListener("click", addAgenda);
  document.getElementById("agendaTitleInput")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addAgenda(); } });
  document.getElementById("agendaSpeakerInput")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addAgenda(); } });
  document.getElementById("agendaTemplateSelect")?.addEventListener("change", (e) => {
    const sel = e.target;
    const key = sel?.value || "";
    if (!key || !AGENDA_TEMPLATES[key]) return;
    if (guestAuthMode === "guest" || !canGuestModerate()) { sel.value = ""; return; }
    const items = normalizeGuestAgendaPreloadList(AGENDA_TEMPLATES[key]);
    const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "sync", agenda: items };
    applyGuestAgendaMessage(cm);
    sendControl(cm);
    showToast(`🗂️ Plantilla cargada (${items.length} temas)`, true);
    sel.value = "";
  });
  document.getElementById("btnDownloadAgendaTemplate")?.addEventListener("click", downloadGuestAgendaTemplateCSV);
  const agFileIn = document.getElementById("agendaFileInput");
  document.getElementById("btnUploadAgendaFile")?.addEventListener("click", () => agFileIn?.click());
  agFileIn?.addEventListener("change", async () => {
    const file = agFileIn.files?.[0];
    agFileIn.value = "";
    if (!file || guestAuthMode === "guest" || !canGuestModerate()) return;
    try {
      const text = await file.text();
      const items = parseGuestAgendaUploadContent(text);
      if (items.length === 0) {
        showToast("⚠️ No se encontraron temas válidos en el archivo (usa Tema,Minutos,Expositor)", true);
        return;
      }
      const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "sync", agenda: items };
      applyGuestAgendaMessage(cm);
      sendControl(cm);
      showToast(`📤 Agenda precargada (${items.length} temas)`, true);
    } catch (err) {
      showToast("Error leyendo plantilla: " + (err?.message || err), true);
    }
  });
  document.getElementById("btnNextAgenda")?.addEventListener("click", () => {
    if (guestAuthMode === "guest" || !canGuestModerate()) return;
    const cm = { type: "agenda", from: selfId, name: guestNameValue, modAction: "next" };
    applyGuestAgendaMessage(cm);
    sendControl(cm);
  });

  document.getElementById("btnStartRoulette")?.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    spinGuestRouletteLocal();
  });

  const bModal = document.getElementById("breakoutModal");
  document.getElementById("btnOpenBreakouts")?.addEventListener("click", (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!canGuestModerate()) { showToast("Solo Host o Moderadores pueden abrir sub-salas", true); return; }
    const notice = document.getElementById("breakoutNotice");
    if (notice) notice.textContent = "Cada participante entra al instante conservando su nombre, cámara y micrófono. Al terminar el tiempo límite regresan automáticamente a la sala principal.";
    bModal?.classList.remove("hidden");
  });
  document.getElementById("btnCloseBreakoutModal")?.addEventListener("click", () => bModal?.classList.add("hidden"));
  bModal?.addEventListener("click", (e) => { if (e.target === bModal) bModal.classList.add("hidden"); });

  document.getElementById("btnLaunchBreakouts")?.addEventListener("click", () => {
    if (!canGuestModerate()) return;
    const mainCode = (els.shortCodeIn?.value || "").trim();
    const count = Math.max(2, Math.min(4, parseInt(document.getElementById("breakoutCountSelect")?.value || "2", 10) || 2));
    const mins = Math.max(1, Math.min(180, parseInt(document.getElementById("breakoutMinutesInput")?.value || "5", 10) || 5));
    const customNames = (document.getElementById("breakoutNamesInput")?.value || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const rooms = [];
    for (let i = 0; i < count; i++) rooms.push({ name: customNames[i] || `Grupo ${i + 1}`, code: generateGuestShortCode() });
    const durationSec = mins * 60;
    const endsAt = Date.now() + durationSec * 1000;
    guestBreakoutState = { active: true, mainCode, rooms, durationSec, endsAt, members: {}, by: guestNameValue };
    syncGuestBreakoutVisibility();
    syncGuestBreakoutBannerUI(guestBreakoutState);
    sendControl({ type: "breakouts", from: selfId, name: guestNameValue, modAction: "open", breakouts: guestBreakoutState });
    bModal?.classList.add("hidden");
    showToast(`🚪 ${rooms.length} sub-salas creadas (${mins} min)`, true);
  });

  document.getElementById("btnRecallBreakouts")?.addEventListener("click", () => {
    if (!canGuestModerate()) return;
    guestBreakoutState = { active: false, mainCode: guestBreakoutState.mainCode || "", rooms: [], durationSec: 0, endsAt: 0, members: {} };
    syncGuestBreakoutVisibility();
    syncGuestBreakoutBannerUI(guestBreakoutState);
    sendControl({ type: "breakouts", from: selfId, name: guestNameValue, modAction: "recall" });
    bModal?.classList.add("hidden");
    showToast("📣 Sub-salas cerradas: regresando todos a la principal", true);
  });
})();

bpmnController = typeof window.initBpmnModeler === "function"
  ? window.initBpmnModeler({
      canEdit: () => guestAuthMode !== "guest" && canGuestModerate(),
      sendSync: (jsonStr) => sendControl({ type: "bpmn", from: selfId, name: guestNameValue, text: jsonStr }),
      notify: (msg) => showToast(msg, true),
      onVisibilityChange: (visible, card) => {
        if (visible) pinnedCardEl = card;
        else {
          if (pinnedCardEl === card) pinnedCardEl = null;
          if (spotlightPeerId === "bpmn" && canGuestModerate()) {
            spotlightPeerId = ""; spotlightByName = "";
            syncGuestModerationUI();
            sendControl({ type: "moderate", from: selfId, name: guestNameValue, targetId: "", modAction: "spotlight" });
          }
        }
        document.getElementById("btnOpenBpmn")?.classList.toggle("is-sharing", visible);
        refreshStageLayout();
        syncGuestDockMoreDot();
      },
      onRequestFeature: (card) => {
        pinnedCardEl = card;
        refreshStageLayout();
      },
    })
  : null;
document.getElementById("btnOpenBpmn")?.addEventListener("click", () => {
  if (guestAuthMode === "guest") return;
  bpmnController?.toggle?.();
});
