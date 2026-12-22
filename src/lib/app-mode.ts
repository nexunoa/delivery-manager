/**
 * アプリの動かし方（環境変数 APP_MODE）。
 *   demo（既定）    … 公開デモ。訪問者ごとにデモ会社を作り、見本の会社を公開のたびに作り直す
 *   production      … お客さまが使う本番。デモの作成・見本の会社は使わない
 * デモと本番は、別の Vercel プロジェクト・別の DB で動かす（お客さまのデータとデモを同じ DB に置かない）。
 */
export type AppMode = "demo" | "production";

export function appMode(env: Record<string, string | undefined> = process.env): AppMode {
  return env.APP_MODE === "production" ? "production" : "demo";
}

export function demoEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return appMode(env) === "demo";
}
