import fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fetch from "node-fetch";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ==================== CẤU HÌNH ====================
const PORT = process.env.PORT || 3000;
const MIN_SESSIONS = 5;
const KEYS_FILE = path.join(__dirname, "keys.json");

// Mật khẩu admin khó (có thể ghi đè bằng biến môi trường ADMIN_PASSWORD)
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "D3tR!x#984@Gb$2026*Z9";
const ADMIN_SALT = crypto.randomBytes(16).toString("hex");
const ADMIN_PASS_HASH = crypto.scryptSync(ADMIN_PASSWORD, ADMIN_SALT, 64);
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const adminTokens = new Map();

const API_URL_HU  = "https://wtx.tele68.com/v1/tx/lite-sessions?cp=R&cl=R&pf=web&at=83991213bfd4c554dc94bcd98979bdc5";
const API_URL_MD5 = "https://wtxmd52.tele68.com/v1/txmd5/sessions";

const HITCLUB_MD5_URL = "https://apihitclubhihi.onrender.com/api/hitclub/md5";
const HITCLUB_HU_URL  = "https://apihitclubhihi.onrender.com/api/hitclub/hu";
const MAX789_MD5_URL  = "https://taixiumd5.maksh3979madfw.com/api/md5luckydice/GetSoiCau";
const MAX789_HU_URL   = "https://taixiu.maksh3979madfw.com/api/luckydice/GetSoiCau";

const SUNWIN_TX_URL    = "https://exemption-continues-helmet-quit.trycloudflare.com/api/tx/history";
const SUNWIN_SICBO_URL = "https://api.wsktnus8.net/v2/history/getLastResult?gameId=ktrng_3979&size=100&tableId=39791215743193&curPage=1";

const BETVIP_HU_URL  = "https://wtx.macminim6.online/v1/tx/sessions";
const BETVIP_MD5_URL = "https://wtxmd52.macminim6.online/v1/txmd5/sessions";

const PACKAGES = {
  "12h":      { label: "12h / 15k",        price: "15k",  durationMs: 12 * 60 * 60 * 1000 },
  "1d":       { label: "1d / 25k",         price: "25k",  durationMs: 24 * 60 * 60 * 1000 },
  "3d":       { label: "3d / 50k",         price: "50k",  durationMs: 3 * 24 * 60 * 60 * 1000 },
  "7d":       { label: "7d / 100k",        price: "100k", durationMs: 7 * 24 * 60 * 60 * 1000 },
  "vinhvien": { label: "Vĩnh viễn / 350k", price: "350k", durationMs: null }
};

/* ================================================================
 *  CẤU HÌNH GAME (dùng chung cho ccccc.html và admin.html)
 *  - maintenance: true  -> hiển thị "đang bảo trì" ở trang chọn game
 *  - url: link iframe của game
 *  - tables: bàn dự đoán; feed = null nghĩa là chưa có nguồn dữ liệu
 *  - hasVi: true -> kèm 3 vị dự đoán (dành cho Sicbo)
 * ================================================================ */
const GAMES = {
  lc79: {
    key: "lc79", name: "lc79", order: 1, maintenance: false,
    url: "https://play.lc79v.vin/",
    tables: {
      md5: { label: "MD5", feed: "lc79_md5" },
      hu:  { label: "HŨ",  feed: "lc79_hu"  }
    }
  },
  hitclub: {
    key: "hitclub", name: "hitclub", order: 2, maintenance: false,
    url: "",
    tables: {
      md5: { label: "MD5", feed: "hitclub_md5" },
      hu:  { label: "HŨ",  feed: "hitclub_hu"  }
    }
  },
  sunwin: {
    key: "sunwin", name: "sunwin", order: 3, maintenance: false,
    url: "",
    tables: {
      taixiu: { label: "TÀI XỈU", feed: "sunwin_taixiu" },
      sicbo:  { label: "SICBO",   feed: "sunwin_sicbo", hasVi: true }
    }
  },
  b52: {
    key: "b52", name: "b52", order: 4, maintenance: true,
    url: "",
    tables: {
      md5: { label: "MD5", feed: null },
      hu:  { label: "HŨ",  feed: null }
    }
  },
  betvip: {
    key: "betvip", name: "betvip", order: 5, maintenance: false,
    url: "",
    tables: {
      md5: { label: "MD5", feed: "betvip_md5" },
      hu:  { label: "HŨ",  feed: "betvip_hu"  }
    }
  },
  max789: {
    key: "max789", name: "max789", order: 6, maintenance: false,
    url: "",
    tables: {
      md5: { label: "MD5", feed: "max789_md5" },
      hu:  { label: "HŨ",  feed: "max789_hu"  }
    }
  }
};

function sortedGames() {
  return Object.values(GAMES).sort((a, b) => (a.order || 0) - (b.order || 0));
}

function publicGameList() {
  return sortedGames().map(g => ({
    key: g.key,
    name: g.name,
    maintenance: !!g.maintenance,
    url: g.url || ""
  }));
}

function adminGameList() {
  return sortedGames().map(g => ({
    key: g.key,
    name: g.name,
    maintenance: !!g.maintenance,
    tables: Object.entries(g.tables || {}).map(([k, t]) => ({ key: k, label: t.label }))
  }));
}
/* ================================================================
 *  XÁC THỰC ADMIN
 * ================================================================ */
function verifyAdminPassword(inputPass) {
  if (typeof inputPass !== "string" || inputPass.length === 0) return false;
  const derived = crypto.scryptSync(inputPass, ADMIN_SALT, 64);
  return crypto.timingSafeEqual(derived, ADMIN_PASS_HASH);
}

function createAdminToken() {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  adminTokens.set(token, expiresAt);
  return { token, expiresAt };
}

function isAdminTokenValid(token) {
  if (!token || typeof token !== "string") return false;
  const exp = adminTokens.get(token);
  if (!exp) return false;
  if (exp <= Date.now()) {
    adminTokens.delete(token);
    return false;
  }
  return true;
}

async function requireAdminAuth(request, reply) {
  const authHeader = request.headers["authorization"] || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const token = request.headers["x-admin-token"] || bearer;
  if (!isAdminTokenValid(token)) {
    return reply.status(401).send({ error: "Chưa xác thực admin hoặc phiên đã hết hạn." });
  }
}

/* ================================================================
 *  QUẢN LÝ KEY (TẠO, KÍCH HOẠT 1 THIẾT BỊ, TỰ ĐỘNG XOÁ KHI HẾT HẠN)
 * ================================================================ */
let keysStore = [];

function loadKeysFromDisk() {
  try {
    if (fs.existsSync(KEYS_FILE)) {
      const raw = fs.readFileSync(KEYS_FILE, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        keysStore = parsed;
      }
    }
  } catch (e) {
    console.error("❌ Lỗi đọc keys.json:", e.message);
    keysStore = [];
  }
}

