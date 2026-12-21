// Self-contained cryptography, compression, invite token codec, and BIP-340 Schnorr
// signing for Nostr ephemeral signaling (zero external dependencies for GitHub Pages).
window.PydoCrypto = (() => {
  const te = new TextEncoder();
  const td = new TextDecoder();

  const OFFER_PREFIX = "P2PMEET-OFFER:";
  const ANSWER_PREFIX = "P2PMEET-ANS:";

  // secp256k1 domain parameters
  const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const Gx = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
  const Gy = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;
  const G = { x: Gx, y: Gy };

  function mod(a, m) {
    const r = a % m;
    return r >= 0n ? r : r + m;
  }

  function modPow(base, exp, m) {
    let res = 1n;
    let b = mod(base, m);
    let e = exp;
    while (e > 0n) {
      if (e & 1n) res = (res * b) % m;
      b = (b * b) % m;
      e >>= 1n;
    }
    return res;
  }

  function modInv(a, m) {
    return modPow(a, m - 2n, m);
  }

  function pointAdd(p1, p2) {
    if (!p1) return p2;
    if (!p2) return p1;
    if (p1.x === p2.x) {
      if (p1.y !== p2.y) return null;
      const lam = mod(3n * p1.x * p1.x * modInv(2n * p1.y, P), P);
      const x3 = mod(lam * lam - 2n * p1.x, P);
      const y3 = mod(lam * (p1.x - x3) - p1.y, P);
      return { x: x3, y: y3 };
    }
    const lam = mod((p2.y - p1.y) * modInv(mod(p2.x - p1.x, P), P), P);
    const x3 = mod(lam * lam - p1.x - p2.x, P);
    const y3 = mod(lam * (p1.x - x3) - p1.y, P);
    return { x: x3, y: y3 };
  }

  function pointMul(k, pt) {
    let r = null;
    let add = pt;
    let s = k;
    while (s > 0n) {
      if (s & 1n) r = pointAdd(r, add);
      add = pointAdd(add, add);
      s >>= 1n;
    }
    return r;
  }

  function bytesToBigInt(bytes) {
    let hex = "";
    for (const b of bytes) hex += b.toString(16).padStart(2, "0");
    return BigInt("0x" + (hex || "0"));
  }

  function bigIntToBytes32(n) {
    const hex = n.toString(16).padStart(64, "0");
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function toHex(bytes) {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function fromHex(hex) {
    const clean = hex.trim();
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function concat(...arrays) {
    const total = arrays.reduce((s, a) => s + a.length, 0);
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  async function sha256(bytes) {
    const buf = await crypto.subtle.digest("SHA-256", bytes);
    return new Uint8Array(buf);
  }

  async function taggedHash(tag, msgBytes) {
    const tagHash = await sha256(te.encode(tag));
    return sha256(concat(tagHash, tagHash, msgBytes));
  }

  function randomPrivateKey() {
    while (true) {
      const priv = crypto.getRandomValues(new Uint8Array(32));
      const d = bytesToBigInt(priv);
      if (d >= 1n && d < N) return priv;
    }
  }

  async function schnorrSign(privBytes, msg32Bytes) {
    const d0 = bytesToBigInt(privBytes);
    const P0 = pointMul(d0, G);
    const d = (P0.y & 1n) === 0n ? d0 : N - d0;
    const px = bigIntToBytes32(P0.x);

    while (true) {
      const aux = crypto.getRandomValues(new Uint8Array(32));
      const auxHash = await taggedHash("BIP0340/aux", aux);
      const dBytes = bigIntToBytes32(d);
      const t = new Uint8Array(32);
      for (let i = 0; i < 32; i++) t[i] = dBytes[i] ^ auxHash[i];

      const rand = await taggedHash("BIP0340/nonce", concat(t, px, msg32Bytes));
      const k0 = bytesToBigInt(rand) % N;
      if (k0 === 0n) continue;

      const R = pointMul(k0, G);
      const k = (R.y & 1n) === 0n ? k0 : N - k0;
      const rx = bigIntToBytes32(R.x);
      const e = bytesToBigInt(await taggedHash("BIP0340/challenge", concat(rx, px, msg32Bytes))) % N;
      const s = (k + e * d) % N;
      return {
        pubkeyHex: toHex(px),
        sigHex: toHex(concat(rx, bigIntToBytes32(s))),
      };
    }
  }

  async function buildSignedNostrEvent(privBytes, topic, content) {
    const d0 = bytesToBigInt(privBytes);
    const P0 = pointMul(d0, G);
    const pubkeyHex = toHex(bigIntToBytes32(P0.x));
    const createdAt = Math.floor(Date.now() / 1000);
    const kind = 20000;
    const tags = [["t", topic]];

    const serialized = JSON.stringify([0, pubkeyHex, createdAt, kind, tags, content]);
    const digest = await sha256(te.encode(serialized));
    const { sigHex } = await schnorrSign(privBytes, digest);
    return {
      id: toHex(digest),
      pubkey: pubkeyHex,
      created_at: createdAt,
      kind,
      tags,
      content,
      sig: sigHex,
    };
  }

  function base64UrlEncode(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  }

  function base64UrlDecode(str) {
    let b64 = str.replaceAll("-", "+").replaceAll("_", "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function base64Encode(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64Decode(str) {
    const bin = atob(str.trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function gzipCompress(bytes) {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function gzipDecompress(bytes) {
    const ds = new DecompressionStream("gzip");
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function encodeInvite(payload) {
    const raw = te.encode(JSON.stringify(payload));
    const gz = await gzipCompress(raw);
    const prefix = payload.kind === "answer" ? ANSWER_PREFIX : OFFER_PREFIX;
    return prefix + base64UrlEncode(gz);
  }

  async function decodeInvite(token) {
    const trimmed = token.trim();
    let body = "";
    let expectedKind = "";
    if (trimmed.startsWith(OFFER_PREFIX)) {
      body = trimmed.slice(OFFER_PREFIX.length);
      expectedKind = "offer";
    } else if (trimmed.startsWith(ANSWER_PREFIX)) {
      body = trimmed.slice(ANSWER_PREFIX.length);
      expectedKind = "answer";
    } else {
      throw new Error("Código inválido: debe comenzar con P2PMEET-OFFER: o P2PMEET-ANS:");
    }
    const gz = base64UrlDecode(body);
    const raw = await gzipDecompress(gz);
    const payload = JSON.parse(td.decode(raw));
    if (payload.kind !== expectedKind) {
      throw new Error("El tipo de código no coincide.");
    }
    return payload;
  }

  async function makeRoomAuthProof(password, role, peerId) {
    const pass = (password || "").trim();
    if (!pass) return "";
    const keyBytes = await sha256(te.encode("pydo-it-meet-room-key-v1:" + pass));
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await crypto.subtle.sign("HMAC", cryptoKey, te.encode(`${role}:${peerId}`));
    return toHex(new Uint8Array(sig));
  }

  async function verifyRoomAuthProof(password, role, peerId, proofHex) {
    const pass = (password || "").trim();
    if (!pass) return true;
    if (!proofHex) return false;
    const expected = await makeRoomAuthProof(pass, role, peerId);
    if (expected.length !== proofHex.trim().length) return false;
    let diff = 0;
    const got = proofHex.trim().toLowerCase();
    for (let i = 0; i < expected.length; i++) {
      diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
    }
    return diff === 0;
  }

  async function deriveCodeKeys(code) {
    const norm = String(code || "").trim().toLowerCase();
    if (norm.length < 6) {
      throw new Error("El código corto debe tener al menos 6 caracteres.");
    }
    const topicBytes = await sha256(te.encode("p2pmeet-topic-v1:" + norm));
    const aesBytes = await sha256(te.encode("p2pmeet-aes-v1:" + norm));
    const aesKey = await crypto.subtle.importKey("raw", aesBytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    return { norm, topic: toHex(topicBytes), aesKey };
  }

  async function encryptEnvelope(aesKey, obj) {
    const gz = await gzipCompress(te.encode(JSON.stringify(obj)));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, gz);
    return base64Encode(concat(nonce, new Uint8Array(cipherBuf)));
  }

  async function decryptEnvelope(aesKey, b64Content) {
    const sealed = base64Decode(b64Content);
    if (sealed.length < 13) throw new Error("Envelope too short");
    const nonce = sealed.slice(0, 12);
    const ciphertext = sealed.slice(12);
    const plainGz = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, ciphertext);
    const raw = await gzipDecompress(new Uint8Array(plainGz));
    return JSON.parse(td.decode(raw));
  }

  return {
    randomPrivateKey,
    buildSignedNostrEvent,
    encodeInvite,
    decodeInvite,
    makeRoomAuthProof,
    verifyRoomAuthProof,
    deriveCodeKeys,
    encryptEnvelope,
    decryptEnvelope,
  };
})();
