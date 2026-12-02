const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

export interface ApiEnvelope<T> {
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

export interface SpotDTO {
  id: string;
  guide_id: string;
  day_index: number;
  order_index: number;
  name: string;
  category: "attraction" | "food" | "stay" | "transport" | "other";
  address: string;
  coordinate?: {
    latitude: number;
    longitude: number;
  };
  notes: string;
  created_at: string;
}

export interface GuideDTO {
  id: string;
  title: string;
  destination: string;
  summary: string;
  days_count: number;
  visibility: "private" | "public";
  spots: SpotDTO[];
  created_at: string;
  updated_at: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  const payload = (await res.json()) as ApiEnvelope<T>;
  if (!res.ok || payload.error) {
    throw new Error(payload.error?.message ?? `Request failed (${res.status})`);
  }
  return payload.data as T;
}

export const spotwayApi = {
  health: () =>
    request<{ service: string; status: string; database: string }>(
      "/api/v1/health",
    ),
  listGuides: () => request<GuideDTO[]>("/api/v1/guides"),
  getGuide: (id: string) => request<GuideDTO>(`/api/v1/guides/${id}`),
};
