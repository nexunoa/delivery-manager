"use client";
import { useTransition } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/actions/session";

export function SignOutButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button variant="ghost" className="w-full" disabled={pending} onClick={() => startTransition(() => signOut())}>
      <LogOut aria-hidden />
      ログアウト
    </Button>
  );
}
