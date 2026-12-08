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

const memoryStore = globalThis.__MIYANO_SHOP_STORE__ || {
  usersByUsername: {},
  balances: {},
  ordersByCode: {},
  ordersByUser: {},
  completedQueue: [],
  notifiedCodes: {},
  topupEvents: [],
  ackedTopupIds: {},
  processedSepayTx: {}
};
globalThis.__MIYANO_SHOP_STORE__ = memoryStore;

function isOrderCompletedStatus(statusRaw) {
  const st = String(statusRaw || "").trim().toLowerCase();
  return st === "completed" || st === "done" || st === "success" || st === "order.completed";
}

function maskCustomerName(name) {
  const s = String(name || "").trim();
  if (!s) return "Khách hàng";
  if (s.length <= 2) return `${s[0]}*`;
  return `${s.slice(0, 2)}${"*".repeat(Math.min(4, s.length - 2))}${s.slice(-1)}`;
}

function formatVnd(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return "Theo gói";
  return `${num.toLocaleString("vi-VN")}đ`;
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

async function sendCompletedOrderToDiscordWebhook(env, orderPayload) {
  if (!orderPayload || !isOrderCompletedStatus(orderPayload.status || orderPayload.event)) {
    return { ok: false, sent: false, reason: "not_completed" };
  }

  const code = String(orderPayload.order_code || "").trim();
  if (!code) return { ok: false, sent: false, reason: "missing_order_code" };

  if (memoryStore.notifiedCodes?.[code]) {
    return { ok: true, sent: false, duplicate: true, order_code: code };
  }
  if (env?.SHOP_KV && (await env.SHOP_KV.get(`notified_order:${code}`))) {
    memoryStore.notifiedCodes[code] = true;
    return { ok: true, sent: false, duplicate: true, order_code: code };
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
        : "Robux Vô Liền"),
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
      { name: "💰 Giá trị đơn", value: formatVnd(priceVnd), inline: true },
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
      if (env?.SHOP_KV) await env.SHOP_KV.put(`notified_order:${code}`, "1");
      return { ok: true, sent: true, order_code: code };
    }
    return { ok: false, sent: false, status: res.status };
  } catch (err) {
    return { ok: false, sent: false, error: err?.message || String(err) };
  }
}

function checkAdminKey(request, env) {
  const expected = env?.ADMIN_TOPUP_KEY || DEFAULT_ADMIN_TOPUP_KEY;
  const provided = request.headers.get("X-Admin-Key") || "";
  return provided === expected;
}

async function handleShouldCareWebhook(request, env) {
  const rawBody = await request.text();
  let payload = {};
  try { payload = JSON.parse(rawBody); } catch (_) {
    return new Response(JSON.stringify({ ok: false, message: "Payload JSON không hợp lệ." }), {
      status: 400,
      headers: JSON_HEADERS
    });
  }

  const normalizedResult = {
    event: payload.event || request.headers.get("X-ShouldCare-Event") || "order.updated",
    order_code: payload.order_code || "",
    status: payload.status || "",
    robux_amount: Number(payload.robux_amount || 0),
    delivered_robux: Number(payload.delivered_robux || 0),
    username: payload.username || "",
    roblox_username: payload.roblox_username || payload.username || "",
    gamepass_id: payload.gamepass_id ?? null,
    price: Number(payload.price || payload.price_vnd || 0),
    done_image: payload.done_image || null,
    cancel_reason: payload.cancel_reason || null,
    message: payload.message || "",
    timestamp: payload.timestamp || new Date().toISOString()
  };

  const isCompleted = isOrderCompletedStatus(normalizedResult.status) || isOrderCompletedStatus(normalizedResult.event);
  let webhookResult = null;
  if (isCompleted) {
    webhookResult = await sendCompletedOrderToDiscordWebhook(env, { ...normalizedResult, status: "completed" });
  }

  return new Response(
    JSON.stringify({
      ok: true,
      received: true,
      completed_logged: Boolean(webhookResult?.sent),
      webhook_result: webhookResult,
      order_result: normalizedResult
    }),
    { status: 200, headers: JSON_HEADERS }
  );
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: JSON_HEADERS });
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "");

    if (pathname === "/api/webhooks/shouldcare" && request.method === "POST") {
      return handleShouldCareWebhook(request, env);
    }

    if (pathname === "/api/bot/webhook-test" && request.method === "POST") {
      if (!checkAdminKey(request, env)) {
        return new Response(JSON.stringify({ ok: false, message: "Unauthorized" }), {
          status: 401,
          headers: JSON_HEADERS
        });
      }
      let body = {};
      try { body = await request.json(); } catch (_) {}
      const order = body?.order || body;
      const result = await sendCompletedOrderToDiscordWebhook(env, {
        order_code: order?.order_code || `TEST_${Date.now()}`,
        status: "completed",
        package_label: order?.package_label || "Robux Vô Liền",
        roblox_username: order?.roblox_username || "TestRoblox",
        username: order?.username || "khach_test",
        robux_amount: Number(order?.robux_amount || 65),
        delivered_robux: Number(order?.delivered_robux || 65),
        price_vnd: Number(order?.price_vnd || 20000)
      });
      return new Response(JSON.stringify(result), { status: 200, headers: JSON_HEADERS });
    }

    return new Response(JSON.stringify({ ok: false, message: "Route không tồn tại." }), {
      status: 404,
      headers: JSON_HEADERS
    });
  }
};
