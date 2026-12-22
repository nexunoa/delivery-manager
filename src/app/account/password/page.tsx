import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChangePasswordForm } from "@/components/account/change-password-form";
import { getCurrentUser } from "@/lib/auth";

export const metadata = { title: "パスワードの変更" };

export default async function PasswordPage() {
  const user = await getCurrentUser();
  if (!user || user.isAnonymous) redirect("/login");
  const home = user.role === "admin" ? "/dashboard" : "/driver";
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>パスワードの変更</CardTitle>
          <CardDescription className="text-keep mt-1">
            {user.mustChangePassword
              ? "発行された仮のパスワードでログインしています。ご自分だけが知っているパスワードに変えてから使い始めてください。"
              : "新しいパスワードに変えると、この端末以外のログインは終了します。"}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <ChangePasswordForm />
        {!user.mustChangePassword && (
          <p className="text-center text-sm">
            <Link href={home} className="text-brand hover:underline">変更せずに戻る</Link>
          </p>
        )}
      </CardContent>
    </Card>
  );
}
