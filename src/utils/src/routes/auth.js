import { jsonResponse, errorResponse } from "../utils/response.js";
import { randomHex, hashPassword, verifyPassword, signJwt, verifyJwt } from "../utils/crypto.js";

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,20}$/;

export async function requireAuth(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token || !env.JWT_SECRET) return null;
  const payload = await verifyJwt(token, env.JWT_SECRET);
  if (!payload || !payload.userId) return null;

  const user = await env.DB.prepare(
    "SELECT id, username, email, role, status, deposit_code FROM users WHERE id = ?"
  ).bind(payload.userId).first();

  if (!user || user.status !== "active") return null;
  return user;
}

export async function handleRegister(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Dữ liệu gửi lên không phải JSON hợp lệ.", 400);
  }

  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  const email = body.email ? String(body.email).trim().toLowerCase() : null;

  if (!USERNAME_REGEX.test(username)) {
    return errorResponse("Tên đăng nhập chỉ gồm chữ, số hoặc dấu gạch dưới (3–20 ký tự).", 400);
  }
  if (password.length < 6 || password.length > 100) {
    return errorResponse("Mật khẩu phải từ 6 đến 100 ký tự.", 400);
  }

  const existingUser = await env.DB.prepare(
    "SELECT id FROM users WHERE LOWER(username) = LOWER(?)"
  ).bind(username).first();

  if (existingUser) {
    return errorResponse("Tên đăng nhập đã tồn tại.", 409);
  }

  if (email) {
    const existingEmail = await env.DB.prepare(
      "SELECT id FROM users WHERE email = ?"
    ).bind(email).first();
    if (existingEmail) {
      return errorResponse("Email này đã được sử dụng.", 409);
    }
  }

  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const depositCode = "RC" + randomHex(4).toUpperCase();

  const insertUser = await env.DB.prepare(
    `INSERT INTO users (username, email, password_hash, salt, role, status, deposit_code)
     VALUES (?, ?, ?, ?, 'user', 'active', ?)`
  ).bind(username, email, passwordHash, salt, depositCode).run();

  const userId = insertUser.meta.last_row_id;

  await env.DB.prepare(
    "INSERT INTO wallets (user_id, balance) VALUES (?, 0)"
  ).bind(userId).run();

  const token = await signJwt({ userId, username, role: "user" }, env.JWT_SECRET);

  return jsonResponse({
    ok: true,
    message: "Đăng ký tài khoản thành công.",
    token,
    user: {
      id: userId,
      username,
      role: "user",
      deposit_code: depositCode,
      balance: 0
    }
  }, 201);
}

export async function handleLogin(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse("Dữ liệu gửi lên không phải JSON hợp lệ.", 400);
  }

  const username = String(body.username || "").trim();
  const password = String(body.password || "");

  if (!username || !password) {
    return errorResponse("Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.", 400);
  }

  const user = await env.DB.prepare(
    "SELECT id, username, password_hash, salt, role, status, deposit_code FROM users WHERE LOWER(username) = LOWER(?)"
  ).bind(username).first();

  if (!user) {
    return errorResponse("Sai tên đăng nhập hoặc mật khẩu.", 401);
  }
  if (user.status !== "active") {
    return errorResponse("Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.", 403);
  }

  const valid = await verifyPassword(password, user.salt, user.password_hash);
  if (!valid) {
    return errorResponse("Sai tên đăng nhập hoặc mật khẩu.", 401);
  }

  const wallet = await env.DB.prepare(
    "SELECT balance FROM wallets WHERE user_id = ?"
  ).bind(user.id).first();

  const token = await signJwt({ userId: user.id, username: user.username, role: user.role }, env.JWT_SECRET);

  return jsonResponse({
    ok: true,
    message: "Đăng nhập thành công.",
    token,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      deposit_code: user.deposit_code,
      balance: wallet ? Number(wallet.balance) : 0
    }
  });
}

export async function handleMe(request, env) {
  const user = await requireAuth(request, env);
  if (!user) {
    return errorResponse("Chưa đăng nhập hoặc phiên đăng nhập đã hết hạn.", 401);
  }

  const wallet = await env.DB.prepare(
    "SELECT balance FROM wallets WHERE user_id = ?"
  ).bind(user.id).first();

  return jsonResponse({
    ok: true,
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      deposit_code: user.deposit_code,
      balance: wallet ? Number(wallet.balance) : 0
    }
  });
           }
    
