import { Suspense } from "react";
import { BillingClient } from "./BillingClient";

export default function BillingPage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <Suspense fallback={<div className="min-h-80" />}>
        <BillingClient />
      </Suspense>
    </main>
  );
}
