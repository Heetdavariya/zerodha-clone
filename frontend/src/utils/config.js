const rawBackendUrl = (import.meta.env.VITE_BACKEND_URL || "").trim().replace(/\/+$/, "");

export const BACKEND_ORIGIN = rawBackendUrl;

export const API_BASE_URL = rawBackendUrl ? `${rawBackendUrl}/api` : "/api";

export function getSocketUrl() {
  if (rawBackendUrl) return rawBackendUrl;
  if (import.meta.env.DEV) return "http://localhost:3002";
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}
