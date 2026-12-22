"use server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  AccountError, addLogin, MIN_PASSWORD_LENGTH, removeLogin, resetPassword, setOwnPassword,
} from "@/lib/accounts/core";
import { getAuthUserId, getCurrentUser, requireAdmin, type CurrentUser } from "@/lib/auth";
import { db, type Tx } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { record, underLimit } from "@/lib/session";

/**
 * ログインアカウントの管理（自社の管理者だけ。デモ環境では使えない）。
 * auth スキーマは利用者の権限では触れないため、管理者であることをサーバーで確かめてから、DB の特権接続で実行する。
 * 他社のアカウントを操作できないよう、会社の一致は src/lib/accounts/core.ts で確かめる。
 */

export type AccountResult = { ok: true; tempPassword?: string } | { ok: false; error: string };

const addSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("admin"), email: z.email("メールアドレスの形式が正しくありません"), displayName: z.string().trim().min(1, "名前を入力してください").max(50) }),
  z.object({ role: z.literal("driver"), email: z.email("メールアドレスの形式が正しくありません"), driverId: z.uuid("ドライバーを選んでください") }),
]);
export type AddAccountInput = z.infer<typeof addSchema>;

async function requireAccountAdmin(): Promise<CurrentUser> {
  const user = await requireAdmin();
  if (user.isDemo) throw new AccountError("デモ環境ではアカウントを管理できません");
  return user;
}

function audit(tx: Tx, user: CurrentUser, action: string, id: string, detail: Record<string, unknown>) {
  return tx`insert into public.audit_logs (company_id, actor_id, actor_name, action, entity, entity_id, detail)
            values (${user.companyId}, ${user.userId}, ${user.displayName}, ${action}, 'account', ${id}, ${tx.json(detail as never)})`;
}

function fail(e: unknown): AccountResult {
  unstable_rethrow(e);
  if (e instanceof AccountError) return { ok: false, error: e.message };
  console.error(e);
  return { ok: false, error: "処理を完了できませんでした。時間をおいて再度お試しください" };
}

/** アカウントを追加し、仮のパスワードを返す（画面に一度だけ表示する） */
export async function addAccount(input: AddAccountInput): Promise<AccountResult> {
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };
  try {
    const user = await requireAccountAdmin();
    const v = parsed.data;
    const result = await db().begin(async (tx) => {
      const added = await addLogin(tx, {
        companyId: user.companyId,
        email: v.email,
        role: v.role,
        displayName: v.role === "admin" ? v.displayName : undefined,
        driverId: v.role === "driver" ? v.driverId : null,
      });
      await audit(tx, user, "create", added.userId, { email: v.email.trim().toLowerCase(), role: v.role });
      return added;
    });
    revalidatePath("/settings");
    return { ok: true, tempPassword: result.tempPassword };
  } catch (e) {
    return fail(e);
  }
}

export async function resetAccountPassword(userId: string): Promise<AccountResult> {
  if (!z.uuid().safeParse(userId).success) return { ok: false, error: "アカウントが見つかりません" };
  try {
    const user = await requireAccountAdmin();
    if (userId === user.userId) return { ok: false, error: "自分のパスワードは「パスワードの変更」から変えてください" };
    const tempPassword = await db().begin(async (tx) => {
      const password = await resetPassword(tx, user.companyId, userId);
      await audit(tx, user, "reset_password", userId, {});
      return password;
    });
    revalidatePath("/settings");
    return { ok: true, tempPassword };
  } catch (e) {
    return fail(e);
  }
}

export async function removeAccount(userId: string): Promise<AccountResult> {
  if (!z.uuid().safeParse(userId).success) return { ok: false, error: "アカウントが見つかりません" };
  try {
    const user = await requireAccountAdmin();
    if (userId === user.userId) return { ok: false, error: "自分のアカウントは削除できません" };
    await db().begin(async (tx) => {
      const [target] = await tx<{ email: string | null }[]>`select email from auth.users where id = ${userId}`;
      await removeLogin(tx, user.companyId, userId);
      await audit(tx, user, "delete", userId, { email: target?.email ?? null });
    });
    revalidatePath("/settings");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

const passwordSchema = z
  .object({
    current: z.string().min(1, "今のパスワードを入力してください"),
    next: z.string().min(MIN_PASSWORD_LENGTH, `新しいパスワードは${MIN_PASSWORD_LENGTH}文字以上にしてください`).max(200),
    confirm: z.string(),
  })
  .refine((v) => v.next === v.confirm, { message: "確認用のパスワードが一致しません", path: ["confirm"] })
  .refine((v) => v.next !== v.current, { message: "今と違うパスワードにしてください", path: ["next"] });
export type ChangePasswordInput = z.infer<typeof passwordSchema>;

/**
 * 自分のパスワードを変える（仮のパスワードの変更もここ）。この端末のログインは残し、ほかの端末はログアウトさせる。
 * 会社が停止中でも変えられる（requireUser を通さない）。
 */
export async function changeOwnPassword(input: ChangePasswordInput): Promise<AccountResult> {
  const parsed = passwordSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "入力内容を確認してください" };
  const auth = await getAuthUserId();
  const user = await getCurrentUser();
  if (!auth || !user || auth.isAnonymous) redirect("/login");
  const bucket = `password:user:${auth.id}`;
  if (!(await underLimit(bucket, 10, 15))) return { ok: false, error: "失敗が続いたため、15分ほどしてから再度お試しください" };
  try {
    const [row] = await db()<{ encrypted_password: string | null }[]>`select encrypted_password from auth.users where id = ${auth.id}`;
    if (!(await verifyPassword(parsed.data.current, row?.encrypted_password))) {
      await record(bucket);
      return { ok: false, error: "今のパスワードが正しくありません" };
    }
    await db().begin((tx) => setOwnPassword(tx, auth.id, parsed.data.next, auth.tokenHash));
  } catch (e) {
    return fail(e);
  }
  redirect(user.role === "admin" ? "/dashboard" : "/driver");
}
