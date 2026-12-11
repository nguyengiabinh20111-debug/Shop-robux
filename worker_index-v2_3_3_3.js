const FIXED_SHOP_PRICE_VND = 11000;
const FIXED_SHOP_ROBUX_UNIT = 70;

const MANUAL_VOLIEN_PRICE_VND = 17000;
const MANUAL_VOLIEN_ROBUX_UNIT = 55;
const MANUAL_VOLIEN_MIN_ROBUX = 55;

const AUTO_VOLIEN_PRICE_VND = 15000;
const AUTO_VOLIEN_ROBUX_UNIT = 55;
const AUTO_VOLIEN_MIN_ROBUX = 55;

const GAMEPASS_FEE_RATE = 0.3;
const GAMEPASS_KEEP_RATE = 0.7;

function calcFixed120hShopPriceVnd(robuxAmount, cfg = {}) {
  const amt = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  if (amt <= 0) return 0;
  const unitPrice = Number(cfg.fixed120hPriceVnd ?? FIXED_SHOP_PRICE_VND) || FIXED_SHOP_PRICE_VND;
  const unitRobux = Number(cfg.fixed120hRobuxUnit ?? FIXED_SHOP_ROBUX_UNIT) || FIXED_SHOP_ROBUX_UNIT;
  const step = Math.max(1, Number(cfg.roundStep ?? 1) || 1);
  const raw = (amt * unitPrice) / unitRobux;
  return roundPriceByStep(raw, step);
}

function calcManualVolienPriceVnd(robuxAmount, cfg = {}) {
  const amt = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  if (amt <= 0) return 0;
  const unitPrice = Number(cfg.manualVolienPriceVnd ?? MANUAL_VOLIEN_PRICE_VND) || MANUAL_VOLIEN_PRICE_VND;
  const unitRobux = Number(cfg.manualVolienRobuxUnit ?? MANUAL_VOLIEN_ROBUX_UNIT) || MANUAL_VOLIEN_ROBUX_UNIT;
  const step = Math.max(1, Number(cfg.roundStep ?? 1) || 1);
  const raw = (amt * unitPrice) / unitRobux;
  return roundPriceByStep(raw, step);
}

function calcRobloxTax30(robuxAmount) {
  const amt = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  const receivedAfterTax = Math.floor(amt * GAMEPASS_KEEP_RATE);
  const taxDeducted = amt - receivedAfterTax;
  const grossPriceNeeded = Math.ceil(amt / GAMEPASS_KEEP_RATE);
  const grossTaxAdded = grossPriceNeeded - amt;
  return {
    rate: GAMEPASS_FEE_RATE,
    keep_rate: GAMEPASS_KEEP_RATE,
    selected_robux: amt,
    input_robux: amt,
    received_after_tax: receivedAfterTax,
    robux_after_tax_30: receivedAfterTax,
    tax_deducted: taxDeducted,
    gross_price_needed: grossPriceNeeded,
    gross_tax_added: grossTaxAdded
  };
}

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
const DEFAULT_SEPAY_API_KEY = "S268HCLGDTNUDMYIFVVXKQOO7YTQAHWPI0QKBK40JPEL9TIVGF3PANDHB3ZU1ZFW";
const DEFAULT_DISCORD_LOG_WEBHOOK_URL = "https://discord.com/api/webhooks/1579849444986454017/PQG0OzBXYa2NMHpZcSEQcY0h8gfcIFpkpFEknQlJ8H3f54kQQFoB0N99NszXkHCEsff2";

function detectVolienMode(body = {}) {
  const rawMode = String(
    body.volien_mode ??
      body.delivery_mode ??
      body.agent_mode ??
      body.mode ??
      body.package_mode ??
      body.sub_mode ??
      ""
  )
    .trim()
    .toLowerCase();

  const packageTypeRaw = String(body.package_type || "").trim().toLowerCase();
  const channelRaw = String(body.channel || "").trim().toLowerCase();
  const labelRaw = String(body.package_label || "").trim().toLowerCase();

  const isManualFlag =
    Boolean(body.is_manual) ||
    Boolean(body.manual_mode) ||
    Boolean(body.requires_agency_approval) ||
    rawMode === "manual" ||
    rawMode === "thu_cong" ||
    rawMode === "thủ công" ||
    rawMode === "agency_manual" ||
    packageTypeRaw === "manual" ||
    packageTypeRaw === "plus_manual" ||
    channelRaw.includes("manual") ||
    channelRaw.includes("thucong") ||
    labelRaw.includes("thủ công") ||
    labelRaw.includes("manual");

  return isManualFlag ? "manual" : "auto";
}

function attachBalanceChange(payloadObj, deltaAmount, reasonText) {
  const numDelta = Number(deltaAmount || 0);
  if (!numDelta || Number.isNaN(numDelta)) return payloadObj;
  const currentBal = Number(payloadObj?.balance ?? payloadObj?.user?.balance ?? 0);
  const updatedUser = payloadObj?.user && typeof payloadObj.user === "object"
    ? {
        ...payloadObj.user,
        balance: currentBal,
        ...(numDelta > 0 ? { last_topup_note: reasonText || "Cộng tiền vào tài khoản" } : {}),
        ...(numDelta < 0 ? { last_deduct_note: reasonText || "Trừ tiền tài khoản" } : {})
      }
    : payloadObj?.user;
  return {
    ...payloadObj,
    ...(updatedUser ? { user: updatedUser } : {}),
    balance: currentBal,
    balance_change: {
      delta: numDelta,
      reason: reasonText || (numDelta > 0 ? "Cộng tiền vào tài khoản" : "Trừ tiền tài khoản")
    }
  };
}

function extractDepositCodeFromText(text) {
  const upper = String(text || "").toUpperCase();
  const matches = upper.match(/MYN[A-Z0-9]{4,24}/g);
  return matches && matches.length > 0 ? matches[0] : "";
}

async function findUserByDepositCode(env, depositCode) {
  const cleanCode = String(depositCode || "").trim().toUpperCase();
  if (!cleanCode) return null;

  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT username, deposit_code, balance FROM users WHERE UPPER(deposit_code) = ? LIMIT 1")
        .bind(cleanCode)
        .first();
      if (row) return row;
    } catch (_) {}
  }

  if (env?.SHOP_KV) {
    try {
      const mappedUname = await env.SHOP_KV.get(`deposit_code:${cleanCode}`);
      if (mappedUname) {
        return { username: mappedUname, deposit_code: cleanCode };
      }
    } catch (_) {}
  }

  const memUsers = Object.values(memoryStore.usersByUsername || {});
  for (const u of memUsers) {
    if (String(u?.deposit_code || "").toUpperCase() === cleanCode) {
      return u;
    }
  }

  const stripped = cleanCode.replace(/^MYN/, "").replace(/\d{4}$/, "");
  if (stripped && env?.DB) {
    try {
      const fallbackRow = await env.DB
        .prepare("SELECT username, deposit_code, balance FROM users WHERE UPPER(username) = ? LIMIT 1")
        .bind(stripped)
        .first();
      if (fallbackRow) {
        if (!fallbackRow.deposit_code) {
          await env.DB
            .prepare("UPDATE users SET deposit_code = ? WHERE LOWER(username) = LOWER(?)")
            .bind(cleanCode, fallbackRow.username)
            .run();
          fallbackRow.deposit_code = cleanCode;
        }
        if (env?.SHOP_KV) {
          await safeKvPut(env, `deposit_code:${cleanCode}`, fallbackRow.username);
        }
        return fallbackRow;
      }
    } catch (_) {}
  }

  return null;
}

async function isSepayTxProcessed(env, txKey) {
  if (!txKey) return false;
  if (memoryStore.processedSepayTx?.[txKey]) return true;
  if (env?.SHOP_KV) {
    try {
      const done = await env.SHOP_KV.get(`sepay_tx:${txKey}`);
      if (done) {
        if (!memoryStore.processedSepayTx) memoryStore.processedSepayTx = {};
        memoryStore.processedSepayTx[txKey] = true;
        return true;
      }
    } catch (_) {}
  }
  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT tx_key FROM sepay_transactions WHERE tx_key = ? LIMIT 1")
        .bind(txKey)
        .first();
      if (row) {
        if (!memoryStore.processedSepayTx) memoryStore.processedSepayTx = {};
        memoryStore.processedSepayTx[txKey] = true;
        return true;
      }
    } catch (_) {}
  }
  return false;
}

async function markSepayTxProcessed(env, txKey, infoObj) {
  if (!txKey) return;
  if (!memoryStore.processedSepayTx) memoryStore.processedSepayTx = {};
  memoryStore.processedSepayTx[txKey] = true;
  if (env?.SHOP_KV) {
    try {
      await safeKvPut(env, `sepay_tx:${txKey}`, JSON.stringify(infoObj || { ok: true, at: new Date().toISOString() }));
    } catch (_) {}
  }
  if (env?.DB) {
    try {
      await env.DB
        .prepare("CREATE TABLE IF NOT EXISTS sepay_transactions (tx_key TEXT PRIMARY KEY, username TEXT, amount INTEGER, deposit_code TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)")
        .run();
      await env.DB
        .prepare("INSERT OR IGNORE INTO sepay_transactions (tx_key, username, amount, deposit_code, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(
          txKey,
          String(infoObj?.username || ""),
          Number(infoObj?.amount || 0),
          String(infoObj?.deposit_code || ""),
          new Date().toISOString()
        )
        .run();
    } catch (_) {}
  }
}

function verifySepayAuth(request, env) {
  const expectedKey = String(env?.SEPAY_API_KEY || DEFAULT_SEPAY_API_KEY || "").trim();
  if (!expectedKey) return true;

  const authHeader = String(request.headers.get("Authorization") || "").trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const apikeyHeader = authHeader.match(/^Apikey\s+(.+)$/i);
  const xApiKey = String(request.headers.get("X-Api-Key") || request.headers.get("X-Sepay-Api-Key") || "").trim();

  const provided =
    (bearerMatch && bearerMatch[1].trim()) ||
    (apikeyHeader && apikeyHeader[1].trim()) ||
    xApiKey ||
    (authHeader && !authHeader.includes(" ") ? authHeader : "");

  return provided === expectedKey;
}

