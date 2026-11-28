import { LoginForm } from "@/components/AdminForms";
import { login } from "../actions";

export default function LoginPage() {
  return (
    <main className="mx-auto w-full max-w-sm flex-1 px-5 py-20 text-base">
      <h1 className="mb-4 text-2xl font-bold">SayAndKeep 관리</h1>
      <LoginForm action={login} />
    </main>
  );
}
