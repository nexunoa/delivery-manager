import { Logo } from "@/components/layout/logo";

/** パスワードの変更・利用停止の案内（サイドバーなしの1枚の画面） */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-start justify-center bg-muted/30 px-4 py-10 sm:items-center">
      <div className="w-full max-w-md">
        <Logo className="mb-6" />
        {children}
      </div>
    </div>
  );
}
