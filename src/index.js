const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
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

  const upstreamUrl = `${base}/orders/create`;
  return forwardUpstreamJson(upstreamUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}
