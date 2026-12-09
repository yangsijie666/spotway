import type { MapProviderId, PickedCoords } from "@/domain/types";
import { haversineMeters } from "@/domain/helpers";
import { spotwayApi } from "./api";

export interface PlaceCandidate extends PickedCoords {
  provider: MapProviderId;
  placeId: string;
  /** Straight-line distance in meters from current trip/map bias center */
  distanceMeters?: number;
}

export interface PlaceSearchResponse {
  status: "ok" | "error";
  results: PlaceCandidate[];
}

/**
 * Production Place Search Adapter backed by Go backend GET /api/v1/places/search.
 * Injects top-level `provider_used` into every candidate and gracefully degrades
 * to `{ status: "error", results: [] }` on 50001 upstream errors so manual map pin
 * selection is never blocked.
 */
export async function searchPlaces(params: {
  query: string;
  provider: MapProviderId | "auto";
  biasLat: number;
  biasLng: number;
}): Promise<PlaceSearchResponse> {
  const { query, provider, biasLat, biasLng } = params;
  const trimmed = query.trim();
  if (!trimmed) return { status: "ok", results: [] };

  try {
    const res = await spotwayApi.searchPlaces({
      q: trimmed,
      lat: biasLat,
      lng: biasLng,
      provider,
    });
    const providerUsed: MapProviderId =
      res.provider_used === "amap" ? "amap" : "google";
    const candidates = Array.isArray(res.candidates) ? res.candidates : [];
    return {
      status: "ok",
      results: candidates.slice(0, 8).map<PlaceCandidate>((c, idx) => ({
        name: c.name,
        address: c.address,
        lat: c.lat,
        lng: c.lng,
        provider: providerUsed,
        placeId:
          c.place_id ||
          `${providerUsed}_${idx}_${c.lat.toFixed(4)}_${c.lng.toFixed(4)}`,
        timezone: c.timezone || undefined,
        distanceMeters: haversineMeters(biasLat, biasLng, c.lat, c.lng),
      })),
    };
  } catch {
    return { status: "error", results: [] };
  }
}

/**
 * Production Reverse Geocoding Adapter backed by Go backend GET /api/v1/places/reverse.
 * Returns null on 50001 / network errors so MapPickerModal falls back to coordinates.
 */
export async function reverseGeocodePlace(params: {
  lat: number;
  lng: number;
  provider: MapProviderId | "auto";
}): Promise<PickedCoords | null> {
  const { lat, lng, provider } = params;
  try {
    const rev = await spotwayApi.reverseGeocode({ lat, lng, provider });
    const coordStr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    return {
      name: rev.name || `地图选点 (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      address: rev.address || coordStr,
      lat: Number.isFinite(rev.lat) ? rev.lat : lat,
      lng: Number.isFinite(rev.lng) ? rev.lng : lng,
      provider: rev.provider === "amap" ? "amap" : "google",
      placeId: rev.place_id || undefined,
      timezone: rev.timezone || undefined,
    };
  } catch {
    return null;
  }
}
