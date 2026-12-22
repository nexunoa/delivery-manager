import "server-only";
import type { Tx } from "@/lib/db";
import { toCsv, type CsvCell } from "@/lib/csv/csv";
import type { ZipEntry } from "@/lib/zip";

/**
 * 会社の全データの書き出し（保管用・ご利用をやめるときにお返しする用）。
 * 表ごとに1つの CSV（UTF-8 BOM 付き・Excel で開ける）にし、ID で表どうしをつなげられるようにすべての列を出す。
 * 利用者の権限（RLS）で読むので、自社のデータだけになる。
 */
export const EXPORT_TABLES = [
  { table: "offices", file: "01_営業所", order: "created_at" },
  { table: "drivers", file: "02_ドライバー", order: "code" },
  { table: "vehicles", file: "03_車両", order: "code" },
  { table: "vehicle_assignments", file: "04_担当車両の履歴", order: "start_on" },
  { table: "clients", file: "05_荷主", order: "code" },
  { table: "delivery_orders", file: "06_配送案件", order: "delivery_at" },
  { table: "delivery_status_logs", file: "07_ステータス履歴", order: "created_at" },
  { table: "delivery_notes", file: "08_配送メモ", order: "created_at" },
  { table: "expenses", file: "09_経費", order: "spent_on" },
  { table: "client_invoices", file: "10_請求", order: "issued_on" },
  { table: "audit_logs", file: "11_操作履歴", order: "created_at" },
] as const;

/** 列名の日本語（同じ名前の列は表をまたいで同じ意味） */
const COLUMN_LABEL: Record<string, string> = {
  id: "ID", code: "管理コード", name: "名前", name_kana: "フリガナ", phone: "電話番号", email: "メールアドレス",
  address: "住所", lat: "緯度", lng: "経度", office_id: "営業所ID", employment_type: "雇用形態", status: "状態",
  hired_on: "入社日", notes: "備考", plate_number: "ナンバー", vehicle_type: "車種", maker: "メーカー", model: "型式",
  capacity_kg: "積載量(kg)", inspection_expires_on: "車検満了日", insurance_expires_on: "保険満了日",
  vehicle_id: "車両ID", driver_id: "ドライバーID", start_on: "開始日", end_on: "終了日", contact_name: "担当者名",
  started_on: "取引開始日", order_no: "案件番号", client_id: "荷主ID", pickup_address: "集荷先住所",
  pickup_lat: "集荷先緯度", pickup_lng: "集荷先経度", delivery_name: "配送先名", delivery_address: "配送先住所",
  delivery_lat: "配送先緯度", delivery_lng: "配送先経度", pickup_at: "集荷予定", delivery_at: "配送予定",
  cargo_type: "荷物の種類", quantity: "個数", fee: "配送料金(円)", completed_at: "完了日時", invoiced: "請求済み",
  invoice_id: "請求ID", created_by: "登録者ID", order_id: "案件ID", from_status: "変更前", to_status: "変更後",
  changed_by: "変更者ID", changed_by_name: "変更者", note: "メモ", author_id: "記入者ID", author_name: "記入者",
  body: "内容", spent_on: "支出日", category: "区分", amount: "金額(円)", description: "内容",
  invoice_no: "請求番号", period_start: "対象期間(開始)", period_end: "対象期間(終了)", order_count: "件数",
  issued_on: "発行日", cancelled_at: "取消日時", cancelled_by: "取消者ID", actor_id: "操作者ID", actor_name: "操作者",
  action: "操作", entity: "対象", entity_id: "対象ID", detail: "詳細", created_at: "登録日時", updated_at: "更新日時",
};

/** 日時は日本時間の「YYYY-MM-DD HH:mm:ss」 */
function jst(at: Date): string {
  return new Date(at.getTime() + 9 * 3600_000).toISOString().replace("T", " ").slice(0, 19);
}

function cell(value: unknown): CsvCell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return jst(value);
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "はい" : "いいえ";
  if (typeof value === "bigint") return value.toString();
  return JSON.stringify(value);
}

export async function exportAllData(tx: Tx, companyName: string, now = new Date()): Promise<{ entries: ZipEntry[]; counts: Record<string, number> }> {
  const entries: ZipEntry[] = [];
  const counts: Record<string, number> = {};
  for (const t of EXPORT_TABLES) {
    // 表名・並び順は上の固定の一覧からだけ渡す（利用者の入力は使わない）
    const rows = await tx.unsafe<Record<string, unknown>[]>(`select * from public.${t.table} order by ${t.order}, id`);
    const columns = rows.length > 0
      ? Object.keys(rows[0])
      : (await tx<{ column_name: string }[]>`
          select column_name from information_schema.columns
           where table_schema = 'public' and table_name = ${t.table} order by ordinal_position`).map((c) => c.column_name);
    const visible = columns.filter((c) => c !== "company_id");
    entries.push({
      name: `${t.file}.csv`,
      data: toCsv(visible.map((c) => `${COLUMN_LABEL[c] ?? c}`), rows.map((r) => visible.map((c) => cell(r[c])))),
    });
    counts[t.file] = rows.length;
  }
  const lines = [
    `${companyName} のデータ（Delivery Manager から ${jst(now)} に書き出し）`,
    "",
    "・表ごとに CSV ファイルにしています（UTF-8・Excel で開けます）。",
    "・表どうしは「〜ID」の列でつながっています（例：配送案件の「荷主ID」＝荷主の「ID」）。",
    "・日時は日本時間です。",
    "",
    "件数：",
    ...EXPORT_TABLES.map((t) => `  ${t.file}：${counts[t.file]}件`),
  ];
  entries.unshift({ name: "00_はじめにお読みください.txt", data: "\uFEFF" + lines.join("\r\n") + "\r\n" });
  return { entries, counts };
}
