"use client";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/common/form-field";
import { changeOwnPassword, type ChangePasswordInput } from "@/lib/actions/accounts";
import { safeAction } from "@/lib/client/safe-action";

export function ChangePasswordForm() {
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<ChangePasswordInput>({
    defaultValues: { current: "", next: "", confirm: "" },
  });
  const submit = handleSubmit(async (values) => {
    // 成功するとサーバーで元の画面へ移動する
    const result = await safeAction(() => changeOwnPassword(values));
    if (result && !result.ok) toast.error(result.error);
  });
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Field label="今のパスワード" htmlFor="current" required>
        <Input id="current" type="password" autoComplete="current-password" {...register("current")} />
      </Field>
      <Field label="新しいパスワード" htmlFor="next" required hint="10文字以上。ほかのサービスと同じものは避けてください">
        <Input id="next" type="password" autoComplete="new-password" {...register("next")} />
      </Field>
      <Field label="新しいパスワード（確認）" htmlFor="confirm" required>
        <Input id="confirm" type="password" autoComplete="new-password" {...register("confirm")} />
      </Field>
      <Button type="submit" disabled={isSubmitting} className="w-full">
        {isSubmitting && <Loader2 className="animate-spin" aria-hidden />}
        パスワードを変更する
      </Button>
    </form>
  );
}