function saveKeysToDisk() {
  try {
    fs.writeFileSync(KEYS_FILE, JSON.stringify(keysStore, null, 2), "utf8");
  } catch (e) {
    console.error("❌ Lỗi ghi keys.json:", e.message);
  }
}

function randomSeg3() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  const bytes = crypto.randomBytes(3);
  for (let i = 0; i < 3; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function generateUniqueKeyCode() {
  let code = "";
  do {
    code = `Detrix-${randomSeg3()}-${randomSeg3()}-${randomSeg3()}`;
  } while (keysStore.some(k => k.key === code));
  return code;
}

function purgeExpiredKeys() {
  const now = Date.now();
  const before = keysStore.length;
  keysStore = keysStore.filter(item => {
    if (!item.expiresAt) return true;
    return item.expiresAt > now;
  });
  if (keysStore.length !== before) {
    saveKeysToDisk();
  }
}

function createKeys(pkgId, count = 1, hoursOverride = null) {
  purgeExpiredKeys();

  let pkg = PACKAGES[pkgId];
  let effectivePkgId = pkgId;

  const hoursNum = Number(hoursOverride);
  if (!pkg && Number.isFinite(hoursNum) && hoursNum > 0) {
    const h = Math.min(Math.max(Math.round(hoursNum), 1), 8760);
    pkg = { label: `${h} giờ`, price: "-", durationMs: h * 60 * 60 * 1000 };
    effectivePkgId = `custom-${h}h`;
  }

  if (!pkg) return null;

  const qty = Math.min(Math.max(parseInt(count, 10) || 1, 1), 50);
  const created = [];
  const now = Date.now();

  for (let i = 0; i < qty; i++) {
    const entry = {
      key: generateUniqueKeyCode(),
      pkg: effectivePkgId,
      pkgLabel: pkg.label,
      durationMs: pkg.durationMs,
      createdAt: now,
      activatedAt: null,
      expiresAt: null,
      deviceId: null
    };
    keysStore.unshift(entry);
    created.push(entry);
  }

  saveKeysToDisk();
  return created;
}

function verifyOrActivateKey(keyCode, deviceId) {
  purgeExpiredKeys();
  const cleanKey = String(keyCode || "").trim();
  const cleanDev = String(deviceId || "").trim();

  if (!cleanKey || !cleanDev) {
    return { valid: false, reason: "Thiếu mã key hoặc ID thiết bị." };
  }

  const idx = keysStore.findIndex(k => k.key === cleanKey);
  if (idx === -1) {
    return { valid: false, reason: "Key không tồn tại hoặc đã hết hạn / bị xoá." };
  }

  const item = keysStore[idx];
  const now = Date.now();

  if (item.expiresAt && item.expiresAt <= now) {
    keysStore.splice(idx, 1);
    saveKeysToDisk();
    return { valid: false, reason: "Key đã hết hạn và đã bị xoá." };
  }

  if (!item.deviceId) {
    item.deviceId = cleanDev;
    item.activatedAt = now;
    item.expiresAt = item.durationMs ? now + item.durationMs : null;
    saveKeysToDisk();
  } else if (item.deviceId !== cleanDev) {
    return { valid: false, reason: "Key này đã được kích hoạt trên thiết bị khác (chỉ dùng 1 thiết bị)." };
  }

  const remainingMs = item.expiresAt ? Math.max(0, item.expiresAt - now) : null;
  const remainingHours = remainingMs !== null ? Number((remainingMs / (1000 * 60 * 60)).toFixed(2)) : null;

  return {
    valid: true,
    key: item.key,
    pkg: item.pkg,
    pkgLabel: item.pkgLabel,
    deviceId: item.deviceId,
    expiresAt: item.expiresAt,
    remainingMs,
    remainingHours
  };
}

function getKeysSummaryForAdmin() {
  purgeExpiredKeys();
  const now = Date.now();

  const unused = [];
  const used = [];

  for (const item of keysStore) {
    if (!item.deviceId) {
      unused.push({
        key: item.key,
        pkg: item.pkg,
        pkgLabel: item.pkgLabel,
        createdAt: item.createdAt
      });
    } else {
      const isPermanent = !item.expiresAt;
      const remMs = isPermanent ? null : Math.max(0, item.expiresAt - now);
      const remHours = isPermanent ? null : Number((remMs / (1000 * 60 * 60)).toFixed(2));
      used.push({
        key: item.key,
        pkg: item.pkg,
        pkgLabel: item.pkgLabel,
        deviceId: item.deviceId,
        activatedAt: item.activatedAt,
        expiresAt: item.expiresAt,
        isPermanent,
        remainingMs: remMs,
        remainingHours: remHours
      });
    }
  }

  return { unused, used };
}

function deleteKeyByCode(keyCode) {
  purgeExpiredKeys();
  const cleanKey = String(keyCode || "").trim();
  const before = keysStore.length;
  keysStore = keysStore.filter(k => k.key !== cleanKey);
  if (keysStore.length !== before) {
    saveKeysToDisk();
    return true;
  }
  return false;
}
/* ================================================================
 *  BẢNG MẪU CẦU & THUẬT TOÁN ENSEMBLE 4 EXPERT
 * ================================================================ */
const PATTERN_TABLE = {
  // ---- 1 khối (bệt) ----
  "2":          [  1.45, "DAO" ],
  "3":          [  2.15, "THEO"],
  "4":          [  3.10, "DAO" ],
  "5":          [  3.85, "DAO" ],

  // ---- 2 khối ----
  "1-1":        [  2.40, "DAO" ],
  "1-2":        [  1.85, "THEO"],
  "1-3":        [  1.35, "THEO"],
  "1-4":        [  1.10, "THEO"],
  "2-1":        [  1.65, "DAO" ],
  "2-2":        [  2.30, "THEO"],
  "3-1":        [  2.55, "DAO" ],
  "3-2":        [  2.40, "THEO"],
  "4-2":        [  1.95, "DAO" ],
  "5-3":        [  4.80, "THEO"],
  "5-4":        [  4.50, "THEO"],

  // ---- 3 khối ----
  "1-1-1":      [  3.10, "THEO"],
  "1-1-2":      [  2.50, "DAO" ],
  "1-1-3":      [  2.35, "THEO"],
  "1-2-1":      [  2.20, "THEO"],
  "1-2-2":      [  2.65, "DAO" ],
  "1-3-1":      [  3.50, "DAO" ],
  "1-3-2":      [  2.75, "THEO"],
  "1-5-3":      [  5.40, "THEO"],
  "1-5-4":      [  5.10, "THEO"],
  "2-1-1":      [  2.45, "DAO" ],
  "2-1-2":      [  2.10, "DAO" ],
  "2-2-1":      [  2.85, "THEO"],
  "2-3-2":      [  2.90, "THEO"],
  "2-3-3":      [  3.50, "THEO"],
  "3-1-2":      [  2.30, "DAO" ],
  "3-1-3":      [  2.15, "THEO"],
  "4-2-3":      [  3.70, "DAO" ],
  "4-2-4":      [  4.10, "DAO" ],

  // ---- 4 khối ----
  "1-1-1-1":    [  3.35, "THEO"],
  "1-1-2-1":    [  2.25, "THEO"],
  "1-2-1-1":    [  3.40, "DAO" ],
  "1-2-1-2":    [  2.95, "DAO" ],
  "1-2-3-4":    [  3.60, "THEO"],
  "1-4-1-3":    [  4.90, "DAO" ],
  "1-4-1-4":    [  4.90, "DAO" ],
  "2-1-1-2":    [  2.85, "THEO"],
  "2-1-1-3":    [  3.00, "THEO"],
  "2-1-2-1":    [  4.75, "THEO"],
  "2-1-2-3":    [  3.20, "THEO"],
  "2-2-1-2":    [  5.10, "DAO" ],
  "2-2-1-3":    [  4.95, "DAO" ],
  "2-2-3-4":    [  3.15, "THEO"],
  "3-1-1-3":    [  4.85, "THEO"],
  "3-1-1-4":    [  4.05, "THEO"],
  "4-1-1-4":    [  2.75, "DAO" ],
  "4-2-1-3":    [  5.00, "THEO"],
  "4-2-1-4":    [  5.30, "THEO"],

  // ---- 5 khối ----
  "1-1-1-3-4":  [  2.60, "THEO"],
  "1-1-2-1-1":  [  6.20, "DAO" ],
  "1-1-2-1-4":  [  5.85, "DAO" ],
  "1-1-3-1-3":  [  4.00, "THEO"],
  "1-1-3-1-4":  [  3.65, "THEO"],
  "1-2-1-1-2":  [  4.80, "THEO"],
  "1-2-1-1-3":  [  4.35, "THEO"],
  "1-3-1-1-3":  [  2.80, "THEO"],
  "2-1-1-1-1":  [  2.65, "THEO"],
  "2-1-1-1-2":  [  3.10, "THEO"]
};

const RUN_LONG = 7;

const W_PATTERN  = 1.05;
const W_MARKOV   = 0.90;
const W_REGIME   = 0.65;
const W_BALANCE  = 0.50;

const CONF_MIN = 0.50;
const CONF_MAX = 0.59;

function normSide(r) {
  if (r == null) return null;
  if (r === 0 || r === "0") return "TAI";
  if (r === 1 || r === "1") return "XIU";
  const s = String(r).trim().toUpperCase();
  if (s === "TAI" || s === "TÀI" || s === "T" || s === "B" || s === "BIG") return "TAI";
  if (s === "XIU" || s === "XỈU" || s === "X" || s === "S" || s === "SMALL") return "XIU";
  return null;
}
const labelSide = s => s === "TAI" ? "TÀI" : "XỈU";
const opposite  = s => s === "TAI" ? "XIU" : "TAI";

function judge(predict, actual) {
  const p = normSide(predict);
  const a = normSide(actual);
  if (!p || !a) return null;
  return p === a;
}

function splitBlocks(seq) {
  const blocks = [];
  let cur = 1;
  for (let i = 1; i < seq.length; i++) {
    if (seq[i] === seq[i - 1]) cur++;
    else { blocks.push(cur); cur = 1; }
  }
  blocks.push(cur);
  return { blocks, lastSide: seq[seq.length - 1] };
}

function matchPattern(blocks, pattern) {
  const k = pattern.length;
  if (blocks.length < k) return null;
  const r = blocks[blocks.length - 1];
  const ak = pattern[k - 1];
  if (r > ak) return null;
  for (let i = 0; i < k - 1; i++) {
    if (blocks[blocks.length - 1 - (k - 1 - i)] !== pattern[i]) return null;
  }
  return { prediction: r < ak ? "keep" : "flip" };
}

function expertPattern(sessions) {
  const seq = sessions.map(x => (normSide(x.result) === "TAI" ? "B" : "T"));
  const { blocks, lastSide } = splitBlocks(seq);
  const lastResult = lastSide === "B" ? "TAI" : "XIU";
  const streak = blocks[blocks.length - 1];

  let keepW = 0, flipW = 0;
  const matched = [];

  for (const [key, [weight, duDoan]] of Object.entries(PATTERN_TABLE)) {
    if (weight <= 0) continue;
    const pattern = key.split("-").map(Number);

    if (pattern.length === 1) {
      if (streak !== pattern[0]) continue;
    } else if (!matchPattern(blocks, pattern)) {
      continue;
    }

    const vote = duDoan === "THEO" ? "keep" : "flip";
    if (vote === "keep") keepW += weight; else flipW += weight;
    matched.push({ name: pattern.length === 1 ? `bệt-${pattern[0]}` : key, weight, vote });
  }

  if (matched.length === 0) return { scoreT: 0, scoreX: 0, matched };

  const damp = Math.sqrt(matched.length);
  const keepS = (keepW / damp) * W_PATTERN * 0.5;
  const flipS = (flipW / damp) * W_PATTERN * 0.5;

  let scoreT = 0, scoreX = 0;
  if (lastResult === "TAI") { scoreT += keepS; scoreX += flipS; }
  else                      { scoreX += keepS; scoreT += flipS; }
  return { scoreT, scoreX, matched };
}

function markovProb(seq, order, minCount, prior) {
  if (seq.length <= order) return null;
  const ctx = seq.slice(-order).join("");
  let n = 0, t = 0;
  for (let i = order; i < seq.length; i++) {
    let same = true;
    for (let j = 0; j < order; j++) {
      if (seq[i - order + j] !== seq[seq.length - order + j]) { same = false; break; }
    }
    if (!same) continue;
    n++;
    if (seq[i] === "TAI") t++;
  }
  if (n < minCount) return null;
  return { pTai: (t + prior) / (n + 2 * prior), n, ctx };
}

function expertMarkov(sessions, window = 200) {
  const seq = sessions.slice(-window).map(x => normSide(x.result));
  if (seq.length < 8) return { scoreT: 0, scoreX: 0, matched: [] };

  const m = markovProb(seq, 2, 10, 3) || markovProb(seq, 1, 8, 3);
  if (!m) return { scoreT: 0, scoreX: 0, matched: [] };

  const edge = (m.pTai - 0.5) * 2;
  const w = Math.abs(edge) * W_MARKOV;
  return {
    scoreT: edge > 0 ? w : 0,
    scoreX: edge < 0 ? w : 0,
    matched: [{ name: `markov(${m.ctx}→, n=${m.n})`, weight: w, pTai: m.pTai }]
  };
}

function expertRegime(sessions, window = 12) {
  const seq = sessions.slice(-(window + 1)).map(x => normSide(x.result));
  if (seq.length < window + 1) return { scoreT: 0, scoreX: 0, matched: [] };

  let switches = 0;
  for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) switches++;
  const rate = switches / window;
  const last = seq[seq.length - 1];

  if (rate >= 0.5 && rate <= 0.7) return { scoreT: 0, scoreX: 0, matched: [] };

  const side = rate > 0.7 ? opposite(last) : last;
  const conf = Math.min(1, Math.abs(rate - 0.6) / 0.4);
  const w = conf * W_REGIME;
  return {
    scoreT: side === "TAI" ? w : 0,
    scoreX: side === "XIU" ? w : 0,
    matched: [{ name: `regime(${(rate * 100).toFixed(0)}% đổi)`, weight: w, side }]
  };
}

