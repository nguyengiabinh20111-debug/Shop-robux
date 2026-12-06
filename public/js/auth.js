async function syncCurrentUser() {
  if (!getToken()) {
    return null;
  }
  try {
    const data = await apiRequest("/api/auth/me", { method: "GET" });
    if (data && data.user) {
      localStorage.setItem("rc_user", JSON.stringify(data.user));
      return data.user;
    }
  } catch {
    const cached = localStorage.getItem("rc_user");
    return cached ? JSON.parse(cached) : null;
  }
  return null;
}
