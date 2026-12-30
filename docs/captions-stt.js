// Shared live-caption, resilient SpeechRecognition, and direct Whisper/Deepgram STT engine for Izeri.
(() => {
  window.createIzeriCaptions = function createIzeriCaptions(adapter) {
    let lastLocalSpeakingAt = 0;
    let lastRemoteCaptionSpeaker = null;
    let roomCaptionsActive = false;
    let interimCaptionAuthor = "";
    let interimCaptionText = "";
    let captionErrorText = "";
    let captionsEnabled = false;
    let speechRec = null;
    let speechRecBgMode = false;
    let speechRecRestartTimer = null;
    let speechRecWatchdogTimer = null;
    let speechRecRetryDelayMs = 200;
    const peerCaptionStates = new Map();
    const recentCaptionsDedup = new Map();
    const speakerSttMonitors = new Map();
    let sttAudioCtx = null;
    let sttInFlightCount = 0;
    let lastSentCaptionStatus = "";

    const cfg = () => adapter.getSettings();

    function isDirectSttConfigured() {
      return Boolean(String(cfg().captionSttUrl || "").trim());
    }

    function isDirectSttActive() {
      if (!captionsEnabled) return false;
      const eng = cfg().captionEngine || "auto";
      if (eng === "whisper" || eng === "auto") return isDirectSttConfigured();
      return false;
    }

    function reportLocalCaptionStatus(status) {
      if (!status || status === lastSentCaptionStatus) return;
      lastSentCaptionStatus = status;
      adapter.sendCaptionStatus(status);
    }

    function handleIncomingCaptionStatus(cm) {
      const selfId = adapter.selfId();
      if (!cm?.from || cm.from === selfId) return;
      const st = String(cm.text || "").trim();
      if (!st || st === "off") peerCaptionStates.delete(cm.from);
      else peerCaptionStates.set(cm.from, { name: cm.name || adapter.getPeerName(cm.from), status: st });
      if (captionsEnabled) adapter.onRender();
    }

    function getUnsupportedCaptionPeersText() {
      const list = [];
      for (const [id, info] of peerCaptionStates.entries()) {
        if (info.status === "unsupported" || info.status === "blocked") {
          list.push(info.name || adapter.getPeerName(id));
        }
      }
      return list.join(", ");
    }

    function syncCaptionSttSettingsUI() {
      const box = document.getElementById("cfgCaptionSttFields");
      if (!box) return;
      const eng = cfg().captionEngine || "auto";
      box.style.display = (eng === "whisper" || isDirectSttConfigured()) ? "block" : "none";
    }

    function encodeMonoWav16k(chunks, inputSampleRate) {
      let totalLen = 0;
      for (const c of chunks) totalLen += c.length;
      if (!totalLen) return null;
      const merged = new Float32Array(totalLen);
      let offset = 0;
      for (const c of chunks) { merged.set(c, offset); offset += c.length; }
      const targetRate = 16000;
      const ratio = Math.max(1, inputSampleRate / targetRate);
      const outLen = Math.max(1, Math.floor(totalLen / ratio));
      const buf = new ArrayBuffer(44 + outLen * 2);
      const view = new DataView(buf);
      const writeStr = (pos, s) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)); };
      writeStr(0, "RIFF");
      view.setUint32(4, 36 + outLen * 2, true);
      writeStr(8, "WAVE");
      writeStr(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, targetRate, true);
      view.setUint32(28, targetRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, "data");
      view.setUint32(40, outLen * 2, true);
      let pos = 44;
      for (let i = 0; i < outLen; i++) {
        const srcIdx = Math.min(totalLen - 1, Math.floor(i * ratio));
        const s = Math.max(-1, Math.min(1, merged[srcIdx]));
        view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        pos += 2;
      }
      return new Blob([buf], { type: "audio/wav" });
    }

    async function transcribeSpeakerSegment(speakerId, speakerName, wavBlob) {
      const s = cfg();
      const endpoint = String(s.captionSttUrl || "").trim();
      if (!endpoint || !wavBlob || sttInFlightCount >= 3 || !captionsEnabled) return;
      sttInFlightCount += 1;
      try {
        const apiKey = String(s.captionSttKey || "").trim();
        const model = String(s.captionSttModel || "").trim();
        const rawLang = String(s.captionLang || "es-MX").trim();
        const shortLang = rawLang.includes("-") ? rawLang.split("-")[0] : rawLang;
        let res;
        if (adapter.proxyUrl) {
          const fd = new FormData();
          fd.append("endpoint", endpoint);
          fd.append("apiKey", apiKey);
          fd.append("model", model);
          fd.append("language", rawLang);
          fd.append("file", wavBlob, "speech.wav");
          res = await fetch(adapter.proxyUrl, { method: "POST", body: fd });
        } else if (/deepgram\.com|\/listen/i.test(endpoint)) {
          const url = new URL(endpoint);
          if (shortLang && !url.searchParams.has("language")) url.searchParams.set("language", shortLang);
          if (model && !url.searchParams.has("model")) url.searchParams.set("model", model);
          if (!url.searchParams.has("smart_format")) url.searchParams.set("smart_format", "true");
          const headers = { "Content-Type": "audio/wav" };
          if (apiKey) headers["Authorization"] = `Token ${apiKey}`;
          res = await fetch(url.toString(), { method: "POST", headers, body: wavBlob });
        } else {
          const fd = new FormData();
          fd.append("file", wavBlob, "speech.wav");
          if (model) fd.append("model", model);
          if (shortLang) fd.append("language", shortLang);
          fd.append("response_format", "json");
          const headers = apiKey ? { "Authorization": `Bearer ${apiKey}` } : {};
          res = await fetch(endpoint, { method: "POST", headers, body: fd });
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          captionErrorText = data?.error?.message || data?.error || data?.err_msg || `Error STT (${res.status})`;
          adapter.onRender();
          return;
        }
        const text = String(data?.text || data?.results?.channels?.[0]?.alternatives?.[0]?.transcript || "").trim();
        if (!text || text.length < 2) return;
        captionErrorText = "";
        adapter.sendCaption(speakerId, speakerName, text, Date.now());
      } catch (err) {
        captionErrorText = err?.message || "No se pudo contactar al servicio STT";
        adapter.onRender();
      } finally {
        sttInFlightCount = Math.max(0, sttInFlightCount - 1);
      }
    }

    function stopSpeakerSttMonitor(key) {
      const mon = speakerSttMonitors.get(key);
      if (!mon) return;
      speakerSttMonitors.delete(key);
      try { mon.proc?.disconnect(); } catch (_) { }
      try { mon.src?.disconnect(); } catch (_) { }
      try { mon.gain?.disconnect(); } catch (_) { }
    }

    function attachSpeakerSttMonitor(key, speakerId, speakerName, stream) {
      if (!stream || !stream.getAudioTracks?.().length) return;
      const track = stream.getAudioTracks()[0];
      const existing = speakerSttMonitors.get(key);
      if (existing && existing.track === track && existing.name === speakerName) return;
      stopSpeakerSttMonitor(key);
      try {
        if (!sttAudioCtx || sttAudioCtx.state === "closed") {
          sttAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (sttAudioCtx.state === "suspended") sttAudioCtx.resume().catch(() => { });
        const src = sttAudioCtx.createMediaStreamSource(new MediaStream([track]));
        const proc = sttAudioCtx.createScriptProcessor(2048, 1, 1);
        const gain = sttAudioCtx.createGain();
        gain.gain.value = 0;
        const preRoll = [];
        let chunks = [];
        let activeSamples = 0;
        let speaking = false;
        let silenceSince = 0;
        let speechStartedAt = 0;
        const sampleRate = sttAudioCtx.sampleRate || 48000;
        const flushSegment = () => {
          if (!chunks.length) return;
          const durMs = (activeSamples / sampleRate) * 1000;
          const captured = chunks;
          chunks = [];
          activeSamples = 0;
          speaking = false;
          speechStartedAt = 0;
          if (durMs < 380) return;
          const wav = encodeMonoWav16k(captured, sampleRate);
          if (wav) transcribeSpeakerSegment(speakerId, mon.name, wav);
        };
        const mon = { track, name: speakerName, src, proc, gain };
        proc.onaudioprocess = (ev) => {
          if (!isDirectSttActive() || track.readyState === "ended" || (key === "self" && !track.enabled)) {
            if (speaking) flushSegment();
            return;
          }
          const input = ev.inputBuffer.getChannelData(0);
          let sum = 0;
          for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
          const rms = Math.sqrt(sum / input.length);
          const copy = new Float32Array(input);
          const now = Date.now();
          if (!speaking) {
            preRoll.push(copy);
            if (preRoll.length > 8) preRoll.shift();
            if (rms > 0.015) {
              speaking = true;
              speechStartedAt = now;
              silenceSince = 0;
              chunks = preRoll.splice(0, preRoll.length);
              chunks.push(copy);
              activeSamples = chunks.reduce((a, b) => a + b.length, 0);
            }
          } else {
            chunks.push(copy);
            activeSamples += copy.length;
            if (rms > 0.012) silenceSince = 0;
            else if (!silenceSince) silenceSince = now;
            if ((silenceSince && now - silenceSince >= 650) || (now - speechStartedAt >= 6500)) {
              flushSegment();
            }
          }
        };
        src.connect(proc);
        proc.connect(gain);
        gain.connect(sttAudioCtx.destination);
        speakerSttMonitors.set(key, mon);
      } catch (_) { }
    }

    function syncDirectAudioSttMonitors() {
      if (!isDirectSttActive()) {
        for (const k of Array.from(speakerSttMonitors.keys())) stopSpeakerSttMonitor(k);
        return;
      }
      const keepKeys = new Set();
      const localStream = adapter.getLocalStream();
      const localAudioTrack = localStream?.getAudioTracks?.()[0];
      const selfId = adapter.selfId();
      if (localAudioTrack && localAudioTrack.enabled && selfId) {
        keepKeys.add("self");
        attachSpeakerSttMonitor("self", selfId, adapter.selfName(), localStream);
      }
      for (const item of adapter.getRemoteAudioEntries()) {
        if (item.audioStream) {
          keepKeys.add(item.id);
          attachSpeakerSttMonitor(item.id, item.id, item.name || adapter.getPeerName(item.id), item.audioStream);
        }
      }
      for (const k of Array.from(speakerSttMonitors.keys())) {
        if (!keepKeys.has(k)) stopSpeakerSttMonitor(k);
      }
    }

    function resolveCaptionSpeaker() {
      const localStream = adapter.getLocalStream();
      const aTrack = localStream?.getAudioTracks()[0] || null;
      const localUnmuted = Boolean(aTrack && aTrack.enabled);
      const now = Date.now();
      const localSpokeRecently = localUnmuted && (now - lastLocalSpeakingAt < 2600);
      if (!localSpokeRecently && lastRemoteCaptionSpeaker && (now - lastRemoteCaptionSpeaker.at < 3500)) {
        return { id: lastRemoteCaptionSpeaker.id, name: lastRemoteCaptionSpeaker.name, isRemote: true };
      }
      return { id: adapter.selfId(), name: adapter.selfName(), isRemote: false };
    }

    function shouldEmitLocalCaptionResult(spk) {
      if (isDirectSttActive()) return false;
      const localStream = adapter.getLocalStream();
      const aTrack = localStream?.getAudioTracks()[0] || null;
      const localUnmuted = Boolean(aTrack && aTrack.enabled);
      if (!captionsEnabled && roomCaptionsActive) return localUnmuted;
      if (!localUnmuted && adapter.hasOtherPeers()) return Boolean(spk?.isRemote);
      return true;
    }

    function stopSpeechRecognizerEngine() {
      interimCaptionText = "";
      interimCaptionAuthor = "";
      clearTimeout(speechRecRestartTimer);
      speechRecRestartTimer = null;
      clearInterval(speechRecWatchdogTimer);
      speechRecWatchdogTimer = null;
      if (speechRec) {
        try { speechRec.onend = null; speechRec.onerror = null; speechRec.stop(); } catch (_) { }
        speechRec = null;
      }
      if (!captionsEnabled && !roomCaptionsActive) reportLocalCaptionStatus("off");
    }

    function scheduleSpeechRecRestart(delayMs = speechRecRetryDelayMs) {
      clearTimeout(speechRecRestartTimer);
      speechRecRestartTimer = setTimeout(() => {
        speechRecRestartTimer = null;
        if (!(captionsEnabled || roomCaptionsActive) || isDirectSttActive()) return;
        if (speechRec) {
          try { speechRec.start(); speechRecRetryDelayMs = 200; return; } catch (_) { }
        }
        stopSpeechRecognizerEngine();
        startSpeechRecognizerEngine(speechRecBgMode);
      }, delayMs);
    }

    function startSpeechRecognizerEngine(backgroundMode = false) {
      speechRecBgMode = Boolean(backgroundMode);
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        reportLocalCaptionStatus("unsupported");
        if (!backgroundMode) adapter.showToast("Tu navegador no soporta subtítulos por voz; configura Whisper en Configuración", true);
        return false;
      }
      if (speechRec) return true;
      try {
        captionErrorText = "";
        speechRec = new SR();
        speechRec.lang = cfg().captionLang || "es-MX";
        speechRec.continuous = true;
        speechRec.interimResults = true;
        speechRec.onstart = () => {
          speechRecRetryDelayMs = 200;
          reportLocalCaptionStatus("listening");
        };
        speechRec.onresult = (event) => {
          captionErrorText = "";
          speechRecRetryDelayMs = 200;
          let interim = "";
          const spk = resolveCaptionSpeaker();
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const res = event.results[i];
            const transcript = (res[0]?.transcript || "").trim();
            if (!transcript) continue;
            if (res.isFinal) {
              if (shouldEmitLocalCaptionResult(spk)) {
                adapter.sendCaption(spk.id, spk.name, transcript, Date.now());
              }
            } else {
              interim += (interim ? " " : "") + transcript;
            }
          }
          if (captionsEnabled && shouldEmitLocalCaptionResult(spk)) {
            interimCaptionText = interim;
            interimCaptionAuthor = spk.name;
            adapter.onRender();
          }
        };
        speechRec.onerror = (ev) => {
          if (ev.error === "no-speech" || ev.error === "aborted") {
            if (captionsEnabled || roomCaptionsActive) scheduleSpeechRecRestart(250);
            return;
          }
          if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
            reportLocalCaptionStatus("blocked");
            if (backgroundMode && !captionsEnabled) { stopSpeechRecognizerEngine(); return; }
            captionErrorText = "Permiso de micrófono o servicio de voz bloqueado por el navegador.";
            stopLiveCaptions();
            adapter.showToast("Permite acceso al micrófono para subtítulos en vivo", true);
          } else if (ev.error === "network") {
            reportLocalCaptionStatus("unsupported");
            stopSpeechRecognizerEngine();
            if (!backgroundMode || captionsEnabled) {
              captionErrorText = "Este navegador no pudo conectarse al servicio de reconocimiento de voz (usa Chrome, Edge o configura Whisper en ⚙️).";
              adapter.onRender();
            }
          } else if (ev.error === "audio-capture") {
            reportLocalCaptionStatus("blocked");
            stopSpeechRecognizerEngine();
            if (!backgroundMode || captionsEnabled) {
              captionErrorText = "No se detectó micrófono disponible para transcripción.";
              adapter.onRender();
            }
          }
        };
        speechRec.onend = () => {
          if ((captionsEnabled || roomCaptionsActive) && !isDirectSttActive() && speechRec) {
            speechRecRetryDelayMs = Math.min(2000, speechRecRetryDelayMs + 150);
            scheduleSpeechRecRestart(speechRecRetryDelayMs);
          }
        };
        speechRec.start();
        clearInterval(speechRecWatchdogTimer);
        speechRecWatchdogTimer = setInterval(() => {
          if (!(captionsEnabled || roomCaptionsActive) || isDirectSttActive()) return;
          if (!speechRec && !speechRecRestartTimer) startSpeechRecognizerEngine(speechRecBgMode);
        }, 2500);
        return true;
      } catch (err) {
        speechRec = null;
        if (!backgroundMode) adapter.showToast("No se pudo iniciar subtítulos: " + err.message, true);
        return false;
      }
    }

    function syncRoomCaptionsState(enabled, fromControl) {
      const next = Boolean(enabled);
      if (next === roomCaptionsActive && !(fromControl && next && !speechRec)) return;
      roomCaptionsActive = next;
      if (next && !captionsEnabled && !isDirectSttActive() && !speechRec) {
        startSpeechRecognizerEngine(true);
      } else if (!next && !captionsEnabled && speechRec) {
        stopSpeechRecognizerEngine();
      }
    }

    function maybeEnsureBackgroundSpeechCaptions() {
      if (roomCaptionsActive && !captionsEnabled && !isDirectSttActive() && !speechRec) {
        startSpeechRecognizerEngine(true);
      }
    }

    function handleIncomingCaption(cm) {
      if (!cm?.text) return;
      const norm = String(cm.text).trim().toLowerCase().replace(/\s+/g, " ");
      const dedupKey = `${cm.from || ""}|${norm}`;
      const now = Date.now();
      const prevAt = recentCaptionsDedup.get(dedupKey) || 0;
      if (now - prevAt < 4000) return;
      recentCaptionsDedup.set(dedupKey, now);
      if (recentCaptionsDedup.size > 40) {
        for (const [k, ts] of recentCaptionsDedup.entries()) {
          if (now - ts > 8000) recentCaptionsDedup.delete(k);
        }
      }
      captionErrorText = "";
      const selfId = adapter.selfId();
      const name = cm.from === selfId ? `${adapter.selfName()} (Tú)` : (cm.name || adapter.getPeerName(cm.from));
      adapter.pushLogAndMinute(name, cm.text, cm.ts || now);
      adapter.onRender();
    }

    function startLiveCaptions() {
      captionsEnabled = true;
      captionErrorText = "";
      if (isDirectSttActive()) {
        stopSpeechRecognizerEngine();
        reportLocalCaptionStatus("whisper");
        syncDirectAudioSttMonitors();
      } else if (!startSpeechRecognizerEngine(false)) {
        captionsEnabled = false;
        adapter.onRender();
        return;
      }
      adapter.onToggleUI(true, isDirectSttActive());
      adapter.onRender();
      adapter.showToast(isDirectSttActive() ? "🎙️ Subtítulos Whisper activos" : "💬 Subtítulos en vivo activados", false);
      if (adapter.canModerate()) {
        roomCaptionsActive = true;
        adapter.sendCaptionSync(true);
      }
    }

    function stopLiveCaptions() {
      captionsEnabled = false;
      captionErrorText = "";
      const shouldSyncRoomOff = adapter.canModerate() && roomCaptionsActive;
      if (shouldSyncRoomOff) roomCaptionsActive = false;
      stopSpeechRecognizerEngine();
      syncDirectAudioSttMonitors();
      if (!captionsEnabled && !roomCaptionsActive) reportLocalCaptionStatus("off");
      adapter.onToggleUI(false, false);
      adapter.onRender();
      if (shouldSyncRoomOff) adapter.sendCaptionSync(false);
    }

    return {
      isDirectSttActive,
      isEnabled: () => captionsEnabled,
      getBarState: () => ({
        enabled: captionsEnabled,
        directStt: isDirectSttActive(),
        lang: speechRec?.lang || cfg().captionLang || "es-MX",
        errorText: captionErrorText,
        interimText: interimCaptionText,
        interimAuthor: interimCaptionAuthor,
        unsupportedPeers: getUnsupportedCaptionPeersText(),
      }),
      getSpeechLang: () => speechRec?.lang || cfg().captionLang || "es-MX",
      getErrorText: () => captionErrorText,
      getInterimText: () => interimCaptionText,
      getInterimAuthor: () => interimCaptionAuthor,
      getUnsupportedCaptionPeersText,
      syncCaptionSttSettingsUI,
      syncDirectAudioSttMonitors,
      stopSpeakerSttMonitor,
      syncRoomCaptionsState,
      maybeEnsureBackgroundSpeechCaptions,
      handleIncomingCaption,
      handleIncomingCaptionStatus,
      startLiveCaptions,
      stopLiveCaptions,
      noteLocalSpeaking: () => { lastLocalSpeakingAt = Date.now(); },
      noteRemoteSpeaker: (id, name) => {
        if (id) lastRemoteCaptionSpeaker = { id, name: name || adapter.getPeerName(id), at: Date.now() };
      },
      removePeer: (peerId) => {
        stopSpeakerSttMonitor(peerId);
        peerCaptionStates.delete(peerId);
      },
      resetRoomState: () => {
        roomCaptionsActive = false;
        lastRemoteCaptionSpeaker = null;
        peerCaptionStates.clear();
        lastSentCaptionStatus = "";
        for (const k of Array.from(speakerSttMonitors.keys())) stopSpeakerSttMonitor(k);
        if (!captionsEnabled) stopSpeechRecognizerEngine();
      },
      handleLanguageChange: () => {
        if (captionsEnabled) { stopLiveCaptions(); startLiveCaptions(); }
        else if (roomCaptionsActive && speechRec) { stopSpeechRecognizerEngine(); startSpeechRecognizerEngine(true); }
      },
      handleEngineSettingsChange: () => {
        syncCaptionSttSettingsUI();
        if (captionsEnabled) { stopLiveCaptions(); startLiveCaptions(); }
      },
    };
  };

  window.bindIzeriCaptionSettings = function bindIzeriCaptionSettings(els, getSettings, saveSettings, ctrl) {
    if (els.cfgCaptionLang) {
      els.cfgCaptionLang.onchange = () => {
        getSettings().captionLang = els.cfgCaptionLang.value || "es-MX";
        saveSettings();
        ctrl.handleLanguageChange();
      };
    }
    if (els.cfgCaptionEngine) {
      els.cfgCaptionEngine.onchange = () => {
        getSettings().captionEngine = els.cfgCaptionEngine.value || "auto";
        saveSettings();
        ctrl.handleEngineSettingsChange();
      };
    }
    if (els.cfgCaptionSttPreset) {
      els.cfgCaptionSttPreset.onchange = () => {
        const presets = {
          whispercpp: { url: "http://127.0.0.1:8080/inference", model: "" },
          openai: { url: "https://api.openai.com/v1/audio/transcriptions", model: "whisper-1" },
          groq: { url: "https://api.groq.com/openai/v1/audio/transcriptions", model: "whisper-large-v3-turbo" },
          deepgram: { url: "https://api.deepgram.com/v1/listen?model=nova-2", model: "nova-2" },
        };
        const p = presets[els.cfgCaptionSttPreset.value];
        if (!p) return;
        const s = getSettings();
        s.captionSttUrl = p.url;
        s.captionSttModel = p.model;
        s.captionEngine = "whisper";
        if (els.cfgCaptionSttUrl) els.cfgCaptionSttUrl.value = p.url;
        if (els.cfgCaptionSttModel) els.cfgCaptionSttModel.value = p.model;
        if (els.cfgCaptionEngine) els.cfgCaptionEngine.value = "whisper";
        saveSettings();
        ctrl.handleEngineSettingsChange();
      };
    }
    for (const [el, key] of [
      [els.cfgCaptionSttUrl, "captionSttUrl"],
      [els.cfgCaptionSttModel, "captionSttModel"],
      [els.cfgCaptionSttKey, "captionSttKey"],
    ]) {
      if (el) {
        el.onchange = () => {
          getSettings()[key] = el.value.trim();
          saveSettings();
          ctrl.handleEngineSettingsChange();
        };
      }
    }
  };
})();
