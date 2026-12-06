const SHOULDCARE_API_BASE = "https://shopshouldcare.com/api/v1";

function getApiKey(env) {
  // Khớp đúng tên Secret bạn đã tạo trên Cloudflare Worker
  const apiKey = env.ROBUX_API_KEY;
  if (!apiKey) {
    throw new Error("Thiếu cấu hình ROBUX_API_KEY trên Cloudflare Worker");
  }
  return apiKey;
}

function buildQueryString(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      search.set(key, String(value).trim());
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

async function requestShouldcare(env, path, options = {}) {
  const apiKey = getApiKey(env);
  const { method = "GET", body, query, headers = {} } = options;
  const url = `${SHOULDCARE_API_BASE}${path}${buildQueryString(query)}`;

  const fetchOptions = {
    method,
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${apiKey}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    }
  };

  if (body !== undefined) {
    fetchOptions.body = typeof body === "string" ? body : JSON.stringify(body);
  }

  const res = await fetch(url, fetchOptions);
  const data = await res.json().catch(() => null);

  if (!res.ok || !data || data.status === false) {
    const errMsg =
      (data && (data.message || data.error)) ||
      `Lỗi gọi API nhà cung cấp (${res.status})`;
    throw new Error(errMsg);
  }

  return data.data !== undefined ? data.data : data;
}

// 2. BẢNG GIÁ & TỒN KHO
export async function getShouldcareRates(env, query = {}) {
  return await requestShouldcare(env, "/rates", { method: "GET", query });
}

export async function getShouldcareStock(env, query = {}) {
  return await requestShouldcare(env, "/stock", { method: "GET", query });
}

export async function getShouldcareStockDetailed(env, query = {}) {
  return await requestShouldcare(env, "/stock/detailed", { method: "GET", query });
}

// 3. TRA CỨU ROBLOX
export async function getShouldcareRobloxUser(env, usernameOrQuery) {
  const query =
    typeof usernameOrQuery === "string"
      ? { username: usernameOrQuery.trim() }
      : usernameOrQuery || {};
  return await requestShouldcare(env, "/roblox/user", { method: "GET", query });
}

export async function getShouldcareRobloxGamepasses(env, params = {}) {
  const query =
    typeof params === "string"
      ? { username: params.trim() }
      : params || {};

  const data = await requestShouldcare(env, "/roblox/gamepasses", {
    method: "GET",
    query
  });

  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.gamepasses)
      ? data.gamepasses
      : Array.isArray(data?.items)
        ? data.items
        : [];

  // Ước tính số Robux nhận được (mặc định hệ số 0.7 nếu API không trả hệ số riêng)
  const rateMultiplier = Number(
    data?.robux_multiplier || data?.rate_multiplier || data?.net_ratio || 0.7
  );

  const enrichedGamepasses = list.map((gp) => {
    const passPrice = Number(gp?.price ?? gp?.robux_price ?? gp?.price_robux ?? 0);
    const estimatedReceived =
      gp?.estimated_robux !== undefined
        ? Number(gp.estimated_robux)
        : gp?.received_robux !== undefined
          ? Number(gp.received_robux)
          : Math.max(0, Math.floor(passPrice * rateMultiplier));

    return {
      ...gp,
      estimated_robux: estimatedReceived
    };
  });

  if (Array.isArray(data)) {
    return enrichedGamepasses;
  }
  return {
    ...(data && typeof data === "object" ? data : {}),
    gamepasses: enrichedGamepasses
  };
}

export async function checkShouldcareRobloxPlus(env, payload) {
  const body =
    typeof payload === "string" ? { username: payload.trim() } : payload || {};
  return await requestShouldcare(env, "/roblox/check-plus", {
    method: "POST",
    body
  });
}

// 4. ĐƠN HÀNG 120H, PLUS & TRẠNG THÁI
export async function callShouldcareCreateOrder(env, payload) {
  const is120h =
    payload.package_type === "120h" ||
    payload.type === "120h" ||
    Boolean(payload.gamepass_id);

  const endpoint = is120h ? "/orders/robux-120h" : "/orders/robux-plus";

  const requestBody = is120h
    ? {
        gamepass_id: Number(payload.gamepass_id),
        robux_amount: Number(payload.robux_amount),
        ...(payload.username ? { username: String(payload.username).trim() } : {}),
        ...(payload.place_id ? { place_id: Number(payload.place_id) } : {}),
        ...(payload.supplier ? { supplier: String(payload.supplier) } : {}),
        ...(payload.rate_id ? { rate_id: String(payload.rate_id) } : {})
      }
    : {
        username: String(payload.username).trim(),
        robux_amount: Number(payload.robux_amount),
        mode: payload.mode === "manual" ? "manual" : "auto",
        ...(payload.rate_id ? { rate_id: String(payload.rate_id) } : {}),
        ...(payload.note ? { note: String(payload.note) } : {})
      };

  const idempotencyKey =
    payload.idempotency_key ||
    (typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `miyano_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  const data = await requestShouldcare(env, endpoint, {
    method: "POST",
    body: requestBody,
    headers: {
      "Idempotency-Key": idempotencyKey
    }
  });

  if (!data || typeof data !== "object") {
    throw new Error("Nhà cung cấp trả về dữ liệu đơn hàng không hợp lệ");
  }

  return {
    providerOrderCode: data.order_code || "",
    providerStatus: data.status || "processing",
    providerPriceVnd: Number(data.price_vnd || 0),
    deliveredRobux: Number(data.delivered_robux || 0),
    raw: data
  };
}

export async function getShouldcareOrderStatus(env, orderCodeOrQuery) {
  const query =
    typeof orderCodeOrQuery === "string"
      ? { order_code: orderCodeOrQuery.trim() }
      : orderCodeOrQuery || {};
  return await requestShouldcare(env, "/orders/status", {
    method: "GET",
    query
  });
    }
