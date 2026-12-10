import { Suspense } from "react";
import { AuthBootLoading } from "@/features/auth/AuthBootLoading";
import { CliAuthShell } from "@/features/cli-auth/CliAuthShell";

export default function CliAuthPage() {
  return (
    <Suspense fallback={<AuthBootLoading />}>
      <CliAuthShell />
    </Suspense>
  );
}
