-- 商品として提供するための追加（2026-12）
--   1. 会社ごとの契約の状態（お試し・利用中・停止）とお試しの期限
--   2. 発行した仮のパスワードを、最初のログインで変えてもらうための印
-- デモ・見本の会社は「利用中」のまま（期限は demo_expires_at で管理する）。

alter table public.companies
  add column if not exists plan_status text not null default 'active'
    check (plan_status in ('trial', 'active', 'suspended')),
  add column if not exists trial_ends_at timestamptz;

comment on column public.companies.plan_status is 'trial: お試し中（trial_ends_at まで）/ active: 利用中 / suspended: 停止（ログインしてもデータの書き出しだけできる）';

-- 契約の状態は利用者からは変えられない（20261027000012 で companies の更新は name だけに絞っている）

alter table auth.users
  add column if not exists must_change_password boolean not null default false;
