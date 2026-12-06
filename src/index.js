function sanitizeUser(row) {
  if (!row) return null;
  return {
    username: row.username,
    email: row.email || "",
    role: row.role || "user",
    status: row.status || "active",
    deposit_code: row.deposit_code,
    balance: Number(row.balance || 0)
  };
}

async function findUserByUsername(env, username) {
  const key = username.toLowerCase();
  if (env?.DB) {
    const row = await env.DB
      .prepare("SELECT username, email, password_hash, salt, role, status, deposit_code, balance FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1")
      .bind(username)
      .first();
    if (row) return row;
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
    memoryStore.usersByUsername[username.toLowerCase()] = userRecord;

    const token = await signToken({ username }, env);
    return new Response(
      JSON.stringify({ ok: true, token, user: sanitizeUser(userRecord) }),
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
      JSON.stringify({ ok: true, token, user: sanitizeUser(userRecord) }),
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
