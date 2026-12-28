  // --- E2E-Encrypted Real-Time Collaboration (Live Typing + Collaborator Cursors via WSS + BroadcastChannel) ---
  const PEER_COLORS = ['#098842', '#1d5fb8', '#7a1e48', '#b45309', '#6b21a8', '#0f766e', '#c62828'];
  const rt = {
    clientId: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    ws: null,
    bc: null,
    key: null,
    topic: '',
    pingTimer: null,
    reconnTimer: null,
    sendTimer: null,
    peers: new Map(), // clientId -> { login, color, file, line, col, lastSeen }
    applyingRemote: false,
    myColor: PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)],
  };

  function encodeMqttStr(str) {
    const b = new TextEncoder().encode(str);
    const out = new Uint8Array(2 + b.length);
    out[0] = (b.length >> 8) & 0xff; out[1] = b.length & 0xff;
    out.set(b, 2);
    return out;
  }
  function encodeVarLen(len) {
    const out = [];
    let x = len;
    do { let d = x % 128; x = Math.floor(x / 128); if (x > 0) d |= 128; out.push(d); } while (x > 0);
    return new Uint8Array(out);
  }
  function concatBytes(...arrs) {
    const total = arrs.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  }
  function mqttConnectPkt(clientId) {
    const vh = concatBytes(encodeMqttStr('MQTT'), new Uint8Array([4, 2, 0, 45]));
    const pl = encodeMqttStr(clientId);
    const rem = concatBytes(vh, pl);
    return concatBytes(new Uint8Array([0x10]), encodeVarLen(rem.length), rem);
  }
  function mqttSubscribePkt(pktId, topic) {
    const rem = concatBytes(new Uint8Array([(pktId >> 8) & 0xff, pktId & 0xff]), encodeMqttStr(topic), new Uint8Array([0]));
    return concatBytes(new Uint8Array([0x82]), encodeVarLen(rem.length), rem);
  }
  function mqttPublishPkt(topic, payloadBytes) {
    const rem = concatBytes(encodeMqttStr(topic), payloadBytes);
    return concatBytes(new Uint8Array([0x30]), encodeVarLen(rem.length), rem);
  }

  // Hardened AES-256-GCM with AAD binding + Replay Protection + Participant Verification
  function rtRandomHex(n = 12) {
    const b = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  async function rtEncrypt(obj) {
    if (!rt.key) return null;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = new TextEncoder().encode(rt.aad || rt.topic || '');
    const pt = new TextEncoder().encode(JSON.stringify(obj));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, rt.key, pt));
    return concatBytes(iv, ct);
  }
  async function rtDecrypt(buf) {
    if (!rt.key || buf.length < 28) return null;
    try {
      const iv = buf.slice(0, 12);
      const ct = buf.slice(12);
      const aad = new TextEncoder().encode(rt.aad || rt.topic || '');
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, rt.key, ct);
      return JSON.parse(new TextDecoder().decode(pt));
    } catch (_) { return null; }
  }

  function disconnectRealtime() {
    clearInterval(rt.pingTimer); clearTimeout(rt.reconnTimer); clearInterval(rt.certRenewTimer);
    if (rt.ws) { try { rt.ws.close(); } catch (_) {} rt.ws = null; }
    if (rt.bc) { try { rt.bc.close(); } catch (_) {} rt.bc = null; }
    rt.peers.clear();
    if (rt.seenNonces) rt.seenNonces.clear();
    if (rt.lastSeqByClient) rt.lastSeqByClient.clear();
    if (rt.clientIdOwner) rt.clientIdOwner.clear();
    renderLivePeers();
    renderRemoteCursors();
  }

  function renderLivePeers() {
    const box = $('live-peers');
    if (!box) return;
    const now = Date.now();
    for (const [id, p] of Array.from(rt.peers.entries())) {
      if (now - p.lastSeen > 35000) rt.peers.delete(id);
    }
    const online = Array.from(rt.peers.values());
    box.textContent = '';
    if (!online.length) {
      if (rt.ws && rt.ws.readyState === 1) {
        const wrap = document.createElement('span');
        wrap.style.cssText = 'font-size:11px;color:var(--text-3);display:inline-flex;align-items:center;gap:4px;';
        const dot = document.createElement('span');
        dot.className = 'peer-dot';
        wrap.appendChild(dot);
        wrap.appendChild(document.createTextNode('En direct'));
        box.appendChild(wrap);
      }
      return;
    }
    const dot = document.createElement('span');
    dot.className = 'peer-dot';
    dot.title = 'Synchronisation en direct chiffrée active';
    box.appendChild(dot);
    for (const p of online.slice(0, 5)) {
      const chip = document.createElement('span');
      chip.className = 'peer-chip';
      chip.style.background = safeHexColor(p.color);
      chip.title = `@${p.login} sur ${p.file || 'projet'}`;
      chip.textContent = `@${p.login}`;
      box.appendChild(chip);
    }
  }

  function measureMonoCharWidth() {
    const probe = document.createElement('span');
    probe.style.cssText = `position:fixed;visibility:hidden;font-family:var(--font-mono);font-size:${codeFontSize}px;white-space:pre;`;
    probe.textContent = 'MMMMMMMMMM';
    document.body.appendChild(probe);
    const w = probe.getBoundingClientRect().width / 10;
    probe.remove();
    return w || codeFontSize * 0.6;
  }

  function renderRemoteCursors() {
    const layer = $('remote-cursors-layer');
    if (!layer) return;
    layer.innerHTML = '';
    if (!state.activeFile) return;
    const ed = $('code-editor');
    const lineH = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.5);
    const charW = measureMonoCharWidth();
    const hl = $('code-highlight');
    const now = Date.now();
    for (const [id, p] of rt.peers.entries()) {
      if (now - p.lastSeen > 25000 || p.file !== state.activeFile) continue;
      const lineIdx = Math.max(0, (Number(p.line) || 1) - 1);
      const hlKid = hl && hl.children[lineIdx];
      const top = hlKid ? hlKid.offsetTop : (8 + lineIdx * lineH);
      const left = 10 + Math.max(0, p.col) * charW;
      const caret = document.createElement('div');
      caret.className = 'remote-caret';
      caret.style.left = `${left}px`;
      caret.style.top = `${top}px`;
      caret.style.height = `${lineH}px`;
      const safeCol = safeHexColor(p.color);
      caret.style.background = safeCol;
      const tag = document.createElement('div');
      tag.className = 'remote-tag';
      tag.style.background = safeCol;
      tag.textContent = `@${p.login}`;
      caret.appendChild(tag);
      layer.appendChild(caret);
    }
  }

  function applyRemoteTextSmart(newText) {
    const ed = $('code-editor');
    const oldText = ed.value;
    if (oldText === newText) return;
    const selStart = ed.selectionStart;
    const selEnd = ed.selectionEnd;
    let pref = 0;
    const minLen = Math.min(oldText.length, newText.length);
    while (pref < minLen && oldText[pref] === newText[pref]) pref++;
    let oldEnd = oldText.length, newEnd = newText.length;
    while (oldEnd > pref && newEnd > pref && oldText[oldEnd - 1] === newText[newEnd - 1]) { oldEnd--; newEnd--; }
    const delta = newEnd - oldEnd;
    const adj = (pos) => (pos <= pref ? pos : pos >= oldEnd ? Math.max(pref, pos + delta) : pref);
    rt.applyingRemote = true;
    const shell = _shellEl || $('code-shell');
    const st = shell ? shell.scrollTop : 0, sl = shell ? shell.scrollLeft : 0;
    ed.value = newText;
    if (document.activeElement === ed) ed.setSelectionRange(adj(selStart), adj(selEnd));
    renderWebEditor();
    if (shell) { shell.scrollTop = st; shell.scrollLeft = sl; }
    rt.applyingRemote = false;
  }

  // Persistent anti-replay store across reconnects/reloads (sessionStorage, capped to 400 nonces)
  function loadRtReplayState(topic) {
    const key = `lnc_rt_replay_${topic}`;
    try {
      const raw = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (raw && Array.isArray(raw.nonces) && Array.isArray(raw.seqs)) {
        return { nonces: new Set(raw.nonces.slice(-400)), seqs: new Map(raw.seqs) };
      }
    } catch (_) {}
    return { nonces: new Set(), seqs: new Map() };
  }
  function saveRtReplayState(topic, nonces, seqs) {
    if (!topic) return;
    try {
      sessionStorage.setItem(`lnc_rt_replay_${topic}`, JSON.stringify({
        nonces: Array.from(nonces).slice(-400),
        seqs: Array.from(seqs.entries()).slice(-100),
      }));
    } catch (_) {}
  }

  const RT_CERT_POS_CACHE_MS = 45_000; // 45s positive cache cap (30-60s)
  const RT_CERT_NEG_CACHE_MS = 45_000; // 45s negative cache to prevent /api/rt/verify flooding
  const RT_CERT_NEG_MAX = 200;

  async function verifyPeerCertViaWorker(certStr, certSig) {
    if (!certStr || !certSig) return null;
    if (!rt.verifiedCerts) rt.verifiedCerts = new Map();
    if (!rt.negCerts) rt.negCerts = new Map();
    const now = Date.now();
    const negExp = rt.negCerts.get(certSig);
    if (negExp && now < negExp) return null;
    if (negExp) rt.negCerts.delete(certSig);

    const cached = rt.verifiedCerts.get(certSig);
    if (cached) {
      if (cached.valid && now < cached.cacheUntil && now < cached.cert.exp) return cached;
      rt.verifiedCerts.delete(certSig);
    }
    const cacheNegative = () => {
      rt.negCerts.set(certSig, Date.now() + RT_CERT_NEG_CACHE_MS);
      if (rt.negCerts.size > RT_CERT_NEG_MAX) rt.negCerts.delete(rt.negCerts.keys().next().value);
    };
    try {
      const hdrs = { 'Content-Type': 'application/json' };
      if (state.csrfToken) hdrs['X-LaTeXNC-CSRF'] = state.csrfToken;
      const r = await fetch('/api/rt/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: hdrs,
        body: JSON.stringify({ certStr, certSig }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || !d.valid || !d.cert || !d.cert.pubJwk) {
        cacheNegative();
        return null;
      }
      const pubKey = await crypto.subtle.importKey('jwk', d.cert.pubJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const entry = { valid: true, cert: d.cert, pubKey, cacheUntil: Math.min(d.cert.exp, Date.now() + RT_CERT_POS_CACHE_MS) };
      rt.verifiedCerts.set(certSig, entry);
      if (rt.verifiedCerts.size > 100) rt.verifiedCerts.delete(rt.verifiedCerts.keys().next().value);
      return entry;
    } catch (_) {
      cacheNegative();
      return null;
    }
  }

  async function handleRealtimeMessage(envelope) {
    if (!envelope || typeof envelope !== 'object') return;
    const { payloadStr, sig, certStr, certSig } = envelope;
    if (typeof payloadStr !== 'string' || typeof sig !== 'string' || typeof certStr !== 'string' || typeof certSig !== 'string') return;

    // 1) Verify Worker-signed identity & role certificate (45s pos/neg cache, live ban & permission check)
    const verified = await verifyPeerCertViaWorker(certStr, certSig);
    if (!verified || !verified.cert || !verified.pubKey) return;
    if (rt.repoKey && verified.cert.repo !== rt.repoKey) return;
    if (Date.now() > verified.cert.exp) return;

    // 2) Verify ECDSA P-256 signature over payloadStr using the certified peer public key
    try {
      const sigBytes = b64ToBytes(sig);
      const okSig = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        verified.pubKey,
        sigBytes,
        new TextEncoder().encode(payloadStr),
      );
      if (!okSig) return;
    } catch (_) { return; }

    let msg = null;
    try { msg = JSON.parse(payloadStr); } catch (_) { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.clientId !== 'string' || !msg.clientId || msg.clientId === rt.clientId) return;

    // 3) Strict clientId <-> certified identity binding (prevents malicious peer from hijacking clientId or poisoning seq!)
    const peerLogin = String(verified.cert.login || '').trim();
    const certIdentity = String(verified.cert.userId || peerLogin.toLowerCase());
    if (!peerLogin || !certIdentity) return;
    if (!rt.clientIdOwner) rt.clientIdOwner = new Map();
    const boundOwner = rt.clientIdOwner.get(msg.clientId);
    if (boundOwner && boundOwner !== certIdentity) return;

    // 4) Mandatory persistent anti-replay checks (timestamp ±60s, mandatory nonce >= 16 chars, mandatory monotonic seq bound to certIdentity:clientId)
    const now = Date.now();
    if (typeof msg.ts !== 'number' || Math.abs(now - msg.ts) > 60000) return;
    if (typeof msg.nonce !== 'string' || msg.nonce.length < 16) return;
    if (typeof msg.seq !== 'number' || !Number.isInteger(msg.seq) || msg.seq <= 0) return;
    if (!rt.seenNonces) rt.seenNonces = new Set();
    if (!rt.lastSeqByClient) rt.lastSeqByClient = new Map();
    if (rt.seenNonces.has(msg.nonce)) return;
    const seqKey = `${certIdentity}:${msg.clientId}`;
    const prevSeq = rt.lastSeqByClient.get(seqKey) || 0;
    if (msg.seq <= prevSeq) return;
    if (!boundOwner) rt.clientIdOwner.set(msg.clientId, certIdentity);
    rt.seenNonces.add(msg.nonce);
    if (rt.seenNonces.size > 400) rt.seenNonces.delete(rt.seenNonces.values().next().value);
    rt.lastSeqByClient.set(seqKey, msg.seq);
    saveRtReplayState(rt.topic, rt.seenNonces, rt.lastSeqByClient);

    // 5) Authoritative identity & role come EXCLUSIVELY from the Worker-signed certificate
    const isAuthorizedWriter = verified.cert.role === 'write';
    if (msg.type === 'leave') {
      rt.peers.delete(msg.clientId);
      renderLivePeers(); renderRemoteCursors();
      return;
    }
    rt.peers.set(msg.clientId, {
      login: peerLogin,
      color: safeHexColor(msg.color),
      file: String(msg.file || ''),
      line: Number(msg.line) || 1,
      col: Number(msg.col) || 0,
      lastSeen: now,
    });
    renderLivePeers();
    if (msg.type === 'patch' && isAuthorizedWriter && msg.file === state.activeFile && typeof msg.text === 'string') {
      applyRemoteTextSmart(msg.text);
      if (state.fileCache.has(msg.file)) {
        const c = state.fileCache.get(msg.file);
        state.fileCache.set(msg.file, { ...c, text: msg.text });
      }
    } else if (msg.type === 'tree_changed' && isAuthorizedWriter) {
      refreshProjectFiles(false);
    } else if (msg.type === 'review_sync' && isAuthorizedWriter) {
      if (typeof window.lncOnReviewRemote === 'function') window.lncOnReviewRemote(msg, peerLogin);
    }
    renderRemoteCursors();
  }

  async function rtBroadcast(payload) {
    if (!rt.topic || !state.user || !rt.signPrivKey || !rt.certStr || !rt.certSig) return;
    rt.seq = (rt.seq || 0) + 1;
    const full = {
      ...payload,
      clientId: rt.clientId,
      color: safeHexColor(rt.myColor),
      seq: rt.seq,
      nonce: rtRandomHex(12),
      ts: Date.now(),
    };
    const payloadStr = JSON.stringify(full);
    const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, rt.signPrivKey, new TextEncoder().encode(payloadStr));
    const envelope = { payloadStr, sig: bytesToBase64(new Uint8Array(sigBuf)), certStr: rt.certStr, certSig: rt.certSig };
    if (rt.bc) { try { rt.bc.postMessage(envelope); } catch (_) {} }
    if (rt.ws && rt.ws.readyState === 1 && rt.key) {
      const enc = await rtEncrypt(envelope);
      if (enc) { try { rt.ws.send(mqttPublishPkt(rt.topic, enc)); } catch (_) {} }
    }
  }

  function getWebCursorLineCol() {
    const ed = $('code-editor');
    const pre = ed.value.slice(0, ed.selectionStart || 0).split('\n');
    return { line: pre.length, col: pre[pre.length - 1].length };
  }

  function scheduleRealtimeBroadcast(includeText) {
    if (rt.applyingRemote || !state.activeFile) return;
    clearTimeout(rt.sendTimer);
    rt.sendTimer = setTimeout(() => {
      const { line, col } = getWebCursorLineCol();
      rtBroadcast(includeText
        ? { type: 'patch', file: state.activeFile, text: getEditorFullText(), line, col }
        : { type: 'cursor', file: state.activeFile, line, col });
    }, includeText ? 65 : 90);
  }

  async function loadOrCreateRepoRealtimeKey(owner, repoName, canWrite) {
    const keyPath = `${repoApi({ owner, repo: repoName })}/contents/.latexnc-rt-key.json`;
    const res = await gh(keyPath, { okStatuses: [404] });
    if (res.status === 200 && res.json && res.json.content) {
      const parsed = JSON.parse(b64ToUtf8(res.json.content));
      if (parsed && parsed.room && parsed.keyB64) {
        return { room: parsed.room, keyBytes: b64ToBytes(parsed.keyB64), ver: parsed.ver || 1, sha: res.json.sha };
      }
    }
    if (!canWrite) return null;
    // Generate cryptographically random 256-bit AES key + unpredictable 128-bit MQTT room ID
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const room = rtRandomHex(16);
    const payload = { v: 2, ver: 1, room, keyB64: bytesToBase64(keyBytes), createdAt: new Date().toISOString() };
    const putRes = await gh(keyPath, {
      method: 'PUT',
      okStatuses: [409, 422],
      body: { message: 'Init encrypted realtime session key', content: utf8ToB64(JSON.stringify(payload)) },
    });
    if (putRes && (putRes.status === 409 || putRes.status === 422)) {
      const retry = await gh(keyPath, { okStatuses: [404] });
      if (retry && retry.status === 200 && retry.json && retry.json.content) {
        const p2 = JSON.parse(b64ToUtf8(retry.json.content));
        if (p2 && p2.room && p2.keyB64) {
          return { room: p2.room, keyBytes: b64ToBytes(p2.keyB64), ver: p2.ver || 1, sha: retry.json.sha };
        }
      }
      return null;
    }
    if (putRes && putRes.status >= 200 && putRes.status < 300) {
      return { room, keyBytes, ver: 1 };
    }
    return null;
  }

  async function connectRealtimeForRepo(repoObj) {
    disconnectRealtime();
    const owner = (repoObj && repoObj.owner) || state.org;
    const repoName = (repoObj && repoObj.repo) || repoObj;
    if (!owner || !repoName || !window.crypto || !crypto.subtle) return;
    try {
      rt.seq = 0;
      rt.repoKey = `${owner.toLowerCase()}/${repoName.toLowerCase()}`;
      rt.verifiedCerts = new Map();
      rt.negCerts = new Map();
      rt.clientIdOwner = new Map();
      rt.signPrivKey = null;
      rt.certStr = '';
      rt.certSig = '';

      // Generate NON-EXTRACTABLE ephemeral ECDSA P-256 keypair (extractable: false) & short-lived (7 min) Worker cert
      {
        const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
        const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
        const fetchCert = async () => {
          const hdrs = { 'Content-Type': 'application/json' };
          if (state.csrfToken) hdrs['X-LaTeXNC-CSRF'] = state.csrfToken;
          const tRes = await fetch('/api/rt/ticket', {
            method: 'POST',
            credentials: 'same-origin',
            headers: hdrs,
            body: JSON.stringify({ owner, repo: repoName, pubJwk }),
          });
          const tData = await tRes.json().catch(() => null);
          if (!tRes.ok || !tData || !tData.ok || !tData.certStr || !tData.certSig) return false;
          rt.certStr = tData.certStr;
          rt.certSig = tData.certSig;
          return true;
        };
        if (!(await fetchCert())) return;
        rt.signPrivKey = kp.privateKey;
        // Transparently renew short-lived 7-minute cert every 5 minutes so active sessions never drop
        clearInterval(rt.certRenewTimer);
        rt.certRenewTimer = setInterval(() => {
          if (state.activeRepo && state.activeRepo.repo === repoName) fetchCert().catch(() => {});
        }, 5 * 60 * 1000);
      }

      const keyRec = await loadOrCreateRepoRealtimeKey(owner, repoName, Boolean(repoObj && repoObj.canWrite));
      if (!keyRec) return;
      rt.topic = `latexnc/rt2/${keyRec.room}`;
      const persisted = loadRtReplayState(rt.topic);
      rt.seenNonces = persisted.nonces;
      rt.lastSeqByClient = persisted.seqs;
      rt.aad = `${owner.toLowerCase()}/${repoName.toLowerCase()}:${rt.topic}:v${keyRec.ver}`;
      rt.key = await crypto.subtle.importKey('raw', keyRec.keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

      if (typeof BroadcastChannel !== 'undefined') {
        rt.bc = new BroadcastChannel(rt.topic);
        rt.bc.onmessage = (ev) => handleRealtimeMessage(ev.data);
      }

      const openWs = () => {
        if (!state.activeRepo || state.activeRepo.repo !== repoName) return;
        try {
          const ws = new WebSocket('wss://broker.emqx.io:8084/mqtt', 'mqtt');
          ws.binaryType = 'arraybuffer';
          rt.ws = ws;
          ws.onopen = () => {
            ws.send(mqttConnectPkt(`lnc_${rt.clientId}`));
          };
          ws.onmessage = async (ev) => {
            const bytes = new Uint8Array(ev.data);
            if (!bytes.length) return;
            const pktType = bytes[0] >> 4;
            if (pktType === 2) { // CONNACK -> subscribe & announce presence
              ws.send(mqttSubscribePkt(1, rt.topic));
              renderLivePeers();
              const { line, col } = getWebCursorLineCol();
              rtBroadcast({ type: 'presence', file: state.activeFile || '', line, col });
              clearInterval(rt.pingTimer);
              rt.pingTimer = setInterval(() => {
                if (ws.readyState === 1) {
                  ws.send(new Uint8Array([0xc0, 0x00]));
                  const lc = getWebCursorLineCol();
                  rtBroadcast({ type: 'presence', file: state.activeFile || '', line: lc.line, col: lc.col });
                }
                renderLivePeers();
              }, 18000);
            } else if (pktType === 3) { // PUBLISH
              let idx = 1, mult = 1, remLen = 0, b = 0;
              do { b = bytes[idx++]; remLen += (b & 127) * mult; mult *= 128; } while ((b & 128) && idx < bytes.length);
              const tLen = (bytes[idx] << 8) | bytes[idx + 1];
              const payloadStart = idx + 2 + tLen + ((bytes[0] & 0x06) ? 2 : 0);
              const payload = bytes.slice(payloadStart, idx + remLen);
              const msg = await rtDecrypt(payload);
              if (msg) handleRealtimeMessage(msg);
            }
          };
          ws.onclose = () => {
            clearInterval(rt.pingTimer);
            renderLivePeers();
            if (state.activeRepo && state.activeRepo.repo === repoName) {
              rt.reconnTimer = setTimeout(openWs, 3500);
            }
          };
        } catch (_) {}
      };
      openWs();
    } catch (_) {}
  }
  window.addEventListener('beforeunload', () => { rtBroadcast({ type: 'leave' }); });

  const natCmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  function saveTreeCollapseState() {
    if (!state.activeRepo) return;
    try { localStorage.setItem(`latexnc_web_tree_${state.activeRepo.repo}`, JSON.stringify(Array.from(state.collapsedFolders))); } catch (_) {}
  }
  function loadTreeCollapseState() {
    state.collapsedFolders = new Set();
    if (!state.activeRepo) return;
    try {
      const raw = localStorage.getItem(`latexnc_web_tree_${state.activeRepo.repo}`);
      if (raw) JSON.parse(raw).forEach((p) => state.collapsedFolders.add(p));
    } catch (_) {}
  }

  function expandParentsOf(filePath) {
    const parts = String(filePath || '').split('/');
    let cur = '';
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      state.collapsedFolders.delete(cur);
    }
    saveTreeCollapseState();
  }

  function validateTreeName(name, siblings = [], exclude = '') {
    if (!name || !name.trim()) return 'Le nom ne peut pas être vide.';
    if (name !== name.trim()) return 'Le nom ne peut pas commencer ni finir par un espace.';
    if (name.length > 150) return 'Le nom est trop long (max 150 caractères).';
    if (name === '.' || name === '..' || /[/\\\x00-\x1F\x7F]/.test(name)) return 'Le nom contient des caractères non autorisés.';
    const low = name.toLowerCase();
    const ex = String(exclude || '').toLowerCase();
    if (siblings.some((s) => s.toLowerCase() !== ex && s.toLowerCase() === low)) {
      return 'Un fichier ou dossier avec ce nom existe déjà dans ce dossier.';
    }
    return '';
  }

  function jumpWebToLine(lineNum, hintWord = '') {
    if (!lineNum || lineNum < 1) return;
    const ed = $('code-editor');
    const lines = ed.value.replace(/\r\n/g, '\n').split('\n');
    const idx = Math.max(0, Math.min(lines.length - 1, lineNum - 1));
    let offset = 0;
    for (let i = 0; i < idx; i++) offset += lines[i].length + 1;
    let selEnd = offset;
    if (hintWord && hintWord.length >= 2) {
      const posInLine = lines[idx].toLowerCase().indexOf(hintWord.toLowerCase());
      if (posInLine >= 0) {
        offset += posInLine;
        selEnd = offset + hintWord.length;
      }
    }
    try { ed.focus({ preventScroll: true }); } catch (_) { ed.focus(); }
    ed.setSelectionRange(offset, selEnd);
    state.activeLineNum = idx + 1;
    state.jumpHighlightLine = idx + 1;
    renderWebEditor();
    const shell = _shellEl || $('code-shell');
    const hlKid = $('code-highlight') && $('code-highlight').children[idx];
    if (shell) {
      const linePx = parseFloat(getComputedStyle(ed).lineHeight) || (codeFontSize * 1.52);
      const targetY = hlKid ? hlKid.offsetTop : idx * linePx;
      shell.scrollTop = Math.max(0, targetY - shell.clientHeight * 0.42);
    }
    clearTimeout(state.jumpClearTimer);
    state.jumpClearTimer = setTimeout(() => {
      state.jumpHighlightLine = null;
      renderWebEditor();
    }, 1550);
  }

