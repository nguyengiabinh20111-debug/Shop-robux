import { CORS_HEADERS, jsonResponse, errorResponse } from "./utils/response.js";
import { handleRegister, handleLogin, handleMe } from "./routes/auth.js";
import {
  handleGetPackages,
  handleCreateOrder,
  handleOrderHistory,
  handleCheckOrderStatus,
  handleRobloxUser,
  handleRobloxGamepasses,
  handleRobloxCheckPlus,
  handleRates,
  handleStock,
  handleStockDetailed
} from "./routes/shop.js";

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (!env.DB) {
      return errorResponse("Chưa cấu hình binding D1 (DB) trên Cloudflare Worker.", 500);
    }

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      if (method === "GET" && path === "/api/health") {
        return jsonResponse({ ok: true, service: "robux-community-api" });
      }
      if (method === "POST" && path === "/api/auth/register") {
        return await handleRegister(request, env);
      }
      if (method === "POST" && path === "/api/auth/login") {
        return await handleLogin(request, env);
      }
      if (method === "GET" && path === "/api/auth/me") {
        return await handleMe(request, env);
      }
      if (method === "GET" && path === "/api/packages") {
        return await handleGetPackages(env);
      }
      if (method === "POST" && path === "/api/orders/create") {
        return await handleCreateOrder(request, env);
      }
      if (method === "GET" && path === "/api/orders/history") {
        return await handleOrderHistory(request, env);
      }
      if (method === "GET" && path === "/api/orders/status") {
        return await handleCheckOrderStatus(request, env);
      }
      if (method === "GET" && path === "/api/roblox/user") {
        return await handleRobloxUser(request, env);
      }
      if (method === "GET" && path === "/api/roblox/gamepasses") {
        return await handleRobloxGamepasses(request, env);
      }
      if ((method === "POST" || method === "GET") && path === "/api/roblox/check-plus") {
        return await handleRobloxCheckPlus(request, env);
      }
      if (method === "GET" && path === "/api/rates") {
        return await handleRates(request, env);
      }
      if (method === "GET" && path === "/api/stock") {
        return await handleStock(request, env);
      }
      if (method === "GET" && path === "/api/stock/detailed") {
        return await handleStockDetailed(request, env);
      }

      return errorResponse("Endpoint không tồn tại.", 404);
    } catch (err) {
      return errorResponse("Lỗi hệ thống máy chủ: " + (err?.message || "Unknown error"), 500);
    }
  }
};
