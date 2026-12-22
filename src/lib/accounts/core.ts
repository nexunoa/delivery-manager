/**
 * お客さまの会社とログインアカウントの管理（DB の特権接続で実行する処理）。
 * 画面（src/lib/actions/accounts.ts）と運営者用のスクリプト（scripts/admin/company.ts）の両方から使う。
 * 画面から呼ぶときは、呼び出し側で「自社の管理者であること」を確かめてから使う。
 */
import { randomInt } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { hashPassword } from "@/lib/password";

type Db = Sql | TransactionSql;

/** パスワードの最短の長さ（利用者が自分で決めるとき） */
export const MIN_PASSWORD_LENGTH = 10;

/** 仮のパスワード（紛らわしい文字を除いた12文字）。最初のログインで変えてもらう */
export function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 12; i++) out += chars[randomInt(chars.length)];
  return out;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class AccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountError";
  }
}

export type PlanStatus = "trial" | "active" | "suspended";

/** お客さまの会社と最初の管理者を作る。仮のパスワードを返す */
export async function createCompany(
  sql: Sql,
  input: { companyName: string; adminEmail: string; adminName: string; trialDays?: number | null },
): Promise<{ companyId: string; userId: string; tempPassword: string }> {
  const email = normalizeEmail(input.adminEmail);
  const tempPassword = generateTempPassword();
  const hashed = await hashPassword(tempPassword);
  const trialDays = input.trialDays ?? null;
  return sql.begin(async (tx) => {
    const [taken] = await tx`select 1 from auth.users where lower(email) = ${email}`;
    if (taken) throw new AccountError(`${email} は既に使われています`);
    const [company] = await tx<{ id: string }[]>`
      insert into public.companies (name, is_demo, plan_status, trial_ends_at)
      values (${input.companyName}, false, ${trialDays ? "trial" : "active"},
              ${trialDays ? new Date(Date.now() + trialDays * 86_400_000) : null})
      returning id`;
    const [user] = await tx<{ id: string }[]>`
      insert into auth.users (email, encrypted_password, must_change_password) values (${email}, ${hashed}, true) returning id`;
    await tx`
      insert into public.profiles (id, company_id, role, driver_id, display_name)
      values (${user.id}, ${company.id}, 'admin', null, ${input.adminName})`;
    return { companyId: company.id, userId: user.id, tempPassword };
  }) as Promise<{ companyId: string; userId: string; tempPassword: string }>;
}

/**
 * 会社にログインアカウントを追加する（管理者、またはドライバーの1人に紐づけて）。仮のパスワードを返す。
 * ドライバーは同じ会社の、退職していない人だけ。1人のドライバーにアカウントは1つまで。
 */
export async function addLogin(
  tx: Db,
  input: { companyId: string; email: string; role: "admin" | "driver"; displayName?: string; driverId?: string | null },
): Promise<{ userId: string; tempPassword: string }> {
  const email = normalizeEmail(input.email);
  const [company] = await tx<{ is_demo: boolean }[]>`select is_demo from public.companies where id = ${input.companyId}`;
  if (!company) throw new AccountError("会社が見つかりません");
  if (company.is_demo) throw new AccountError("デモ環境ではアカウントを発行できません");
  const [taken] = await tx`select 1 from auth.users where lower(email) = ${email}`;
  if (taken) throw new AccountError("このメールアドレスは既に使われています");

  let displayName = input.displayName?.trim() ?? "";
  let driverId: string | null = null;
  if (input.role === "driver") {
    if (!input.driverId) throw new AccountError("ドライバーを選んでください");
    const [driver] = await tx<{ name: string; status: string }[]>`
      select name, status from public.drivers where id = ${input.driverId} and company_id = ${input.companyId}`;
    if (!driver) throw new AccountError("ドライバーが見つかりません");
    if (driver.status === "retired") throw new AccountError("退職したドライバーにはアカウントを発行できません");
    const [has] = await tx`select 1 from public.profiles where driver_id = ${input.driverId}`;
    if (has) throw new AccountError("このドライバーには既にアカウントがあります");
    driverId = input.driverId;
    displayName = driver.name;
  }
  if (!displayName) throw new AccountError("名前を入力してください");

  const tempPassword = generateTempPassword();
  const [user] = await tx<{ id: string }[]>`
    insert into auth.users (email, encrypted_password, must_change_password)
    values (${email}, ${await hashPassword(tempPassword)}, true) returning id`;
  await tx`
    insert into public.profiles (id, company_id, role, driver_id, display_name)
    values (${user.id}, ${input.companyId}, ${input.role}, ${driverId}, ${displayName})`;
  return { userId: user.id, tempPassword };
}

