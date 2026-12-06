import axios from "axios";
import { API_BASE_URL } from "./config";

const PUBLIC_AUTH_PATHS = ["/auth/login", "/auth/signup", "/admin/bootstrap"];

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === "function" ? fn : null;
}

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { "Content-Type": "application/json" },
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err.response?.status;
    const reqUrl = err.config?.url || "";
    const isPublicAuthRequest = PUBLIC_AUTH_PATHS.some((path) => reqUrl.includes(path));
    const hadAuthHeader = Boolean(err.config?.headers?.Authorization);

    if (status === 401 && !isPublicAuthRequest && hadAuthHeader) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      if (unauthorizedHandler) {
        unauthorizedHandler();
      } else if (typeof window !== "undefined" && window.location.pathname !== "/login") {
        window.location.assign("/login");
      }
    }

    return Promise.reject(err);
  }
);

export default api;
