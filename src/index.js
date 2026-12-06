const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Key, X-ShouldCare-Signature, X-ShouldCare-Event"
};

const DEFAULT_SHOULDCARE_BASE = "https://shopshouldcare.com/api/v1";
const DEFAULT_SHOULDCARE_TOKEN = "shouldcare_pmrhv9ZZV7t38VcuzB2br6DtH0lVzNH0TtpD";
const DEFAULT_ADMIN_TOPUP_KEY = "miyano_topup_secret_2026";
const DEFAULT_JWT_SECRET = "miyano_jwt_secret_2026";

const memoryStore = globalThis.__MIYANO_SHOP_STORE__ || {
  usersByUsername: {},
  balances: {},
  ordersByCode: {},
  completedQueue: [],
  notifiedCodes: {},
  topupEvents: [],
  ackedTopupIds: {}
};
globalThis.__MIYANO_SHOP_STORE__ = memoryStore;

async function sha256Hex(text) {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64) {
  const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function signToken(payloadObj, env) {
  const secret = env?.JWT_SECRET || DEFAULT_JWT_SECRET;
  const headerB64 = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadB64 = toBase64Url(
    JSON.stringify({ ...payloadObj, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  );
  const unsigned = `${headerB64}.${payloadB64}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(unsigned));
  const sigB64 = toBase64Url(String.fromCharCode(...new Uint8Array(sigBuf)));
  return `${unsigned}.${sigB64}`;
}

async function verifyToken(token, env) {
  if (!token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const secret = env?.JWT_SECRET || DEFAULT_JWT_SECRET;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const normSig = sigB64.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normSig.length % 4 === 0 ? "" : "=".repeat(4 - (normSig.length % 4));
  const bin = atob(normSig + pad);
  const sigBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) sigBytes[i] = bin.charCodeAt(i);

  const ok = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!ok) return null;

  const payload = JSON.parse(fromBase64Url(payloadB64));
  if (!payload.exp || Date.now() > payload.exp) return null;
  return payload;
}

function makeDepositCode(username) {
  const clean = username.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "USER";
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `MYN${clean}${rand}`;
}

async function getStoredBalance(env, username) {
  const key = String(username || "").toLowerCase();
  if (!key) return 0;

  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT balance FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1")
        .bind(username)
        .first();
      if (row && typeof row.balance !== "undefined") {
        const val = Number(row.balance || 0);
        if (memoryStore.usersByUsername[key]) {
          memoryStore.usersByUsername[key].balance = val;
        }
        memoryStore.balances[key] = val;
        if (env?.SHOP_KV) {
          await env.SHOP_KV.put(`bal:${key}`, String(val));
        }
        return val;
      }
    } catch (_) {}
  }

  if (env?.SHOP_KV) {
    try {
      const kvVal = await env.SHOP_KV.get(`bal:${key}`);
      if (kvVal !== null) {
        const val = Number(kvVal || 0);
        memoryStore.balances[key] = val;
        return val;
      }
    } catch (_) {}
  }

  if (memoryStore.usersByUsername[key] && typeof memoryStore.usersByUsername[key].balance !== "undefined") {
    return Number(memoryStore.usersByUsername[key].balance || 0);
  }

  return Number(memoryStore.balances[key] || 0);
}

async function sanitizeUser(env, row) {
  if (!row) return null;
  const bal = await getStoredBalance(env, row.username);
  return {
    username: row.username,
    email: row.email || "",
    role: row.role || "user",
    status: row.status || "active",
    deposit_code: row.deposit_code,
    balance: Number(bal || 0)
  };
}

async function findUserByUsername(env, username) {
  const key = String(username || "").toLowerCase();
  if (!key) return null;
  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare(
          "SELECT username, email, password_hash, salt, role, status, deposit_code, balance FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1"
        )
        .bind(username)
        .first();
      if (row) return row;
    } catch (_) {}
  }
  return memoryStore.usersByUsername[key] || null;
}

async function handleAuthRegister(request, env) {
  try {
    let body = {};
    try {
      body = await request.json();
    } catch (_) {}

    const username = String(body.username || "").trim();
    const email = String(body.email || "").trim();
    const password = String(body.password || "");

    if (username.length < 3) {
      return new Response(JSON.stringify({ ok: false, message: "Tên đăng nhập tối thiểu 3 ký tự." }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }
    if (password.length < 4) {
      return new Response(JSON.stringify({ ok: false, message: "Mật khẩu tối thiểu 4 ký tự." }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }

    const existed = await findUserByUsername(env, username);
    if (existed) {
      return new Response(JSON.stringify({ ok: false, message: "Tên đăng nhập đã tồn tại." }), {
        status: 409,
        headers: JSON_HEADERS
      });
    }

    const salt = crypto.randomUUID().replace(/-/g, "");
    const passwordHash = await sha256Hex(`${salt}:${password}`);
    const depositCode = makeDepositCode(username);
    const role = "user";
    const status = "active";

    const userRecord = {
      username,
      email,
      password_hash: passwordHash,
      salt,
      role,
      status,
      deposit_code: depositCode,
      balance: 0
    };

    if (env?.DB) {
      await env.DB
        .prepare(
          "INSERT INTO users (username, email, password_hash, salt, role, status, deposit_code, balance) VALUES (?, ?, ?, ?, ?, ?, ?, 0)"
        )
        .bind(username, email, passwordHash, salt, role, status, depositCode)
        .run();
    }
    if (env?.SHOP_KV) {
      await env.SHOP_KV.put(`bal:${username.toLowerCase()}`, "0");
    }
    memoryStore.usersByUsername[username.toLowerCase()] = userRecord;

    const token = await signToken({ username }, env);
    return new Response(
      JSON.stringify({ ok: true, token, user: await sanitizeUser(env, userRecord) }),
      { status: 201, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi máy chủ khi đăng ký tài khoản.",
        error: err?.message || String(err)
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

async function handleAuthLogin(request, env) {
  try {
    let body = {};
    try {
      body = await request.json();
    } catch (_) {}

    const username = String(body.username || "").trim();
    const password = String(body.password || "");

    if (!username || !password) {
      return new Response(JSON.stringify({ ok: false, message: "Vui lòng nhập tên đăng nhập và mật khẩu." }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }

    const userRecord = await findUserByUsername(env, username);
    if (!userRecord) {
      return new Response(JSON.stringify({ ok: false, message: "Tài khoản không tồn tại." }), {
        status: 401,
        headers: JSON_HEADERS
      });
    }

    const passwordHash = userRecord.salt
      ? await sha256Hex(`${userRecord.salt}:${password}`)
      : await sha256Hex(password);

    if (passwordHash !== userRecord.password_hash) {
      return new Response(JSON.stringify({ ok: false, message: "Sai mật khẩu." }), {
        status: 401,
        headers: JSON_HEADERS
      });
    }

    const token = await signToken({ username: userRecord.username }, env);
    return new Response(
      JSON.stringify({ ok: true, token, user: await sanitizeUser(env, userRecord) }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi máy chủ khi đăng nhập.",
        error: err?.message || String(err)
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

async function handleAuthMe(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  const userRecord = await findUserByUsername(env, payload.username);
  if (userRecord) {
    return new Response(
      JSON.stringify({ ok: true, user: await sanitizeUser(env, userRecord) }),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  const bal = await getStoredBalance(env, payload.username);
  return new Response(
    JSON.stringify({
      ok: true,
      user: {
        username: payload.username,
        role: "user",
        status: "active",
        balance: Number(bal || 0)
      }
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

function getUpstreamConfig(env) {
  const base = (env?.SHOULDCARE_API_BASE || DEFAULT_SHOULDCARE_BASE).replace(/\/+$/, "");
  const token = env?.SHOULDCARE_API_TOKEN || env?.ROBUX_API_KEY || DEFAULT_SHOULDCARE_TOKEN;
  return { base, token };
}

function checkAdminKey(request, env) {
  const expected = env?.ADMIN_TOPUP_KEY || DEFAULT_ADMIN_TOPUP_KEY;
  const provided = request.headers.get("X-Admin-Key") || "";
  return provided === expected;
}

function resolvePackageLabel(body, is120h) {
  if (body?.package_label) return String(body.package_label).trim();
  const channel = String(body?.channel || "").trim();
  const mapByChannel = {
    volienCk: "Robux Vô Liền (Chuyển khoản)",
    h120Ck: "Robux 120h (Chuyển khoản)",
    volienThe: "Robux Vô Liền (Nạp thẻ)",
    h120The: "Robux 120h (Nạp thẻ)"
  };
  if (mapByChannel[channel]) return mapByChannel[channel];
  return is120h ? "Robux 120h" : "Robux Vô Liền";
}

async function saveOrderMeta(env, code, meta) {
  if (!code) return;
  memoryStore.ordersByCode[code] = meta;
  if (env?.SHOP_KV) {
    await env.SHOP_KV.put(`order_meta:${code}`, JSON.stringify(meta));
  }
}

async function getOrderMeta(env, code) {
  if (!code) return null;
  if (memoryStore.ordersByCode[code]) return memoryStore.ordersByCode[code];
  if (env?.SHOP_KV) {
    const raw = await env.SHOP_KV.get(`order_meta:${code}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        memoryStore.ordersByCode[code] = parsed;
        return parsed;
      } catch (_) {}
    }
  }
  return null;
}