/** 会社のアカウントの一覧 */
export async function listLogins(tx: Db, companyId: string) {
  return tx<{
    user_id: string; email: string | null; role: "admin" | "driver"; display_name: string;
    driver_id: string | null; must_change_password: boolean; created_at: Date;
  }[]>`
    select p.id user_id, u.email, p.role, p.display_name, p.driver_id, u.must_change_password, p.created_at
      from public.profiles p join auth.users u on u.id = p.id
     where p.company_id = ${companyId} and not u.is_anonymous
     order by p.role, p.created_at`;
}

/** 同じ会社のアカウントか確かめる（他社の利用者を操作させない） */
async function assertSameCompany(tx: Db, companyId: string, userId: string) {
  const [row] = await tx`select 1 from public.profiles where id = ${userId} and company_id = ${companyId}`;
  if (!row) throw new AccountError("アカウントが見つかりません");
}

/** 仮のパスワードを発行し直す（その人のログイン中の端末はログアウトさせる） */
export async function resetPassword(tx: Db, companyId: string, userId: string): Promise<string> {
  await assertSameCompany(tx, companyId, userId);
  const tempPassword = generateTempPassword();
  await tx`
    update auth.users set encrypted_password = ${await hashPassword(tempPassword)}, must_change_password = true, updated_at = now()
     where id = ${userId}`;
  await tx`delete from auth.sessions where user_id = ${userId}`;
  return tempPassword;
}

/** アカウントを削除する（ドライバーの記録や操作履歴は残る）。最後の管理者は消せない */
export async function removeLogin(tx: Db, companyId: string, userId: string): Promise<void> {
  await assertSameCompany(tx, companyId, userId);
  const [{ admins, role }] = await tx<{ admins: number; role: string }[]>`
    select (select count(*)::int from public.profiles where company_id = ${companyId} and role = 'admin') admins,
           (select role::text from public.profiles where id = ${userId}) role`;
  if (role === "admin" && admins <= 1) throw new AccountError("最後の管理者は削除できません");
  await tx`delete from auth.users where id = ${userId}`;
}

/** 自分のパスワードを変える（今のパスワードの確認は呼び出し側で行う）。他の端末はログアウトさせる */
export async function setOwnPassword(tx: Db, userId: string, password: string, keepSessionHash?: string): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new AccountError(`パスワードは${MIN_PASSWORD_LENGTH}文字以上にしてください`);
  await tx`
    update auth.users set encrypted_password = ${await hashPassword(password)}, must_change_password = false, updated_at = now()
     where id = ${userId}`;
  await tx`delete from auth.sessions where user_id = ${userId} and token_hash is distinct from ${keepSessionHash ?? null}`;
}

/** 契約の状態を変える（運営者用） */
export async function setPlan(sql: Db, companyId: string, status: PlanStatus, trialEndsAt?: Date | null): Promise<void> {
  const rows = await sql`
    update public.companies set plan_status = ${status},
           trial_ends_at = ${status === "trial" ? (trialEndsAt ?? null) : null}, updated_at = now()
     where id = ${companyId} and not is_demo returning id`;
  if (rows.length === 0) throw new AccountError("会社が見つかりません（デモの会社は変更できません）");
}

/** 会社とそのデータ・アカウントをすべて削除する（運営者用。先に全データの書き出しを渡しておく） */
export async function deleteCompany(sql: Sql, companyId: string): Promise<{ users: number }> {
  return sql.begin(async (tx) => {
    const [company] = await tx<{ is_demo: boolean }[]>`select is_demo from public.companies where id = ${companyId} for update`;
    if (!company) throw new AccountError("会社が見つかりません");
    const users = await tx<{ id: string }[]>`select id from public.profiles where company_id = ${companyId}`;
    await tx`delete from public.companies where id = ${companyId}`;
    if (users.length) await tx`delete from auth.users where id in ${tx(users.map((u) => u.id))}`;
    return { users: users.length };
  }) as Promise<{ users: number }>;
}

/** 会社が今使える状態か。止まっていれば理由 */
export type CompanyAccess = "ok" | "trial_ended" | "suspended";
export function companyAccess(c: { is_demo: boolean; plan_status: string; trial_ends_at: Date | null }, now = new Date()): CompanyAccess {
  if (c.is_demo) return "ok";
  if (c.plan_status === "suspended") return "suspended";
  if (c.plan_status === "trial" && c.trial_ends_at && c.trial_ends_at.getTime() <= now.getTime()) return "trial_ended";
  return "ok";
}

