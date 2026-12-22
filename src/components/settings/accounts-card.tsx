"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, KeyRound, Loader2, Plus, Trash2, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/common/form-field";
import { addAccount, removeAccount, resetAccountPassword, type AccountResult } from "@/lib/actions/accounts";
import { safeAction } from "@/lib/client/safe-action";

export type AccountRow = {
  userId: string;
  email: string | null;
  role: "admin" | "driver";
  displayName: string;
  mustChangePassword: boolean;
};

/**
 * ログインアカウント（設定画面）。管理者の追加、ドライバーへのログインの発行、仮のパスワードの再発行、削除。
 * 仮のパスワードはこの画面に一度だけ表示する（メールは送らない。本人に直接伝えてもらう）。
 */
export function AccountsCard({
  accounts, drivers, currentUserId,
}: { accounts: AccountRow[]; drivers: { id: string; name: string; code: string }[]; currentUserId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  const [adding, setAdding] = useState(false);

  const run = (call: () => Promise<AccountResult>, email: string, done: string) =>
    startTransition(async () => {
      const result = await safeAction(call);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if ("tempPassword" in result && result.tempPassword) setIssued({ email, password: result.tempPassword });
      else toast.success(done);
      router.refresh();
    });

  return (
    <Card>
      <CardHeader className="flex-wrap">
        <div>
          <CardTitle className="flex items-center gap-2"><UsersRound className="size-4 text-muted-foreground" aria-hidden />ログインアカウント</CardTitle>
          <CardDescription className="text-keep mt-1">
            管理者とドライバーのログインを発行します。発行した仮のパスワードは本人に直接伝えてください。最初のログインで本人が変更します。
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          アカウントを追加
        </Button>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <ul className="divide-y border-t">
          {accounts.map((a) => (
            <li key={a.userId} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {a.displayName}
                  <Badge variant={a.role === "admin" ? "neutral" : "success"}>{a.role === "admin" ? "管理者" : "ドライバー"}</Badge>
                  {a.mustChangePassword && <Badge variant="warning">仮のパスワード</Badge>}
                </p>
                <p className="text-sm break-all text-muted-foreground">{a.email}</p>
              </div>
              {a.userId !== currentUserId && (
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`${a.displayName} さんの仮のパスワードを発行し直しますか？今のパスワードは使えなくなります。`)) {
                        run(() => resetAccountPassword(a.userId), a.email ?? "", "");
                      }
                    }}
                  >
                    <KeyRound aria-hidden />
                    再発行
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`${a.displayName} さんのアカウントを削除しますか？ログインできなくなります（配送の記録は残ります）。`)) {
                        run(() => removeAccount(a.userId), a.email ?? "", `${a.displayName} さんのアカウントを削除しました`);
                      }
                    }}
                  >
                    <Trash2 aria-hidden />
                    削除
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>

      <AddAccountDialog
        open={adding}
        onOpenChange={setAdding}
        drivers={drivers}
        onIssued={(email, password) => {
          setAdding(false);
          setIssued({ email, password });
          router.refresh();
        }}
      />

      <Dialog open={issued !== null} onOpenChange={(o) => !o && setIssued(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>仮のパスワードを発行しました</DialogTitle>
            <DialogDescription>
              この画面を閉じると、もう表示できません。本人に直接伝えてください（最初のログインで本人が変更します）。
            </DialogDescription>
          </DialogHeader>
          {issued && (
            <dl className="grid gap-3 rounded-lg border bg-muted/40 p-4 text-sm">
              <div><dt className="text-xs text-muted-foreground">メールアドレス</dt><dd className="break-all font-medium">{issued.email}</dd></div>
              <div>
                <dt className="text-xs text-muted-foreground">仮のパスワード</dt>
                <dd className="flex items-center gap-2 font-mono text-lg tracking-wider">
                  {issued.password}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => navigator.clipboard?.writeText(issued.password).then(() => toast.success("コピーしました"))}
                  >
                    <Copy aria-hidden />
                    コピー
                  </Button>
                </dd>
              </div>
            </dl>
          )}
          <DialogFooter>
            <Button onClick={() => setIssued(null)}>閉じる</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function AddAccountDialog({
  open, onOpenChange, drivers, onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drivers: { id: string; name: string; code: string }[];
  onIssued: (email: string, password: string) => void;
}) {
  const [role, setRole] = useState<"admin" | "driver">("driver");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [driverId, setDriverId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const input = role === "admin" ? { role, email, displayName } : { role, email, driverId };
    const result = await safeAction(() => addAccount(input));
    setSubmitting(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if ("tempPassword" in result && result.tempPassword) onIssued(email.trim().toLowerCase(), result.tempPassword);
    setEmail("");
    setDisplayName("");
    setDriverId("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>アカウントを追加</DialogTitle>
          <DialogDescription>ドライバーはスマートフォンから自分の担当案件だけを見られます。管理者はすべての画面を使えます。</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <Field label="権限" htmlFor="accountRole" required>
            <Select value={role} onValueChange={(v) => setRole(v as "admin" | "driver")}>
              <SelectTrigger id="accountRole"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="driver">ドライバー</SelectItem>
                <SelectItem value="admin">管理者</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {role === "driver" ? (
            <Field
              label="ドライバー"
              htmlFor="accountDriver"
              required
              hint={drivers.length === 0 ? "アカウントのないドライバーがいません。先に「ドライバー」から登録してください" : undefined}
            >
              <Select value={driverId} onValueChange={setDriverId}>
                <SelectTrigger id="accountDriver"><SelectValue placeholder="選んでください" /></SelectTrigger>
                <SelectContent>
                  {drivers.map((d) => <SelectItem key={d.id} value={d.id}>{d.code} {d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <Field label="名前" htmlFor="accountName" required hint="操作履歴にこの名前で記録されます">
              <Input id="accountName" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="例：配車担当 山田" />
            </Field>
          )}
          <Field label="メールアドレス" htmlFor="accountEmail" required hint="ログインに使います（メールは送りません）">
            <Input id="accountEmail" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>キャンセル</Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="animate-spin" aria-hidden />}
              発行する
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
