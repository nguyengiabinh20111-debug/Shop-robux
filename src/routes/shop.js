import { jsonResponse, errorResponse } from "../utils/response.js";
import { randomHex } from "../utils/crypto.js";
import {
  callShouldcareCreateOrder,
  getShouldcareRates,
  getShouldcareStock,
  getShouldcareStockDetailed,
  getShouldcareRobloxUser,
  getShouldcareRobloxGamepasses,
  checkShouldcareRobloxPlus,
  getShouldcareOrderStatus
} from "../utils/shouldcare.js";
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
  const robloxUsername = String(body.roblox_username || body.username || "").trim();

  if (!Number.isInteger(packageId) || packageId <= 0) {
    return errorResponse("Gói Robux không hợp lệ.", 400);
  }
  if (!ROBLOX_USER_REGEX.test(robloxUsername)) {
    return errorResponse("Tên tài khoản Roblox không hợp lệ (3–20 ký tự chữ, số hoặc gạch dưới).", 400);
  }

  const pkg = await env.DB.prepare(
    "SELECT id, name, robux_amount, price_vnd, delivery_type, is_active FROM packages WHERE id = ?"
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
     VALUES (?, ?, ?, ?, ?, ?, 'pending', 'Đang gửi đơn sang nhà cung cấp')`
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

  try {
    const providerResult = await callShouldcareCreateOrder(env, {
      package_type: pkg.delivery_type || body.package_type,
      gamepass_id: body.gamepass_id,
      place_id: body.place_id,
      supplier: body.supplier,
      rate_id: body.rate_id,
      mode: body.mode,
      username: robloxUsername,
      robux_amount: robuxAmount,
      idempotency_key: orderCode,
      note: body.note || `Miyano Shop - ${orderCode}`
    });

    const finalStatus = providerResult.providerStatus || "processing";
    const providerNote = providerResult.providerOrderCode
      ? `NCC: ${providerResult.providerOrderCode}`
      : "Đã gửi sang nhà cung cấp";

    await env.DB.prepare(
      `UPDATE orders
       SET status = ?, note = ?
       WHERE order_code = ?`
    ).bind(finalStatus, providerNote, orderCode).run();

    return jsonResponse({
      ok: true,
      message: "Tạo và gửi đơn hàng tới nhà cung cấp thành công.",
      order: {
        order_code: orderCode,
        provider_order_code: providerResult.providerOrderCode,
        roblox_username: robloxUsername,
        robux_amount: robuxAmount,
        price_vnd: priceVnd,
        delivered_robux: providerResult.deliveredRobux,
        status: finalStatus
      },
      balance: newBalance
    }, 201);
  } catch (apiErr) {
    const reason = (apiErr?.message || "Lỗi gọi API nhà cung cấp").slice(0, 180);

    await env.DB.prepare(
      `UPDATE wallets
       SET balance = balance + ?, updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?`
    ).bind(priceVnd, user.id).run();

    await env.DB.prepare(
      `UPDATE orders
       SET status = 'failed', note = ?
       WHERE order_code = ?`
    ).bind(`Lỗi NCC: ${reason}`, orderCode).run();

    await env.DB.prepare(
      `INSERT INTO transactions (user_id, type, amount, balance_before, balance_after, reference_id, note)
       VALUES (?, 'refund', ?, ?, ?, ?, ?)`
    ).bind(
      user.id,
      priceVnd,
      newBalance,
      currentBalance,
      orderCode,
      `Hoàn tiền đơn lỗi ${orderCode}: ${reason}`
    ).run();

    return errorResponse(`Không thể xử lý đơn với nhà cung cấp: ${reason}`, 502);
  }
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

export async function handleCheckOrderStatus(request, env) {
  const user = await requireAuth(request, env);
  if (!user) {
    return errorResponse("Vui lòng đăng nhập để kiểm tra trạng thái đơn.", 401);
  }

  const url = new URL(request.url);
  const orderCode = (url.searchParams.get("order_code") || "").trim();
  if (!orderCode) {
    return errorResponse("Thiếu tham số order_code.", 400);
  }

  try {
    const data = await getShouldcareOrderStatus(env, orderCode);
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không kiểm tra được trạng thái đơn.", 502);
  }
}

export async function handleRobloxUser(request, env) {
  const url = new URL(request.url);
  const username = (url.searchParams.get("username") || "").trim();
  if (!ROBLOX_USER_REGEX.test(username)) {
    return errorResponse("Tên tài khoản Roblox không hợp lệ.", 400);
  }

  try {
    const data = await getShouldcareRobloxUser(env, username);
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không tra cứu được tài khoản Roblox.", 502);
  }
}

export async function handleRobloxGamepasses(request, env) {
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams.entries());
  if (!query.username && !query.user_id) {
    return errorResponse("Cần truyền username hoặc user_id để lấy Gamepass.", 400);
  }

  try {
    const data = await getShouldcareRobloxGamepasses(env, query);
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không lấy được danh sách Gamepass.", 502);
  }
}

export async function handleRobloxCheckPlus(request, env) {
  const url = new URL(request.url);
  let body = {};

  if (request.method === "POST") {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }

  const username = String(body.username || url.searchParams.get("username") || "").trim();
  if (!ROBLOX_USER_REGEX.test(username)) {
    return errorResponse("Tên tài khoản Roblox không hợp lệ.", 400);
  }

  try {
    const data = await checkShouldcareRobloxPlus(env, { ...body, username });
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không kiểm tra được điều kiện Plus.", 502);
  }
}

export async function handleRates(request, env) {
  const url = new URL(request.url);
  try {
    const data = await getShouldcareRates(env, Object.fromEntries(url.searchParams.entries()));
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không lấy được bảng giá.", 502);
  }
}

export async function handleStock(request, env) {
  const url = new URL(request.url);
  try {
    const data = await getShouldcareStock(env, Object.fromEntries(url.searchParams.entries()));
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không lấy được tồn kho.", 502);
  }
}

export async function handleStockDetailed(request, env) {
  const url = new URL(request.url);
  try {
    const data = await getShouldcareStockDetailed(env, Object.fromEntries(url.searchParams.entries()));
    return jsonResponse({ ok: true, data });
  } catch (err) {
    return errorResponse(err?.message || "Không lấy được tồn kho chi tiết.", 502);
  }
    }
    