async function queueCompletedOrderForBot(env, orderResult) {
  const code = String(orderResult.order_code || "").trim();
  if (!code) return;

  if (memoryStore.notifiedCodes[code]) return;
  if (env?.SHOP_KV && (await env.SHOP_KV.get(`notified_order:${code}`))) {
    memoryStore.notifiedCodes[code] = true;
    return;
  }

  const meta = await getOrderMeta(env, code);
  const entry = {
    ...meta,
    ...orderResult,
    package_label:
      orderResult.package_label ||
      meta?.package_label ||
      (String(orderResult.package_type || meta?.package_type || "").toLowerCase() === "120h"
        ? "Robux 120h"
        : "Robux Vô Liền"),
    price_vnd: Number(orderResult.price || orderResult.price_vnd || meta?.price_vnd || 0),
    purchased_at: meta?.purchased_at || orderResult.purchased_at || null,
    completed_at: orderResult.timestamp || new Date().toISOString()
  };

  const exists = memoryStore.completedQueue.some((item) => item.order_code === code);
  if (!exists) {
    memoryStore.completedQueue.push(entry);
  }
}

async function addBalanceToStore(env, username, amount) {
  const key = String(username || "").toLowerCase();

  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT balance FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1")
        .bind(username)
        .first();
      if (row) {
        const newBalance = Number(row.balance || 0) + amount;
        await env.DB
          .prepare("UPDATE users SET balance = ? WHERE LOWER(username) = LOWER(?)")
          .bind(newBalance, username)
          .run();
        if (memoryStore.usersByUsername[key]) {
          memoryStore.usersByUsername[key].balance = newBalance;
        }
        memoryStore.balances[key] = newBalance;
        if (env?.SHOP_KV) {
          await env.SHOP_KV.put(`bal:${key}`, String(newBalance));
        }
        return newBalance;
      }
    } catch (_) {}
  }

  let currentBal = 0;
  if (env?.SHOP_KV) {
    try {
      const kvRaw = await env.SHOP_KV.get(`bal:${key}`);
      if (kvRaw !== null) {
        currentBal = Number(kvRaw || 0);
      } else if (memoryStore.usersByUsername[key]) {
        currentBal = Number(memoryStore.usersByUsername[key].balance || 0);
      } else {
        currentBal = Number(memoryStore.balances[key] || 0);
      }
    } catch (_) {
      currentBal = Number(memoryStore.balances[key] || 0);
    }
  } else if (memoryStore.usersByUsername[key]) {
    currentBal = Number(memoryStore.usersByUsername[key].balance || 0);
  } else {
    currentBal = Number(memoryStore.balances[key] || 0);
  }

  const newBalance = currentBal + amount;
  if (memoryStore.usersByUsername[key]) {
    memoryStore.usersByUsername[key].balance = newBalance;
  }
  memoryStore.balances[key] = newBalance;
  if (env?.SHOP_KV) {
    await env.SHOP_KV.put(`bal:${key}`, String(newBalance));
  }
  return newBalance;
}

