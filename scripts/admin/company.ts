/**
 * お客さまの会社の管理（運営者用）。本番の DB に向けて、自分の PC から実行する。
 *   DATABASE_URL=<本番の接続文字列> npm run company -- <コマンド>
 *
 *   list                                                     会社の一覧（デモを除く）
 *   create --name 会社名 --email メール --admin-name 名前 [--trial-days 14]
 *                                                            会社と最初の管理者を作り、仮のパスワードを表示する
 *   plan <会社ID> trial --days 14 | active | suspended       契約の状態を変える（お試しの延長・本契約・停止）
 *   reset-password <メールアドレス>                          仮のパスワードを発行し直す（管理者が忘れたとき）
 *   delete <会社ID> --confirm <会社名>                       会社と全データ・アカウントを削除する（先に全データを書き出して渡す）
 *
 * 仮のパスワードは画面に一度だけ表示する。本人に直接伝え、最初のログインで変えてもらう。
 */
import postgres from "postgres";
import { toPostgresJsUrl } from "../../src/lib/db/url";
import {
  AccountError, createCompany, deleteCompany, normalizeEmail, resetPassword, setPlan, type PlanStatus,
} from "../../src/lib/accounts/core";

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function need(value: string | undefined, label: string): string {
  if (!value) throw new AccountError(`${label} を指定してください`);
  return value;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) throw new AccountError("DATABASE_URL を設定してください");
  const sql = postgres(toPostgresJsUrl(url), { max: 1, prepare: false, onnotice: () => {} });
  try {
    switch (command) {
      case "list": {
        const rows = await sql<{ id: string; name: string; plan_status: string; trial_ends_at: Date | null; users: number; orders: number; created_at: Date }[]>`
          select c.id, c.name, c.plan_status, c.trial_ends_at, c.created_at,
                 (select count(*)::int from public.profiles p where p.company_id = c.id) users,
                 (select count(*)::int from public.delivery_orders o where o.company_id = c.id) orders
            from public.companies c where not c.is_demo order by c.created_at`;
        console.table(rows.map((r) => ({
          会社ID: r.id, 会社名: r.name, 状態: r.plan_status,
          お試し期限: r.trial_ends_at?.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) ?? "",
          アカウント: r.users, 案件: r.orders,
        })));
        break;
      }
      case "create": {
        const days = option(args, "trial-days");
        const result = await createCompany(sql, {
          companyName: need(option(args, "name"), "--name（会社名）"),
          adminEmail: need(option(args, "email"), "--email（管理者のメールアドレス）"),
          adminName: need(option(args, "admin-name"), "--admin-name（管理者の名前）"),
          trialDays: days === undefined ? 14 : Number(days) || null,
        });
        console.log(`会社を作りました：${result.companyId}`);
        console.log(`ログイン：${normalizeEmail(option(args, "email")!)}`);
        console.log(`仮のパスワード：${result.tempPassword}（本人に直接伝えてください。最初のログインで変更します）`);
        break;
      }
      case "plan": {
        const [companyId, status] = args;
        if (!["trial", "active", "suspended"].includes(status)) throw new AccountError("状態は trial / active / suspended のどれかです");
        const days = Number(option(args, "days") ?? 14);
        const until = status === "trial" ? new Date(Date.now() + days * 86_400_000) : null;
        await setPlan(sql, need(companyId, "会社ID"), status as PlanStatus, until);
        console.log(`状態を ${status} にしました${until ? `（お試しは ${until.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} まで）` : ""}`);
        break;
      }
      case "reset-password": {
        const email = normalizeEmail(need(args[0], "メールアドレス"));
        const [row] = await sql<{ id: string; company_id: string }[]>`
          select u.id, p.company_id from auth.users u join public.profiles p on p.id = u.id where lower(u.email) = ${email}`;
        if (!row) throw new AccountError(`${email} のアカウントが見つかりません`);
        const password = await sql.begin((tx) => resetPassword(tx, row.company_id, row.id));
        console.log(`仮のパスワード：${password}（本人に直接伝えてください。最初のログインで変更します）`);
        break;
      }
      case "delete": {
        const companyId = need(args[0], "会社ID");
        const [company] = await sql<{ name: string; is_demo: boolean }[]>`select name, is_demo from public.companies where id = ${companyId}`;
        if (!company) throw new AccountError("会社が見つかりません");
        if (option(args, "confirm") !== company.name) {
          throw new AccountError(`確認のため --confirm "${company.name}" を付けて実行してください（元に戻せません）`);
        }
        const { users } = await deleteCompany(sql, companyId);
        console.log(`「${company.name}」とそのデータ・アカウント ${users} 件を削除しました`);
        break;
      }
      default:
        console.log("使い方は scripts/admin/company.ts の先頭を見てください（list / create / plan / reset-password / delete）");
        process.exitCode = 1;
    }
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error instanceof AccountError ? `エラー：${error.message}` : error);
  process.exit(1);
});