async function handleSepayWebhook(request, env) {
  if (!verifySepayAuth(request, env)) {
    return new Response(JSON.stringify({ ok: false, success: false, message: "Sai API Key / Authorization của SePay." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, success: false, message: "Payload JSON không hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const transferType = String(body.transferType || body.transfer_type || "in").toLowerCase();
  if (transferType && transferType !== "in") {
    return new Response(
      JSON.stringify({ ok: true, success: true, ignored: true, message: "Bỏ qua giao dịch tiền ra." }),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  const amount = Math.floor(
    Number(body.transferAmount ?? body.transfer_amount ?? body.amountIn ?? body.amount ?? 0)
  );
  if (!Number.isFinite(amount) || amount <= 0) {
    return new Response(
      JSON.stringify({ ok: false, success: false, message: "Số tiền giao dịch không hợp lệ." }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const contentText = [
    body.content,
    body.description,
    body.transferContent,
    body.transfer_content,
    body.code,
    body.referenceCode
  ]
    .filter(Boolean)
    .join(" ");

  const depositCode = extractDepositCodeFromText(contentText);
  if (!depositCode) {
    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        credited: false,
        message: "Không tìm thấy mã nạp MYN... trong nội dung chuyển khoản.",
        content: contentText
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  const userRow = await findUserByDepositCode(env, depositCode);
  if (!userRow?.username) {
    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        credited: false,
        message: `Không tìm thấy tài khoản khớp mã nạp ${depositCode}.`,
        deposit_code: depositCode
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  const txId = String(body.id ?? body.transaction_id ?? body.referenceCode ?? "").trim();
  const txKey = txId
    ? `id_${txId}`
    : `hash_${await sha256Hex(`${depositCode}|${amount}|${contentText}|${body.transactionDate || body.transfer_date || ""}`)}`;

  if (await isSepayTxProcessed(env, txKey)) {
    return new Response(
      JSON.stringify({
        ok: true,
        success: true,
        duplicate: true,
        message: "Giao dịch SePay này đã được cộng tiền trước đó."
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  const username = String(userRow.username).trim();
  const newBalance = await addBalanceToStore(env, username, amount);

  await markSepayTxProcessed(env, txKey, {
    username,
    amount,
    deposit_code: depositCode,
    gateway: body.gateway || body.bank_name || "MBBank",
    referenceCode: body.referenceCode || txId || ""
  });

  const topupEvent = {
    id: `sepay_${txId || Date.now()}`,
    username,
    added: amount,
    balance: newBalance,
    message: `Nạp thành công +${amount.toLocaleString("vi-VN")}đ qua MBBank (${body.gateway || "SePay"}, mã ${depositCode}).`,
    created_at: new Date().toISOString()
  };
  await queueTopupEventForUser(env, topupEvent);

  return new Response(
    JSON.stringify(
      attachBalanceChange(
        {
          ok: true,
          success: true,
          credited: true,
          username,
          deposit_code: depositCode,
          added: amount,
          balance: newBalance,
          gateway: body.gateway || "MBBank",
          message: topupEvent.message
        },
        amount,
        `Nạp SePay (${body.gateway || "MBBank"}) • Mã ${depositCode}`
      )
    ),
    { status: 200, headers: JSON_HEADERS }
  );
}

function isKvQuotaExceededError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("limit exceeded") || msg.includes("kv put()") || msg.includes("too many requests") || msg.includes("quota");
}

async function safeKvPut(env, key, value, opts) {
  if (!env?.SHOP_KV || !key) return false;
  if (memoryStore._kvPutBlockedForDay) return false;
  try {
    if (opts !== undefined) {
      await env.SHOP_KV.put(key, value, opts);
    } else {
      await env.SHOP_KV.put(key, value);
    }
    return true;
  } catch (err) {
    if (isKvQuotaExceededError(err)) {
      memoryStore._kvPutBlockedForDay = true;
      return false;
    }
    throw err;
  }
}

async function safeKvDelete(env, key) {
  if (!env?.SHOP_KV || !key) return false;
  if (memoryStore._kvPutBlockedForDay) return false;
  try {
    await env.SHOP_KV.delete(key);
    return true;
  } catch (err) {
    if (isKvQuotaExceededError(err)) {
      memoryStore._kvPutBlockedForDay = true;
      return false;
    }
    throw err;
  }
}

const memoryStore = globalThis.__MIYANO_SHOP_STORE__ || {
  usersByUsername: {},
  balances: {},
  ordersByCode: {},
  completedQueue: [],
  notifiedCodes: {},
  topupEvents: [],
  ackedTopupIds: {},
  forgotOtps: {}
};
globalThis.__MIYANO_SHOP_STORE__ = memoryStore;

async function sha256Hex(text) {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(b64url) {
  const norm = String(b64url || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function toBase64Url(str) {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function fromBase64Url(b64) {
  return new TextDecoder().decode(base64UrlToBytes(b64));
}

async function signToken(payloadObj, env) {
  const secret = String(env?.JWT_SECRET || DEFAULT_JWT_SECRET);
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
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${unsigned}.${sigB64}`;
}

async function verifyToken(token, env) {
  if (!token || typeof token !== "string") return null;
  const cleanToken = token.trim();
  const parts = cleanToken.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const secret = String(env?.JWT_SECRET || DEFAULT_JWT_SECRET);
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const sigBytes = base64UrlToBytes(sigB64);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );
    if (!ok) return null;

    const payloadJson = fromBase64Url(payloadB64);
    const payload = JSON.parse(payloadJson);
    if (!payload || !payload.username) return null;
    if (payload.exp && Date.now() > Number(payload.exp)) return null;

    return payload;
  } catch (_) {
    return null;
  }
}

function makeDepositCode(username) {
  const clean = username.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "USER";
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `MYN${clean}${rand}`;
}

function generateOtp6Code() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function findUserByIdentifier(env, identifierRaw) {
  const clean = String(identifierRaw || "").trim();
  const lower = clean.toLowerCase();
  if (!clean) return null;

  await ensureSchema(env);

  if (env?.DB) {
    try {
      if (lower.includes("@")) {
        const rowByEmail = await env.DB
          .prepare("SELECT id, username, email, password_hash, salt, role, status, deposit_code, balance FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1")
          .bind(lower)
          .first();
        if (rowByEmail) return rowByEmail;
      }
      const rowByUser = await env.DB
        .prepare("SELECT id, username, email, password_hash, salt, role, status, deposit_code, balance FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1")
        .bind(lower)
        .first();
      if (rowByUser) return rowByUser;
    } catch (_) {}
  }

  for (const u of Object.values(memoryStore.usersByUsername || {})) {
    if (!u) continue;
    if (String(u.username || "").toLowerCase() === lower) return u;
    if (lower.includes("@") && String(u.email || "").toLowerCase() === lower) return u;
  }

  return null;
}

async function sendForgotPasswordOtpEmail(env, toEmail, username, otp) {
  const resendKey = String(env?.RESEND_API_KEY || env?.EMAIL_API_KEY || "").trim();
  const brevoKey = String(env?.BREVO_API_KEY || "").trim();
  const fromAddress = String(env?.MAIL_FROM || env?.RESEND_FROM || "Shop Miyano <noreply@shopmiyano.com>").trim();

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #18181b; max-width: 480px; margin: 0 auto; padding: 20px; border: 1px solid #fed7aa; border-radius: 14px; background: #fffaf5;">
      <h2 style="margin: 0 0 10px; color: #c2410c;">Khôi phục mật khẩu — Shop Miyano</h2>
      <p style="margin: 0 0 8px;">Tài khoản: <b>${username}</b></p>
      <p style="margin: 0 0 10px;">Mã xác nhận đặt lại mật khẩu của bạn là:</p>
      <div style="font-size: 26px; font-weight: 800; letter-spacing: 5px; color: #ea580c; background: #ffffff; border: 1px dashed #fdba74; padding: 12px 18px; border-radius: 10px; display: inline-block; margin-bottom: 12px;">
        ${otp}
      </div>
      <p style="margin: 0; font-size: 13px; color: #4b5563;">Mã có hiệu lực trong <b>10 phút</b>. Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.</p>
    </div>
  `;

  if (resendKey) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${resendKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [toEmail],
        subject: "Mã xác nhận đặt lại mật khẩu — Shop Miyano",
        html: htmlBody
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gửi email (Resend) thất bại: ${errText}`);
    }
    return { provider: "resend" };
  }

  if (brevoKey) {
    const senderMatch = fromAddress.match(/^(.*)<([^>]+)>$/);
    const senderName = senderMatch ? senderMatch[1].trim() || "Shop Miyano" : "Shop Miyano";
    const senderEmail = senderMatch ? senderMatch[2].trim() : fromAddress;
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": brevoKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: toEmail }],
        subject: "Mã xác nhận đặt lại mật khẩu — Shop Miyano",
        htmlContent: htmlBody
      })
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gửi email (Brevo) thất bại: ${errText}`);
    }
    return { provider: "brevo" };
  }

  throw new Error("Chưa cấu hình Secret gửi mail (RESEND_API_KEY hoặc BREVO_API_KEY) trên Worker.");
}

async function handleForgotPasswordRequest(request, env) {
  try {
    let body = {};
    try {
      body = await request.json();
    } catch (_) {}

    const identifier = String(body.identifier || body.username || body.email || "").trim();
    if (!identifier) {
      return new Response(
        JSON.stringify({ ok: false, message: "Vui lòng nhập tên đăng nhập hoặc Gmail đã đăng ký." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const user = await findUserByIdentifier(env, identifier);
    if (!user) {
      return new Response(
        JSON.stringify({ ok: false, message: "Không tìm thấy tài khoản khớp với thông tin đã nhập." }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const email = String(user.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return new Response(
        JSON.stringify({ ok: false, message: "Tài khoản này chưa đăng ký Gmail nên không thể gửi mã khôi phục." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const userKey = String(user.username).toLowerCase();
    const cooldownKey = `forgot_cd:${userKey}`;
    if (memoryStore[cooldownKey] && Date.now() < memoryStore[cooldownKey]) {
      return new Response(
        JSON.stringify({ ok: false, message: "Vui lòng đợi 60 giây trước khi bấm gửi lại mã." }),
        { status: 429, headers: JSON_HEADERS }
      );
    }
    if (env?.SHOP_KV) {
      const kvCd = await env.SHOP_KV.get(cooldownKey);
      if (kvCd) {
        return new Response(
          JSON.stringify({ ok: false, message: "Vui lòng đợi 60 giây trước khi bấm gửi lại mã." }),
          { status: 429, headers: JSON_HEADERS }
        );
      }
    }

    const otp = generateOtp6Code();
    const otpPayload = JSON.stringify({
      otp,
      username: user.username,
      email,
      attempts: 0,
      created_at: new Date().toISOString()
    });

    const otpKey = `forgot_otp:${userKey}`;
    if (!memoryStore.forgotOtps) memoryStore.forgotOtps = {};
    memoryStore.forgotOtps[userKey] = {
      otp,
      username: user.username,
      email,
      attempts: 0,
      expires_at: Date.now() + 10 * 60 * 1000
    };
    memoryStore[cooldownKey] = Date.now() + 60 * 1000;

    if (env?.SHOP_KV) {
      await safeKvPut(env, otpKey, otpPayload, { expirationTtl: 600 });
      await safeKvPut(env, cooldownKey, "1", { expirationTtl: 60 });
    }

    await sendForgotPasswordOtpEmail(env, email, user.username, otp);

    return new Response(
      JSON.stringify({
        ok: true,
        username: user.username,
        message: "Đã gửi mã xác nhận 6 số về Gmail của bạn. Vui lòng kiểm tra hộp thư (kể cả Spam/Quảng cáo)."
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: err?.message || "Không gửi được mã xác nhận qua Gmail."
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

async function handleResetPasswordConfirm(request, env) {
  try {
    let body = {};
    try {
      body = await request.json();
    } catch (_) {}

    const identifier = String(body.identifier || body.username || body.email || "").trim();
    const otpInput = String(body.otp || "").trim();
    const newPassword = String(body.new_password || body.newPassword || "");

    if (!identifier || !otpInput) {
      return new Response(
        JSON.stringify({ ok: false, message: "Vui lòng nhập tài khoản/Gmail và mã xác nhận 6 số." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    if (newPassword.length < 4) {
      return new Response(
        JSON.stringify({ ok: false, message: "Mật khẩu mới tối thiểu 4 ký tự." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const user = await findUserByIdentifier(env, identifier);
    if (!user) {
      return new Response(
        JSON.stringify({ ok: false, message: "Tài khoản không tồn tại." }),
        { status: 404, headers: JSON_HEADERS }
      );
    }

    const userKey = String(user.username).toLowerCase();
    const otpKey = `forgot_otp:${userKey}`;

    let otpRecord = null;
    if (env?.SHOP_KV) {
      const rawKv = await env.SHOP_KV.get(otpKey);
      if (rawKv) {
        try {
          otpRecord = JSON.parse(rawKv);
        } catch (_) {}
      }
    }
    if (!otpRecord && memoryStore.forgotOtps?.[userKey]) {
      const memItem = memoryStore.forgotOtps[userKey];
      if (!memItem.expires_at || Date.now() <= memItem.expires_at) {
        otpRecord = memItem;
      }
    }

    if (!otpRecord || !otpRecord.otp) {
      return new Response(
        JSON.stringify({ ok: false, message: "Mã xác nhận đã hết hạn hoặc chưa được gửi." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const attempts = Number(otpRecord.attempts || 0);
    if (attempts >= 5) {
      if (env?.SHOP_KV) await safeKvDelete(env, otpKey);
      if (memoryStore.forgotOtps?.[userKey]) delete memoryStore.forgotOtps[userKey];
      return new Response(
        JSON.stringify({ ok: false, message: "Bạn nhập sai mã quá 5 lần, vui lòng gửi mã mới." }),
        { status: 429, headers: JSON_HEADERS }
      );
    }

    if (String(otpRecord.otp).trim() !== otpInput) {
      const nextAttempts = attempts + 1;
      otpRecord.attempts = nextAttempts;
      if (memoryStore.forgotOtps?.[userKey]) {
        memoryStore.forgotOtps[userKey].attempts = nextAttempts;
      }
      if (env?.SHOP_KV) {
        await safeKvPut(env, otpKey, JSON.stringify(otpRecord), { expirationTtl: 600 });
      }
      return new Response(
        JSON.stringify({ ok: false, message: "Mã xác nhận không chính xác." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const newSalt = crypto.randomUUID().replace(/-/g, "");
    const newHash = await sha256Hex(`${newSalt}:${newPassword}`);

    if (env?.DB) {
      await env.DB
        .prepare("UPDATE users SET password_hash = ?, salt = ? WHERE LOWER(username) = LOWER(?)")
        .bind(newHash, newSalt, user.username)
        .run();
    }

    if (memoryStore.usersByUsername?.[userKey]) {
      memoryStore.usersByUsername[userKey].salt = newSalt;
      memoryStore.usersByUsername[userKey].password_hash = newHash;
    }

    if (env?.SHOP_KV) {
      await safeKvDelete(env, otpKey);
    }
    if (memoryStore.forgotOtps?.[userKey]) {
      delete memoryStore.forgotOtps[userKey];
    }

    return new Response(
      JSON.stringify({
        ok: true,
        message: "Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới."
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: err?.message || "Lỗi máy chủ khi đặt lại mật khẩu."
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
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
          await safeKvPut(env, `bal:${key}`, String(val));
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
      await safeKvPut(env, `bal:${username.toLowerCase()}`, "0");
      await safeKvPut(env, `deposit_code:${depositCode.toUpperCase()}`, username);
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

function resolvePackageLabel(body, is120h, volienMode = "auto") {
  if (body?.package_label) return String(body.package_label).trim();
  const channel = String(body?.channel || "").trim();
  const isManualVolien = volienMode === "manual";
  const mapByChannel = {
    volienCk: isManualVolien ? "Robux Vô Liền Thủ Công (Chuyển khoản)" : "Robux Vô Liền Auto (Chuyển khoản)",
    volienThe: isManualVolien ? "Robux Vô Liền Thủ Công (Nạp thẻ)" : "Robux Vô Liền Auto (Nạp thẻ)"
  };
  if (mapByChannel[channel]) return mapByChannel[channel];
  if (is120h) return "Robux 120h";
  return isManualVolien ? "Robux Vô Liền Thủ Công" : "Robux Vô Liền Auto";
}

async function saveOrderMeta(env, code, meta) {
  if (!code) return;
  const cleanCode = String(code).trim().replace(/^#+/, "");
  memoryStore.ordersByCode[cleanCode] = meta;
  if (env?.SHOP_KV) {
    await safeKvPut(env, `order_meta:${cleanCode}`, JSON.stringify(meta));
  }
}

async function getOrderMeta(env, code) {
  if (!code) return null;
  const cleanCode = String(code).trim().replace(/^#+/, "");
  if (memoryStore.ordersByCode[cleanCode]) return memoryStore.ordersByCode[cleanCode];
  if (env?.SHOP_KV) {
    const raw = await env.SHOP_KV.get(`order_meta:${cleanCode}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        memoryStore.ordersByCode[cleanCode] = parsed;
        return parsed;
      } catch (_) {}
    }
  }
  return null;
}

function isOrderCompletedStatus(statusRaw) {
  const st = String(statusRaw || "").trim().toLowerCase();
  return (
    st === "completed" ||
    st === "done" ||
    st === "success" ||
    st === "finished" ||
    st === "delivered" ||
    st === "order.completed" ||
    st === "hoàn thành" ||
    st === "đã hoàn tất"
  );
}

function maskCustomerName(name) {
  const s = String(name || "").trim();
  if (!s) return "Khách hàng";
  if (s.length <= 2) return `${s[0]}*`;
  return `${s.slice(0, 2)}${"*".repeat(Math.min(4, s.length - 2))}${s.slice(-1)}`;
}

function formatVndLabel(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return "Theo gói";
  return `${num.toLocaleString("vi-VN")}đ`;
}

async function sendCompletedOrderToDiscordWebhook(env, orderPayload) {
  if (!orderPayload || !isOrderCompletedStatus(orderPayload.status || orderPayload.event)) {
    return { ok: false, sent: false, reason: "not_completed" };
  }

  const code = String(orderPayload.order_code || "").trim().replace(/^#+/, "");
  if (!code) return { ok: false, sent: false, reason: "missing_order_code" };

  if (!memoryStore.notifiedCodes) memoryStore.notifiedCodes = {};
  if (memoryStore.notifiedCodes[code]) {
    return { ok: true, sent: false, duplicate: true, order_code: code };
  }
  if (env?.SHOP_KV) {
    try {
      const done = await env.SHOP_KV.get(`notified_order:${code}`);
      if (done) {
        memoryStore.notifiedCodes[code] = true;
        return { ok: true, sent: false, duplicate: true, order_code: code };
      }
    } catch (_) {}
  }

  const webhookUrl = String(env?.DISCORD_LOG_WEBHOOK_URL || DEFAULT_DISCORD_LOG_WEBHOOK_URL || "").trim();
  if (!webhookUrl) return { ok: false, sent: false, reason: "missing_webhook_url" };

  const meta = await getOrderMeta(env, code);
  const fullOrder = {
    ...meta,
    ...orderPayload,
    order_code: code,
    status: "completed",
    package_label:
      orderPayload.package_label ||
      meta?.package_label ||
      (String(orderPayload.package_type || meta?.package_type || "").toLowerCase() === "120h"
        ? "Robux 120h"
        : String(orderPayload.delivery_mode || meta?.delivery_mode || "").toLowerCase() === "manual"
        ? "Robux Vô Liền Thủ Công"
        : "Robux Vô Liền Auto"),
    price_vnd: Number(orderPayload.price || orderPayload.price_vnd || meta?.price_vnd || 0),
    purchased_at: meta?.purchased_at || orderPayload.purchased_at || null,
    completed_at: orderPayload.timestamp || orderPayload.completed_at || new Date().toISOString()
  };

  const robuxAmt = Number(fullOrder.robux_amount || fullOrder.delivered_robux || 0);
  const deliveredAmt = Number(fullOrder.delivered_robux ?? robuxAmt);
  const priceVnd = Number(fullOrder.price_vnd || fullOrder.price || 0);
  const robloxName = String(fullOrder.roblox_username || fullOrder.username || "N/A").trim();
  const khachHang = maskCustomerName(fullOrder.username || "");

  const embed = {
    color: 0x10b981,
    title: "✅ Đơn hàng đã hoàn thành — Logs Uy Tín",
    fields: [
      { name: "📦 Gói đã chọn", value: String(fullOrder.package_label || "Robux"), inline: true },
      { name: "🎮 Username Roblox", value: robloxName || "N/A", inline: true },
      { name: "🔖 Mã đơn", value: code, inline: true },
      { name: "💎 Robux", value: `${robuxAmt.toLocaleString("vi-VN")} R$ (Đã giao: ${deliveredAmt.toLocaleString("vi-VN")} R$)`, inline: true },
      { name: "💰 Giá trị đơn", value: formatVndLabel(priceVnd), inline: true },
      { name: "👤 Khách hàng", value: `\`${khachHang}\``, inline: true }
    ],
    footer: { text: "Shop Miyano • Logs Uy Tín Tự Động" },
    timestamp: fullOrder.completed_at
  };

  if (fullOrder.done_image && /^https?:\/\//i.test(String(fullOrder.done_image))) {
    embed.image = { url: String(fullOrder.done_image) };
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ embeds: [embed] })
    });
    if (res.ok) {
      memoryStore.notifiedCodes[code] = true;
      if (env?.SHOP_KV) await safeKvPut(env, `notified_order:${code}`, "1");
      return { ok: true, sent: true, order_code: code };
    }
    return { ok: false, sent: false, status: res.status };
  } catch (err) {
    return { ok: false, sent: false, error: err?.message || String(err) };
  }
}

async function queueCompletedOrderForBot(env, orderResult) {
  const code = String(orderResult.order_code || "").trim().replace(/^#+/, "");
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
    order_code: code,
    package_label:
      orderResult.package_label ||
      meta?.package_label ||
      (String(orderResult.package_type || meta?.package_type || "").toLowerCase() === "120h"
        ? "Robux 120h"
        : String(orderResult.delivery_mode || meta?.delivery_mode || "").toLowerCase() === "manual"
        ? "Robux Vô Liền Thủ Công"
        : "Robux Vô Liền Auto"),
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
          await safeKvPut(env, `bal:${key}`, String(newBalance));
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
    await safeKvPut(env, `bal:${key}`, String(newBalance));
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
    await safeKvPut(env, `topup_event:${eventObj.id}`, JSON.stringify(eventObj));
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
      await safeKvPut(env, `topup_events:${uKey}`, JSON.stringify(list));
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
      await safeKvPut(env, `acked_topup:${eventId}`, "1");
      await safeKvDelete(env, `topup_event:${eventId}`);
      const uKey = String(payload.username || "").toLowerCase();
      const kvListRaw = await env.SHOP_KV.get(`topup_events:${uKey}`);
      if (kvListRaw) {
        try {
          const parsed = JSON.parse(kvListRaw);
          const remaining = Array.isArray(parsed) ? parsed.filter((ev) => ev.id !== eventId) : [];
          await safeKvPut(env, `topup_events:${uKey}`, JSON.stringify(remaining));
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
  try {
    if (!checkAdminKey(request, env)) {
      return new Response(JSON.stringify({ ok: false, message: "Sai X-Admin-Key." }), {
        status: 401,
        headers: JSON_HEADERS
      });
    }

    let body = {};
    try {
      body = await request.json();
    } catch (_) {
      return new Response(JSON.stringify({ ok: false, message: "Body JSON không hợp lệ." }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }

    const username = String(body.username || body.userId || "").trim();
    const amount = Math.floor(Number(body.amount || body.sotien || 0));

    if (!username || !Number.isFinite(amount) || amount <= 0) {
      return new Response(JSON.stringify({ ok: false, message: "Thiếu username hoặc số tiền hợp lệ." }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }

    await ensureSchema(env);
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
      JSON.stringify(
        attachBalanceChange(
          {
            ok: true,
            username,
            added: amount,
            balance: newBalance,
            message: body.message || `Cộng +${amount.toLocaleString("vi-VN")}đ vào ví`
          },
          amount,
          body.message || "Cộng tiền vào tài khoản"
        )
      ),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: err?.message || "Lỗi nội bộ khi cộng tiền."
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

async function handleAdminDeduct(request, env) {
  try {
    if (!checkAdminKey(request, env)) {
      return new Response(JSON.stringify({ ok: false, message: "Sai X-Admin-Key." }), {
        status: 401,
        headers: JSON_HEADERS
      });
    }

    let body = {};
    try {
      body = await request.json();
    } catch (_) {
      return new Response(JSON.stringify({ ok: false, message: "Body JSON không hợp lệ." }), {
        status: 400,
        headers: JSON_HEADERS
      });
    }

    const username = String(body.username || body.userId || "").trim();
    const amount = Math.floor(Number(body.amount || body.sotien || 0));
    const note = String(body.note || body.reason || "").trim();
    const allowNegative = Boolean(body.allow_negative ?? body.allowNegative ?? false);

    if (!username || !Number.isFinite(amount) || amount <= 0) {
      return new Response(
        JSON.stringify({ ok: false, message: "Thiếu username hoặc số tiền trừ hợp lệ." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const currentBal = await getStoredBalance(env, username);
    if (!allowNegative && currentBal < amount) {
      return new Response(
        JSON.stringify({
          ok: false,
          message: `Số dư không đủ để trừ (hiện có ${currentBal.toLocaleString("vi-VN")}đ, cần trừ ${amount.toLocaleString("vi-VN")}đ).`,
          balance: currentBal
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    let newBalance = currentBal - amount;
    if (!allowNegative) {
      const deductRes = await deductBalanceFromStore(env, username, amount);
      if (!deductRes.ok) {
        return new Response(
          JSON.stringify({
            ok: false,
            message: "Số dư không đủ để trừ (không cho phép trừ về số âm).",
            balance: Number(deductRes.balance || 0)
          }),
          { status: 400, headers: JSON_HEADERS }
        );
      }
      newBalance = Number(deductRes.balance || 0);
    } else {
      const key = username.toLowerCase();
      await ensureSchema(env);
      if (env?.DB) {
        await env.DB
          .prepare("UPDATE users SET balance = ? WHERE LOWER(username) = LOWER(?)")
          .bind(newBalance, username)
          .run()
          .catch(() => {});
      }
      if (memoryStore.usersByUsername?.[key]) {
        memoryStore.usersByUsername[key].balance = newBalance;
      }
      memoryStore.balances[key] = newBalance;
      if (env?.SHOP_KV) {
        await safeKvPut(env, `bal:${key}`, String(newBalance)).catch(() => {});
      }
    }

    const deductEvent = {
      id: `deduct_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      username,
      added: -amount,
      deducted: amount,
      balance: newBalance,
      message: note
        ? `Bị trừ -${amount.toLocaleString("vi-VN")}đ (${note}).`
        : `Tài khoản ${username} bị trừ -${amount.toLocaleString("vi-VN")}đ từ ví.`,
      created_at: new Date().toISOString()
    };
    await queueTopupEventForUser(env, deductEvent);

    return new Response(
      JSON.stringify(
        attachBalanceChange(
          {
            ok: true,
            username,
            deducted: amount,
            balance: newBalance,
            message: note ? `Trừ -${amount.toLocaleString("vi-VN")}đ (${note})` : `Trừ -${amount.toLocaleString("vi-VN")}đ từ ví`
          },
          -amount,
          note ? `Trừ tiền (${note})` : "Trừ tiền tài khoản"
        )
      ),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: err?.message || "Lỗi nội bộ khi trừ tiền."
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}

async function handleGetCompletedOrdersForBot(request, env) {
  if (!checkAdminKey(request, env)) {
    return new Response(JSON.stringify({ ok: false, message: "Unauthorized" }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  const onlyCompleted = (memoryStore.completedQueue || []).filter((item) =>
    isOrderCompletedStatus(item?.status || "completed")
  );

  return new Response(
    JSON.stringify({ ok: true, orders: onlyCompleted }),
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

  const code = String(body.order_code || "").trim().replace(/^#+/, "");
  if (code) {
    memoryStore.notifiedCodes[code] = true;
    memoryStore.completedQueue = memoryStore.completedQueue.filter((item) => item.order_code !== code);
    if (env?.SHOP_KV) {
      await safeKvPut(env, `notified_order:${code}`, "1");
    }
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: JSON_HEADERS });
}

async function ensureSchema(env) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        email TEXT DEFAULT '',
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        status TEXT DEFAULT 'active',
        deposit_code TEXT NOT NULL,
        balance INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `).run();
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS topup_events (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        added INTEGER NOT NULL DEFAULT 0,
        balance INTEGER NOT NULL DEFAULT 0,
        message TEXT DEFAULT '',
        acked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `).run();
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_code TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL,
        roblox_username TEXT NOT NULL,
        package_type TEXT NOT NULL,
        package_label TEXT NOT NULL,
        channel TEXT DEFAULT '',
        robux_amount INTEGER NOT NULL DEFAULT 0,
        price_vnd INTEGER NOT NULL DEFAULT 0,
        gamepass_id TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        message TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `).run();
    for (const colSql of [
      "ALTER TABLE orders ADD COLUMN provider_order_code TEXT DEFAULT ''",
      "ALTER TABLE orders ADD COLUMN status_message TEXT DEFAULT ''",
      "ALTER TABLE orders ADD COLUMN done_image TEXT DEFAULT ''",
      "ALTER TABLE orders ADD COLUMN proof_url TEXT DEFAULT ''",
      "ALTER TABLE orders ADD COLUMN cancel_reason TEXT DEFAULT ''",
      "ALTER TABLE orders ADD COLUMN delivered_robux INTEGER DEFAULT 0",
      "ALTER TABLE orders ADD COLUMN shop_domain TEXT DEFAULT ''",
      "ALTER TABLE orders ADD COLUMN category TEXT DEFAULT ''"
    ]) {
      try { await env.DB.prepare(colSql).run(); } catch (_) {}
    }
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS sepay_transactions (
        tx_key TEXT PRIMARY KEY,
        username TEXT,
        amount INTEGER,
        deposit_code TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `).run().catch(() => {});
  } catch (_) {}
}

async function deductBalanceFromStore(env, username, amount) {
  const key = String(username || "").toLowerCase();
  const cost = Math.max(0, Math.floor(Number(amount || 0)));
  if (!key || cost <= 0) {
    return { ok: true, balance: await getStoredBalance(env, username) };
  }

  await ensureSchema(env);

  if (env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT balance FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1")
        .bind(username)
        .first();
      if (row) {
        const currentBal = Number(row.balance || 0);
        if (currentBal < cost) {
          return { ok: false, balance: currentBal };
        }
        const newBal = currentBal - cost;
        await env.DB
          .prepare("UPDATE users SET balance = ? WHERE LOWER(username) = LOWER(?)")
          .bind(newBal, username)
          .run();
        if (memoryStore.usersByUsername[key]) {
          memoryStore.usersByUsername[key].balance = newBal;
        }
        memoryStore.balances[key] = newBal;
        if (env?.SHOP_KV) {
          await safeKvPut(env, `bal:${key}`, String(newBal));
        }
        return { ok: true, balance: newBal };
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

  if (currentBal < cost) {
    return { ok: false, balance: currentBal };
  }

  const newBal = currentBal - cost;
  if (memoryStore.usersByUsername[key]) {
    memoryStore.usersByUsername[key].balance = newBal;
  }
  memoryStore.balances[key] = newBal;
  if (env?.SHOP_KV) {
    await safeKvPut(env, `bal:${key}`, String(newBal));
  }
  return { ok: true, balance: newBal };
}

async function saveUserOrder(env, orderRecord) {
  if (!orderRecord?.order_code) return;
  const cleanCode = String(orderRecord.order_code).trim().replace(/^#+/, "");
  const normalizedRecord = { ...orderRecord, order_code: cleanCode };
  const uKey = String(normalizedRecord.username || "").toLowerCase();
  if (!memoryStore.ordersByUser) memoryStore.ordersByUser = {};
  if (!memoryStore.ordersByUser[uKey]) memoryStore.ordersByUser[uKey] = [];
  memoryStore.ordersByUser[uKey] = [
    normalizedRecord,
    ...memoryStore.ordersByUser[uKey].filter((o) => String(o.order_code || "").replace(/^#+/, "") !== cleanCode)
  ];
  memoryStore.ordersByCode[cleanCode] = {
    ...(memoryStore.ordersByCode[cleanCode] || {}),
    ...normalizedRecord
  };

  if (env?.SHOP_KV) {
    await safeKvPut(env, `order_record:${cleanCode}`, JSON.stringify(normalizedRecord));
    const listRaw = await env.SHOP_KV.get(`user_orders:${uKey}`);
    let arr = [];
    try { arr = listRaw ? JSON.parse(listRaw) : []; } catch (_) { arr = []; }
    if (!Array.isArray(arr)) arr = [];
    arr = [normalizedRecord, ...arr.filter((o) => String(o.order_code || "").replace(/^#+/, "") !== cleanCode)];
    await safeKvPut(env, `user_orders:${uKey}`, JSON.stringify(arr.slice(0, 100)));
  }

  if (env?.DB) {
    try {
      const createdAtIso = normalizedRecord.created_at || new Date().toISOString();
      const updatedAtIso = normalizedRecord.updated_at || new Date().toISOString();
      const msgText = String(normalizedRecord.message || normalizedRecord.status_message || "");
      const statusMsgText = String(normalizedRecord.status_message || normalizedRecord.message || "");
      const doneImgText = String(normalizedRecord.done_image || normalizedRecord.proof_url || "");
      const proofUrlText = String(normalizedRecord.proof_url || normalizedRecord.done_image || "");
      const cancelReasonText = String(normalizedRecord.cancel_reason || "");
      const providerCodeText = String(normalizedRecord.provider_order_code || normalizedRecord.order_code || "");
      const deliveredRobuxNum = Number(
        normalizedRecord.delivered_robux ?? normalizedRecord.received_robux ?? 0
      );
      await env.DB.prepare(`
        INSERT OR REPLACE INTO orders
        (order_code, provider_order_code, username, roblox_username, package_type, package_label, channel, robux_amount, delivered_robux, price_vnd, gamepass_id, status, message, status_message, done_image, proof_url, cancel_reason, shop_domain, category, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        normalizedRecord.order_code,
        providerCodeText,
        normalizedRecord.username,
        normalizedRecord.roblox_username,
        normalizedRecord.package_type,
        normalizedRecord.package_label,
        normalizedRecord.channel || "",
        Number(normalizedRecord.robux_amount || 0),
        deliveredRobuxNum,
        Number(normalizedRecord.price_vnd || 0),
        String(normalizedRecord.gamepass_id || ""),
        normalizedRecord.status || "pending",
        msgText,
        statusMsgText,
        doneImgText,
        proofUrlText,
        cancelReasonText,
        String(normalizedRecord.shop_domain || ""),
        String(normalizedRecord.category || ""),
        createdAtIso,
        updatedAtIso
      ).run();
    } catch (_) {}
  }
}

async function updateOrderByCode(env, orderCode, patch) {
  const code = String(orderCode || "").trim().replace(/^#+/, "");
  if (!code) return null;
  await ensureSchema(env);

  let existing = memoryStore.ordersByCode?.[code] || null;
  if (!existing && env?.SHOP_KV) {
    try {
      const raw = await env.SHOP_KV.get(`order_record:${code}`);
      if (raw) existing = JSON.parse(raw);
    } catch (_) {}
  }
  if (!existing && env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT * FROM orders WHERE UPPER(TRIM(order_code, '#')) = UPPER(TRIM(?, '#')) OR UPPER(TRIM(COALESCE(provider_order_code, ''), '#')) = UPPER(TRIM(?, '#')) LIMIT 1")
        .bind(code, code)
        .first();
      if (row) existing = row;
    } catch (_) {}
  }

  const nowIso = new Date().toISOString();
  const canonicalCode = String(existing?.order_code || code).trim().replace(/^#+/, "");
  const merged = {
    ...(existing || {}),
    ...patch,
    order_code: canonicalCode,
    updated_at: nowIso
  };

  memoryStore.ordersByCode[canonicalCode] = merged;
  if (canonicalCode !== code) {
    memoryStore.ordersByCode[code] = merged;
  }

  if (env?.SHOP_KV) {
    try {
      await safeKvPut(env, `order_record:${canonicalCode}`, JSON.stringify(merged));
      if (canonicalCode !== code) {
        await safeKvPut(env, `order_record:${code}`, JSON.stringify(merged));
      }
    } catch (_) {}

    const uKey = String(merged.username || "").toLowerCase();
    if (uKey) {
      try {
        const listRaw = await env.SHOP_KV.get(`user_orders:${uKey}`);
        let arr = listRaw ? JSON.parse(listRaw) : [];
        if (Array.isArray(arr)) {
          arr = arr.map((item) => {
            const ic = String(item.order_code || "").replace(/^#+/, "");
            const pc = String(item.provider_order_code || "").replace(/^#+/, "");
            return (ic === canonicalCode || ic === code || (pc && (pc === canonicalCode || pc === code)))
              ? { ...item, ...merged }
              : item;
          });
          await safeKvPut(env, `user_orders:${uKey}`, JSON.stringify(arr));
        }
      } catch (_) {}
    }
  }

  const uKeyMem = String(merged.username || "").toLowerCase();
  if (uKeyMem && Array.isArray(memoryStore.ordersByUser?.[uKeyMem])) {
    memoryStore.ordersByUser[uKeyMem] = memoryStore.ordersByUser[uKeyMem].map((item) => {
      const ic = String(item.order_code || "").replace(/^#+/, "");
      const pc = String(item.provider_order_code || "").replace(/^#+/, "");
      return (ic === canonicalCode || ic === code || (pc && (pc === canonicalCode || pc === code)))
        ? { ...item, ...merged }
        : item;
    });
  }

  if (env?.DB) {
    try {
      await env.DB.prepare(`
        UPDATE orders
        SET status = COALESCE(?, status),
            message = COALESCE(?, message),
            status_message = COALESCE(?, status_message),
            provider_order_code = COALESCE(?, provider_order_code),
            done_image = COALESCE(?, done_image),
            proof_url = COALESCE(?, proof_url),
            cancel_reason = COALESCE(?, cancel_reason),
            delivered_robux = CASE WHEN ? > 0 THEN ? ELSE delivered_robux END,
            shop_domain = COALESCE(?, shop_domain),
            category = COALESCE(?, category),
            robux_amount = CASE WHEN ? > 0 THEN ? ELSE robux_amount END,
            price_vnd = CASE WHEN ? > 0 THEN ? ELSE price_vnd END,
            updated_at = ?
        WHERE UPPER(TRIM(order_code, '#')) = UPPER(TRIM(?, '#'))
           OR UPPER(TRIM(COALESCE(provider_order_code, ''), '#')) = UPPER(TRIM(?, '#'))
      `).bind(
        merged.status || null,
        merged.message || null,
        merged.status_message || merged.message || null,
        merged.provider_order_code || null,
        merged.done_image || merged.proof_url || null,
        merged.proof_url || merged.done_image || null,
        merged.cancel_reason || null,
        Number(merged.delivered_robux || 0),
        Number(merged.delivered_robux || 0),
        merged.shop_domain || null,
        merged.category || null,
        Number(merged.delivered_robux || merged.robux_amount || 0),
        Number(merged.delivered_robux || merged.robux_amount || 0),
        Number(merged.price_vnd || 0),
        Number(merged.price_vnd || 0),
        nowIso,
        canonicalCode,
        code
      ).run();
    } catch (_) {}
  }

  return merged;
}

async function refundFailedOrderOnce(env, orderCode, orderObj, reasonText) {
  const code = String(orderCode || "").trim().replace(/^#+/, "");
  if (!code) return null;

  const refundKey = `refunded_order:${code}`;
  if (memoryStore[refundKey]) return null;
  if (env?.SHOP_KV) {
    try {
      const done = await env.SHOP_KV.get(refundKey);
      if (done) {
        memoryStore[refundKey] = true;
        return null;
      }
    } catch (_) {}
  }

  const username = String(orderObj?.username || "").trim();
  const refundAmt = Math.max(0, Math.floor(Number(orderObj?.price_vnd || orderObj?.price || 0)));
  if (!username || refundAmt <= 0) return null;

  memoryStore[refundKey] = true;
  if (env?.SHOP_KV) {
    try {
      await safeKvPut(env, refundKey, "1");
    } catch (_) {}
  }

  const newBal = await addBalanceToStore(env, username, refundAmt);
  await queueTopupEventForUser(env, {
    id: `refund_${code}`,
    username,
    added: refundAmt,
    balance: newBal,
    message: `Hoàn tiền ${refundAmt.toLocaleString("vi-VN")}đ do đơn ${code} không thành công${reasonText ? `: ${reasonText}` : ""}.`,
    created_at: new Date().toISOString()
  });

  return { username, refunded: refundAmt, balance: newBal };
}

function isLocalOrManualOrder(ord) {
  const code = String(ord?.order_code || "").trim().toUpperCase();
  const mode = String(ord?.delivery_mode || ord?.volien_mode || "").trim().toLowerCase();
  const route = String(ord?.agency_route || "").trim().toLowerCase();
  const st = String(ord?.status || "").trim().toLowerCase();
  return (
    code.startsWith("MAN") ||
    code.startsWith("ERR") ||
    mode === "manual" ||
    route === "agency_manual_approval" ||
    st === "pending_agency_approval" ||
    st === "waiting_agency_approval"
  );
}

async function refreshPendingOrdersFromUpstream(env, orders) {
  if (!Array.isArray(orders) || orders.length === 0) return orders;
  const { base, token } = getUpstreamConfig(env);
  if (!token) return orders;

  let historyList = [];
  try {
    historyList = await fetchUpstreamOrderHistory(env);
  } catch (_) {
    historyList = [];
  }

  const updatedList = [];
  for (const ord of orders) {
    const rawCode = String(ord?.provider_order_code || ord?.order_code || "").trim();
    const code = rawCode.replace(/^#+/, "");
    const st = String(ord?.status || "").toLowerCase();
    const shouldPoll =
      code &&
      !isLocalOrManualOrder(ord) &&
      (!st || st === "pending" || st === "processing" || st === "running" || st === "approved" || st === "đang xử lý");

    if (!shouldPoll) {
      if (code && isOrderCompletedStatus(st)) {
        await sendCompletedOrderToDiscordWebhook(env, ord);
        await queueCompletedOrderForBot(env, ord);
      }
      updatedList.push(ord);
      continue;
    }

    const matchedHist = matchUpstreamOrderToAttempt(historyList, {
      providerCode: code,
      robloxUsername: ord?.roblox_username || ord?.username || "",
      robuxAmount: ord?.robux_amount || 0,
      gamepassId: ord?.gamepass_id || "",
      purchasedAt: ord?.created_at || ord?.purchased_at || ""
    });

    if (matchedHist) {
      const histStatus = String(matchedHist?.status || ord.status || "pending");
      const histMsg = String(
        matchedHist?.cancel_reason ||
          matchedHist?.message ||
          matchedHist?.reason ||
          ord.message ||
          ""
      );
      const histDoneImage = matchedHist?.done_image || matchedHist?.proof_url || ord.done_image || null;
      const histDelivered = matchedHist?.delivered_robux ?? matchedHist?.received_robux ?? ord.delivered_robux ?? null;
      const histProviderCode = String(
        matchedHist?.order_code || matchedHist?.code || matchedHist?.id || code
      ).trim().replace(/^#+/, "");

      const mergedHist = await updateOrderByCode(env, code, {
        provider_order_code: histProviderCode || code,
        status: histStatus,
        message: histMsg,
        status_message: histMsg,
        done_image: histDoneImage,
        proof_url: histDoneImage,
        cancel_reason: matchedHist?.cancel_reason || null,
        delivered_robux: histDelivered
      });

      const lowerHistSt = histStatus.toLowerCase();
      if (isOrderCompletedStatus(lowerHistSt)) {
        await sendCompletedOrderToDiscordWebhook(env, {
          ...(mergedHist || ord),
          status: histStatus,
          message: histMsg,
          done_image: histDoneImage,
          delivered_robux: histDelivered
        });
        await queueCompletedOrderForBot(env, {
          ...(mergedHist || ord),
          status: histStatus,
          message: histMsg,
          done_image: histDoneImage,
          delivered_robux: histDelivered
        });
      } else if (lowerHistSt === "failed" || lowerHistSt === "cancelled" || lowerHistSt === "canceled" || lowerHistSt === "error") {
        await refundFailedOrderOnce(env, code, mergedHist || ord, histMsg);
      }

      updatedList.push(
        mergedHist || {
          ...ord,
          provider_order_code: histProviderCode || code,
          status: histStatus,
          message: histMsg,
          done_image: histDoneImage,
          delivered_robux: histDelivered
        }
      );
      continue;
    }

    try {
      const res = await fetch(`${base}/orders/status?order_code=${encodeURIComponent(code)}`, {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json",
          "Content-Type": "application/json"
        }
      });
      if (!res.ok) {
        updatedList.push(ord);
        continue;
      }
      const raw = await res.json().catch(() => ({}));
      const info = raw?.order || raw?.data || raw || {};
      const nextStatus = String(info?.status || ord.status || "pending");
      const nextMsg = String(info?.cancel_reason || info?.message || ord.message || "");
      const nextDoneImage = info?.done_image || ord.done_image || null;
      const nextDelivered = info?.delivered_robux ?? ord.delivered_robux ?? null;

      const merged = await updateOrderByCode(env, code, {
        status: nextStatus,
        message: nextMsg,
        status_message: nextMsg,
        done_image: nextDoneImage,
        proof_url: nextDoneImage,
        cancel_reason: info?.cancel_reason || null,
        delivered_robux: nextDelivered
      });

      const lowerSt = nextStatus.toLowerCase();
      if (isOrderCompletedStatus(lowerSt)) {
        await sendCompletedOrderToDiscordWebhook(env, {
          ...(merged || ord),
          status: nextStatus,
          message: nextMsg,
          done_image: nextDoneImage,
          delivered_robux: nextDelivered
        });
        await queueCompletedOrderForBot(env, {
          ...(merged || ord),
          status: nextStatus,
          message: nextMsg,
          done_image: nextDoneImage,
          delivered_robux: nextDelivered
        });
      } else if (lowerSt === "failed" || lowerSt === "cancelled" || lowerSt === "canceled" || lowerSt === "error") {
        await refundFailedOrderOnce(env, code, merged || ord, nextMsg);
      }

      updatedList.push(merged || { ...ord, status: nextStatus, message: nextMsg, done_image: nextDoneImage, delivered_robux: nextDelivered });
    } catch (_) {
      updatedList.push(ord);
    }
  }

  return updatedList;
}

async function handleGetMyTopupHistory(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  await ensureSchema(env);
  const uname = String(payload.username || "").trim();
  const uLower = uname.toLowerCase();
  const items = [];
  const seenIds = new Set();

  const pushItem = (it) => {
    if (!it || typeof it !== "object") return;
    const key = String(it.id || `${it.source || "tx"}|${it.amount}|${it.created_at || ""}`).trim();
    if (!key || seenIds.has(key)) return;
    seenIds.add(key);
    items.push(it);
  };

  try {
    const cards = await getAllCardTopups(env);
    for (const c of cards || []) {
      if (String(c?.username || "").toLowerCase() !== uLower) continue;
      const stRaw = String(c?.status || "pending").toLowerCase();
      const normStatus =
        stRaw === "approved" || stRaw === "completed" || stRaw === "success"
          ? "completed"
          : stRaw === "rejected" || stRaw === "failed" || stRaw === "cancelled" || stRaw === "canceled"
          ? "failed"
          : "pending";
      const isManual = String(c?.telco || "").toUpperCase() === "MANUAL";
      const amt = Math.max(0, Math.floor(Number(c?.receive_amount ?? c?.receiveAmount ?? c?.amount ?? 0)));
      pushItem({
        id: String(c.id || `card_${Date.now()}`),
        source: isManual ? "manual" : "card",
        method_label: isManual
          ? "Cộng tiền Admin"
          : `Thẻ cào ${String(c.telco || "CARD").toUpperCase()}`,
        amount: amt,
        denom_amount: Math.max(0, Math.floor(Number(c?.amount || amt))),
        status: normStatus,
        note: isManual
          ? String(c.serial || "Cộng tiền vào ví")
          : `Mệnh giá ${Number(c?.amount || 0).toLocaleString("vi-VN")}đ · Seri ${c.serial || "—"}`,
        created_at: c.created_at || c.reviewed_at || new Date().toISOString()
      });
    }
  } catch (_) {}

  if (env?.DB) {
    try {
      const sepayRows = await env.DB
        .prepare("SELECT tx_key, username, amount, deposit_code, created_at FROM sepay_transactions WHERE LOWER(username) = LOWER(?) ORDER BY created_at DESC LIMIT 100")
        .bind(uname)
        .all();
      if (Array.isArray(sepayRows?.results)) {
        for (const r of sepayRows.results) {
          pushItem({
            id: `sepay_${r.tx_key}`,
            source: "sepay",
            method_label: "Chuyển khoản ngân hàng (SePay)",
            amount: Math.max(0, Math.floor(Number(r.amount || 0))),
            status: "completed",
            note: r.deposit_code ? `Nội dung nạp: ${r.deposit_code}` : "Chuyển khoản tự động",
            created_at: r.created_at || new Date().toISOString()
          });
        }
      }
    } catch (_) {}

    try {
      const evRows = await env.DB
        .prepare("SELECT id, added, message, created_at FROM topup_events WHERE LOWER(username) = LOWER(?) ORDER BY created_at DESC LIMIT 100")
        .bind(uname)
        .all();
      if (Array.isArray(evRows?.results)) {
        for (const ev of evRows.results) {
          const eid = String(ev.id || "");
          if (eid.startsWith("refund_")) continue;
          const isSepay = eid.startsWith("sepay_");
          pushItem({
            id: eid,
            source: isSepay ? "sepay" : eid.startsWith("manual_") || eid.startsWith("topup_") ? "manual" : "topup",
            method_label: isSepay
              ? "Chuyển khoản ngân hàng (SePay)"
              : eid.startsWith("card_ok_")
              ? "Nạp thẻ cào (Đã duyệt)"
              : "Nạp tiền vào ví",
            amount: Math.max(0, Math.floor(Number(ev.added || 0))),
            status: "completed",
            note: String(ev.message || "Cộng tiền thành công"),
            created_at: ev.created_at || new Date().toISOString()
          });
        }
      }
    } catch (_) {}
  }

  if (env?.SHOP_KV) {
    try {
      const kvRaw = await env.SHOP_KV.get(`topup_events:${uLower}`);
      const kvArr = kvRaw ? JSON.parse(kvRaw) : [];
      if (Array.isArray(kvArr)) {
        for (const ev of kvArr) {
          const eid = String(ev?.id || "");
          if (!eid || eid.startsWith("refund_")) continue;
          pushItem({
            id: eid,
            source: eid.startsWith("sepay_") ? "sepay" : "topup",
            method_label: eid.startsWith("sepay_") ? "Chuyển khoản ngân hàng (SePay)" : "Nạp tiền vào ví",
            amount: Math.max(0, Math.floor(Number(ev.added || 0))),
            status: "completed",
            note: String(ev.message || "Cộng tiền thành công"),
            created_at: ev.created_at || new Date().toISOString()
          });
        }
      }
    } catch (_) {}
  }

  items.sort((a, b) => {
    const tA = new Date(a.created_at || 0).getTime() || 0;
    const tB = new Date(b.created_at || 0).getTime() || 0;
    return tB - tA;
  });

  return new Response(JSON.stringify({ ok: true, topups: items.slice(0, 100) }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

function normalizeOrderForClient(ord) {
  if (!ord || typeof ord !== "object") return ord;
  const cleanCode = String(ord.order_code || ord.provider_order_code || "").trim().replace(/^#+/, "");
  const providerCode = String(ord.provider_order_code || cleanCode).trim().replace(/^#+/, "");
  const rawSt = String(ord.status || "pending").trim();
  const lowerSt = rawSt.toLowerCase();
  let status = rawSt || "pending";
  if (isOrderCompletedStatus(lowerSt)) {
    status = "completed";
  } else if (lowerSt === "cancelled" || lowerSt === "canceled" || lowerSt === "failed" || lowerSt === "error" || lowerSt === "refunded") {
    status = "failed";
  }
  const msg = String(ord.status_message || ord.message || ord.cancel_reason || "").trim();
  const doneImg = String(ord.done_image || ord.proof_url || "").trim();
  const cancelReason = String(ord.cancel_reason || (status === "failed" ? msg : "") || "").trim();
  const deliveredRobux = Number(
    ord.delivered_robux !== undefined && ord.delivered_robux !== null && ord.delivered_robux !== ""
      ? ord.delivered_robux
      : status === "completed"
      ? (ord.received_robux ?? ord.robux_amount ?? 0)
      : 0
  );
  return {
    ...ord,
    order_code: cleanCode,
    provider_order_code: providerCode,
    status,
    message: msg,
    status_message: msg,
    cancel_reason: cancelReason,
    done_image: doneImg || null,
    proof_url: doneImg || null,
    delivered_robux: deliveredRobux
  };
}

async function handleGetCombinedHistory(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  const [ordRes, topRes, bal] = await Promise.all([
    handleGetMyOrders(request, env),
    handleGetMyTopupHistory(request, env),
    getStoredBalance(env, payload.username)
  ]);

  const ordJson = ordRes && ordRes.ok ? await ordRes.json().catch(() => ({})) : {};
  const topJson = topRes && topRes.ok ? await topRes.json().catch(() => ({})) : {};

  return new Response(
    JSON.stringify({
      ok: true,
      orders: Array.isArray(ordJson?.orders) ? ordJson.orders.map(normalizeOrderForClient) : [],
      topups: Array.isArray(topJson?.topups) ? topJson.topups : [],
      balance: Number(bal || 0)
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleGetMyOrders(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  await ensureSchema(env);
  const uKey = String(payload.username).toLowerCase();
  let orders = [];

  if (env?.DB) {
    try {
      const res = await env.DB
        .prepare("SELECT * FROM orders WHERE LOWER(username) = LOWER(?) ORDER BY id DESC LIMIT 50")
        .bind(payload.username)
        .all();
      if (Array.isArray(res?.results) && res.results.length > 0) {
        orders = res.results;
      }
    } catch (_) {}
  }

  if (orders.length === 0 && env?.SHOP_KV) {
    try {
      const raw = await env.SHOP_KV.get(`user_orders:${uKey}`);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) orders = parsed;
    } catch (_) {}
  }

  if (orders.length === 0 && memoryStore.ordersByUser?.[uKey]) {
    orders = memoryStore.ordersByUser[uKey];
  }

  const refreshedOrders = (await refreshPendingOrdersFromUpstream(env, orders)).map(normalizeOrderForClient);

  return new Response(JSON.stringify({ ok: true, orders: refreshedOrders }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleSyncMyOrders(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Chưa đăng nhập hoặc phiên hết hạn." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  await ensureSchema(env);
  const uKey = String(payload.username).toLowerCase();
  let orders = [];

  if (env?.DB) {
    try {
      const res = await env.DB
        .prepare("SELECT * FROM orders WHERE LOWER(username) = LOWER(?) ORDER BY id DESC LIMIT 50")
        .bind(payload.username)
        .all();
      if (Array.isArray(res?.results) && res.results.length > 0) {
        orders = res.results;
      }
    } catch (_) {}
  }

  if (orders.length === 0 && env?.SHOP_KV) {
    try {
      const raw = await env.SHOP_KV.get(`user_orders:${uKey}`);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) orders = parsed;
    } catch (_) {}
  }

  if (orders.length === 0 && memoryStore.ordersByUser?.[uKey]) {
    orders = memoryStore.ordersByUser[uKey];
  }

  const syncedOrders = (await refreshPendingOrdersFromUpstream(env, orders)).map(normalizeOrderForClient);
  return new Response(
    JSON.stringify({ ok: true, orders: syncedOrders, synced_at: new Date().toISOString() }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function fetchRobloxPublicAvatar(userId) {
  if (!userId) return "";
  try {
    const r = await fetch(
      `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(userId)}&size=150x150&format=Png&isCircular=false`
    );
    if (r.ok) {
      const j = await r.json().catch(() => ({}));
      const img = j?.data?.[0]?.imageUrl || "";
      if (img) return img;
    }
  } catch (_) {}
  return "";
}

function normalizeRobloxCheckPayload(parsed, usernameFallback, fallbackAvatar = "") {
  const src = parsed?.data || parsed?.profile || parsed?.user || parsed || {};
  const userObj = src?.user || parsed?.user || src;

  const userId =
    src?.userId ||
    src?.id ||
    src?.user_id ||
    userObj?.id ||
    userObj?.userId ||
    userObj?.user_id ||
    parsed?.userId ||
    parsed?.id ||
    null;

  const username =
    src?.username ||
    src?.name ||
    userObj?.username ||
    userObj?.name ||
    parsed?.username ||
    usernameFallback;

  const displayName =
    src?.displayName ||
    src?.display_name ||
    userObj?.displayName ||
    userObj?.display_name ||
    parsed?.displayName ||
    parsed?.display_name ||
    username;

  const avatar =
    src?.avatar ||
    src?.avatarUrl ||
    src?.avatar_url ||
    src?.headshot ||
    userObj?.avatar ||
    userObj?.avatarUrl ||
    parsed?.avatar ||
    parsed?.avatarUrl ||
    fallbackAvatar ||
    "";

  let is16Plus = false;
  if (typeof parsed?.is16Plus === "boolean") is16Plus = parsed.is16Plus;
  else if (typeof parsed?.is_16_plus === "boolean") is16Plus = parsed.is_16_plus;
  else if (typeof src?.is16Plus === "boolean") is16Plus = src.is16Plus;
  else if (typeof src?.is_16_plus === "boolean") is16Plus = src.is_16_plus;
  else if (typeof src?.eligible16Plus === "boolean") is16Plus = src.eligible16Plus;
  else if (typeof src?.eligible === "boolean") is16Plus = src.eligible;
  else if (typeof parsed?.eligible === "boolean") is16Plus = parsed.eligible;
  else if (typeof src?.age === "number") is16Plus = src.age >= 16;
  else if (typeof parsed?.age === "number") is16Plus = parsed.age >= 16;

  const rawPasses =
    parsed?.gamepasses ||
    parsed?.gamePasses ||
    parsed?.passes ||
    src?.gamepasses ||
    src?.gamePasses ||
    src?.passes ||
    src?.data?.gamepasses ||
    [];

  const gamepasses = Array.isArray(rawPasses)
    ? rawPasses.map((gp, idx) => {
        const priceRobux = Math.max(0, Number(gp?.price ?? gp?.priceRobux ?? gp?.priceInRobux ?? gp?.robux ?? 0));
        const afterTax30 = Math.floor(priceRobux * 0.7);
        const grossNeeded30 = Math.ceil(priceRobux / 0.7);
        const gpIcon = gp?.avatar_url ?? gp?.icon_url ?? gp?.icon ?? gp?.thumbnail ?? gp?.image ?? gp?.iconUrl ?? "";
        return {
          id: gp?.id ?? gp?.gamePassId ?? gp?.gamepass_id ?? idx + 1,
          name: gp?.name ?? gp?.title ?? gp?.displayName ?? `Gamepass #${gp?.id ?? idx + 1}`,
          price: priceRobux,
          icon: gpIcon,
          avatar_url: gpIcon,
          placeId: gp?.placeId ?? gp?.place_id ?? gp?.universeId ?? null,
          tax_30: {
            rate: 0.3,
            tax_robux: priceRobux - afterTax30,
            received_robux: afterTax30,
            gross_needed_robux: grossNeeded30
          },
          robux_after_tax_30: afterTax30,
          gross_needed_for_price_30: grossNeeded30
        };
      })
    : [];

  const totalGamepassPrice = gamepasses.reduce((sum, gp) => sum + Number(gp.price || 0), 0);
  const totalReceivedAfterTax30 = gamepasses.reduce((sum, gp) => sum + Number(gp.robux_after_tax_30 || 0), 0);

  return {
    ok: true,
    message: parsed?.message || `Đã kiểm tra tài khoản ${username} thành công.`,
    userId,
    username,
    displayName,
    avatar,
    is16Plus,
    roblox_tax_rate: 0.3,
    roblox_keep_rate: 0.7,
    summary_tax_30: {
      total_gamepass_price: totalGamepassPrice,
      total_tax_robux: totalGamepassPrice - totalReceivedAfterTax30,
      total_received_robux: totalReceivedAfterTax30
    },
    gamepasses,
    profile: {
      id: userId,
      username,
      displayName,
      avatar,
      is16Plus
    }
  };
}

function isAdminAccountUser(user) {
  const uname = String(user?.username || "").trim().toLowerCase();
  return uname === "dobinhl";
}

async function requireDobinhlAdmin(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return { ok: false, response: new Response(JSON.stringify({ ok: false, error: "Chưa đăng nhập hoặc phiên hết hạn." }), { status: 401, headers: JSON_HEADERS }) };
  }
  if (!isAdminAccountUser(payload)) {
    return { ok: false, response: new Response(JSON.stringify({ ok: false, error: "Chỉ tài khoản dobinhl mới có quyền Admin." }), { status: 403, headers: JSON_HEADERS }) };
  }
  return { ok: true, user: payload };
}

async function ensureCardsTable(env) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS card_topups (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        telco TEXT NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0,
        fee_pct INTEGER NOT NULL DEFAULT 0,
        receive_amount INTEGER NOT NULL DEFAULT 0,
        serial TEXT DEFAULT '',
        pin TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL
      )
    `).run();
  } catch (_) {}
}

async function getAllCardTopups(env) {
  await ensureCardsTable(env);
  if (!memoryStore.cardTopups) memoryStore.cardTopups = [];

  if (env?.SHOP_KV) {
    try {
      const raw = await env.SHOP_KV.get("admin_card_topups_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memoryStore.cardTopups = parsed;
          return parsed;
        }
      }
    } catch (_) {}
  }

  if (env?.DB) {
    try {
      const res = await env.DB.prepare("SELECT * FROM card_topups ORDER BY created_at DESC LIMIT 200").all();
      if (Array.isArray(res?.results) && res.results.length > 0) {
        memoryStore.cardTopups = res.results;
        return res.results;
      }
    } catch (_) {}
  }

  return memoryStore.cardTopups;
}

async function saveAllCardTopups(env, cards) {
  memoryStore.cardTopups = Array.isArray(cards) ? cards : [];
  if (env?.SHOP_KV) {
    try {
      await safeKvPut(env, "admin_card_topups_v1", JSON.stringify(memoryStore.cardTopups));
    } catch (_) {}
  }
}

async function handleCreateCardTopup(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const payload = await verifyToken(token, env);
  if (!payload?.username) {
    return new Response(JSON.stringify({ ok: false, message: "Vui lòng đăng nhập trước khi nạp thẻ." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const telco = String(body.telco || body.network || "CARD").trim().toUpperCase();
  const amount = Math.max(0, Math.floor(Number(body.amount || body.denom || 0)));
  const feePct = Math.max(0, Math.min(90, Number(body.fee_pct ?? body.feePct ?? 25)));
  const receiveAmount = Math.max(0, Math.floor(Number(body.receive_amount ?? body.receiveAmount ?? Math.round(amount * (1 - feePct / 100)))));
  const serial = String(body.serial || "").trim();
  const pin = String(body.pin || body.code || "").trim();

  if (amount <= 0 || !serial || !pin) {
    return new Response(JSON.stringify({ ok: false, message: "Vui lòng chọn mệnh giá và nhập đủ Seri + Mã thẻ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const cardItem = {
    id: `CARD_${Date.now()}_${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    username: payload.username,
    telco,
    amount,
    fee_pct: feePct,
    receive_amount: receiveAmount,
    serial,
    pin,
    status: "pending",
    created_at: new Date().toISOString()
  };

  await ensureCardsTable(env);
  const currentCards = await getAllCardTopups(env);
  const nextCards = [cardItem, ...currentCards];
  await saveAllCardTopups(env, nextCards);

  if (env?.DB) {
    try {
      await env.DB.prepare(
        "INSERT OR REPLACE INTO card_topups (id, username, telco, amount, fee_pct, receive_amount, serial, pin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        cardItem.id,
        cardItem.username,
        cardItem.telco,
        cardItem.amount,
        cardItem.fee_pct,
        cardItem.receive_amount,
        cardItem.serial,
        cardItem.pin,
        cardItem.status,
        cardItem.created_at
      ).run();
    } catch (_) {}
  }

  return new Response(JSON.stringify({ ok: true, card: cardItem, message: "Đã gửi thẻ chờ Admin duyệt." }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminListCards(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const cards = await getAllCardTopups(env);
  return new Response(JSON.stringify({ ok: true, cards }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminDeleteCard(request, env, cardId) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const cleanId = decodeURIComponent(String(cardId || "").trim());
  const cards = await getAllCardTopups(env);
  const filtered = cards.filter((c) => String(c.id) !== cleanId);
  await saveAllCardTopups(env, filtered);

  return new Response(JSON.stringify({ ok: true, deleted_id: cleanId }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminClearCards(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  await saveAllCardTopups(env, []);
  return new Response(JSON.stringify({ ok: true, cleared: true }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminCreateOrder(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) {
    if (!checkAdminKey(request, env)) {
      return gate.response;
    }
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, message: "Body JSON không hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  await ensureSchema(env);

  const username = String(body.username || body.account_username || body.customer || "").trim();
  const robloxUsername = String(body.roblox_username || body.roblox || username || "").trim();
  const pkgRaw = String(body.package_type || body.type || "120h").trim().toLowerCase();
  const is120h = pkgRaw === "120h";
  const volienMode = is120h ? "auto" : detectVolienMode(body);
  const packageType = is120h ? "120h" : "plus";
  const packageLabel = resolvePackageLabel(body, is120h, volienMode);

  const robuxAmount = Math.max(0, Math.floor(Number(body.robux_amount ?? body.robux ?? 0)));
  const deliveredRobux = Math.max(
    0,
    Math.floor(Number(body.delivered_robux ?? body.received_robux ?? robuxAmount))
  );
  const priceVnd = Math.max(0, Math.floor(Number(body.price_vnd ?? body.price ?? body.amount_vnd ?? 0)));

  const rawCode = String(
    body.order_code || body.provider_order_code || body.id || `ADM${Date.now().toString().slice(-8)}`
  )
    .trim()
    .replace(/^#+/, "");
  const providerOrderCode = String(body.provider_order_code || "").trim().replace(/^#+/, "");

  const rawStatus = String(body.status || "completed").trim();
  const lowerSt = rawStatus.toLowerCase();
  const normalizedStatus =
    lowerSt === "completed" || lowerSt === "done" || lowerSt === "hoàn thành" || lowerSt === "đã hoàn tất"
      ? "completed"
      : lowerSt === "failed" || lowerSt === "cancelled" || lowerSt === "canceled" || lowerSt === "hủy" || lowerSt === "thất bại"
      ? "failed"
      : rawStatus || "completed";

  const statusMsg = String(
    body.status_message ?? body.message ?? body.note ?? ""
  ).trim() || (normalizedStatus === "completed" ? "Ghi nhận giao dịch thành công bởi Admin." : "Đã ghi nhận giao dịch bởi Admin.");

  const doneImage = String(body.done_image || body.proof_url || body.proof_image || "").trim();
  const createdAt = String(body.created_at || new Date().toISOString()).trim();

  if (!username && !robloxUsername) {
    return new Response(
      JSON.stringify({ ok: false, message: "Thiếu tên tài khoản khách hoặc username Roblox." }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const orderRecord = {
    order_code: rawCode,
    provider_order_code: providerOrderCode || rawCode,
    username: username || robloxUsername,
    roblox_username: robloxUsername || username,
    package_type: packageType,
    package_label: packageLabel,
    delivery_mode: is120h ? "120h" : volienMode,
    volien_mode: is120h ? null : volienMode,
    channel: String(body.channel || "admin_manual").trim(),
    robux_amount: robuxAmount,
    delivered_robux: deliveredRobux,
    price_vnd: priceVnd,
    gamepass_id: String(body.gamepass_id || ""),
    status: normalizedStatus,
    message: statusMsg,
    status_message: statusMsg,
    ...(doneImage ? { done_image: doneImage, proof_url: doneImage } : {}),
    created_at: createdAt,
    updated_at: new Date().toISOString()
  };

  await saveOrderMeta(env, rawCode, {
    package_label: packageLabel,
    package_type: packageType,
    delivery_mode: orderRecord.delivery_mode,
    price_vnd: priceVnd,
    purchased_at: createdAt,
    username: orderRecord.username,
    roblox_username: orderRecord.roblox_username,
    robux_amount: robuxAmount
  });
  await saveUserOrder(env, orderRecord);

  if (isOrderCompletedStatus(normalizedStatus) && body.notify_logs !== false) {
    await sendCompletedOrderToDiscordWebhook(env, orderRecord);
    await queueCompletedOrderForBot(env, orderRecord);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      order: orderRecord,
      message: "Đã ghi nhận giao dịch thành công."
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleAdminListAllOrders(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const collected = await collectAllOrdersRaw(env, 150);
  const sliced = collected.slice(0, 150);
  const refreshed = await refreshPendingOrdersFromUpstream(env, sliced);

  return new Response(JSON.stringify({ ok: true, orders: refreshed }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminRefreshOrders(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const collected = await collectAllOrdersRaw(env, 150);
  const refreshed = await refreshPendingOrdersFromUpstream(env, collected.slice(0, 150));

  return new Response(JSON.stringify({ ok: true, orders: refreshed }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminUpdateOrderStatus(request, env, orderCode) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const cleanCode = decodeURIComponent(String(orderCode || "").trim()).replace(/^#+/, "");
  if (!cleanCode) {
    return new Response(JSON.stringify({ ok: false, error: "Thiếu mã đơn hàng." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const rawStatus = String(body.status || "").trim();
  const lower = rawStatus.toLowerCase();
  const normalizedStatus =
    lower === "completed" || lower === "done" || lower === "hoàn thành" || lower === "đã hoàn tất"
      ? "completed"
      : lower === "failed" || lower === "cancelled" || lower === "canceled" || lower === "hủy" || lower === "thất bại"
      ? "failed"
      : rawStatus || "completed";

  const statusMsgInput = String(
    body.status_message ?? body.message ?? body.note ?? ""
  ).trim();

  const customMessage =
    statusMsgInput ||
    (normalizedStatus === "completed" ? "Đơn hàng đã hoàn thành." : normalizedStatus === "failed" ? "Đơn hàng đã hủy/thất bại." : "");

  const proofUrlInput = String(
    body.proof_url ?? body.proof_image ?? body.done_image ?? body.image_url ?? ""
  ).trim();

  const providerCodeInput = String(body.provider_order_code || "").trim().replace(/^#+/, "");

  const updated = await updateOrderByCode(env, cleanCode, {
    status: normalizedStatus,
    message: customMessage || undefined,
    status_message: customMessage || undefined,
    ...(providerCodeInput ? { provider_order_code: providerCodeInput } : {}),
    ...(proofUrlInput ? { done_image: proofUrlInput, proof_url: proofUrlInput } : {})
  });

  if (!updated) {
    return new Response(JSON.stringify({ ok: false, error: "Không tìm thấy đơn hàng để cập nhật." }), {
      status: 404,
      headers: JSON_HEADERS
    });
  }

  if (isOrderCompletedStatus(normalizedStatus)) {
    await sendCompletedOrderToDiscordWebhook(env, {
      ...updated,
      status: "completed",
      message: customMessage || "Đơn hàng đã hoàn thành."
    });
    await queueCompletedOrderForBot(env, {
      ...updated,
      status: "completed",
      message: customMessage || "Đơn hàng đã hoàn thành."
    });
  } else if (isFailedOrRefundedOrder(updated)) {
    await refundFailedOrderOnce(env, cleanCode, updated, customMessage);
  }

  return new Response(JSON.stringify({ ok: true, order: updated }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

function isFailedOrRefundedOrder(ord) {
  const st = String(ord?.status || "").trim().toLowerCase();
  return st === "failed" || st === "cancelled" || st === "canceled" || st === "error" || st === "refunded";
}

async function collectAllOrdersRaw(env, limitCount = 400) {
  await ensureSchema(env);
  const collected = [];
  const seenKeys = new Set();

  const pushOrder = (ord) => {
    if (!ord || typeof ord !== "object") return;
    const cleanCode = String(ord.order_code || ord.provider_order_code || "").trim().replace(/^#+/, "");
    const key = String(cleanCode || ord.id || "").trim() || JSON.stringify(ord);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    collected.push(cleanCode ? { ...ord, order_code: cleanCode } : ord);
  };

  if (env?.DB) {
    try {
      const res = await env.DB
        .prepare("SELECT * FROM orders ORDER BY id DESC LIMIT ?")
        .bind(limitCount)
        .all();
      if (Array.isArray(res?.results)) res.results.forEach(pushOrder);
    } catch (_) {}
  }

  if (env?.SHOP_KV && typeof env.SHOP_KV.list === "function") {
    try {
      const listed = await env.SHOP_KV.list({ prefix: "user_orders:" });
      if (Array.isArray(listed?.keys)) {
        for (const k of listed.keys) {
          const raw = await env.SHOP_KV.get(k.name);
          const arr = raw ? JSON.parse(raw) : [];
          if (Array.isArray(arr)) arr.forEach(pushOrder);
        }
      }
    } catch (_) {}
  }

  if (memoryStore?.ordersByUser && typeof memoryStore.ordersByUser === "object") {
    Object.values(memoryStore.ordersByUser).forEach((arr) => {
      if (Array.isArray(arr)) arr.forEach(pushOrder);
    });
  }

  collected.sort((a, b) => {
    const tA = new Date(a.created_at || a.purchased_at || a.updated_at || 0).getTime() || 0;
    const tB = new Date(b.created_at || b.purchased_at || b.updated_at || 0).getTime() || 0;
    if (tB !== tA) return tB - tA;
    return Number(b.id || 0) - Number(a.id || 0);
  });

  return collected;
}

async function computeUserFinanceStats(env, username, userOrders) {
  const cleanUser = String(username || "").trim();
  const uLower = cleanUser.toLowerCase();
  const balance = await getStoredBalance(env, cleanUser);

  const validOrders = (userOrders || []).filter((o) => !isFailedOrRefundedOrder(o));
  const totalSpent = validOrders.reduce((sum, o) => sum + Math.max(0, Math.floor(Number(o.price_vnd || o.price || 0))), 0);

  let logDeposited = 0;

  try {
    const cards = await getAllCardTopups(env);
    for (const c of cards || []) {
      if (String(c?.username || "").toLowerCase() !== uLower) continue;
      const st = String(c?.status || "").toLowerCase();
      if (st === "approved" || st === "completed" || st === "success") {
        logDeposited += Math.max(0, Math.floor(Number(c.receive_amount ?? c.receiveAmount ?? c.amount ?? 0)));
      }
    }
  } catch (_) {}

  if (env?.DB) {
    try {
      const sepayRows = await env.DB
        .prepare("SELECT amount FROM sepay_transactions WHERE LOWER(username) = LOWER(?)")
        .bind(cleanUser)
        .all();
      if (Array.isArray(sepayRows?.results)) {
        for (const r of sepayRows.results) {
          logDeposited += Math.max(0, Math.floor(Number(r.amount || 0)));
        }
      }
    } catch (_) {}

    try {
      const evRows = await env.DB
        .prepare("SELECT id, added, message FROM topup_events WHERE LOWER(username) = LOWER(?)")
        .bind(cleanUser)
        .all();
      if (Array.isArray(evRows?.results)) {
        for (const ev of evRows.results) {
          const eid = String(ev.id || "");
          if (eid.startsWith("refund_") || eid.startsWith("card_ok_") || eid.startsWith("sepay_") || eid.startsWith("manual_")) continue;
          logDeposited += Math.max(0, Math.floor(Number(ev.added || 0)));
        }
      }
    } catch (_) {}
  }

  const totalDeposited = Math.max(logDeposited, balance + totalSpent);

  return {
    username: cleanUser,
    balance,
    total_spent: totalSpent,
    total_deposited: totalDeposited,
    order_count: (userOrders || []).length
  };
}

async function handleAdminUserLookup(request, url, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const targetRaw = String(url.searchParams.get("username") || "").trim();
  if (!targetRaw) {
    return new Response(JSON.stringify({ ok: false, error: "Vui lòng nhập tên tài khoản khách." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const foundUser = await findUserByUsername(env, targetRaw);
  const canonicalUsername = foundUser?.username || targetRaw;
  const uLower = canonicalUsername.toLowerCase();

  const allOrders = await collectAllOrdersRaw(env, 400);
  const userOrders = allOrders.filter((o) => String(o.username || "").toLowerCase() === uLower);
  const stats = await computeUserFinanceStats(env, canonicalUsername, userOrders);

  const userTopups = [];
  const seenTopupKeys = new Set();
  const pushTopupItem = (it) => {
    if (!it || typeof it !== "object") return;
    const k = String(it.id || `${it.source || "tx"}|${it.amount}|${it.created_at || ""}`).trim();
    if (!k || seenTopupKeys.has(k)) return;
    seenTopupKeys.add(k);
    userTopups.push(it);
  };

  try {
    const cards = await getAllCardTopups(env);
    for (const c of cards || []) {
      if (String(c?.username || "").toLowerCase() !== uLower) continue;
      const stRaw = String(c?.status || "pending").toLowerCase();
      const normStatus =
        stRaw === "approved" || stRaw === "completed" || stRaw === "success"
          ? "completed"
          : stRaw === "rejected" || stRaw === "failed" || stRaw === "cancelled" || stRaw === "canceled"
          ? "failed"
          : "pending";
      const isManual = String(c?.telco || "").toUpperCase() === "MANUAL";
      pushTopupItem({
        id: String(c.id || `card_${Date.now()}`),
        source: isManual ? "manual" : "card",
        method_label: isManual ? "Cộng tiền Admin" : `Thẻ cào ${String(c.telco || "CARD").toUpperCase()}`,
        amount: Math.max(0, Math.floor(Number(c?.receive_amount ?? c?.receiveAmount ?? c?.amount ?? 0))),
        status: normStatus,
        note: isManual
          ? String(c.serial || "Cộng tiền thủ công")
          : `Mệnh giá ${Number(c?.amount || 0).toLocaleString("vi-VN")}đ · Seri ${c.serial || "—"}`,
        created_at: c.created_at || c.reviewed_at || new Date().toISOString()
      });
    }
  } catch (_) {}

  if (env?.DB) {
    try {
      const sepayRows = await env.DB
        .prepare("SELECT tx_key, username, amount, deposit_code, created_at FROM sepay_transactions WHERE LOWER(username) = LOWER(?) ORDER BY created_at DESC LIMIT 100")
        .bind(canonicalUsername)
        .all();
      if (Array.isArray(sepayRows?.results)) {
        for (const r of sepayRows.results) {
          pushTopupItem({
            id: `sepay_${r.tx_key}`,
            source: "sepay",
            method_label: "Chuyển khoản ngân hàng (SePay)",
            amount: Math.max(0, Math.floor(Number(r.amount || 0))),
            status: "completed",
            note: r.deposit_code ? `Nội dung nạp: ${r.deposit_code}` : "Chuyển khoản tự động",
            created_at: r.created_at || new Date().toISOString()
          });
        }
      }
    } catch (_) {}

    try {
      const evRows = await env.DB
        .prepare("SELECT id, added, message, created_at FROM topup_events WHERE LOWER(username) = LOWER(?) ORDER BY created_at DESC LIMIT 100")
        .bind(canonicalUsername)
        .all();
      if (Array.isArray(evRows?.results)) {
        for (const ev of evRows.results) {
          const eid = String(ev.id || "");
          if (eid.startsWith("refund_")) continue;
          const isSepay = eid.startsWith("sepay_");
          pushTopupItem({
            id: eid,
            source: isSepay ? "sepay" : "topup",
            method_label: isSepay ? "Chuyển khoản ngân hàng (SePay)" : eid.startsWith("card_ok_") ? "Nạp thẻ cào (Đã duyệt)" : "Cộng tiền / Nạp ví",
            amount: Math.max(0, Math.floor(Number(ev.added || 0))),
            status: "completed",
            note: String(ev.message || "Cộng tiền thành công"),
            created_at: ev.created_at || new Date().toISOString()
          });
        }
      }
    } catch (_) {}
  }

  userTopups.sort((a, b) => (new Date(b.created_at || 0).getTime() || 0) - (new Date(a.created_at || 0).getTime() || 0));

  return new Response(
    JSON.stringify({
      ok: true,
      exists: Boolean(foundUser),
      user: {
        username: canonicalUsername,
        email: foundUser?.email || "",
        role: foundUser?.role || "user",
        status: foundUser?.status || "active",
        deposit_code: foundUser?.deposit_code || "",
        ...stats
      },
      orders: userOrders,
      topups: userTopups
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleAdminUsersSummary(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  await ensureSchema(env);
  const userMap = new Map();

  const addName = (uname, extra = {}) => {
    const clean = String(uname || "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const prev = userMap.get(key) || { username: clean };
    userMap.set(key, {
      ...prev,
      ...extra,
      username: prev.username || clean
    });
  };

  if (env?.DB) {
    try {
      const res = await env.DB
        .prepare("SELECT username, email, role, status, deposit_code, balance FROM users ORDER BY id DESC LIMIT 200")
        .all();
      if (Array.isArray(res?.results)) {
        res.results.forEach((r) => addName(r.username, r));
      }
    } catch (_) {}
  }

  for (const u of Object.values(memoryStore.usersByUsername || {})) {
    if (u?.username) addName(u.username, u);
  }

  const allOrders = await collectAllOrdersRaw(env, 400);
  for (const o of allOrders) {
    if (o?.username) addName(o.username);
  }

  for (const k of Object.keys(memoryStore.balances || {})) {
    addName(k);
  }

  const usersList = [];
  for (const [key, info] of userMap.entries()) {
    const uOrders = allOrders.filter((o) => String(o.username || "").toLowerCase() === key);
    const stats = await computeUserFinanceStats(env, info.username, uOrders);
    usersList.push({
      username: info.username,
      email: info.email || "",
      role: info.role || "user",
      status: info.status || "active",
      deposit_code: info.deposit_code || "",
      ...stats
    });
  }

  usersList.sort((a, b) => (b.total_deposited - a.total_deposited) || (b.balance - a.balance));

  return new Response(
    JSON.stringify({ ok: true, users: usersList }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleAdminCardAction(request, env, cardId, action) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  const cleanId = decodeURIComponent(String(cardId || "").trim());
  const cards = await getAllCardTopups(env);
  const idx = cards.findIndex((c) => String(c.id) === cleanId);

  if (idx === -1) {
    return new Response(JSON.stringify({ ok: false, error: "Không tìm thấy đơn thẻ này." }), {
      status: 404,
      headers: JSON_HEADERS
    });
  }

  const card = cards[idx];
  if (card.status !== "pending") {
    return new Response(JSON.stringify({ ok: false, error: `Đơn thẻ đã ở trạng thái ${card.status}.` }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const receiveAmt = Math.max(0, Math.floor(Number(card.receive_amount ?? card.receiveAmount ?? 0)));
  const targetUser = String(card.username || "").trim();

  if (action === "approve") {
    const newBal = await addBalanceToStore(env, targetUser, receiveAmt);
    await queueTopupEventForUser(env, {
      id: `card_ok_${cleanId}`,
      username: targetUser,
      added: receiveAmt,
      balance: newBal,
      message: `Thẻ ${card.telco} ${Number(card.amount || 0).toLocaleString("vi-VN")}đ đã được duyệt! Cộng +${receiveAmt.toLocaleString("vi-VN")}đ vào ví.`,
      created_at: new Date().toISOString()
    });
    cards[idx] = { ...card, status: "approved", reviewed_at: new Date().toISOString() };
  } else {
    cards[idx] = { ...card, status: "rejected", reviewed_at: new Date().toISOString() };
  }

  await saveAllCardTopups(env, cards);

  if (env?.DB) {
    try {
      await env.DB.prepare("UPDATE card_topups SET status = ? WHERE id = ?")
        .bind(cards[idx].status, cleanId)
        .run();
    } catch (_) {}
  }

  return new Response(JSON.stringify({ ok: true, status: cards[idx].status, card: cards[idx] }), {
    status: 200,
    headers: JSON_HEADERS
  });
}

async function handleAdminManualTopup(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const username = String(body.username || "").trim();
  const amount = Math.floor(Number(body.amount || 0));
  const note = String(body.note || "").trim();

  if (!username || amount <= 0) {
    return new Response(JSON.stringify({ ok: false, error: "Thiếu tài khoản khách hoặc số tiền cộng hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const newBalance = await addBalanceToStore(env, username, amount);
  const topupEvent = {
    id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    username,
    added: amount,
    balance: newBalance,
    message: note
      ? `Được cộng +${amount.toLocaleString("vi-VN")}đ (${note}).`
      : `Tài khoản ${username} vừa được cộng +${amount.toLocaleString("vi-VN")}đ vào ví.`,
    created_at: new Date().toISOString()
  };
  await queueTopupEventForUser(env, topupEvent);

  await ensureCardsTable(env);
  const currentCards = await getAllCardTopups(env);
  const manualRecord = {
    id: `MAN_${Date.now()}`,
    username,
    telco: "MANUAL",
    amount,
    fee_pct: 0,
    receive_amount: amount,
    serial: note || "Cộng tiền thủ công",
    pin: "ADMIN",
    status: "approved",
    created_at: new Date().toISOString()
  };
  await saveAllCardTopups(env, [manualRecord, ...currentCards]);

  if (env?.DB) {
    try {
      await env.DB.prepare(
        "INSERT OR REPLACE INTO card_topups (id, username, telco, amount, fee_pct, receive_amount, serial, pin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        manualRecord.id,
        manualRecord.username,
        manualRecord.telco,
        manualRecord.amount,
        manualRecord.fee_pct,
        manualRecord.receive_amount,
        manualRecord.serial,
        manualRecord.pin,
        manualRecord.status,
        manualRecord.created_at
      ).run();
    } catch (_) {}
  }

  return new Response(
    JSON.stringify(
      attachBalanceChange(
        {
          ok: true,
          username,
          added: amount,
          balance: newBalance,
          message: note ? `Cộng +${amount.toLocaleString("vi-VN")}đ (${note})` : `Cộng +${amount.toLocaleString("vi-VN")}đ vào ví`
        },
        amount,
        note || "Cộng tiền thủ công"
      )
    ),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function handleAdminManualDeduct(request, env) {
  const gate = await requireDobinhlAdmin(request, env);
  if (!gate.ok) return gate.response;

  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const username = String(body.username || body.userId || "").trim();
  const amount = Math.floor(Number(body.amount || body.sotien || 0));
  const note = String(body.note || body.reason || "").trim();
  const allowNegative = Boolean(body.allow_negative ?? body.allowNegative ?? false);

  if (!username || !Number.isFinite(amount) || amount <= 0) {
    return new Response(
      JSON.stringify({ ok: false, error: "Thiếu tài khoản khách hoặc số tiền trừ hợp lệ." }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  await ensureSchema(env);
  const currentBal = await getStoredBalance(env, username);
  if (!allowNegative && currentBal < amount) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Số dư không đủ để trừ (hiện có ${currentBal.toLocaleString("vi-VN")}đ, cần trừ ${amount.toLocaleString("vi-VN")}đ).`,
        balance: currentBal
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  let newBalance = currentBal - amount;
  if (!allowNegative) {
    const deductRes = await deductBalanceFromStore(env, username, amount);
    if (!deductRes.ok) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: "Số dư không đủ để trừ (không cho phép trừ về số âm).",
          balance: Number(deductRes.balance || 0)
        }),
        { status: 400, headers: JSON_HEADERS }
      );
    }
    newBalance = Number(deductRes.balance || 0);
  } else {
    const key = username.toLowerCase();
    if (env?.DB) {
      await env.DB
        .prepare("UPDATE users SET balance = ? WHERE LOWER(username) = LOWER(?)")
        .bind(newBalance, username)
        .run()
        .catch(() => {});
    }
    if (memoryStore.usersByUsername?.[key]) {
      memoryStore.usersByUsername[key].balance = newBalance;
    }
    memoryStore.balances[key] = newBalance;
    await safeKvPut(env, `bal:${key}`, String(newBalance)).catch(() => {});
  }

  const deductEvent = {
    id: `man_deduct_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    username,
    added: -amount,
    deducted: amount,
    balance: newBalance,
    message: note
      ? `Bị trừ -${amount.toLocaleString("vi-VN")}đ (${note}).`
      : `Tài khoản ${username} bị trừ -${amount.toLocaleString("vi-VN")}đ từ ví.`,
    created_at: new Date().toISOString()
  };
  await queueTopupEventForUser(env, deductEvent);

  await ensureCardsTable(env);
  const currentCards = await getAllCardTopups(env);
  const manualRecord = {
    id: `DED_${Date.now()}`,
    username,
    telco: "MANUAL_DEDUCT",
    amount: -amount,
    fee_pct: 0,
    receive_amount: -amount,
    serial: note || "Trừ tiền thủ công",
    pin: "ADMIN",
    status: "approved",
    created_at: new Date().toISOString()
  };
  await saveAllCardTopups(env, [manualRecord, ...currentCards]);

  if (env?.DB) {
    try {
      await env.DB.prepare(
        "INSERT OR REPLACE INTO card_topups (id, username, telco, amount, fee_pct, receive_amount, serial, pin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        manualRecord.id,
        manualRecord.username,
        manualRecord.telco,
        manualRecord.amount,
        manualRecord.fee_pct,
        manualRecord.receive_amount,
        manualRecord.serial,
        manualRecord.pin,
        manualRecord.status,
        manualRecord.created_at
      ).run();
    } catch (_) {}
  }

  return new Response(
    JSON.stringify(
      attachBalanceChange(
        {
          ok: true,
          username,
          deducted: amount,
          balance: newBalance,
          message: note ? `Trừ -${amount.toLocaleString("vi-VN")}đ (${note})` : `Trừ -${amount.toLocaleString("vi-VN")}đ từ ví`
        },
        -amount,
        note || "Trừ tiền thủ công"
      )
    ),
    { status: 200, headers: JSON_HEADERS }
  );
}

const RATES_KV_KEY_PREFIX = "shouldcare_rates_snapshot_v1";

function get120hPricingConfig(env) {
  const rawMarkup = env?.RATE_120H_MARKUP_PCT;
  const markupPct =
    rawMarkup !== undefined && rawMarkup !== null && String(rawMarkup).trim() !== ""
      ? Math.max(0, Number(rawMarkup) || 0)
      : 0;
  const minProfitVnd = Math.max(0, Number(env?.RATE_120H_MIN_PROFIT_VND ?? 0) || 0);
  const cacheTtlMs = Math.max(15000, Number(env?.RATE_120H_CACHE_TTL_MS ?? 180000) || 180000);
  const supplier = String(env?.SHOULDCARE_SUPPLIER || "1").trim() || "1";
  const partnerApiKey = String(
    env?.SHOULDCARE_PARTNER_API_KEY ||
      env?.SHOULDCARE_X_API_KEY ||
      env?.SHOULDCARE_API_TOKEN ||
      DEFAULT_SHOULDCARE_TOKEN ||
      ""
  ).trim();
  const sellUsdVnd = Math.max(0, Number(env?.RATE_120H_SELL_USD_VND ?? 0) || 0);
  const roundStep = Math.max(1, Number(env?.RATE_120H_ROUND_STEP ?? 1) || 1);
  const fixed120hPriceVnd = Math.max(1000, Number(env?.FIXED_120H_PRICE_VND ?? FIXED_SHOP_PRICE_VND) || FIXED_SHOP_PRICE_VND);
  const fixed120hRobuxUnit = Math.max(1, Number(env?.FIXED_120H_ROBUX_UNIT ?? 70) || 70);
  const useFixed120hRate = String(env?.USE_FIXED_120H_RATE ?? "true").trim().toLowerCase() !== "false";

  const manualVolienPriceVnd = Math.max(
    1000,
    Number(env?.MANUAL_VOLIEN_PRICE_VND ?? MANUAL_VOLIEN_PRICE_VND) || MANUAL_VOLIEN_PRICE_VND
  );
  const manualVolienRobuxUnit = Math.max(
    1,
    Number(env?.MANUAL_VOLIEN_ROBUX_UNIT ?? MANUAL_VOLIEN_ROBUX_UNIT) || MANUAL_VOLIEN_ROBUX_UNIT
  );
  const manualVolienMinRobux = Math.max(
    1,
    Number(env?.MANUAL_VOLIEN_MIN_ROBUX ?? MANUAL_VOLIEN_MIN_ROBUX) || MANUAL_VOLIEN_MIN_ROBUX
  );

  return {
    minProfitVnd,
    markupPct,
    cacheTtlMs,
    supplier,
    partnerApiKey,
    sellUsdVnd,
    roundStep,
    fixed120hPriceVnd,
    fixed120hRobuxUnit,
    useFixed120hRate,
    manualVolienPriceVnd,
    manualVolienRobuxUnit,
    manualVolienMinRobux
  };
}

function roundPriceByStep(vndAmount, step = 1) {
  const num = Number(vndAmount || 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (step <= 1) return Math.round(num);
  return Math.ceil(num / step) * step;
}

function roundUpToThousand(vndAmount) {
  const num = Number(vndAmount || 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.ceil(num / 1000) * 1000;
}

function extract120hCostFromRatesPayload(payload, robuxAmount, fallbackSellUsdVnd = 0) {
  const amt = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  if (amt <= 0 || !payload || typeof payload !== "object") return null;

  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  const sellUsdVnd = Number(data?.sell_usd_vnd ?? payload?.sell_usd_vnd ?? fallbackSellUsdVnd ?? 0) || 0;
  const activeSupplier = String(data?.supplier ?? "1").trim();

  const extractTierCost = (tierObj) => {
    if (!tierObj || typeof tierObj !== "object") return null;
    if (typeof tierObj.total_cost_vnd === "number" && tierObj.total_cost_vnd > 0) {
      return tierObj.total_cost_vnd;
    }
    if (typeof tierObj.price_vnd === "number" && tierObj.price_vnd > 0) {
      return tierObj.price_vnd;
    }
    const per1000 = Number(
      tierObj.cost_vnd_per_1000 ??
      tierObj.rate_vnd_per_1000 ??
      tierObj.vnd_per_1000 ??
      tierObj.cost_per_1k ??
      0
    );
    if (per1000 > 0) {
      return (amt / 1000) * per1000;
    }
    const perUnit = Number(tierObj.rate_vnd_per_unit ?? 0);
    if (perUnit > 0) {
      return amt * perUnit;
    }
    const perUsd1000 = Number(
      tierObj.cost_usd_per_1000 ??
      tierObj.rate_usd_per_1000 ??
      tierObj.usd_per_1000 ??
      tierObj.rate_usd ??
      0
    );
    if (perUsd1000 > 0 && sellUsdVnd > 0) {
      return (amt / 1000) * perUsd1000 * sellUsdVnd;
    }
    return null;
  };

  if (data?.robux_120h && typeof data.robux_120h === "object") {
    const r120 = data.robux_120h;
    const cost120 = extractTierCost(r120);
    if (cost120 !== null) {
      return {
        cost_vnd: cost120,
        tier: r120.rate_id || r120.supplier_label || `supplier_${activeSupplier}_120h`,
        min_robux: Number(r120.min_robux ?? 0) || 0,
        max_robux: Number(r120.max_robux ?? 0) || null,
        enabled: r120.enabled !== false,
        max_instant_order: Number(r120.max_instant_order ?? 0) || null
      };
    }
  }

  if (data?.suppliers && typeof data.suppliers === "object") {
    const supObj = data.suppliers[activeSupplier] || data.suppliers["1"] || Object.values(data.suppliers)[0];
    if (supObj && typeof supObj === "object") {
      const costSup = extractTierCost(supObj);
      if (costSup !== null) {
        return {
          cost_vnd: costSup,
          tier: supObj.supplier_label || `supplier_${activeSupplier}`,
          min_robux: 0,
          max_robux: null,
          enabled: supObj.enabled !== false,
          max_instant_order: Number(supObj.max_instant_order ?? 0) || null
        };
      }
    }
  }

  const candidates = [];
  const collectFromContainer = (container) => {
    if (!container || typeof container !== "object") return;
    for (const [k, v] of Object.entries(container)) {
      const keyLower = String(k).toLowerCase();
      const is120Key = keyLower.includes("120") || keyLower.includes("h120");
      if (Array.isArray(v)) {
        for (const item of v) {
          const itemStr = JSON.stringify(item || "").toLowerCase();
          if (is120Key || itemStr.includes("120")) {
            candidates.push(item);
          }
        }
      } else if (v && typeof v === "object") {
        if (is120Key) {
          candidates.push(v);
        }
      }
    }
  };

  collectFromContainer(data);
  collectFromContainer(data?.tiers);
  collectFromContainer(data?.rates);

  for (const cand of candidates) {
    const minR = Number(cand?.min_robux ?? cand?.min ?? cand?.min_amount ?? 0) || 0;
    const maxR = Number(cand?.max_robux ?? cand?.max ?? cand?.max_amount ?? Infinity);
    const inRange = amt >= minR && amt <= (maxR > 0 ? maxR : Infinity);
    const cost = extractTierCost(cand);
    if (cost !== null && inRange) {
      return {
        cost_vnd: cost,
        tier: cand?.name || cand?.tier || cand?.label || "120h",
        min_robux: minR,
        max_robux: Number.isFinite(maxR) ? maxR : null
      };
    }
  }

  for (const cand of candidates) {
    const cost = extractTierCost(cand);
    if (cost !== null) {
      return {
        cost_vnd: cost,
        tier: cand?.name || cand?.tier || cand?.label || "120h",
        min_robux: Number(cand?.min_robux ?? cand?.min ?? 0) || 0,
        max_robux: Number(cand?.max_robux ?? cand?.max ?? 0) || null
      };
    }
  }

  const directPer1000 = Number(
    data?.cost_120h_per_1000 ??
    data?.rate_120h_per_1000 ??
    data?.robux_120h_per_1000 ??
    0
  );
  if (directPer1000 > 0) {
    return {
      cost_vnd: (amt / 1000) * directPer1000,
      tier: "120h_default",
      min_robux: 0,
      max_robux: null
    };
  }

  return null;
}

async function fetchUpstream120hRates(env, options = {}) {
  const forceRefresh = Boolean(options?.forceRefresh);
  const cfg = get120hPricingConfig(env);
  if (!memoryStore.rates120hCache) {
    memoryStore.rates120hCache = {};
  }
  const cacheKey = `${cfg.supplier}|${cfg.partnerApiKey ? "partner" : "public"}`;
  const kvKey = `${RATES_KV_KEY_PREFIX}:${cfg.supplier}`;

  let cached = memoryStore.rates120hCache[cacheKey] || null;
  if (!cached && env?.SHOP_KV) {
    try {
      const kvRaw = await env.SHOP_KV.get(kvKey);
      if (kvRaw) {
        const kvParsed = JSON.parse(kvRaw);
        if (kvParsed && kvParsed.payload) {
          cached = kvParsed;
          memoryStore.rates120hCache[cacheKey] = kvParsed;
        }
      }
    } catch (_) {}
  }

  if (!forceRefresh && cached && Number(cached.expires_at || 0) > Date.now() && cached.payload) {
    return cached.payload;
  }

  const { base, token } = getUpstreamConfig(env);
  const headers = {
    "Accept": "application/json",
    "Content-Type": "application/json"
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (cfg.partnerApiKey) headers["X-API-KEY"] = cfg.partnerApiKey;

  const ratesUrl = `${base}/rates?supplier=${encodeURIComponent(cfg.supplier)}`;
  try {
    const res = await fetch(ratesUrl, { method: "GET", headers });
    const text = await res.text();
    let parsed = {};
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      parsed = {};
    }

    if (!res.ok || parsed?.status === false || parsed?.ok === false) {
      throw new Error(parsed?.message || `Không lấy được bảng tỷ giá từ /rates (HTTP ${res.status}).`);
    }

    const nextCost120 = extract120hCostFromRatesPayload(parsed, 1000, cfg.sellUsdVnd)?.cost_vnd || 0;
    const prevCost120 = cached?.payload
      ? extract120hCostFromRatesPayload(cached.payload, 1000, cfg.sellUsdVnd)?.cost_vnd || 0
      : 0;

    if (nextCost120 > 0 && prevCost120 > 0) {
      const ratio = nextCost120 / prevCost120;
      if (ratio < 0.5 || ratio > 1.8) {
        if (cached?.payload) return cached.payload;
      }
    }

    const snapshot = {
      payload: parsed,
      fetched_at: new Date().toISOString(),
      expires_at: Date.now() + cfg.cacheTtlMs,
      supplier: cfg.supplier
    };

    memoryStore.rates120hCache[cacheKey] = snapshot;
    if (env?.SHOP_KV) {
      try {
        await safeKvPut(env, kvKey, JSON.stringify(snapshot));
      } catch (_) {}
    }

    return parsed;
  } catch (err) {
    if (cached?.payload) {
      return cached.payload;
    }
    throw err;
  }
}

function extractPlusCostFromRatesPayload(payload, robuxAmount, fallbackSellUsdVnd = 0) {
  const amt = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  if (amt <= 0 || !payload || typeof payload !== "object") return null;

  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  const sellUsdVnd = Number(data?.sell_usd_vnd ?? payload?.sell_usd_vnd ?? fallbackSellUsdVnd ?? 0) || 0;
  const plusObj = data?.robux_plus && typeof data.robux_plus === "object" ? data.robux_plus : null;
  if (!plusObj) return null;

  if (typeof plusObj.total_cost_vnd === "number" && plusObj.total_cost_vnd > 0) {
    return {
      cost_vnd: plusObj.total_cost_vnd,
      tier: plusObj.rate_id || "robux_plus",
      min_robux: Number(plusObj.min_robux ?? 0) || 0,
      max_robux: Number(plusObj.max_robux ?? 0) || null,
      enabled: plusObj.enabled !== false && plusObj.auto_enabled !== false
    };
  }

  const per1000 = Number(
    plusObj.cost_vnd_per_1000 ??
    plusObj.rate_vnd_per_1000 ??
    plusObj.vnd_per_1000 ??
    0
  );
  if (per1000 > 0) {
    return {
      cost_vnd: (amt / 1000) * per1000,
      tier: plusObj.rate_id || "robux_plus",
      min_robux: Number(plusObj.min_robux ?? 0) || 0,
      max_robux: Number(plusObj.max_robux ?? 0) || null,
      enabled: plusObj.enabled !== false && plusObj.auto_enabled !== false
    };
  }

  const perUnit = Number(plusObj.rate_vnd_per_unit ?? 0);
  if (perUnit > 0) {
    return {
      cost_vnd: amt * perUnit,
      tier: plusObj.rate_id || "robux_plus",
      min_robux: Number(plusObj.min_robux ?? 0) || 0,
      max_robux: Number(plusObj.max_robux ?? 0) || null,
      enabled: plusObj.enabled !== false && plusObj.auto_enabled !== false
    };
  }

  const perUsd1000 = Number(plusObj.rate_usd_per_1000 ?? 0);
  if (perUsd1000 > 0 && sellUsdVnd > 0) {
    return {
      cost_vnd: (amt / 1000) * perUsd1000 * sellUsdVnd,
      tier: plusObj.rate_id || "robux_plus",
      min_robux: Number(plusObj.min_robux ?? 0) || 0,
      max_robux: Number(plusObj.max_robux ?? 0) || null,
      enabled: plusObj.enabled !== false && plusObj.auto_enabled !== false
    };
  }

  return null;
}

async function calculatePackageQuote(env, packageType, robuxAmount, requestedPriceVnd = 0, volienMode = "auto") {
  const pkgRaw = String(packageType || "120h").toLowerCase();
  const isManualVolien =
    pkgRaw === "manual" ||
    pkgRaw === "plus_manual" ||
    (pkgRaw === "plus" && volienMode === "manual");
  const pkg = pkgRaw === "120h" ? "120h" : "plus";
  const amt = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  const cfg = typeof get120hPricingConfig === "function"
    ? get120hPricingConfig(env)
    : {
        fixed120hPriceVnd: FIXED_SHOP_PRICE_VND,
        fixed120hRobuxUnit: FIXED_SHOP_ROBUX_UNIT,
        manualVolienPriceVnd: MANUAL_VOLIEN_PRICE_VND,
        manualVolienRobuxUnit: MANUAL_VOLIEN_ROBUX_UNIT,
        manualVolienMinRobux: MANUAL_VOLIEN_MIN_ROBUX,
        roundStep: 100,
        supplier: "1"
      };

  let finalPriceVnd = 0;
  let minRobux = 70;
  let rateBundle = "";

  if (pkg === "120h") {
    finalPriceVnd = calcFixed120hShopPriceVnd(amt, cfg);
    minRobux = cfg.fixed120hRobuxUnit;
    rateBundle = `${cfg.fixed120hPriceVnd.toLocaleString("vi-VN")}đ = ${cfg.fixed120hRobuxUnit} Robux`;
  } else if (isManualVolien) {
    finalPriceVnd = calcManualVolienPriceVnd(amt, cfg);
    minRobux = cfg.manualVolienMinRobux;
    rateBundle = `${cfg.manualVolienPriceVnd.toLocaleString("vi-VN")}đ = ${cfg.manualVolienRobuxUnit} Robux`;
  } else {
    const step = Math.max(100, Number(cfg.roundStep || 100) || 100);
    const rawAuto = (amt * AUTO_VOLIEN_PRICE_VND) / AUTO_VOLIEN_ROBUX_UNIT;
    finalPriceVnd = roundPriceByStep(rawAuto, step);
    minRobux = AUTO_VOLIEN_MIN_ROBUX;
    rateBundle = `${AUTO_VOLIEN_PRICE_VND.toLocaleString("vi-VN")}đ = ${AUTO_VOLIEN_ROBUX_UNIT} Robux`;
  }

  const tax30 = calcRobloxTax30(amt);
  const reqPrice = Number(requestedPriceVnd || 0);

  return {
    ok: true,
    package_type: pkg,
    delivery_mode: isManualVolien ? "manual" : "auto",
    volien_mode: isManualVolien ? "manual" : "auto",
    min_robux: minRobux,
    rate_bundle: rateBundle,
    robux_amount: amt,
    supplier: cfg.supplier || "1",
    rate_source: pkg === "120h" ? "fixed_120h" : isManualVolien ? "manual_volien" : "auto_volien",
    price_vnd: finalPriceVnd,
    payment_amount_vnd: finalPriceVnd,
    tax_30: tax30,
    robux_after_tax_30: tax30.received_after_tax,
    gross_gamepass_price: tax30.gross_price_needed,
    is_underpriced: reqPrice > 0 && reqPrice < finalPriceVnd
  };
}

async function calculate120hQuote(env, robuxAmount, requestedPriceVnd = 0) {
  return calculatePackageQuote(env, "120h", robuxAmount, requestedPriceVnd, "auto");
}

async function handle120hQuoteProxy(url, env) {
  const robuxAmount = Math.max(0, Math.floor(Number(url.searchParams.get("robux_amount") || url.searchParams.get("robux") || 0)));
  const pkgParam = String(url.searchParams.get("package_type") || url.searchParams.get("type") || "120h").toLowerCase();
  const modeParam = String(url.searchParams.get("delivery_mode") || url.searchParams.get("mode") || url.searchParams.get("volien_mode") || "auto").toLowerCase();
  const packageType = pkgParam === "plus" || pkgParam === "volien" || pkgParam === "manual" ? "plus" : "120h";
  const volienMode = modeParam === "manual" || pkgParam === "manual" ? "manual" : "auto";
  if (robuxAmount <= 0) {
    return new Response(
      JSON.stringify({ ok: false, message: "Thiếu hoặc sai tham số robux_amount." }),
      { status: 400, headers: JSON_HEADERS }
    );
  }
  try {
    const quote = await calculatePackageQuote(env, packageType, robuxAmount, Number(url.searchParams.get("price_vnd") || 0), volienMode);
    return new Response(JSON.stringify(quote), { status: 200, headers: JSON_HEADERS });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, message: err?.message || "Lỗi tính giá tự động từ /rates." }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
}

async function handleRatesSyncProxy(url, env) {
  const cfg = get120hPricingConfig(env);
  const forceRefresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("force") === "1";
  const amountVnd = Math.max(1000, Math.floor(Number(url.searchParams.get("amount_vnd") || url.searchParams.get("vnd") || cfg.fixed120hPriceVnd) || cfg.fixed120hPriceVnd));
  const customRobux = Math.max(0, Math.floor(Number(url.searchParams.get("robux_amount") || url.searchParams.get("robux") || 0) || 0));
  const markupPct = cfg.markupPct;
  const multiplier = 1 + markupPct / 100;

  let rawPayload = null;
  let upstreamOk = false;
  try {
    rawPayload = await fetchUpstream120hRates(env, { forceRefresh });
    upstreamOk = Boolean(rawPayload && typeof rawPayload === "object");
  } catch (err) {
    if (!cfg.useFixed120hRate) {
      return new Response(
        JSON.stringify({ ok: false, message: err?.message || "Không đồng bộ được giá từ đại lý." }),
        { status: 502, headers: JSON_HEADERS }
      );
    }
  }

  const data = rawPayload?.data && typeof rawPayload.data === "object" ? rawPayload.data : (rawPayload || {});
  const cacheKey = `${cfg.supplier}|${cfg.partnerApiKey ? "partner" : "public"}`;
  const fetchedAt = memoryStore.rates120hCache?.[cacheKey]?.fetched_at || new Date().toISOString();

  const buildPackSync = (pkgType, packObj, subMode = "auto") => {
    const matched1k = upstreamOk
      ? (pkgType === "plus"
          ? extractPlusCostFromRatesPayload(rawPayload, 1000, cfg.sellUsdVnd)
          : extract120hCostFromRatesPayload(rawPayload, 1000, cfg.sellUsdVnd))
      : null;

    const ratePer1000 = Number(
      matched1k?.cost_vnd ??
      packObj?.cost_vnd_per_1000 ??
      packObj?.rate_vnd_per_1000 ??
      packObj?.vnd_per_1000 ??
      0
    );
    const ratePerUnit = Number(
      packObj?.rate_vnd_per_unit ??
      (ratePer1000 > 0 ? ratePer1000 / 1000 : 0)
    );

    if (pkgType === "120h" && cfg.useFixed120hRate) {
      const fixedPer1000 = Math.round((cfg.fixed120hPriceVnd * 1000) / cfg.fixed120hRobuxUnit);
      const fixedPerUnit = cfg.fixed120hPriceVnd / cfg.fixed120hRobuxUnit;
      const robuxForAmount = Math.max(1, Math.floor((amountVnd * cfg.fixed120hRobuxUnit) / cfg.fixed120hPriceVnd));
      const targetRobux = customRobux > 0 ? customRobux : robuxForAmount;
      const shopPriceVnd = calcFixed120hShopPriceVnd(targetRobux, cfg);
      const supplierCostForTarget = targetRobux > 0 && ratePerUnit > 0 ? targetRobux * ratePerUnit : 0;
      const receivedAfterTax30 = Math.floor(targetRobux * 0.7);

      return {
        mode: "fixed",
        fixed_bundle: `${cfg.fixed120hPriceVnd}đ = ${cfg.fixed120hRobuxUnit} Robux`,
        supplier_rate_vnd_per_1000: ratePer1000,
        supplier_rate_vnd_per_unit: ratePerUnit,
        amount_vnd: amountVnd,
        supplier_robux_for_amount: robuxForAmount,
        robux_amount: targetRobux,
        received_after_tax_30: receivedAfterTax30,
        tax_deducted_30: Math.max(0, targetRobux - receivedAfterTax30),
        min_robux: cfg.fixed120hRobuxUnit,
        max_robux: Number(matched1k?.max_robux ?? packObj?.max_robux ?? 5000) || 5000,
        supplier_cost_vnd: Math.round(supplierCostForTarget),
        markup_pct: markupPct,
        price_vnd: shopPriceVnd,
        shop_rate_vnd_per_1000: fixedPer1000,
        shop_rate_vnd_per_unit: Number(fixedPerUnit.toFixed(4))
      };
    }

    if (pkgType === "plus" && subMode === "manual") {
      const manPer1000 = Math.round((cfg.manualVolienPriceVnd * 1000) / cfg.manualVolienRobuxUnit);
      const manPerUnit = cfg.manualVolienPriceVnd / cfg.manualVolienRobuxUnit;
      const robuxForAmount = Math.max(1, Math.floor((amountVnd * cfg.manualVolienRobuxUnit) / cfg.manualVolienPriceVnd));
      const targetRobux = customRobux > 0 ? customRobux : robuxForAmount;
      const shopPriceVnd = calcManualVolienPriceVnd(targetRobux, cfg);
      const receivedAfterTax30 = Math.floor(targetRobux * 0.7);

      return {
        mode: "manual",
        delivery_mode: "manual",
        agency_route: "agency_manual_approval",
        fixed_bundle: `${cfg.manualVolienPriceVnd}đ = ${cfg.manualVolienRobuxUnit} Robux`,
        supplier_rate_vnd_per_1000: ratePer1000,
        supplier_rate_vnd_per_unit: ratePerUnit,
        amount_vnd: amountVnd,
        supplier_robux_for_amount: robuxForAmount,
        robux_amount: targetRobux,
        received_after_tax_30: receivedAfterTax30,
        tax_deducted_30: Math.max(0, targetRobux - receivedAfterTax30),
        min_robux: cfg.manualVolienMinRobux,
        max_robux: Number(matched1k?.max_robux ?? packObj?.max_robux ?? 5000) || 5000,
        supplier_cost_vnd: 0,
        markup_pct: 0,
        price_vnd: shopPriceVnd,
        shop_rate_vnd_per_1000: manPer1000,
        shop_rate_vnd_per_unit: Number(manPerUnit.toFixed(4))
      };
    }

    const autoPer1000 = Math.round((AUTO_VOLIEN_PRICE_VND * 1000) / AUTO_VOLIEN_ROBUX_UNIT);
    const autoPerUnit = AUTO_VOLIEN_PRICE_VND / AUTO_VOLIEN_ROBUX_UNIT;
    const robuxForAmountAuto = Math.max(1, Math.floor((amountVnd * AUTO_VOLIEN_ROBUX_UNIT) / AUTO_VOLIEN_PRICE_VND));
    const targetRobux = customRobux > 0 ? customRobux : robuxForAmountAuto;
    const supplierCostForTarget = targetRobux > 0 && ratePerUnit > 0 ? targetRobux * ratePerUnit : 0;
    const stepAuto = Math.max(100, Number(cfg.roundStep || 100) || 100);
    const shopPriceVnd = roundPriceByStep((targetRobux * AUTO_VOLIEN_PRICE_VND) / AUTO_VOLIEN_ROBUX_UNIT, stepAuto);
    const receivedAfterTax30 = Math.floor(targetRobux * 0.7);

    return {
      mode: "auto",
      delivery_mode: "auto",
      agency_route: "agency_auto_process",
      fixed_bundle: `${AUTO_VOLIEN_PRICE_VND}đ = ${AUTO_VOLIEN_ROBUX_UNIT} Robux`,
      supplier_rate_vnd_per_1000: ratePer1000,
      supplier_rate_vnd_per_unit: ratePerUnit,
      amount_vnd: amountVnd,
      supplier_robux_for_amount: robuxForAmountAuto,
      robux_amount: targetRobux,
      received_after_tax_30: receivedAfterTax30,
      tax_deducted_30: Math.max(0, targetRobux - receivedAfterTax30),
      min_robux: AUTO_VOLIEN_MIN_ROBUX,
      max_robux: Number(matched1k?.max_robux ?? packObj?.max_robux ?? 5000) || 5000,
      supplier_cost_vnd: Math.round(supplierCostForTarget),
      markup_pct: markupPct,
      price_vnd: shopPriceVnd,
      shop_rate_vnd_per_1000: autoPer1000,
      shop_rate_vnd_per_unit: Number(autoPerUnit.toFixed(4))
    };
  };

  const r120 = data?.robux_120h || {};
  const rPlus = data?.robux_plus || {};

  const sync120h = buildPackSync("120h", r120, "120h");
  const syncPlusAuto = buildPackSync("plus", rPlus, "auto");
  const syncPlusManual = buildPackSync("plus", rPlus, "manual");

  return new Response(
    JSON.stringify({
      ok: true,
      supplier: cfg.supplier,
      fixed_120h_enabled: cfg.useFixed120hRate,
      markup_pct: markupPct,
      round_step: cfg.roundStep,
      fetched_at: fetchedAt,
      amount_vnd: amountVnd,
      robux_120h: sync120h,
      robux_plus: syncPlusAuto,
      robux_plus_auto: syncPlusAuto,
      robux_plus_manual: syncPlusManual
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

async function pollPendingOrdersBackground(env) {
  try {
    const collected = await collectAllOrdersRaw(env, 100);
    const pendingOnly = collected.filter((ord) => {
      if (isLocalOrManualOrder(ord)) return false;
      const st = String(ord?.status || "").trim().toLowerCase();
      return !st || st === "pending" || st === "processing" || st === "running" || st === "approved" || st === "đang xử lý";
    });
    if (pendingOnly.length > 0) {
      await refreshPendingOrdersFromUpstream(env, pendingOnly.slice(0, 50));
    }
  } catch (_) {}
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      Promise.all([
        fetchUpstream120hRates(env, { forceRefresh: true }).catch(() => null),
        pollPendingOrdersBackground(env)
      ])
    );
  },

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

    if (pathname === "/api/auth/forgot-password" && request.method === "POST") {
      return handleForgotPasswordRequest(request, env);
    }

    if (pathname === "/api/auth/reset-password" && request.method === "POST") {
      return handleResetPasswordConfirm(request, env);
    }

    if (pathname === "/api/roblox/user" && request.method === "GET") {
      return handleRobloxUserProxy(url, env);
    }

    if (pathname === "/api/roblox/gamepasses" && (request.method === "GET" || request.method === "POST")) {
      return handleGamepassesProxy(request, url, env);
    }

    if (pathname === "/api/roblox/check-plus" && request.method === "POST") {
      return handleCheckPlusProxy(request, env);
    }

    if (pathname === "/api/rates/120h" && request.method === "GET") {
      return handle120hQuoteProxy(url, env);
    }

    if (pathname === "/api/rates/sync" && request.method === "GET") {
      return handleRatesSyncProxy(url, env);
    }

    if (pathname === "/api/rates/refresh" && (request.method === "GET" || request.method === "POST")) {
      const refreshUrl = new URL(url.toString());
      refreshUrl.searchParams.set("refresh", "1");
      return handleRatesSyncProxy(refreshUrl, env);
    }

    if (pathname === "/api/orders/create" && request.method === "POST") {
      return handleOrderCreateProxy(request, env);
    }

    if (pathname === "/api/orders/status" && request.method === "GET") {
      return handleOrderStatusProxy(url, env);
    }

    if (pathname === "/api/orders/my" && request.method === "GET") {
      return handleGetMyOrders(request, env);
    }

    if (pathname === "/api/orders/sync" && (request.method === "GET" || request.method === "POST")) {
      return handleSyncMyOrders(request, env);
    }

    if (pathname === "/api/history" && request.method === "GET") {
      return handleGetCombinedHistory(request, env);
    }

    if (pathname === "/api/topup/history" && request.method === "GET") {
      return handleGetMyTopupHistory(request, env);
    }

    if (pathname === "/api/webhooks/shouldcare" && request.method === "POST") {
      return handleShouldCareWebhook(request, env);
    }

    if (pathname === "/api/webhooks/sepay" || pathname === "/api/sepay/webhook") {
      if (request.method === "GET") {
        return new Response(
          JSON.stringify({
            ok: true,
            status: "active",
            endpoint: pathname,
            message: "SePay Webhook endpoint đang hoạt động (gửi POST từ SePay)."
          }),
          { status: 200, headers: JSON_HEADERS }
        );
      }
      if (request.method === "POST") {
        return handleSepayWebhook(request, env);
      }
    }

    if (pathname === "/api/topup/card" && request.method === "POST") {
      return handleCreateCardTopup(request, env);
    }

    if (pathname === "/api/admin/cards" && request.method === "GET") {
      return handleAdminListCards(request, env);
    }

    const adminDeleteCardMatch = pathname.match(/^\/api\/admin\/cards\/([^/]+)$/);
    if (adminDeleteCardMatch && request.method === "DELETE") {
      return handleAdminDeleteCard(request, env, adminDeleteCardMatch[1]);
    }

    if (pathname === "/api/admin/cards/clear" && request.method === "POST") {
      return handleAdminClearCards(request, env);
    }

    if (pathname === "/api/admin/orders" && request.method === "GET") {
      return handleAdminListAllOrders(request, env);
    }

    if (pathname === "/api/admin/orders" && request.method === "POST") {
      return handleAdminCreateOrder(request, env);
    }

    if (pathname === "/api/admin/orders/refresh" && request.method === "POST") {
      return handleAdminRefreshOrders(request, env);
    }

    const adminOrderStatusMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/status$/);
    if (adminOrderStatusMatch && request.method === "POST") {
      return handleAdminUpdateOrderStatus(request, env, adminOrderStatusMatch[1]);
    }

    if (pathname === "/api/admin/user-lookup" && request.method === "GET") {
      return handleAdminUserLookup(request, url, env);
    }

    if (pathname === "/api/admin/users-summary" && request.method === "GET") {
      return handleAdminUsersSummary(request, env);
    }

    const adminCardActionMatch = pathname.match(/^\/api\/admin\/cards\/([^/]+)\/(approve|reject)$/);
    if (adminCardActionMatch && request.method === "POST") {
      return handleAdminCardAction(request, env, adminCardActionMatch[1], adminCardActionMatch[2]);
    }

    if (pathname === "/api/admin/manual-topup" && request.method === "POST") {
      return handleAdminManualTopup(request, env);
    }

    if (pathname === "/api/admin/manual-deduct" && request.method === "POST") {
      return handleAdminManualDeduct(request, env);
    }

    if (pathname === "/api/admin/topup" && request.method === "POST") {
      return handleAdminTopup(request, env);
    }

    if (pathname === "/api/admin/deduct" && request.method === "POST") {
      return handleAdminDeduct(request, env);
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

async function handleRobloxUserProxy(url, env) {
  const username = (url.searchParams.get("username") || "").trim();
  if (!username) {
    return new Response(JSON.stringify({ ok: false, status: false, message: "Thiếu tham số username." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, status: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  try {
    const upstreamRes = await fetch(`${base}/roblox/user?username=${encodeURIComponent(username)}`, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json",
        "Content-Type": "application/json"
      }
    });

    const text = await upstreamRes.text();
    let parsed = {};
    try { parsed = JSON.parse(text); } catch (_) { parsed = {}; }

    if (!upstreamRes.ok || parsed?.status === false || parsed?.ok === false) {
      return new Response(
        JSON.stringify({
          ok: false,
          status: false,
          code: upstreamRes.status || 400,
          message: parsed?.message || parsed?.error || "Không tìm thấy tài khoản Roblox."
        }),
        { status: upstreamRes.status || 400, headers: JSON_HEADERS }
      );
    }

    const rawData = parsed?.data || parsed || {};
    const userId = rawData?.user_id ?? rawData?.id ?? rawData?.userId ?? null;
    const uname = rawData?.username || rawData?.name || username;
    const displayName = rawData?.display_name || rawData?.displayName || uname;
    let avatarUrl = rawData?.avatar_url || rawData?.avatarUrl || rawData?.avatar || "";
    if (!avatarUrl && userId) {
      avatarUrl = await fetchRobloxPublicAvatar(userId);
    }
    const profileUrl = rawData?.profile_url || (userId ? `https://www.roblox.com/users/${userId}/profile` : "");

    return new Response(
      JSON.stringify({
        ok: true,
        status: true,
        code: 200,
        data: {
          user_id: userId,
          username: uname,
          display_name: displayName,
          avatar_url: avatarUrl,
          profile_url: profileUrl
        },
        userId,
        username: uname,
        displayName,
        avatar: avatarUrl
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        status: false,
        message: "Lỗi kết nối tới API nhà cung cấp.",
        error: err?.message || String(err)
      }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
}

async function handleGamepassesProxy(request, url, env) {
  let username = (url.searchParams.get("username") || "").trim();
  if (!username && request.method === "POST") {
    try {
      const body = await request.json();
      username = String(body?.username || "").trim();
    } catch (_) {}
  }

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

  try {
    const [gpRes, checkRes] = await Promise.all([
      fetch(`${base}/roblox/gamepasses?username=${encodeURIComponent(username)}`, {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json",
          "Content-Type": "application/json"
        }
      }),
      fetch(`${base}/roblox/check-plus`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ username })
      }).catch(() => null)
    ]);

    const gpText = await gpRes.text();
    let gpParsed = {};
    try { gpParsed = JSON.parse(gpText); } catch (_) { gpParsed = {}; }

    let checkParsed = {};
    if (checkRes && checkRes.ok) {
      const checkText = await checkRes.text();
      try { checkParsed = JSON.parse(checkText); } catch (_) { checkParsed = {}; }
    }

    if (!gpRes.ok && (!checkRes || !checkRes.ok)) {
      return new Response(
        JSON.stringify({
          ok: false,
          message: gpParsed?.message || checkParsed?.message || "Không tải được danh sách Gamepass."
        }),
        { status: gpRes.status || 400, headers: JSON_HEADERS }
      );
    }

    const mergedRaw = {
      ...checkParsed,
      ...gpParsed,
      profile: {
        ...(checkParsed?.profile || checkParsed?.user || checkParsed?.data || {}),
        ...(gpParsed?.profile || gpParsed?.user || {})
      },
      is16Plus:
        typeof checkParsed?.is16Plus === "boolean"
          ? checkParsed.is16Plus
          : typeof gpParsed?.is16Plus === "boolean"
          ? gpParsed.is16Plus
          : undefined,
      gamepasses:
        gpParsed?.gamepasses ||
        gpParsed?.gamePasses ||
        gpParsed?.passes ||
        gpParsed?.data?.gamepasses ||
        checkParsed?.gamepasses ||
        []
    };

    const normalized = normalizeRobloxCheckPayload(mergedRaw, username);
    if (!normalized.avatar && normalized.userId) {
      normalized.avatar = await fetchRobloxPublicAvatar(normalized.userId);
      normalized.profile.avatar = normalized.avatar;
    }

    return new Response(JSON.stringify(normalized), {
      status: 200,
      headers: JSON_HEADERS
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi kết nối tới API nhà cung cấp.",
        error: err?.message || String(err)
      }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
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

  try {
    const upstreamRes = await fetch(`${base}/roblox/check-plus`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ username })
    });

    const text = await upstreamRes.text();
    let parsed = {};
    try { parsed = JSON.parse(text); } catch (_) { parsed = {}; }

    if (!upstreamRes.ok) {
      return new Response(
        JSON.stringify({
          ok: false,
          message: parsed?.message || parsed?.error || "Không kiểm tra được tài khoản Roblox."
        }),
        { status: upstreamRes.status || 400, headers: JSON_HEADERS }
      );
    }

    const normalized = normalizeRobloxCheckPayload(parsed, username);
    if (!normalized.avatar && normalized.userId) {
      normalized.avatar = await fetchRobloxPublicAvatar(normalized.userId);
      normalized.profile.avatar = normalized.avatar;
    }

    return new Response(JSON.stringify(normalized), {
      status: 200,
      headers: JSON_HEADERS
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi kết nối tới API nhà cung cấp.",
        error: err?.message || String(err)
      }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
}

async function fetchUpstreamOrderHistory(env) {
  const { base, token } = getUpstreamConfig(env);
  if (!token) return [];

  const endpoints = [
    `${base}/orders/history?limit=30`,
    `${base}/orders?limit=30`
  ];

  for (const ep of endpoints) {
    try {
      const res = await fetch(ep, {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json",
          "Content-Type": "application/json"
        }
      });
      if (!res.ok) continue;
      const parsed = await res.json().catch(() => ({}));
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.orders)
        ? parsed.orders
        : Array.isArray(parsed?.data?.orders)
        ? parsed.data.orders
        : Array.isArray(parsed?.data)
        ? parsed.data
        : Array.isArray(parsed?.history)
        ? parsed.history
        : [];
      if (list.length > 0) return list;
    } catch (_) {}
  }
  return [];
}

function matchUpstreamOrderToAttempt(historyList, { providerCode, robloxUsername, robuxAmount, gamepassId, purchasedAt }) {
  if (!Array.isArray(historyList) || historyList.length === 0) return null;

  const cleanCode = String(providerCode || "").trim().replace(/^#+/, "").toLowerCase();
  const targetRoblox = String(robloxUsername || "").trim().toLowerCase();
  const targetRobux = Math.max(0, Math.floor(Number(robuxAmount || 0)));
  const targetGp = String(gamepassId || "").trim();
  const refTime = new Date(purchasedAt || Date.now()).getTime() || Date.now();

  if (cleanCode) {
    const exactCode = historyList.find((item) => {
      const c = String(item?.order_code || item?.code || item?.id || "")
        .trim()
        .replace(/^#+/, "")
        .toLowerCase();
      return c && c === cleanCode;
    });
    if (exactCode) return exactCode;
  }

  let bestItem = null;
  let bestScore = -1;

  for (const item of historyList) {
    if (!item || typeof item !== "object") continue;
    let score = 0;

    const itemRoblox = String(
      item?.roblox_username || item?.target_username || item?.username || ""
    ).trim().toLowerCase();
    if (targetRoblox && itemRoblox === targetRoblox) score += 10;

    const itemRobux = Math.max(0, Math.floor(Number(item?.robux_amount || item?.amount || 0)));
    if (targetRobux > 0 && itemRobux === targetRobux) score += 5;

    const itemGp = String(item?.gamepass_id || item?.gamePassId || "").trim();
    if (targetGp && itemGp && itemGp === targetGp) score += 5;

    const itemTimeRaw = item?.created_at || item?.updated_at || item?.timestamp || "";
    const itemTime = new Date(itemTimeRaw).getTime();
    if (itemTime > 0) {
      const diffSec = Math.abs(refTime - itemTime) / 1000;
      if (diffSec <= 120) score += 6;
      else if (diffSec <= 600) score += 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestScore >= 10 ? bestItem : null;
}

async function handleOrderCreateProxy(request, env) {
  let body = {};
  try {
    body = await request.json();
  } catch (_) {}

  const authHeader = request.headers.get("Authorization") || "";
  const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  const authPayload = bearerToken ? await verifyToken(bearerToken, env) : null;
  const sessionUsername = authPayload?.username || String(body.account_username || "").trim();

  const rawRobuxInput = Math.max(0, Math.floor(Number(body.robux_amount || 0)));
  const passPriceInput = Math.max(0, Math.floor(Number(body.gamepass_price || body.pass_price || 0)));
  const pkgRaw = String(body.package_type || "").toLowerCase();
  const is120h = pkgRaw === "120h" || Boolean(body.gamepass_id);
  const volienMode = is120h ? "auto" : detectVolienMode(body);
  const isManualVolien = !is120h && volienMode === "manual";
  const channel = String(body.channel || "").trim();
  const cfg = get120hPricingConfig(env);

  const robuxAmount = rawRobuxInput;

  if (!sessionUsername) {
    return new Response(JSON.stringify({ ok: false, message: "Vui lòng đăng nhập tài khoản web trước khi mua Robux." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  if (is120h && robuxAmount < cfg.fixed120hRobuxUnit) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: `Gói Robux 120h yêu cầu tối thiểu ${cfg.fixed120hRobuxUnit} Robux.`
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  if (!is120h && !isManualVolien && robuxAmount < AUTO_VOLIEN_MIN_ROBUX) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: `Gói Robux Vô Liền Auto yêu cầu tối thiểu ${AUTO_VOLIEN_MIN_ROBUX} Robux.`
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  if (isManualVolien && robuxAmount < cfg.manualVolienMinRobux) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: `Gói Robux Vô Liền Thủ Công yêu cầu tối thiểu ${cfg.manualVolienMinRobux} Robux.`
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  let priceVnd = 0;
  let quote120h = null;

  try {
    quote120h = await calculatePackageQuote(
      env,
      is120h ? "120h" : "plus",
      robuxAmount,
      Number(body.price_vnd || 0),
      volienMode
    );
    priceVnd = Number(quote120h.price_vnd || 0);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: err?.message || "Không thể lấy tỷ giá tự động từ /rates."
      }),
      { status: 502, headers: JSON_HEADERS }
    );
  }

  const currentBal = await getStoredBalance(env, sessionUsername);
  if (currentBal < priceVnd) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: `Số dư ví không đủ (${currentBal.toLocaleString("vi-VN")}đ < ${priceVnd.toLocaleString("vi-VN")}đ). Vui lòng nạp thêm tiền.`
      }),
      { status: 400, headers: JSON_HEADERS }
    );
  }

  const packageLabel = resolvePackageLabel(body, is120h, volienMode);
  const purchasedAt = new Date().toISOString();
  const robloxUsername = String(body.roblox_username || body.username || "").trim();
  const upstreamRobuxAmount = is120h
    ? (passPriceInput > 0 ? passPriceInput : Math.ceil(robuxAmount / 0.7))
    : robuxAmount;

  if (isManualVolien) {
    const deductRes = await deductBalanceFromStore(env, sessionUsername, priceVnd);
    if (!deductRes.ok) {
      return new Response(
        JSON.stringify({ ok: false, message: "Số dư ví không đủ để thanh toán đơn hàng." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const manualOrderCode = `MAN${Date.now().toString().slice(-8)}`;
    const manualMsg = "Đơn Robux Vô Liền Thủ Công đã tạo, đang chờ Admin đại lý duyệt.";
    const manualOrder = {
      order_code: manualOrderCode,
      username: sessionUsername,
      roblox_username: robloxUsername,
      package_type: "plus",
      package_label: packageLabel,
      delivery_mode: "manual",
      volien_mode: "manual",
      agency_route: "agency_manual_approval",
      requires_agency_approval: true,
      channel,
      robux_amount: robuxAmount,
      received_robux: robuxAmount,
      gamepass_price: 0,
      price_vnd: priceVnd,
      gamepass_id: "",
      status: "pending_agency_approval",
      message: manualMsg,
      created_at: purchasedAt
    };

    await saveOrderMeta(env, manualOrderCode, {
      package_label: packageLabel,
      package_type: "plus",
      delivery_mode: "manual",
      volien_mode: "manual",
      agency_route: "agency_manual_approval",
      price_vnd: priceVnd,
      purchased_at: purchasedAt,
      username: sessionUsername,
      roblox_username: robloxUsername,
      robux_amount: robuxAmount
    });
    await saveUserOrder(env, manualOrder);

    const tax30Info = calcRobloxTax30(robuxAmount);
    return new Response(
      JSON.stringify(
        attachBalanceChange(
          {
            ok: true,
            delivery_mode: "manual",
            volien_mode: "manual",
            agency_route: "agency_manual_approval",
            order: {
              ...manualOrder,
              tax_30: tax30Info
            },
            tax_30: tax30Info,
            balance: deductRes.balance,
            deducted: priceVnd,
            message: manualMsg
          },
          -priceVnd,
          `Thanh toán đơn ${manualOrderCode} (${packageLabel})`
        )
      ),
      { status: 200, headers: JSON_HEADERS }
    );
  }

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  const endpoint = is120h ? "/orders/robux-120h" : "/orders/robux-plus";
  const forcedMode = "auto";
  const upstreamPayload = is120h
    ? {
        gamepass_id: Number(body.gamepass_id || 0),
        robux_amount: upstreamRobuxAmount,
        username: robloxUsername,
        ...(body.place_id ? { place_id: Number(body.place_id) } : {})
      }
    : {
        username: robloxUsername,
        robux_amount: robuxAmount,
        mode: forcedMode,
        delivery_mode: forcedMode,
        agency_route: "agency_auto_process"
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
    let parsed = {};
    try { parsed = JSON.parse(text); } catch (_) { parsed = {}; }
    const actualMode = forcedMode;

    if (!upstreamRes.ok || parsed?.ok === false || parsed?.status === false) {
      const orderObjErr = parsed?.order || parsed?.data || parsed || {};
      let providerCode = String(
        orderObjErr?.order_code ||
        orderObjErr?.code ||
        orderObjErr?.id ||
        parsed?.order_code ||
        parsed?.code ||
        parsed?.id ||
        ""
      ).trim().replace(/^#+/, "");

      let matchedHistoryOrder = null;
      try {
        const historyList = await fetchUpstreamOrderHistory(env);
        matchedHistoryOrder = matchUpstreamOrderToAttempt(historyList, {
          providerCode,
          robloxUsername,
          robuxAmount,
          gamepassId: body.gamepass_id || "",
          purchasedAt
        });
        if (matchedHistoryOrder && !providerCode) {
          providerCode = String(
            matchedHistoryOrder?.order_code ||
            matchedHistoryOrder?.code ||
            matchedHistoryOrder?.id ||
            ""
          ).trim().replace(/^#+/, "");
        }
      } catch (_) {}

      const rawProviderMsg = String(
        matchedHistoryOrder?.message ||
        matchedHistoryOrder?.cancel_reason ||
        matchedHistoryOrder?.reason ||
        orderObjErr?.message ||
        orderObjErr?.cancel_reason ||
        orderObjErr?.reason ||
        orderObjErr?.detail ||
        parsed?.message ||
        parsed?.cancel_reason ||
        parsed?.reason ||
        parsed?.detail ||
        parsed?.error ||
        ""
      ).trim();

      const lowerErr = rawProviderMsg.toLowerCase();
      const isAutoStockOut =
        !is120h &&
        (lowerErr.includes("quỹ tự động") ||
          lowerErr.includes("hết quỹ") ||
          lowerErr.includes("không đủ") ||
          lowerErr.includes("manual") ||
          lowerErr.includes("insufficient") ||
          lowerErr.includes("stock") ||
          lowerErr.includes("hết kho"));

      const friendlyFallback =
        upstreamRes.status === 502 || upstreamRes.status === 503 || upstreamRes.status === 504
          ? `Kênh Robux Vô Liền (Tự động) hiện đang quá tải hoặc hết kho (lỗi ${upstreamRes.status}). Vui lòng thử lại sau hoặc chuyển sang gói 120h.`
          : "Kênh Robux Vô Liền (Tự động) hiện chưa thể xử lý đơn, vui lòng thử lại sau hoặc chọn gói 120h.";

      const finalMsg = isAutoStockOut
        ? "Quỹ Robux Vô Liền (Tự động) hiện đang hết kho, shop chỉ nhận giao tự động nên chưa tạo đơn. Vui lòng thử lại sau hoặc dùng gói 120h."
        : (rawProviderMsg || friendlyFallback);
      const recordCode = providerCode || `ERR${Date.now().toString().slice(-8)}`;

      const failedOrderRecord = {
        ...orderObjErr,
        order_code: recordCode,
        provider_order_code: providerCode || "",
        username: sessionUsername,
        roblox_username: robloxUsername,
        package_type: is120h ? "120h" : "plus",
        package_label: packageLabel,
        delivery_mode: is120h ? "120h" : actualMode,
        volien_mode: is120h ? null : actualMode,
        agency_route: is120h ? "agency_120h_process" : "agency_auto_process",
        channel,
        robux_amount: robuxAmount,
        price_vnd: priceVnd,
        gamepass_id: body.gamepass_id || "",
        status: "failed",
        message: finalMsg,
        status_message: finalMsg,
        cancel_reason: finalMsg,
        created_at: purchasedAt
      };

      await saveOrderMeta(env, recordCode, {
        package_label: packageLabel,
        package_type: is120h ? "120h" : "plus",
        delivery_mode: is120h ? "120h" : actualMode,
        volien_mode: is120h ? null : actualMode,
        price_vnd: priceVnd,
        purchased_at: purchasedAt,
        username: sessionUsername,
        roblox_username: robloxUsername,
        robux_amount: robuxAmount
      });
      await saveUserOrder(env, failedOrderRecord);
      await refundFailedOrderOnce(env, recordCode, failedOrderRecord, finalMsg);

      return new Response(
        JSON.stringify({
          ok: false,
          order_code: recordCode,
          provider_order_code: providerCode || "",
          upstream_status: upstreamRes.status,
          upstream_detail: parsed || text.slice(0, 300),
          order: normalizeOrderForClient(failedOrderRecord),
          message: finalMsg
        }),
        { status: upstreamRes.status || 400, headers: JSON_HEADERS }
      );
    }

    const deductRes = await deductBalanceFromStore(env, sessionUsername, priceVnd);
    if (!deductRes.ok) {
      return new Response(
        JSON.stringify({ ok: false, message: "Số dư ví không đủ để thanh toán đơn hàng." }),
        { status: 400, headers: JSON_HEADERS }
      );
    }

    const orderObj = parsed?.order || parsed?.data || parsed || {};
    const orderCode = String(
      orderObj?.order_code || orderObj?.code || `ORD${Date.now().toString().slice(-8)}`
    ).trim().replace(/^#+/, "");
    const providerCodeVal = String(
      orderObj?.order_code || orderObj?.code || orderObj?.id || orderCode
    ).trim().replace(/^#+/, "");

    const rawUpstreamStatus = String(orderObj?.status || "").trim();
    const approvedStatus =
      rawUpstreamStatus ||
      (is120h && body.gamepass_id ? "approved" : "pending");

    const normalizedOrder = {
      ...orderObj,
      order_code: orderCode,
      provider_order_code: providerCodeVal,
      username: sessionUsername,
      roblox_username: robloxUsername,
      package_type: is120h ? "120h" : "plus",
      package_label: packageLabel,
      delivery_mode: is120h ? "120h" : actualMode,
      volien_mode: is120h ? null : actualMode,
      agency_route: is120h ? "agency_120h_process" : "agency_auto_process",
      channel,
      robux_amount: robuxAmount,
      received_robux: robuxAmount,
      gamepass_price: is120h ? upstreamRobuxAmount : 0,
      price_vnd: priceVnd,
      gamepass_id: body.gamepass_id || "",
      status: approvedStatus,
      message:
        orderObj?.message ||
        parsed?.message ||
        (is120h && body.gamepass_id
          ? `Đã duyệt đơn Gamepass #${body.gamepass_id} cho ${robloxUsername}.`
          : "Đơn hàng đã tạo thành công."),
      created_at: purchasedAt
    };

    await saveOrderMeta(env, orderCode, {
      package_label: packageLabel,
      package_type: is120h ? "120h" : "plus",
      delivery_mode: is120h ? "120h" : actualMode,
      volien_mode: is120h ? null : actualMode,
      price_vnd: priceVnd,
      purchased_at: purchasedAt,
      username: sessionUsername,
      roblox_username: robloxUsername,
      robux_amount: robuxAmount
    });
    await saveUserOrder(env, normalizedOrder);

    const tax30Info = calcRobloxTax30(robuxAmount);
    return new Response(
      JSON.stringify(
        attachBalanceChange(
          {
            ok: true,
            order: {
              ...normalizeOrderForClient(normalizedOrder),
              tax_30: tax30Info
            },
            tax_30: tax30Info,
            balance: deductRes.balance,
            deducted: priceVnd,
            message: normalizedOrder.message
          },
          -priceVnd,
          `Thanh toán đơn ${orderCode} (${packageLabel})`
        )
      ),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        message: "Lỗi kết nối tới API nhà cung cấp.",
        error: err?.message || String(err)
      }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
}

async function handleOrderStatusProxy(url, env) {
  const orderCode = (url.searchParams.get("order_code") || "").trim().replace(/^#+/, "");
  if (!orderCode) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu order_code." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  await ensureSchema(env);

  let localOrder = memoryStore.ordersByCode?.[orderCode] || null;
  if (!localOrder && env?.SHOP_KV) {
    try {
      const rawKv = await env.SHOP_KV.get(`order_record:${orderCode}`);
      if (rawKv) localOrder = JSON.parse(rawKv);
    } catch (_) {}
  }
  if (!localOrder && env?.DB) {
    try {
      const row = await env.DB
        .prepare("SELECT * FROM orders WHERE UPPER(TRIM(order_code, '#')) = UPPER(TRIM(?, '#')) OR UPPER(TRIM(COALESCE(provider_order_code, ''), '#')) = UPPER(TRIM(?, '#')) LIMIT 1")
        .bind(orderCode, orderCode)
        .first();
      if (row) localOrder = row;
    } catch (_) {}
  }

  if (localOrder) {
    const st = String(localOrder.status || "").toLowerCase();
    if (isOrderCompletedStatus(st) || isFailedOrRefundedOrder(localOrder) || isLocalOrManualOrder(localOrder)) {
      return new Response(
        JSON.stringify({ ok: true, source: "local_cache", order: normalizeOrderForClient(localOrder) }),
        { status: 200, headers: JSON_HEADERS }
      );
    }
  }

  const { base, token } = getUpstreamConfig(env);
  if (!token) {
    if (localOrder) {
      return new Response(JSON.stringify({ ok: true, source: "local_fallback", order: normalizeOrderForClient(localOrder) }), {
        status: 200,
        headers: JSON_HEADERS
      });
    }
    return new Response(JSON.stringify({ ok: false, message: "Thiếu token API nhà cung cấp." }), {
      status: 500,
      headers: JSON_HEADERS
    });
  }

  try {
    const lookupCode = String(localOrder?.provider_order_code || orderCode).trim().replace(/^#+/, "");
    const upstreamUrl = `${base}/orders/status?order_code=${encodeURIComponent(lookupCode)}`;
    const upstreamRes = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json",
        "Content-Type": "application/json"
      }
    });
    const text = await upstreamRes.text();
    let parsed = {};
    try { parsed = JSON.parse(text); } catch (_) { parsed = {}; }

    const info = parsed?.order || parsed?.data || parsed || {};
    if (upstreamRes.ok && (info?.status || info?.order_code)) {
      const nextStatus = String(info.status || localOrder?.status || "pending");
      const nextMsg = String(info.cancel_reason || info.message || localOrder?.message || "");
      const nextDoneImage = info.done_image || localOrder?.done_image || null;
      const nextDelivered = info.delivered_robux ?? localOrder?.delivered_robux ?? null;

      const merged = await updateOrderByCode(env, orderCode, {
        status: nextStatus,
        message: nextMsg,
        status_message: nextMsg,
        done_image: nextDoneImage,
        proof_url: nextDoneImage,
        cancel_reason: info.cancel_reason || null,
        delivered_robux: nextDelivered
      });

      const lowerSt = nextStatus.toLowerCase();
      if (isOrderCompletedStatus(lowerSt)) {
        await sendCompletedOrderToDiscordWebhook(env, { ...(merged || localOrder || info), order_code: orderCode, status: "completed", message: nextMsg, done_image: nextDoneImage, delivered_robux: nextDelivered });
        await queueCompletedOrderForBot(env, { ...(merged || localOrder || info), order_code: orderCode, status: "completed", message: nextMsg, done_image: nextDoneImage, delivered_robux: nextDelivered });
      } else if (lowerSt === "failed" || lowerSt === "cancelled" || lowerSt === "canceled" || lowerSt === "error") {
        await refundFailedOrderOnce(env, orderCode, merged || localOrder || info, nextMsg);
      }

      return new Response(
        JSON.stringify({ ok: true, source: "upstream_synced", order: normalizeOrderForClient(merged || info), raw: parsed }),
        { status: 200, headers: JSON_HEADERS }
      );
    }

    if (localOrder) {
      return new Response(JSON.stringify({ ok: true, source: "local_fallback", order: normalizeOrderForClient(localOrder) }), {
        status: 200,
        headers: JSON_HEADERS
      });
    }

    return new Response(text, { status: upstreamRes.status, headers: JSON_HEADERS });
  } catch (err) {
    if (localOrder) {
      return new Response(JSON.stringify({ ok: true, source: "local_fallback", order: normalizeOrderForClient(localOrder) }), {
        status: 200,
        headers: JSON_HEADERS
      });
    }
    return new Response(
      JSON.stringify({ ok: false, message: "Lỗi kết nối tới API nhà cung cấp.", error: err?.message || String(err) }),
      { status: 502, headers: JSON_HEADERS }
    );
  }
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
  const signature =
    request.headers.get("X-ShouldCare-Signature") ||
    request.headers.get("X-Webhook-Signature") ||
    "";
  const eventHeader =
    request.headers.get("X-ShouldCare-Event") ||
    request.headers.get("X-Webhook-Event") ||
    "";

  const validSig = await verifyWebhookSignature(rawBody, signature, env?.SHOULDCARE_WEBHOOK_SECRET || "");
  if (!validSig) {
    return new Response(JSON.stringify({ ok: false, message: "Chữ ký Webhook không hợp lệ." }), {
      status: 401,
      headers: JSON_HEADERS
    });
  }

  let rawJson = {};
  try {
    rawJson = JSON.parse(rawBody);
  } catch (_) {
    return new Response(JSON.stringify({ ok: false, message: "Payload JSON không hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const payload =
    rawJson?.data && typeof rawJson.data === "object" && !rawJson.order_code
      ? { ...rawJson, ...rawJson.data }
      : rawJson?.order && typeof rawJson.order === "object" && !rawJson.order_code
      ? { ...rawJson, ...rawJson.order }
      : rawJson;

  const orderCode = String(payload.order_code || payload.code || payload.id || "")
    .trim()
    .replace(/^#+/, "");

  if (!orderCode) {
    return new Response(JSON.stringify({ ok: false, message: "Thiếu order_code trong payload." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const normalizedResult = {
    event: payload.event || eventHeader || "order.updated",
    order_code: orderCode,
    shop_domain: payload.shop_domain || "shopshouldcare.com",
    category: payload.category || "",
    status: payload.status || "",
    robux_amount: Number(payload.robux_amount ?? 0),
    delivered_robux:
      payload.delivered_robux !== undefined && payload.delivered_robux !== null
        ? Number(payload.delivered_robux)
        : Number(payload.robux_amount ?? 0),
    gamepass_id: payload.gamepass_id ?? null,
    username: payload.username || "",
    price: Number(payload.price ?? 0),
    done_image: payload.done_image || null,
    cancel_reason: payload.cancel_reason || null,
    message: payload.message || "",
    timestamp: payload.timestamp || new Date().toISOString()
  };

  const lowerStatus = String(normalizedResult.status || "").toLowerCase();
  const lowerEvent = String(normalizedResult.event || "").toLowerCase();
  const isCompleted =
    lowerStatus === "completed" ||
    lowerStatus === "done" ||
    lowerStatus === "success" ||
    lowerStatus === "delivered" ||
    lowerEvent === "order.completed";
  const isFailed =
    lowerStatus === "failed" ||
    lowerStatus === "cancelled" ||
    lowerStatus === "canceled" ||
    lowerStatus === "error" ||
    lowerEvent === "order.failed" ||
    lowerEvent === "order.cancelled";

  const finalMessage =
    normalizedResult.cancel_reason ||
    normalizedResult.message ||
    (isCompleted ? "Đơn hàng đã hoàn tất." : isFailed ? "Đơn hàng thất bại." : "Đang cập nhật trạng thái.");

  const resolvedStatus = normalizedResult.status || (isCompleted ? "completed" : isFailed ? "failed" : "processing");

  const updatedOrder = await updateOrderByCode(env, orderCode, {
    status: resolvedStatus,
    message: finalMessage,
    status_message: finalMessage,
    done_image: normalizedResult.done_image || null,
    proof_url: normalizedResult.done_image || null,
    cancel_reason: normalizedResult.cancel_reason || null,
    delivered_robux: normalizedResult.delivered_robux,
    shop_domain: normalizedResult.shop_domain,
    category: normalizedResult.category,
    robux_amount: normalizedResult.delivered_robux || normalizedResult.robux_amount || undefined,
    price_vnd: normalizedResult.price > 0 ? normalizedResult.price : undefined
  });

  if (isCompleted) {
    await sendCompletedOrderToDiscordWebhook(env, {
      ...(updatedOrder || {}),
      ...normalizedResult,
      status: "completed",
      message: finalMessage
    });
    await queueCompletedOrderForBot(env, {
      ...(updatedOrder || {}),
      ...normalizedResult,
      status: "completed",
      message: finalMessage
    });
  } else if (isFailed) {
    await refundFailedOrderOnce(
      env,
      orderCode,
      updatedOrder || normalizedResult,
      finalMessage
    );
  }

  return new Response(
    JSON.stringify({
      ok: true,
      received: true,
      order_code: orderCode,
      status: resolvedStatus,
      order_result: normalizedResult
    }),
    {
      status: 200,
      headers: JSON_HEADERS
    }
  );
}
