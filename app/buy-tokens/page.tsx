import { BuyTokensClient } from "./BuyTokensClient";
import { readCheckoutReturn } from "@/app/lib/billing-plans";

export default async function BuyTokensPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string; session_id?: string }>;
}) {
  const query = await searchParams;
  const params = new URLSearchParams();
  if (query.checkout) params.set("checkout", query.checkout);
  if (query.session_id) params.set("session_id", query.session_id);
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <BuyTokensClient checkoutReturn={readCheckoutReturn(params)} />
    </main>
  );
}
