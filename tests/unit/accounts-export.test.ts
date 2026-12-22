import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateTempPassword } from "@/lib/accounts/core";
import { appMode, demoEnabled } from "@/lib/app-mode";
import { clearGeocodeCache, locateAddresses, parseGsiResponse } from "@/lib/geocode";
import { createZip } from "@/lib/zip";

describe("ZIP の作成", () => {
  it("日本語のファイル名の CSV をまとめ、標準のツールで壊れずに展開できる", () => {
    const zip = createZip([
      { name: "00_はじめにお読みください.txt", data: "テスト\r\n" },
      { name: "06_配送案件.csv", data: "\uFEFF案件番号,配送先名\r\nD-0001,山田商店\r\n" },
    ]);
    const dir = mkdtempSync(path.join(tmpdir(), "zip-"));
    const file = path.join(dir, "test.zip");
    writeFileSync(file, zip);
    const script = [
      "import sys, zipfile",
      "z = zipfile.ZipFile(sys.argv[1])",
      "assert z.testzip() is None",
      "print('|'.join(z.namelist()))",
      "print(z.read('06_配送案件.csv').decode('utf-8-sig').splitlines()[1])",
    ].join("\n");
    const out = execFileSync("python3", ["-I", "-c", script, file], { encoding: "utf8" }).trim().split("\n");
    expect(out[0]).toBe("00_はじめにお読みください.txt|06_配送案件.csv");
    expect(out[1]).toBe("D-0001,山田商店");
  });
});

describe("仮のパスワード", () => {
  it("紛らわしい文字（0 O 1 l I）を使わない12文字で、毎回違う", () => {
    const set = new Set(Array.from({ length: 50 }, generateTempPassword));
    expect(set.size).toBe(50);
    for (const p of set) expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{12}$/);
  });
});

describe("アプリの動かし方（APP_MODE）", () => {
  it("production のときだけ本番。未設定や他の値はデモ", () => {
    expect(appMode({ APP_MODE: "production" })).toBe("production");
    expect(demoEnabled({ APP_MODE: "production" })).toBe(false);
    expect(appMode({})).toBe("demo");
    expect(demoEnabled({ APP_MODE: "prod" })).toBe(true);
  });
});

describe("住所から地図の位置を求める", () => {
  afterEach(() => clearGeocodeCache());
  const PROD = { APP_MODE: "production" };
  const gsi = (lng: number, lat: number) => [{ geometry: { coordinates: [lng, lat], type: "Point" }, properties: { title: "x" } }];

  it("国土地理院の応答から最初の候補を取り出す。日本の外・形の違う応答は位置なし", () => {
    expect(parseGsiResponse(gsi(135.170808, 34.230511))).toEqual({ lat: 34.230511, lng: 135.170808 });
    expect(parseGsiResponse([])).toBeNull();
    expect(parseGsiResponse({ error: "x" })).toBeNull();
    expect(parseGsiResponse(gsi(0, 0))).toBeNull();
  });

  it("お客さまの会社は国土地理院に問い合わせる。同じ住所は1回だけで、送るのは住所だけ", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toMatch(/^https:\/\/msearch\.gsi\.go\.jp\/address-search\/AddressSearch\?q=/);
      return new Response(JSON.stringify(gsi(135.17, 34.23)), { status: 200 });
    });
    const result = await locateAddresses(["和歌山県和歌山市一番丁1", "和歌山県和歌山市一番丁1 "], { demo: false, env: PROD, fetcher: fetcher as unknown as typeof fetch });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result.get("和歌山県和歌山市一番丁1")).toEqual({ lat: 34.23, lng: 135.17 });
    // 2回目は覚えている結果を使う
    await locateAddresses(["和歌山県和歌山市一番丁1"], { demo: false, env: PROD, fetcher: fetcher as unknown as typeof fetch });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("通信できない・エラーの応答なら位置なし（登録は止めない）", async () => {
    const fail = vi.fn(async () => {
      throw new TypeError("network");
    });
    const result = await locateAddresses(["どこか"], { demo: false, env: PROD, fetcher: fail as unknown as typeof fetch });
    expect(result.get("どこか")).toBeNull();
    const notFound = vi.fn(async () => new Response("x", { status: 500 }));
    expect((await locateAddresses(["別の住所"], { demo: false, env: PROD, fetcher: notFound as unknown as typeof fetch })).get("別の住所")).toBeNull();
  });

  it("デモの会社・公開デモの環境・GEOCODER=off では外部に問い合わせない", async () => {
    const fetcher = vi.fn();
    await locateAddresses(["東京都品川区東品川2-3-14"], { demo: true, env: PROD, fetcher: fetcher as unknown as typeof fetch });
    await locateAddresses(["東京都品川区東品川2-3-14"], { demo: false, env: {}, fetcher: fetcher as unknown as typeof fetch });
    const off = await locateAddresses(["東京都品川区東品川2-3-14"], { demo: false, env: { ...PROD, GEOCODER: "off" }, fetcher: fetcher as unknown as typeof fetch });
    expect(fetcher).not.toHaveBeenCalled();
    expect(off.get("東京都品川区東品川2-3-14")).toBeNull();
  });
});
