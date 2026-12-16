const BASE = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "/api/v1"
).replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(path, options = {}) {
  const { body, headers = {}, raw = false, ...rest } = options;
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;

  const finalHeaders = {
    "X-Requested-With": "XMLHttpRequest",
    ...(!isFormData && body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...headers,
  };

  const res = await fetch(`${BASE}${path}`, {
    credentials: "include",
    headers: finalHeaders,
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
    ...rest,
  });

  if (raw) {
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try {
        const err = await res.json();
        msg = Array.isArray(err.message) ? err.message.join(", ") : err.message || msg;
      } catch {
        // ignore non-json
      }
      throw new ApiError(msg, res.status);
    }
    return res;
  }

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    if (import.meta.env.DEV && res.status >= 500 && !text && !path.startsWith("/auth/login")) {
      const { handleDevSandbox } = await import("./devSandbox");
      return handleDevSandbox(options.method || "GET", path, body);
    }
    const fallback =
      res.status >= 500 && !text
        ? "Cannot reach the portal backend API (port 4000). Start the NestJS backend and MySQL database."
        : `Request failed (${res.status})`;
    const msg =
      data && typeof data === "object" && "message" in data
        ? Array.isArray(data.message)
          ? data.message.join(", ")
          : data.message
        : fallback;
    throw new ApiError(msg, res.status, data);
  }

  return data;
}

export const api = {
  baseUrl: BASE,
  get: (path) => request(path, { method: "GET" }),
  post: (path, body, opts = {}) => request(path, { method: "POST", body, ...opts }),
  patch: (path, body, opts = {}) => request(path, { method: "PATCH", body, ...opts }),
  put: (path, body, opts = {}) => request(path, { method: "PUT", body, ...opts }),
  delete: (path, opts = {}) => request(path, { method: "DELETE", ...opts }),
  download: async (path, fallbackFilename) => {
    const res = await request(path, { method: "GET", raw: true });
    const blob = await res.blob();
    const disp = res.headers.get("Content-Disposition") || "";
    const match = disp.match(/filename="?([^"]+)"?/i);
    const filename = match ? decodeURIComponent(match[1]) : fallbackFilename;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
