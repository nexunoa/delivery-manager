import { adminApiGuard, getCurrentUser } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { compactDate } from "@/lib/csv/download";
import { exportAllData } from "@/lib/data/export-all";
import { todayJst } from "@/lib/date";
import { createZip } from "@/lib/zip";

/**
 * 自社の全データを ZIP（表ごとの CSV）で書き出す。管理者のみ。
 * お試しの期限切れ・停止中でも書き出せる（ご利用をやめるときにデータを持ち帰れるように）。書き出したことは操作履歴に残す。
 */
export async function GET() {
  const denied = await adminApiGuard({ allowSuspended: true });
  if (denied) return denied;
  const user = (await getCurrentUser())!;
  const { entries } = await asUser(user.userId, async (tx) => {
    const result = await exportAllData(tx, user.companyName);
    await tx`insert into audit_logs (company_id, actor_id, actor_name, action, entity, entity_id, detail)
             values (${user.companyId}, ${user.userId}, ${user.displayName}, 'export_all', 'company', ${user.companyId},
                     ${tx.json(result.counts)})`;
    return result;
  });
  const day = compactDate(todayJst());
  const zip = createZip(entries);
  return new Response(zip as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="delivery-manager_${day}.zip"; filename*=UTF-8''${encodeURIComponent(`配送データ_${day}.zip`)}`,
      // 個人情報を含むため、ブラウザや途中の経路に残さない
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
