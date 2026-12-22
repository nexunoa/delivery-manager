/**
 * DB テスト：お客さまの会社とログインアカウントの管理（src/lib/accounts/core.ts）と、全データの書き出し。
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import {
  addLogin, companyAccess, createCompany, deleteCompany, listLogins, removeLogin, resetPassword, setOwnPassword, setPlan,
} from "@/lib/accounts/core";
import { exportAllData, EXPORT_TABLES } from "@/lib/data/export-all";
import { runAsUser } from "@/lib/db/rls";
import { verifyPassword } from "@/lib/password";
import { connect, connectTyped, createTenant, dropTenant, type TestTenant } from "./helpers";

let sql: Sql;
let typed: Sql;
let tenant: TestTenant;
let demo: TestTenant;
const companies: string[] = [];
const mail = () => `owner-${randomUUID()}@test.example`;

beforeAll(async () => {
  sql = connect();
  typed = connectTyped();
  tenant = await createTenant(sql, { seed: 4101, now: new Date() });
  demo = await createTenant(sql, { seed: 4102, now: new Date(), isDemo: true });
});

afterAll(async () => {
  for (const id of companies) {
    await deleteCompany(sql, id).catch(() => undefined);
  }
  await dropTenant(sql, tenant);
  await dropTenant(sql, demo);
  await sql.end();
  await typed.end();
});

async function newCompany(trialDays: number | null = 14) {
  const email = mail();
  const created = await createCompany(sql, { companyName: "テスト運送", adminEmail: email, adminName: "代表 テスト", trialDays });
  companies.push(created.companyId);
  return { ...created, email };
}

describe("会社と最初の管理者を作る", () => {
  it("お試しの期限付きで会社を作り、仮のパスワードでログインでき、最初に変更を求める", async () => {
    const c = await newCompany(14);
    const [row] = await sql<{ plan_status: string; trial_ends_at: Date; is_demo: boolean }[]>`
      select plan_status, trial_ends_at, is_demo from companies where id = ${c.companyId}`;
    expect(row.plan_status).toBe("trial");
    expect(row.is_demo).toBe(false);
    expect(row.trial_ends_at.getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
    const [user] = await sql<{ encrypted_password: string; must_change_password: boolean }[]>`
      select encrypted_password, must_change_password from auth.users where id = ${c.userId}`;
    expect(await verifyPassword(c.tempPassword, user.encrypted_password)).toBe(true);
    expect(user.must_change_password).toBe(true);
    expect(c.tempPassword).toMatch(/^[A-Za-z2-9]{12}$/);
  });

  it("同じメールアドレスでは作れない（大文字・小文字の違いも同じとみなす）", async () => {
    const c = await newCompany();
    await expect(createCompany(sql, { companyName: "別の会社", adminEmail: c.email.toUpperCase(), adminName: "x" })).rejects.toThrow(/既に使われています/);
  });
});

describe("アカウントの追加・再発行・削除", () => {
  it("ドライバーに紐づけたアカウントは、自社の退職していないドライバー1人に1つだけ", async () => {
    const c = await newCompany();
    const [driver] = await sql<{ id: string }[]>`
      insert into drivers (company_id, code, name) values (${c.companyId}, 'D-001', 'テスト 運転手') returning id`;
    const added = await sql.begin((tx) => addLogin(tx, { companyId: c.companyId, email: mail(), role: "driver", driverId: driver.id }));
    const [profile] = await sql<{ role: string; driver_id: string; display_name: string }[]>`
      select role, driver_id, display_name from profiles where id = ${added.userId}`;
    expect(profile).toEqual({ role: "driver", driver_id: driver.id, display_name: "テスト 運転手" });
    await expect(sql.begin((tx) => addLogin(tx, { companyId: c.companyId, email: mail(), role: "driver", driverId: driver.id })))
      .rejects.toThrow(/既にアカウントがあります/);
    // 他社のドライバーには発行できない
    await expect(sql.begin((tx) => addLogin(tx, { companyId: c.companyId, email: mail(), role: "driver", driverId: tenant.driverId })))
      .rejects.toThrow(/ドライバーが見つかりません/);
  });

  it("デモの会社には発行できない", async () => {
    await expect(sql.begin((tx) => addLogin(tx, { companyId: demo.companyId, email: mail(), role: "admin", displayName: "x" })))
      .rejects.toThrow(/デモ環境/);
  });

  it("他社のアカウントのパスワードの再発行・削除はできない", async () => {
    const c = await newCompany();
    await expect(sql.begin((tx) => resetPassword(tx, c.companyId, tenant.adminId))).rejects.toThrow(/見つかりません/);
    await expect(sql.begin((tx) => removeLogin(tx, c.companyId, tenant.adminId))).rejects.toThrow(/見つかりません/);
  });

  it("再発行すると前のパスワードは使えず、その人のログインは終わる", async () => {
    const c = await newCompany();
    const added = await sql.begin((tx) => addLogin(tx, { companyId: c.companyId, email: mail(), role: "admin", displayName: "配車 担当" }));
    await sql`insert into auth.sessions (token_hash, user_id, expires_at) values (${randomUUID()}, ${added.userId}, now() + interval '1 day')`;
    const next = await sql.begin((tx) => resetPassword(tx, c.companyId, added.userId));
    const [user] = await sql<{ encrypted_password: string }[]>`select encrypted_password from auth.users where id = ${added.userId}`;
    expect(await verifyPassword(added.tempPassword, user.encrypted_password)).toBe(false);
    expect(await verifyPassword(next, user.encrypted_password)).toBe(true);
    const sessions = await sql`select 1 from auth.sessions where user_id = ${added.userId}`;
    expect(sessions).toHaveLength(0);
  });

  it("最後の管理者は削除できない。ほかの管理者がいれば削除でき、一覧から消える", async () => {
    const c = await newCompany();
    await expect(sql.begin((tx) => removeLogin(tx, c.companyId, c.userId))).rejects.toThrow(/最後の管理者/);
    const added = await sql.begin((tx) => addLogin(tx, { companyId: c.companyId, email: mail(), role: "admin", displayName: "事務 担当" }));
    expect(await listLogins(sql, c.companyId)).toHaveLength(2);
    await sql.begin((tx) => removeLogin(tx, c.companyId, added.userId));
    expect((await listLogins(sql, c.companyId)).map((a) => a.user_id)).toEqual([c.userId]);
  });

  it("自分のパスワードを変えると、この端末以外のログインは終わり、変更の印が外れる", async () => {
    const c = await newCompany();
    await sql`insert into auth.sessions (token_hash, user_id, expires_at) values
      ('keep-this', ${c.userId}, now() + interval '1 day'), ('other-device', ${c.userId}, now() + interval '1 day')`;
    await sql.begin((tx) => setOwnPassword(tx, c.userId, "new-long-password-2026", "keep-this"));
    const rows = await sql<{ token_hash: string }[]>`select token_hash from auth.sessions where user_id = ${c.userId}`;
    expect(rows.map((r) => r.token_hash)).toEqual(["keep-this"]);
    const [user] = await sql<{ must_change_password: boolean }[]>`select must_change_password from auth.users where id = ${c.userId}`;
    expect(user.must_change_password).toBe(false);
    await expect(sql.begin((tx) => setOwnPassword(tx, c.userId, "short"))).rejects.toThrow(/10文字以上/);
  });
});

describe("契約の状態", () => {
  it("お試しの期限切れ・停止中は使えない。デモの会社は常に使える", () => {
    const past = new Date(Date.now() - 1000);
    const future = new Date(Date.now() + 86_400_000);
    expect(companyAccess({ is_demo: false, plan_status: "trial", trial_ends_at: future })).toBe("ok");
    expect(companyAccess({ is_demo: false, plan_status: "trial", trial_ends_at: past })).toBe("trial_ended");
    expect(companyAccess({ is_demo: false, plan_status: "suspended", trial_ends_at: null })).toBe("suspended");
    expect(companyAccess({ is_demo: false, plan_status: "active", trial_ends_at: past })).toBe("ok");
    expect(companyAccess({ is_demo: true, plan_status: "suspended", trial_ends_at: null })).toBe("ok");
  });

  it("契約の状態は運営者だけが変えられ、利用者の権限からは変えられない", async () => {
    const c = await newCompany();
    await setPlan(sql, c.companyId, "active");
    const [row] = await sql<{ plan_status: string; trial_ends_at: Date | null }[]>`select plan_status, trial_ends_at from companies where id = ${c.companyId}`;
    expect(row).toEqual({ plan_status: "active", trial_ends_at: null });
    await expect(runAsUser(sql, c.userId, (tx) => tx`update companies set plan_status = 'active' where id = ${c.companyId}`))
      .rejects.toThrow(/permission denied/);
    await expect(setPlan(sql, demo.companyId, "suspended")).rejects.toThrow(/見つかりません/);
  });
});

describe("全データの書き出し", () => {
  it("表ごとの CSV に自社のデータだけを出し、件数は DB と一致する", async () => {
    const { entries, counts } = await runAsUser(typed, tenant.adminId, (tx) => exportAllData(tx, "テスト運送"));
    expect(entries).toHaveLength(EXPORT_TABLES.length + 1);
    const [orders] = await sql<{ n: number }[]>`select count(*)::int n from delivery_orders where company_id = ${tenant.companyId}`;
    expect(counts["06_配送案件"]).toBe(orders.n);
    expect(orders.n).toBeGreaterThan(0);
    const ordersCsv = entries.find((e) => e.name === "06_配送案件.csv")!.data as string;
    expect(ordersCsv.split("\r\n")[0]).toContain("案件番号");
    expect(ordersCsv).not.toContain(tenant.companyId);
    // 他社（デモ）の案件番号は含まれない
    const [other] = await sql<{ order_no: string }[]>`select order_no from delivery_orders where company_id = ${demo.companyId} limit 1`;
    const own = await sql<{ order_no: string }[]>`select order_no from delivery_orders where company_id = ${tenant.companyId} and order_no = ${other.order_no}`;
    if (own.length === 0) expect(ordersCsv).not.toContain(`,${other.order_no},`);
  });

  it("ドライバーの権限では書き出せない（請求・経費・操作履歴が読めない）", async () => {
    const { counts } = await runAsUser(typed, tenant.driverUserId, (tx) => exportAllData(tx, "x"));
    expect(counts["09_経費"]).toBe(0);
    expect(counts["10_請求"]).toBe(0);
  });
});

describe("会社の削除", () => {
  it("会社とそのデータ・アカウントをすべて消す", async () => {
    const c = await newCompany();
    await sql`insert into drivers (company_id, code, name) values (${c.companyId}, 'D-001', '消える 運転手')`;
    const { users } = await deleteCompany(sql, c.companyId);
    expect(users).toBe(1);
    expect(await sql`select 1 from companies where id = ${c.companyId}`).toHaveLength(0);
    expect(await sql`select 1 from drivers where company_id = ${c.companyId}`).toHaveLength(0);
    expect(await sql`select 1 from auth.users where id = ${c.userId}`).toHaveLength(0);
  });
});
