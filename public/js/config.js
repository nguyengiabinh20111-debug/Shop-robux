const APP_CONFIG = {
  API_BASE: "https://miyano-shop-robux.binhnguyengia988.workers.dev",
  defaultPackages: [
    { id: 1, name: "Gói Khởi Động", robux_amount: 80, price_vnd: 25000 },
    { id: 2, name: "Gói Phổ Thông", robux_amount: 240, price_vnd: 72000 },
    { id: 3, name: "Gói Tiết Kiệm", robux_amount: 400, price_vnd: 118000 },
    { id: 4, name: "Gói Cày Cuốc", robux_amount: 800, price_vnd: 230000 }
  ]
};

function formatVnd(amount) {
  const num = Number(amount) || 0;
  return num.toLocaleString("vi-VN") + "đ";
}

function getToken() {
  return localStorage.getItem("rc_token") || "";
}

function setSession(token, user) {
  if (token) localStorage.setItem("rc_token", token);
  if (user) localStorage.setItem("rc_user", JSON.stringify(user));
}

function clearSession() {
  localStorage.removeItem("rc_token");
  localStorage.removeItem("rc_user");
}

async function apiRequest(path, options = {}) {
  const headers = Object.assign(
    { "Content-Type": "application/json" },
    options.headers || {}
  );
  const token = getToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${APP_CONFIG.API_BASE}${path}`, {
    ...options,
    headers
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok || (data && data.ok === false)) {
    const msg = (data && data.error) || `Lỗi kết nối máy chủ (${res.status})`;
    if (res.status === 401) {
      clearSession();
    }
    throw new Error(msg);
  }

  return data;
}
