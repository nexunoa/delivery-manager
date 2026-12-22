/**
 * 住所から地図の位置（緯度・経度）を求める。
 *   デモの会社・公開デモの環境（APP_MODE=demo。見本の会社も架空） … approximateLocation()（デモ用の地域だけ・架空の位置。外部へは問い合わせない）
 *   お客さまの会社 … 国土地理院の住所検索（無料・API キー不要）。見つからない・応答がないときは位置なし（地図に出さない）
 * 環境変数 GEOCODER=off で外部への問い合わせを止められる（位置なしになる）。
 * 住所以外の情報（配送先名・荷主など）は送らない。
 */
import { demoEnabled } from "@/lib/app-mode";
import { approximateLocation } from "@/lib/domain/location";

export type LatLng = { lat: number; lng: number };

export const GSI_ADDRESS_SEARCH = "https://msearch.gsi.go.jp/address-search/AddressSearch";
const TIMEOUT_MS = 4000;
const CONCURRENCY = 4;
const CACHE_MAX = 2000;

const cache = new Map<string, LatLng | null>();

function remember(address: string, value: LatLng | null) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(address, value);
}

/** 国土地理院の住所検索の応答から、最初の候補の位置を取り出す（形が違えば null） */
export function parseGsiResponse(body: unknown): LatLng | null {
  if (!Array.isArray(body) || body.length === 0) return null;
  const coords = (body[0] as { geometry?: { coordinates?: unknown } })?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const [lng, lat] = coords.map(Number);
  // 日本の範囲だけを受け付ける
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 20 || lat > 46 || lng < 122 || lng > 154) return null;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

async function lookupGsi(address: string, fetcher: typeof fetch): Promise<LatLng | null> {
  try {
    const res = await fetcher(`${GSI_ADDRESS_SEARCH}?q=${encodeURIComponent(address)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    return parseGsiResponse(await res.json());
  } catch {
    return null;
  }
}

export type LocateOptions = { demo: boolean; env?: Record<string, string | undefined>; fetcher?: typeof fetch };

/** 複数の住所をまとめて調べる（同じ住所は1回だけ。同時に問い合わせるのは4件まで） */
export async function locateAddresses(addresses: readonly string[], options: LocateOptions): Promise<Map<string, LatLng | null>> {
  const unique = [...new Set(addresses.map((a) => a.trim()).filter(Boolean))];
  const result = new Map<string, LatLng | null>();
  const env = options.env ?? process.env;
  if (options.demo || demoEnabled(env)) {
    for (const a of unique) result.set(a, approximateLocation(a));
    return result;
  }
  if (env.GEOCODER === "off") {
    for (const a of unique) result.set(a, null);
    return result;
  }
  const fetcher = options.fetcher ?? fetch;
  const todo = unique.filter((a) => {
    if (!cache.has(a)) return true;
    result.set(a, cache.get(a) ?? null);
    return false;
  });
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const address = todo[next++];
      const value = await lookupGsi(address, fetcher);
      // 通信の失敗も含めて覚えておく（同じ住所で何度も待たせない）。プロセスが入れ替われば調べ直す
      remember(address, value);
      result.set(address, value);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
  return result;
}

export async function locateAddress(address: string, options: LocateOptions): Promise<LatLng | null> {
  return (await locateAddresses([address], options)).get(address.trim()) ?? null;
}

/** テスト用：覚えている結果を消す */
export function clearGeocodeCache() {
  cache.clear();
}