async function isTopupEventAcked(env, eventId) {
  if (!eventId) return true;
  if (memoryStore.ackedTopupIds?.[eventId]) return true;
  if (env?.SHOP_KV) {
    const kvAck = await env.SHOP_KV.get(`acked_topup:${eventId}`);
    if (kvAck) {
      memoryStore.ackedTopupIds[eventId] = true;
      return true;
    }
  }
  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT acked FROM topup_events WHERE id = ? LIMIT 1")
        .bind(eventId)
        .first();
      if (row && Number(row.acked) === 1) {
        memoryStore.ackedTopupIds[eventId] = true;
        return true;
      }
    } catch (_) {}
  }
  return false;
}

async function queueTopupEventForUser(env, eventObj) {
  if (!eventObj?.id) return;
  if (!memoryStore.topupEvents) memoryStore.topupEvents = [];
  if (!memoryStore.ackedTopupIds) memoryStore.ackedTopupIds = {};
  if (await isTopupEventAcked(env, eventObj.id)) return;

  const exists = memoryStore.topupEvents.some((item) => item.id === eventObj.id);
  if (!exists) {
    memoryStore.topupEvents.push(eventObj);
  }

  if (env?.SHOP_KV) {
    await env.SHOP_KV.put(`topup_event:${eventObj.id}`, JSON.stringify(eventObj));
    const uKey = String(eventObj.username || "").toLowerCase();
    const kvListRaw = await env.SHOP_KV.get(`topup_events:${uKey}`);
    let list = [];
    try {
      list = kvListRaw ? JSON.parse(kvListRaw) : [];
    } catch (_) {
      list = [];
    }
    if (!Array.isArray(list)) list = [];
    if (!list.some((item) => item.id === eventObj.id)) {
      list.push(eventObj);
      await env.SHOP_KV.put(`topup_events:${uKey}`, JSON.stringify(list));
    }
  }

  if (env?.DB) {
    try {
      await env.DB
        .prepare(
          "INSERT OR IGNORE INTO topup_events (id, username, added, balance, message, acked, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
        )
        .bind(
          eventObj.id,
          eventObj.username,
          Number(eventObj.added || 0),
          Number(eventObj.balance || 0),
          String(eventObj.message || ""),
          eventObj.created_at || new Date().toISOString()
        )
        .run();
    } catch (_) {}
  }
}