function expertBalance(sessions, window = 30) {
  const seq = sessions.slice(-window).map(x => normSide(x.result));
  if (seq.length < window) return { scoreT: 0, scoreX: 0, matched: [] };

  const t = seq.filter(x => x === "TAI").length;
  const bias = (t - (window - t)) / window;
  if (Math.abs(bias) < 0.2) return { scoreT: 0, scoreX: 0, matched: [] };

  const w = Math.min(1, (Math.abs(bias) - 0.2) / 0.4) * W_BALANCE;
  return {
    scoreT: bias < 0 ? w : 0,
    scoreX: bias > 0 ? w : 0,
    matched: [{ name: `balance-${window}`, weight: w, bias }]
  };
}

function calibrate(diff, total) {
  if (total < 1e-9) return CONF_MIN;
  const raw = Math.min(1, diff / total / 0.6);
  return CONF_MIN + raw * (CONF_MAX - CONF_MIN);
}

/* ================================================================
 *  BỘ NÃO CÓ TRỌNG SỐ  +  TỰ RESET KHI SAI LIÊN TIẾP
 *  - Mỗi chuyên gia (pattern / markov / regime / balance) có trọng số riêng.
 *  - Đúng thì trọng số của các expert đoán đúng được nâng lên,
 *    sai thì hạ xuống → bộ não tự thích nghi từng bàn.
 *  - Sai quá 5 phiên liên tiếp (>= 6) → reset toàn bộ trọng số về mặc định
 *    để tránh chuỗi thua kéo dài.
 * ================================================================ */
