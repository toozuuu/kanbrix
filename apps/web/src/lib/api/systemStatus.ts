import { request } from "./client";

export interface SystemStatusResponse {
  status: "operational" | "degraded";
  checked_at: string;
  uptime_seconds: number;
  api_version: string;
  environment: string;
  storage_backend: string;
  realtime_subscribers: number;
  database: {
    status: "connected" | "unavailable";
    latency_ms: number;
    pool_size: number;
    idle_connections: number;
  };
  cache: {
    status: "connected" | "degraded" | "disabled";
  };
}

export const systemStatusApi = {
  get: () => request<SystemStatusResponse>("/system/status"),
};
