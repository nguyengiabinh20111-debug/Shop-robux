import { jsonResponse, errorResponse } from "../utils/response.js";
import { randomHex } from "../utils/crypto.js";
import { requireAuth } from "./auth.js";

const ROBLOX_USER_REGEX = /^[a-zA-Z0-9_]{3,20}$/;

export async function handleGetPackages(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, name, robux_amount, price_vnd, delivery_type
     FROM packages
     WHERE is_active = 1
     ORDER BY sort_order ASC, id ASC`
  ).all();

  return jsonResponse({
    ok: true,
    packages: results || []
  });
}

export async function handleCreateOrder(request, env) {
  const user = await requireAuth(request, env);
  if (!user) {
    return errorResponse("Vui lòng đăng nhập trước khi đặt mua Robux.", 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Dữ liệu đặt đơn không hợp lệ.", 400);
  }

  const packageId = Number(body.package_id);
  const robloxUsername = String(body.roblox_username || "").trim();

  if (!Number.isInteger(packageId) || packageId <= 0) {
    return errorResponse("Gói Robux không hợp lệ.", 400);
  }
  if (!ROBLOX_USER_REGEX.test(robloxUsername)) {
    return errorResponse("Tên tài khoản Roblox không hợp lệ (3–20 ký tự chữ, số hoặc gạch dưới).", 400);
  }

  const pkg = await env.DB.prepare(
    "SELECT id, name, robux_amount, price_vnd, is_active FROM packages WHERE id = ?"
  ).bind(packageId).first();

  if (!pkg || Number(pkg.is_active) !== 1) {
    return errorResponse("Gói Robux hiện không khả dụng hoặc đã hết hàng.", 400);
  }

  const priceVnd = Number(pkg.price_vnd);
  const robuxAmount = Number(pkg.robux_amount);

  const wallet = await env.DB.prepare(
    "SELECT balance FROM wallets WHERE user_id = ?"
  ).bind(user.id).first();

  const currentBalance = wallet ? Number(wallet.balance) : 0;
  if (currentBalance < priceVnd) {
    return errorResponse("Số dư ví không đủ để thanh toán gói này.", 400);
  }

  const recentDup = await env.DB.prepare(
    `SELECT id FROM orders
     WHERE user_id = ? AND package_id = ? AND roblox_username = ?
       AND created_at >= datetime('now', '-5 seconds')`
  ).bind(user.id, pkg.id, robloxUsername).first();

  if (recentDup) {
    return errorResponse("Bạn vừa gửi yêu cầu tương tự, vui lòng đợi vài giây.", 429);
  }

  const deductResult = await env.DB.prepare(
    `UPDATE wallets
     SET balance = balance - ?, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ? AND balance >= ?`
  ).bind(priceVnd, user.id, priceVnd).run();

  if (!deductResult.meta || deductResult.meta.changes === 0) {
    return errorResponse("Không thể trừ số dư, vui lòng thử lại.", 409);
  }

  const newBalance = currentBalance - priceVnd;
  const orderCode = "RC" + Date.now().toString().slice(-6) + randomHex(2).toUpperCase();

  await env.DB.prepare(
    `INSERT INTO orders (order_code, user_id, package_id, roblox_username, robux_amount, price_vnd, status, note)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', 'Chờ tích hợp API nhà cung cấp')`
  ).bind(orderCode, user.id, pkg.id, robloxUsername, robuxAmount, priceVnd).run();

  await env.DB.prepare(
    `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, reference_id, note)
     VALUES (?, 'order', ?, ?, ?, ?, ?)`
  ).bind(
    user.id,
    -priceVnd,
    currentBalance,
    newBalance,
    orderCode,
    `Đặt mua ${robuxAmount} Robux cho ${robloxUsername}`
  ).run();

  return jsonResponse({
    ok: true,
    message: "Tạo đơn hàng thành công (đang ở trạng thái chờ xử lý).",
    order: {
      order_code: orderCode,
      roblox_username: robloxUsername,
      robux_amount: robuxAmount,
      price_vnd: priceVnd,
      status: "pending"
    },
    balance: newBalance
  }, 201);
}

export async function handleOrderHistory(request, env) {
  const user = await requireAuth(request, env);
  if (!user) {
    return errorResponse("Vui lòng đăng nhập để xem lịch sử đơn hàng.", 401);
  }

  const { results } = await env.DB.prepare(
    `SELECT order_code, roblox_username, robux_amount, price_vnd, status, note, created_at
     FROM orders
     WHERE user_id = ?
     ORDER BY id DESC
     LIMIT 50`
  ).bind(user.id).all();

  return jsonResponse({
    ok: true,
    orders: results || []
  });
    }
