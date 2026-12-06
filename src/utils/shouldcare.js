const SHOULDCARE_API_BASE = "https://shopshouldcare.com/api/v1";

export async function callShouldcareCreateOrder(env, payload) {
  // Nhớ đổi ROBUX_API_KEY cho khớp đúng tên Secret trên Cloudflare của bạn
  const apiKey = env.ROBUX_API_KEY;
  if (!apiKey) {
    throw new Error("Thiếu cấu hình ROBUX_API_KEY trên Cloudflare Worker");
  }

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

  const res = await fetch(`${SHOULDCARE_API_BASE}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Authorization": `Bearer ${apiKey}`,
      "Idempotency-Key": idempotencyKey
    },
    body: JSON.stringify(requestBody)
  });

  const data = await res.json().catch(() => null);

  if (!res.ok || !data || data.status !== true || !data.data) {
    const errMsg = (data && data.message) || `Nhà cung cấp từ chối đơn (${res.status})`;
    throw new Error(errMsg);
  }

  return {
    providerOrderCode: data.data.order_code || "",
    providerStatus: data.data.status || "processing",
    providerPriceVnd: Number(data.data.price_vnd || 0),
    deliveredRobux: Number(data.data.delivered_robux || 0),
    raw: data.data
  };
    }