const BRAIN_DEFAULT = { pattern: 1, markov: 1, regime: 1, balance: 1 };
const MAX_LOSE_STREAK = 5;
const W_MAX = 1.85, W_MIN = 0.30;

function newBrain() {
  return {
    weights: { ...BRAIN_DEFAULT },
    loseStreak: 0,
    winStreak: 0,
    bestWinStreak: 0,
    resets: 0,
    lastResetAt: null,
    scored: 0,
    hits: 0
  };
}

function ensureBrain(feed) {
  if (!feed.brain) feed.brain = newBrain();
  if (!feed.brain.weights) feed.brain.weights = { ...BRAIN_DEFAULT };
  for (const k of Object.keys(BRAIN_DEFAULT)) {
    if (typeof feed.brain.weights[k] !== "number") feed.brain.weights[k] = BRAIN_DEFAULT[k];
  }
  return feed.brain;
}

function pickOf(e) {
  if (!e || (!e.scoreT && !e.scoreX)) return null;
  if (e.scoreT === e.scoreX) return null;
  return e.scoreT > e.scoreX ? "TAI" : "XIU";
}

function resetBrain(feed, why) {
  const b = ensureBrain(feed);
  b.weights = { ...BRAIN_DEFAULT };
  b.loseStreak = 0;
  b.winStreak = 0;
  b.resets += 1;
  b.lastResetAt = Date.now();
  console.log(`🧠 [${feed.label}] RESET NÃO (${why}) — trọng số về mặc định, tổng reset: ${b.resets}`);
}

function learnBrain(feed, rec) {
  const b = ensureBrain(feed);
  const votes = rec.votes || {};
  const actual = rec.actual;
  if (!actual) return;

  for (const key of Object.keys(BRAIN_DEFAULT)) {
    const vote = votes[key];
    if (!vote) continue;
    if (vote === actual) {
      b.weights[key] = Math.min(W_MAX, b.weights[key] * (rec.correct ? 1.07 : 1.03));
    } else {
      b.weights[key] = Math.max(W_MIN, b.weights[key] * (rec.correct ? 0.95 : 0.90));
    }
  }

  b.scored += 1;
  if (rec.correct) {
    b.hits += 1;
    b.loseStreak = 0;
    b.winStreak += 1;
    if (b.winStreak > b.bestWinStreak) b.bestWinStreak = b.winStreak;
  } else {
    b.loseStreak += 1;
    b.winStreak = 0;
    if (b.loseStreak > MAX_LOSE_STREAK) {
      resetBrain(feed, `sai ${b.loseStreak} phiên liên tiếp`);
    }
  }
}

function predict(sessions, brain) {
  const w = (brain && brain.weights) || BRAIN_DEFAULT;

  if (sessions.length < MIN_SESSIONS) {
    return {
      prediction: "TAI",
      confidence: 0.5,
      matchedPatterns: [],
      votes: {},
      reason: "Không đủ dữ liệu"
    };
  }

  const seq = sessions.map(x => normSide(x.result));
  let streak = 1;
  for (let i = seq.length - 1; i > 0; i--) {
    if (seq[i] === seq[i - 1]) streak++;
    else break;
  }
  const lastSide = seq[seq.length - 1];

  if (streak >= RUN_LONG) {
    return {
      prediction: lastSide,
      confidence: 0.55,
      matchedPatterns: [{ name: `bệt-${streak}`, weight: null, vote: "keep" }],
      votes: { pattern: lastSide },
      reason: `bệt dài (${streak}) — theo kết quả cũ`
    };
  }

  const e1 = expertPattern(sessions);
  const e2 = expertMarkov(sessions, 200);
  const e3 = expertRegime(sessions, 12);
  const e4 = expertBalance(sessions, 30);

  const scoreT = e1.scoreT * w.pattern + e2.scoreT * w.markov + e3.scoreT * w.regime + e4.scoreT * w.balance;
  const scoreX = e1.scoreX * w.pattern + e2.scoreX * w.markov + e3.scoreX * w.regime + e4.scoreX * w.balance;
  const matched = [...e1.matched, ...e2.matched, ...e3.matched, ...e4.matched];

  const votes = {
    pattern: pickOf(e1),
    markov:  pickOf(e2),
    regime:  pickOf(e3),
    balance: pickOf(e4)
  };

  const total = scoreT + scoreX;

  if (total < 1e-9) {
    return {
      prediction: lastSide,
      confidence: CONF_MIN,
      matchedPatterns: matched,
      votes,
      reason: "Không có tín hiệu rõ — theo kết quả cũ"
    };
  }

  const diff = scoreT - scoreX;
  if (Math.abs(diff) < 0.08 * total) {
    const pred = streak >= 3 ? lastSide : opposite(lastSide);
    return {
      prediction: pred,
      confidence: CONF_MIN,
      matchedPatterns: matched,
      votes,
      reason: `Gần hòa (T=${scoreT.toFixed(2)}, X=${scoreX.toFixed(2)}) — tie-break streak`
    };
  }

  const prediction = diff > 0 ? "TAI" : "XIU";
  const confidence = calibrate(Math.abs(diff), total);

  return {
    prediction,
    confidence,
    matchedPatterns: matched,
    votes,
    reason: `T=${scoreT.toFixed(2)} | X=${scoreX.toFixed(2)} | ${matched.length} tín hiệu`
  };
}

