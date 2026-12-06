const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-ShouldCare-Signature, X-ShouldCare-Event"
};

const DEFAULT_SHOULDCARE_BASE = "https://shopshouldcare.com/api/v1";
const DEFAULT_SHOULDCARE_TOKEN = "shouldcare_pmrhv9ZZV7t38VcuzB2br6DtH0lVzNH0TtpD";

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: JSON_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "");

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

    return new Response(JSON.stringify({ ok: false, message: "Route không tồn tại." }), {
      status: 404,
      headers: JSON_HEADERS
    });
  }
};

function getUpstreamConfig(env) {
  const base = (env?.SHOULDCARE_API_BASE || DEFAULT_SHOULDCARE_BASE).replace(/\/+$/, "");
  const token = env?.SHOULDCARE_API_TOKEN || env?.ROBUX_API_KEY || DEFAULT_SHOULDCARE_TOKEN;
  return { base, token };
}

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

  return forwardUpstreamJson(`${base}${endpoint}`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(upstreamPayload)
  });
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

  // Nếu Worker có binding D1 (env.DB) và bảng orders, cập nhật kết quả đơn tại đây:
  // if (env?.DB && normalizedResult.order_code) {
  //   await env.DB.prepare(
  //     `UPDATE orders SET status = ?, delivered_robux = ?, done_image = ?, cancel_reason = ?, result_message = ?, updated_at = ? WHERE order_code = ?`
  //   ).bind(
  //     normalizedResult.status,
  //     normalizedResult.delivered_robux,
  //     normalizedResult.done_image,
  //     normalizedResult.cancel_reason,
  //     normalizedResult.message,
  //     normalizedResult.timestamp,
  //     normalizedResult.order_code
  //   ).run();
  // }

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
