// V2 can use a separate local API without changing the legacy portal configuration.
export const V2_API_BASE = (
  process.env.NEXT_PUBLIC_IREP_V2_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8001/api/v1" : "/api/v1")
).replace(/\/+$/, "");