/* ================================================================
 *  GỢI Ý 3 VỊ (SICBO) — tính theo phân phối xúc xắc + lịch sử thật
 *  Thay cho cách cũ (lấy tổng ít xuất hiện nhất = sai hướng).
 * ================================================================ */
const DICE_SUM_THEORY = {
  3:1, 4:3, 5:6, 6:10, 7:15, 8:21, 9:25, 10:27,
  11:27, 12:25, 13:21, 14:15, 15:10, 16:6, 17:3, 18:1
};

function predictSicboVi(predictionSide, history) {
  const side = normSide(predictionSide) || "TAI";
  const pool = side === "TAI" ? [11, 12, 13, 14, 15, 16, 17] : [4, 5, 6, 7, 8, 9, 10];

  // 1) tần suất tổng trong lịch sử thật (30 phiên gần nhất)
  const recent = (history || []).slice(0, 30);
  const histFreq = new Map();
  let histTotal = 0;
  for (const h of recent) {
    const sum = Number(h.score) || (Array.isArray(h.dice) ? h.dice.reduce((a, b) => a + b, 0) : 0);
    if (!sum) continue;
    histFreq.set(sum, (histFreq.get(sum) || 0) + 1);
    histTotal++;
  }

  // 2) tần suất mặt xúc xắc (bias thực tế của bàn)
  const faceFreq = new Array(7).fill(0);
  let faceTotal = 0;
  for (const h of (history || []).slice(0, 60)) {
    if (!Array.isArray(h.dice)) continue;
    for (const d of h.dice) {
      const n = Number(d);
      if (n >= 1 && n <= 6) { faceFreq[n]++; faceTotal++; }
    }
  }
  const faceP = new Array(7).fill(0);
  for (let f = 1; f <= 6; f++) {
    faceP[f] = faceTotal >= 30 ? (faceFreq[f] + 6) / (faceTotal + 36) : 1 / 6;
  }

  // 3) phân phối tổng theo mặt thực tế (convolve 3 viên)
  const conv = new Map();
  for (let a = 1; a <= 6; a++)
    for (let b = 1; b <= 6; b++)
      for (let c = 1; c <= 6; c++) {
        const sum = a + b + c;
        conv.set(sum, (conv.get(sum) || 0) + faceP[a] * faceP[b] * faceP[c]);
      }

  const scoreOf = v => {
    const theory = DICE_SUM_THEORY[v] || 1;
    const th = theory / 27;
    const bl = conv.get(v) || 0;
    const hs = histTotal ? (histFreq.get(v) || 0) / histTotal : th;
    return 0.45 * th + 0.35 * hs + 0.20 * bl;
  };

  const ranked = [...pool].sort((a, b) => scoreOf(b) - scoreOf(a));
  const picked = ranked.slice(0, 3).sort((a, b) => a - b);
  return picked;
}
/* ================================================================
 *  CHUẨN HÓA & ĐỒNG BỘ DỮ LIỆU CÁC NGUỒN GAME
 * ================================================================ */
function extractRawArray(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  if (Array.isArray(data.history)) return data.history;
  if (Array.isArray(data.list)) return data.list;
  if (Array.isArray(data.data)) return data.data;
  if (Array.isArray(data.sessions)) return data.sessions;
  if (Array.isArray(data.records)) return data.records;
  if (data.data && Array.isArray(data.data.list)) return data.data.list;
  if (data.data && Array.isArray(data.data.history)) return data.data.history;
  if (data.data && Array.isArray(data.data.records)) return data.data.records;
  if (Array.isArray(data.resultList)) return data.resultList;
  if (data.data && Array.isArray(data.data.resultList)) return data.data.resultList;
  if (data.data && data.data.data && Array.isArray(data.data.data.resultList)) return data.data.data.resultList;
  return [];
}

function parseDiceArray(item) {
  if (
    item.FirstDice !== undefined ||
    item.SecondDice !== undefined ||
    item.ThirdDice !== undefined
  ) {
    return [
      Number(item.FirstDice) || 0,
      Number(item.SecondDice) || 0,
      Number(item.ThirdDice) || 0
    ];
  }

  if (
    item.xuc_xac_1 !== undefined ||
    item.xuc_xac_2 !== undefined ||
    item.xuc_xac_3 !== undefined
  ) {
    return [
      Number(item.xuc_xac_1) || 0,
      Number(item.xuc_xac_2) || 0,
      Number(item.xuc_xac_3) || 0
    ];
  }

  if (Array.isArray(item.facesList) && item.facesList.length >= 3) {
    return item.facesList.slice(0, 3).map(v => Number(v) || 0);
  }
  if (typeof item.keyR === "string" && /^\d-\d-\d$/.test(item.keyR.trim())) {
    return item.keyR.trim().split("-").map(Number);
  }
  if (Array.isArray(item.faces) && item.faces.length >= 3) {
    return item.faces.slice(0, 3).map(v => Number(v) || 0);
  }

  const rawDice =
    item.dices ??
    item.dice ??
    item.Dice ??
    item.xucXac ??
    item.XucXac ??
    item.resultDice ??
    item.diceList;

  if (Array.isArray(rawDice) && rawDice.length >= 3) {
    return rawDice.slice(0, 3).map(v => Number(v) || 0);
  }
  if (typeof rawDice === "string") {
    const nums = rawDice.match(/\d/g);
    if (nums && nums.length >= 3) return nums.slice(0, 3).map(Number);
  }
  return [0, 0, 0];
}

function normalizeFeedData(data, mode = "hu") {
  const rows = extractRawArray(data);
  if (!rows.length) return [];

  const parsed = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;

    const sessionRaw =
      item.SessionId ??
      item.phien ??
      item.Phien ??
      item.gameNum ??
      item.issue ??
      item.roundId ??
      item.gameNo ??
      item.id ??
      item.session;

    const sessionNum = Number(String(sessionRaw ?? "").replace(/[^0-9]/g, ""));
    const session = Number.isFinite(sessionNum) ? sessionNum : NaN;
    if (!Number.isFinite(session) || session <= 0) continue;

    const dice = parseDiceArray(item);
    const sumDice = dice.reduce((a, b) => a + b, 0);
    const pointRaw =
      item.DiceSum ??
      item.tong ??
      item.Tong ??
      item.point ??
      item.score ??
      item.Point ??
      item.Score ??
      item.total ??
      item.sum;

    const score = Number.isFinite(Number(pointRaw)) && Number(pointRaw) > 0
      ? Number(pointRaw)
      : sumDice;

    let result = null;
    if (mode === "md5" && item.resultTruyenThong) {
      result = normSide(item.resultTruyenThong);
    }
    if (!result && item.resultType !== undefined && item.resultType !== null) {
      // Sunwin Sicbo: resultType 3 = TÀI, 4 = XỈU
      result = normSide(item.resultType === 3 || item.resultType === "3" ? "TAI"
                      : item.resultType === 4 || item.resultType === "4" ? "XIU" : null);
    }
    if (!result && item.BetSide !== undefined && item.BetSide !== null) {
      result = normSide(item.BetSide);
    }
    if (!result) {
      const rawSide =
        item.ket_qua ??
        item.ketQua ??
        item.KetQua ??
        item.result ??
        item.Result ??
        item.side ??
        item.winner;
      result = normSide(rawSide);
    }
    if (!result && score > 0) {
      result = score >= 11 ? "TAI" : "XIU";
    }
    if (!result) continue;

    parsed.push({ session, dice, score, result });
  }

  const uniqueMap = new Map();
  for (const row of parsed) {
    uniqueMap.set(row.session, row);
  }
  return Array.from(uniqueMap.values()).sort((a, b) => a.session - b.session);
}

