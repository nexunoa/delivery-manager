import { redirect } from "next/navigation";
import { Download } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SignOutButton } from "@/components/account/sign-out-button";
import { getCurrentUser } from "@/lib/auth";
import { formatDateTimeFull } from "@/lib/format";

export const metadata = { title: "ご利用の停止" };

/** お試しの期限切れ・利用停止のときの画面。管理者は全データを書き出せる */
export default async function SuspendedPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/account/password");
  if (user.access === "ok") redirect(user.role === "admin" ? "/dashboard" : "/driver");
  const trialEnded = user.access === "trial_ended";
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{trialEnded ? "お試し期間が終了しました" : "ご利用を停止しています"}</CardTitle>
          <CardDescription className="text-keep mt-1">
            {trialEnded && user.trialEndsAt
              ? `${user.companyName} のお試し期間は ${formatDateTimeFull(user.trialEndsAt)} に終了しました。続けてご利用いただく場合は、担当者までご連絡ください。`
              : `${user.companyName} のご利用は停止中です。再開については担当者までご連絡ください。`}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-keep text-muted-foreground">登録したデータは消えていません。ご契約いただければ、そのまま続きから使えます。</p>
        {user.role === "admin" ? (
          <a
            href="/api/export/all"
            className="flex items-center justify-center gap-2 rounded-md border px-4 py-2.5 font-medium hover:bg-accent"
          >
            <Download className="size-4" aria-hidden />
            全データを書き出す（ZIP・CSV）
          </a>
        ) : (
          <p className="text-keep text-muted-foreground">データの書き出しは会社の管理者が行えます。</p>
        )}
        <SignOutButton />
      </CardContent>
    </Card>
  );
}