async function handleGetTopupEventsForUser(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  const unameLower = String(payload.username).toLowerCase();
  const memEvents = (memoryStore.topupEvents || []).filter(
    (ev) => String(ev.username || "").toLowerCase() === unameLower
  );

  let kvEvents = [];
  if (env?.SHOP_KV) {
    const kvListRaw = await env.SHOP_KV.get(`topup_events:${unameLower}`);
    try {
      const parsed = kvListRaw ? JSON.parse(kvListRaw) : [];
      if (Array.isArray(parsed)) {
        kvEvents = parsed;
      }
    } catch (_) {}
  }

  let dbEvents = [];
  if (env?.DB) {
    try {
      const res = await env.DB
        .prepare(
          "SELECT id, username, added, balance, message, created_at FROM topup_events WHERE LOWER(username) = LOWER(?) AND acked = 0 ORDER BY created_at ASC"
        )
        .bind(payload.username)
        .all();
      if (Array.isArray(res?.results)) {
        dbEvents = res.results;
      }
    } catch (_) {}
  }

  const mergedMap = new Map();
  for (const ev of [...dbEvents, ...kvEvents, ...memEvents]) {
    if (!ev || !ev.id) continue;
    if (await isTopupEventAcked(env, ev.id)) continue;
    mergedMap.set(ev.id, ev);
  }

  const events = Array.from(mergedMap.values());
  const latestBalance = await getStoredBalance(env, payload.username);

  return new Response(
    JSON.stringify({ ok: true, events, balance: Number(latestBalance || 0) }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleAckTopupEvent(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const eventId = String(body.id || "").trim();
  if (eventId) {
    if (!memoryStore.ackedTopupIds) memoryStore.ackedTopupIds = {};
    memoryStore.ackedTopupIds[eventId] = true;
    memoryStore.topupEvents = (memoryStore.topupEvents || []).filter((ev) => ev.id !== eventId);

    if (env?.SHOP_KV) {
      await env.SHOP_KV.put(`acked_topup:${eventId}`, "1");
      await env.SHOP_KV.delete(`topup_event:${eventId}`).catch(() => {});
      const uKey = String(payload.username || "").toLowerCase();
      const kvListRaw = await env.SHOP_KV.get(`topup_events:${uKey}`);
      if (kvListRaw) {
        try {
          const parsed = JSON.parse(kvListRaw);
          const remaining = Array.isArray(parsed) ? parsed.filter((ev) => ev.id !== eventId) : [];
          await env.SHOP_KV.put(`topup_events:${uKey}`, JSON.stringify(remaining));
        } catch (_) {}
      }
    }

    if (env?.DB) {
      try {
        await env.DB
          .prepare("UPDATE topup_events SET acked = 1 WHERE id = ?")
          .bind(eventId)
          .run();
      } catch (_) {}
    }
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: JSON_HEADERS });
}

async function handleAdminTopup(request, env) {
  if (!checkAdminKey(request, env)) {
    return new Response(JSON.stringify({ ok: false, message: "Sai X-Admin-Key." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const username = String(body.username || "").trim();
  const amount = Math.floor(Number(body.amount || 0));

  if (!username || amount <= 0) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu username hoặc số tiền hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const newBalance = await addBalanceToStore(env, username, amount);
  const topupEvent = {
    id: `topup_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    username,
    added: amount,
    balance: newBalance,
    message: body.message || `Tài khoản ${username} vừa được cộng +${amount.toLocaleString("vi-VN")}đ vào ví.`,
    created_at: new Date().toISOString()
  };
  await queueTopupEventForUser(env, topupEvent);

  return new Response(
    JSON.stringify({
      ok: true,
      username,
      added: amount,
      balance: newBalance
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleGetCompletedOrdersForBot(request, env) {
  if (!checkAdminKey(request, env)) {
    return new Response(JSON.stringify({ ok: false, message: "Unauthorized" }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  return new Response(
    JSON.stringify({ ok: true, orders: memoryStore.completedQueue }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleAckCompletedOrder(request, env) {
  if (!checkAdminKey(request, env)) {
    return new Response(JSON.stringify({ ok: false, message: "Unauthorized" }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const code = String(body.order_code || "").trim();
  if (code) {
    memoryStore.notifiedCodes[code] = true;
    memoryStore.completedQueue = memoryStore.completedQueue.filter((item) => item.order_code !== code);
    if (env?.SHOP_KV) {
      await env.SHOP_KV.put(`notified_order:${code}`, "1");
    }
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: JSON_HEADERS });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: JSON_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "");

    if (pathname === "/api/auth/register" && request.method === "POST") {
      return handleAuthRegister(request, env);
    }

    if (pathname === "/api/auth/login" && request.method === "POST") {
      return handleAuthLogin(request, env);
    }

    if (pathname === "/api/auth/me" && request.method === "GET") {
      return handleAuthMe(request, env);
    }

    if (pathname === "/api/roblox/gamepasses" && request.method === "GET") {
      return handleGamepassesProxy(url, env);
    }

    if (pathname === "/api/roblox/check-plus" && request.method === "POST") {
      return handleCheckPlusProxy(request, env);
    }

    if (pathname === "/api/orders/create" && request.method === "POST") {
      return handleOrderCreateProxy(request, env);
    }

    if (pathname === "/api/orders/status" && request.method === "GET") {
      return handleOrderStatusProxy(url, env);
    }

    if (pathname === "/api/webhooks/shouldcare" && request.method === "POST") {
      return handleShouldCareWebhook(request, env);
    }

    if (pathname === "/api/admin/topup" && request.method === "POST") {
      return handleAdminTopup(request, env);
    }

    if (pathname === "/api/bot/completed-orders" && request.method === "GET") {
      return handleGetCompletedOrdersForBot(request, env);
    }

    if (pathname === "/api/bot/topup-events" && request.method === "GET") {
      return handleGetTopupEventsForUser(request, env);
    }

    if (pathname === "/api/bot/topup-events/ack" && request.method === "POST") {
      return handleAckTopupEvent(request, env);
    }

    if (pathname === "/api/bot/completed-orders/ack" && request.method === "POST") {
      return handleAckCompletedOrder(request, env);
    }

    return new Response(JSON.stringify({ ok: false, message: "Route không tồn tại." }), {
      status: 404,
      headers: JSON_HEADERS
    });
  }
};

async function forwardUpstreamJson(upstreamUrl, fetchInit) {
  try {
    const upstreamRes = await fetch(upstreamUrl, fetchInit);
    const text = await upstreamRes.text();
    const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";

    return new Response(text, {
      status: upstreamRes.status,
      headers: {
        ...JSON_HEADERS,
        "Content-Type": contentType
      }
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi kết nối tới API nhà cung cấp.",
        error: err?.message || String(err)
      }),
      {
        status: 502,
        headers: JSON_HEADERS
      }
    );
  }
}

async function handleGamepassesProxy(url, env) {
  const username = (url.searchParams.get("username") || "").trim();
  if (!username) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu tham số username." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  const upstreamUrl = `${base}/roblox/gamepasses?username=${encodeURIComponent(username)}`;
  return forwardUpstreamJson(upstreamUrl, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      "Content-Type": "application/json"
    }
  });
}

async function handleCheckPlusProxy(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const username = String(body.username || "").trim();
  if (!username) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu username Roblox." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  const upstreamUrl = `${base}/roblox/check-plus`;
  return forwardUpstreamJson(upstreamUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ username })
  });
}

async function handleOrderCreateProxy(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  const is120h = String(body.package_type || "").toLowerCase() === "120h" || Boolean(body.gamepass_id);
  const endpoint = is120h ? "/orders/robux-120h" : "/orders/robux-plus";
  const packageLabel = resolvePackageLabel(body, is120h);
  const purchasedAt = new Date().toISOString();

  const upstreamPayload = is120h
    ? {
        gamepass_id: Number(body.gamepass_id || 0),
        robux_amount: Number(body.robux_amount || 0),
        username: String(body.roblox_username || body.username || "").trim(),
        ...(body.place_id ? { place_id: Number(body.place_id) } : {})
      }
    : {
        username: String(body.roblox_username || body.username || "").trim(),
        robux_amount: Number(body.robux_amount || 0),
        mode: body.mode || "auto"
      };

  try {
    const upstreamRes = await fetch(`${base}${endpoint}`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(upstreamPayload)
    });

    const text = await upstreamRes.text();
    const contentType = upstreamRes.headers.get("content-type") || "application/json; charset=utf-8";

    try {
      const parsed = JSON.parse(text);
      const orderObj = parsed?.order || parsed?.data || parsed;
      const orderCode = String(orderObj?.order_code || orderObj?.code || "").trim();
      if (orderCode) {
        await saveOrderMeta(env, orderCode, {
          package_label: packageLabel,
          package_type: is120h ? "120h" : "plus",
          price_vnd: Number(body.price_vnd || orderObj?.price || 0),
          purchased_at: purchasedAt
        });
      }
    } catch (_) {}

    return new Response(text, {
      status: upstreamRes.status,
      headers: {
        ...JSON_HEADERS,
        "Content-Type": contentType
      }
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi kết nối tới API nhà cung cấp.",
        error: err?.message || String(err)
      }),
      {
        status: 502,
        headers: JSON_HEADERS
      }
    );
  }
}

async function handleOrderStatusProxy(url, env) {
  const orderCode = (url.searchParams.get("order_code") || "").trim();
  if (!orderCode) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu order_code." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  const upstreamUrl = `${base}/orders/status?order_code=${encodeURIComponent(orderCode)}`;
  return forwardUpstreamJson(upstreamUrl, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      "Content-Type": "application/json"
    }
  });
}

async function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret) return true;
  if (!signatureHeader) return false;
  try {
    const cleanSig = String(signatureHeader).replace(/^sha256=/i, "").trim().toLowerCase();
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
    const expectedHex = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return cleanSig === expectedHex;
  } catch (_) {
    return false;
  }
}

async function handleShouldCareWebhook(request, env) {
  const rawBody = await request.text();
  const signature = request.headers.get("X-ShouldCare-Signature") || "";
  const eventHeader = request.headers.get("X-ShouldCare-Event") || "";

  const validSig = await verifyWebhookSignature(rawBody, signature, env?.SHOULDCARE_WEBHOOK_SECRET || "");
  if (!validSig) {
    return new Response(JSON.stringify({ ok: false, message: "Chữ ký Webhook không hợp lệ." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let payload = {};
  try {
    payload = JSON.parse(rawBody);
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, message: "Payload JSON không hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const normalizedResult = {
    event: payload.event || eventHeader || "order.updated",
    order_code: payload.order_code || "",
    status: payload.status || "",
    robux_amount: Number(payload.robux_amount || 0),
    delivered_robux: Number(payload.delivered_robux || 0),
    username: payload.username || "",
    gamepass_id: payload.gamepass_id ?? null,
    price: Number(payload.price || 0),
    done_image: payload.done_image || null,
    cancel_reason: payload.cancel_reason || null,
    message: payload.message || "",
    timestamp: payload.timestamp || new Date().toISOString()
  };

  const isCompleted =
    String(normalizedResult.status).toLowerCase() === "completed" ||
    String(normalizedResult.event).toLowerCase() === "order.completed";

  if (isCompleted) {
    await queueCompletedOrderForBot(env, normalizedResult);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      received: true,
      order_result: normalizedResult
    }),
    {
      status: 200,
      headers: JSON_HEADERS
    }
  );
}