const FEEDS = {
  lc79_hu: {
    label: "HŨ",
    url: API_URL_HU,
    mode: "hu",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  lc79_md5: {
    label: "MD5",
    url: API_URL_MD5,
    mode: "md5",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  hitclub_hu: {
    label: "HitClub Hũ",
    url: HITCLUB_HU_URL,
    mode: "hu",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  hitclub_md5: {
    label: "HitClub MD5",
    url: HITCLUB_MD5_URL,
    mode: "md5",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  sunwin_taixiu: {
    label: "Sunwin Tài Xỉu",
    url: SUNWIN_TX_URL,
    mode: "hu",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  sunwin_sicbo: {
    label: "Sunwin Sicbo",
    url: SUNWIN_SICBO_URL,
    mode: "hu",
    hasVi: true,
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  betvip_hu: {
    label: "Betvip Hũ",
    url: BETVIP_HU_URL,
    mode: "hu",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  betvip_md5: {
    label: "Betvip MD5",
    url: BETVIP_MD5_URL,
    mode: "md5",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  max789_hu: {
    label: "Max789 Hũ",
    url: MAX789_HU_URL,
    mode: "hu",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  },
  max789_md5: {
    label: "Max789 MD5",
    url: MAX789_MD5_URL,
    mode: "md5",
    history: [],
    currentSessionId: null,
    predictionLog: [],
    brain: newBrain(),
    loadedOnce: false
  }
};

/* ================================================================
 *  LƯU TRẠNG THÁI BỘ NÃO RA ĐĨA (restart server không mất trí nhớ)
 * ================================================================ */
const STATE_FILE = path.join(__dirname, "brain-state.json");

function loadState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    for (const [key, val] of Object.entries(raw || {})) {
      const feed = FEEDS[key];
      if (!feed || !val) continue;
      if (val.brain) feed.brain = { ...newBrain(), ...val.brain, weights: { ...BRAIN_DEFAULT, ...(val.brain.weights || {}) } };
      if (Array.isArray(val.log)) feed.predictionLog = val.log.slice(-300);
    }
    console.log("💾 Đã nạp trạng thái bộ não từ brain-state.json");
  } catch (e) {
    console.error("⚠️ Không nạp được brain-state.json:", e.message);
  }
}

function saveState() {
  try {
    const out = {};
    for (const [key, feed] of Object.entries(FEEDS)) {
      out[key] = { brain: feed.brain, log: (feed.predictionLog || []).slice(-250) };
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(out));
  } catch (e) {
    // im lặng, không làm sập server
  }
}

function recordPrediction(log, session, prediction) {
  if (log.find(p => p.session === session)) return;
  log.push({
    session,
    predict:    normSide(prediction.predict),
    confidence: prediction.confidence,
    reason:     prediction.reason,
    votes:      prediction.votes || {},
    actual:     null,
    correct:    null,
    createdAt:  Date.now()
  });
  if (log.length > 500) log.splice(0, log.length - 500);
}

function verifyPredictions(feed, history) {
  if (!history || !history.length) return;
  const log = feed.predictionLog;
  const map = new Map(history.map(h => [h.session, normSide(h.result)]));

  for (const p of log) {
    if (!map.has(p.session)) continue;
    const actual = map.get(p.session);
    if (!actual) continue;

    const wasResolved = p.correct !== null;
    p.actual  = actual;
    p.correct = judge(p.predict, actual);

    // chỉ học 1 lần cho mỗi phiên
    if (!wasResolved && p.correct !== null) {
      p.resolvedAt = Date.now();
      learnBrain(feed, p);
    }
  }
}

/**
 * Backfill: khi server vừa khởi động, log dự đoán trống?
 * Chạy lại engine trên chính dữ liệu thật (chỉ dùng các phiên TRƯỚC phiên đó,
 * đúng như lúc chạy live) để lịch sử đúng/sai có sẵn ngay, không cần chờ.
 * Các dòng này đánh dấu backfill: true và KHÔNG dùng để dạy lại bộ não.
 */
function backfillHistory(feed, max = 60) {
  if (!feed || feed.predictionLog.length) return;
  if (!feed.history || feed.history.length < MIN_SESSIONS + 1) return;

  const chronological = [...feed.history].reverse(); // cũ → mới
  const brain = { weights: { ...BRAIN_DEFAULT } };
  const rows = [];

  for (let i = MIN_SESSIONS; i < chronological.length; i++) {
    const target = chronological[i];
    const past = chronological.slice(0, i);
    const r = predict(past, brain);
    const actual = normSide(target.result);
    if (!actual) continue;
    rows.push({
      session:    target.session,
      predict:    normSide(r.prediction),
      confidence: Math.round(r.confidence * 100),
      reason:     r.reason,
      votes:      r.votes || {},
      actual,
      correct:    judge(r.prediction, actual),
      backfilled: true
    });
  }

  feed.predictionLog = rows.slice(-max);
  const ok = feed.predictionLog.filter(r => r.correct === true).length;
  console.log(`🧪 [${feed.label}] backfill ${feed.predictionLog.length} phiên (đúng ${ok})`);
}

function cleanupOrphanLogs(log, history) {
  if (!history.length) return;
  const maxSession = history[0].session;
  const cutoff = maxSession - 300;
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].actual === null && log[i].session < cutoff) {
      log.splice(i, 1);
    }
  }
}

async function fetchFeed(feedKey) {
  const feed = FEEDS[feedKey];
  if (!feed) return;

  try {
    const res = await fetch(feed.url, { timeout: 10000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const newHistory = normalizeFeedData(data, feed.mode);
    if (newHistory.length === 0) return;

    const lastSession = newHistory.at(-1);

    if (!feed.currentSessionId) {
      feed.history = newHistory.slice().reverse();
      feed.currentSessionId = lastSession.session;
      if (!feed.loadedOnce) {
        console.log(`✅ [${feed.label}] Đã tải ${newHistory.length} phiên`);
        feed.loadedOnce = true;
        backfillHistory(feed);
      }
    } else if (lastSession.session > feed.currentSessionId) {
      const newRecords = newHistory
        .filter(r => r.session > feed.currentSessionId)
        .sort((a, b) => b.session - a.session);
      for (const r of newRecords) feed.history.unshift(r);
      if (feed.history.length > 1000) feed.history = feed.history.slice(0, 800);
      feed.currentSessionId = lastSession.session;
      if (newRecords.length > 0) {
        console.log(`🆕 [${feed.label}] +${newRecords.length} phiên mới`);
      }
    }

    verifyPredictions(feed, feed.history);
    cleanupOrphanLogs(feed.predictionLog, feed.history);
  } catch (e) {
    console.error(`❌ [${feed.label}] Lỗi:`, e.message);
  }
}

async function fetchAllFeeds() {
  await Promise.all(Object.keys(FEEDS).map(key => fetchFeed(key)));
  ensureAllPredictions();
}

// Chạy 24/24: mỗi phiên đều có dự đoán + nhận xét, kể cả không ai mở tool
function ensureAllPredictions() {
  for (const feed of Object.values(FEEDS)) {
    try {
      verifyPredictions(feed, feed.history);
      ensurePrediction(feed);
      cleanupOrphanLogs(feed.predictionLog, feed.history);
    } catch (e) {
      console.error(`❌ ensurePrediction ${feed.label}:`, e.message);
    }
  }
}

function ensurePrediction(feed) {
  // Luôn ghi dự đoán cho phiên kế tiếp — kể cả khi không có client nào mở tool.
  if (!feed || !feed.history || feed.history.length < MIN_SESSIONS) return null;
  const last = feed.history[0];
  if (!last) return null;
  const targetSession = last.session + 1;
  const existed = feed.predictionLog.find(p => p.session === targetSession);

  const chronological = [...feed.history].reverse();
  const brain = ensureBrain(feed);
  const result = predict(chronological, brain);

  if (!existed) {
    recordPrediction(feed.predictionLog, targetSession, {
      predict:    result.prediction,
      confidence: Math.round(result.confidence * 100),
      reason:     result.reason,
      votes:      result.votes
    });
  }

  return { targetSession, result, brain, last, existed };
}

function buildResponse(feed, gameName) {
  const { history, predictionLog } = feed;
  const last = history[0];

  const info = ensurePrediction(feed) || {};
  const result = info.result;
  const targetSession = info.targetSession ?? (last.session + 1);

  const payload = {
    "game":           gameName,
    "Phien Truoc":    last.session,
    "Xuc Xac":        `${last.dice[0]}; ${last.dice[1]}; ${last.dice[2]}`,
    "Ket Qua":        labelSide(normSide(last.result)),
    "Phien Hien Tai": targetSession,
    "Du Doan":        labelSide(result.prediction),
    "Ti Le":          `${Math.round(result.confidence * 100)}%`
  };

  if (feed.hasVi) {
    payload["Vi Du Doan"] = predictSicboVi(result.prediction, history);
  }

  const brain = ensureBrain(feed);
  payload["Nao"] = {
    resets:       brain.resets,
    saiLienTiep:  brain.loseStreak,
    dungLienTiep: brain.winStreak,
    tongDaCham:   brain.scored,
    dung:         brain.hits,
    tiLe:         brain.scored ? `${(brain.hits / brain.scored * 100).toFixed(1)}%` : "0%",
    trongSo:      Object.fromEntries(Object.entries(brain.weights).map(([k, v]) => [k, Number(v.toFixed(2))])),
    resetLuc:     brain.lastResetAt
  };

  return payload;
}

function buildHistoryReport(feed, limit = 30) {
  const log = feed ? feed.predictionLog : [];
  const rows = log
    .slice()
    .sort((a, b) => b.session - a.session)
    .slice(0, limit)
    .map(p => ({
      "Phien Du Doan": p.session,
      "Du Doan":       p.predict ? labelSide(normSide(p.predict)) : null,
      "Ket Qua":       p.actual ? labelSide(normSide(p.actual)) : "CHỜ",
      "Nhan Xet":      p.correct === true ? "Đúng✅" : (p.correct === false ? "Sai❌" : null)
    }));

  const finished = log.filter(p => p.correct !== null);
  const dung  = finished.filter(p => p.correct === true).length;
  const sai   = finished.filter(p => p.correct === false).length;
  const brain = feed ? ensureBrain(feed) : newBrain();

  return {
    history: rows,
    thong_ke: {
      tong:  finished.length,
      dung,
      sai,
      ti_le: finished.length > 0 ? `${(dung / finished.length * 100).toFixed(1)}%` : "0%",
      nao: {
        resets:       brain.resets,
        saiLienTiep:  brain.loseStreak,
        trongSo:      Object.fromEntries(Object.entries(brain.weights).map(([k, v]) => [k, Number(v.toFixed(2))])),
        resetLuc:     brain.lastResetAt
      }
    }
  };
}

/* ================================================================
 *  FASTIFY SERVER
 * ================================================================ */
loadKeysFromDisk();
purgeExpiredKeys();
loadState();

const app = fastify({ logger: false });
await app.register(cors, { origin: "*" });
await app.register(fastifyStatic, {
  root: path.join(__dirname, "img"),
  prefix: "/img/",
  decorateReply: false,
  serve: true,
  cacheControl: true,
  maxAge: "1d"
});

async function requireValidKey(request, reply) {
  const key = request.headers["x-detrix-key"] || request.query.key;
  const deviceId = request.headers["x-device-id"] || request.query.deviceId;
  const check = verifyOrActivateKey(key, deviceId);
  if (!check.valid) {
    return reply.status(401).send({
      error: check.reason || "Key không hợp lệ hoặc đã hết hạn."
    });
  }
}

/* ---------- ROUTE GIAO DIỆN ---------- */
app.get("/", async (request, reply) => {
  return reply.type("text/html; charset=utf-8").send(
    fs.readFileSync(path.join(__dirname, "ccccc.html"), "utf8")
  );
});

app.get("/admin-giabao@153-923-cvc", async (request, reply) => {
  return reply.type("text/html; charset=utf-8").send(
    fs.readFileSync(path.join(__dirname, "admin.html"), "utf8")
  );
});

/* ---------- ROUTE ĐĂNG NHẬP ADMIN ---------- */
app.post("/api/admin/login", async (request, reply) => {
  const { password } = request.body || {};
  if (!verifyAdminPassword(password)) {
    return reply.status(401).send({ ok: false, error: "Mật khẩu admin không chính xác." });
  }
  const session = createAdminToken();
  return { ok: true, token: session.token, expiresAt: session.expiresAt };
});

app.get("/api/admin/session", { preHandler: requireAdminAuth }, async () => {
  return { ok: true };
});

/* ---------- ROUTE API KEY & ADMIN ---------- */
app.post("/api/key/verify", async (request) => {
  const { key, deviceId } = request.body || {};
  return verifyOrActivateKey(key, deviceId);
});

app.get("/api/games", async () => {
  return { ok: true, games: publicGameList() };
});

app.get("/api/admin/games", { preHandler: requireAdminAuth }, async () => {
  return { ok: true, games: adminGameList() };
});

app.get("/api/admin/games/history", { preHandler: requireAdminAuth }, async (request, reply) => {
  const gameKey = String(request.query.game || "").trim();
  const tableKey = String(request.query.table || "").trim();
  const limit = Math.min(Math.max(parseInt(request.query.limit, 10) || 100, 1), 500);

  const game = GAMES[gameKey];
  if (!game) return reply.status(404).send({ ok: false, error: "Game không tồn tại." });

  const table = game.tables ? game.tables[tableKey] : null;
  if (!table) return reply.status(404).send({ ok: false, error: "Bàn không tồn tại trong game này." });

  const feedKey = table.feed;
  const feed = feedKey ? FEEDS[feedKey] : null;
  const log = feed ? feed.predictionLog : [];

  const rows = log
    .slice()
    .sort((a, b) => b.session - a.session)
    .slice(0, limit)
    .map(p => ({
      session: p.session,
      predict: p.predict || null,
      actual: p.actual || null,
      correct: p.correct === true ? true : (p.correct === false ? false : null),
      confidence: p.confidence ?? null,
      resolvedAt: p.resolvedAt || null
    }));
  const brain = feed ? ensureBrain(feed) : newBrain();

  const finished = rows.filter(r => r.correct !== null);
  const dung = finished.filter(r => r.correct === true).length;
  const sai = finished.filter(r => r.correct === false).length;

  return {
    ok: true,
    game: game.key,
    table: tableKey,
    maintenance: !!game.maintenance,
    rows,
    stats: {
      total: finished.length,
      dung,
      sai,
      rate: finished.length ? `${(dung / finished.length * 100).toFixed(1)}%` : "0%"
    },
    brain: {
      resets: brain.resets,
      loseStreak: brain.loseStreak,
      winStreak: brain.winStreak,
      scored: brain.scored,
      hits: brain.hits,
      weights: Object.fromEntries(Object.entries(brain.weights).map(([k, v]) => [k, Number(v.toFixed(2))])),
      lastResetAt: brain.lastResetAt
    }
  };
});

app.get("/api/admin/keys", { preHandler: requireAdminAuth }, async () => {
  return getKeysSummaryForAdmin();
});

app.post("/api/admin/keys/create", { preHandler: requireAdminAuth }, async (request, reply) => {
  const { pkg, count, hours } = request.body || {};
  const created = createKeys(pkg, count, hours);
  if (!created) {
    return reply.status(400).send({
      error: "Gói không hợp lệ. Chọn một trong: 12h, 1d, 3d, 7d, vinhvien — hoặc nhập số giờ hợp lệ (>= 1)."
    });
  }
  return { ok: true, created };
});

app.delete("/api/admin/keys/:code", { preHandler: requireAdminAuth }, async (request, reply) => {
  const { code } = request.params || {};
  const deleted = deleteKeyByCode(decodeURIComponent(code));
  if (!deleted) {
    return reply.status(404).send({ ok: false, error: "Không tìm thấy key." });
  }
  return { ok: true, deletedKey: decodeURIComponent(code) };
});

/* ---------- HELPER TẠO ROUTE DỰ ĐOÁN & LỊCH SỬ ---------- */
function registerPredictionRoutes(basePath, feedKey, displayName) {
  app.get(basePath, { preHandler: requireValidKey }, async (request, reply) => {
    const feed = FEEDS[feedKey];
    if (!feed || feed.history.length < MIN_SESSIONS) {
      return reply.status(503).send({
        error: `Đang phân tích dữ liệu ${displayName}, vui lòng chờ...`,
        need: `Cần ít nhất ${MIN_SESSIONS} phiên`,
        current: feed ? feed.history.length : 0
      });
    }
    return buildResponse(feed, displayName);
  });

  app.get(`${basePath}/prediction-history`, { preHandler: requireValidKey }, async (request) => {
    const feed = FEEDS[feedKey];
    const limit = Math.min(parseInt(request.query.limit) || 30, 200);
    return buildHistoryReport(feed, limit);
  });
}

// LC79
registerPredictionRoutes("/api/taixiu/lc79", "lc79_hu", "HŨ");
registerPredictionRoutes("/api/md5/lc79", "lc79_md5", "MD5");

// HitClub
registerPredictionRoutes("/api/taixiu/hitclub", "hitclub_hu", "HitClub Hũ");
registerPredictionRoutes("/api/md5/hitclub", "hitclub_md5", "HitClub MD5");

// Sunwin
registerPredictionRoutes("/api/taixiu/sunwin", "sunwin_taixiu", "Sunwin Tài Xỉu");
registerPredictionRoutes("/api/sicbo/sunwin", "sunwin_sicbo", "Sunwin Sicbo");

// Betvip
registerPredictionRoutes("/api/taixiu/betvip", "betvip_hu", "Betvip Hũ");
registerPredictionRoutes("/api/md5/betvip", "betvip_md5", "Betvip MD5");

// Max789
registerPredictionRoutes("/api/taixiu/max789", "max789_hu", "Max789 Hũ");
registerPredictionRoutes("/api/md5/max789", "max789_md5", "Max789 MD5");

/* ================================================================
 *  START SERVER
 * ================================================================ */
const start = async () => {
  try {
    await app.listen({ port: PORT, host: "0.0.0.0" });
  } catch (err) {
    console.error("❌ Lỗi khởi động server:", err.message);
    process.exit(1);
  }

  // Nạp dữ liệu sau khi server đã lên (không chặn thời gian khởi động)
  fetchAllFeeds();

  setInterval(fetchAllFeeds, 5000);
  setInterval(purgeExpiredKeys, 15000);
  setInterval(saveState, 20000);

  setInterval(() => {
    for (const feed of Object.values(FEEDS)) {
      verifyPredictions(feed, feed.history);
    }
  }, 3000);

  console.log("\n╔══════════════════════════════════════════════════════════════╗");
  console.log("║  TÀI XỈU HŨ & MD5 — ENSEMBLE 4 EXPERT + DETRIX KEY SYSTEM  ║");
  console.log("╠══════════════════════════════════════════════════════════════╣");
  console.log(`║  🚀 Server port: ${PORT}`);
  console.log("║  🌐 Trang chính: / -> ccccc.html                             ║");
  console.log("║  🛡️ Admin:      /admin-giabao@153-923-cvc -> admin.html      ║");
  console.log("╚══════════════════════════════════════════════════════════════╝\n");
};

process.on("SIGINT", () => { saveState(); process.exit(0); });
process.on("SIGTERM", () => { saveState(); process.exit(0); });

start();
