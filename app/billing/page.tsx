import { BillingClient } from "./BillingClient";
import { readScanTier } from "@/app/lib/scanner/scan-levels";
import { readCheckoutReturn } from "@/app/lib/billing-plans";

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; tier?: string; checkout?: string; session_id?: string }>;
}) {
  const query = await searchParams;
  const tier = readScanTier(query.tier);
  const params = new URLSearchParams();
  if (query.checkout) params.set("checkout", query.checkout);
  if (query.session_id) params.set("session_id", query.session_id);
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <BillingClient
        insufficientScanTier={query.reason === "insufficient_tokens" ? tier : null}
        checkoutReturn={readCheckoutReturn(params)}
      />
    </main>
  );
}
