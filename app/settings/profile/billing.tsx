"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { buildAuthHeaders } from "@/app/lib/http";
import { useSettings } from "./context";
import { GhostButton } from "./primitives";
import { glassCardClass, glassControlClass } from "@/app/lib/glass-surface";
import { cn } from "@/app/lib/utils";
import { BentoGrid } from "@/components/ui/bento-grid";
import { Skeleton } from "@/components/ui/skeleton";
import { UsageTable } from "@/components/billingsdk/usage-table";
import { PaymentFailure } from "@/components/billingsdk/payment-failure";
import { InvoiceAnalytics } from "@/components/billingsdk/invoice-analytics";
import {
  hasPaymentFailure,
  toUsageItems,
  type TokenTransaction,
} from "@/app/lib/billing-usage";
import { formatTokens } from "@/app/lib/tokens";

type BillingSummary = {
  configured: boolean;
  testMode?: boolean;
  customer: { stripeCustomerId: string } | null;
  subscription: {
    status: string;
    priceId: string | null;
    planName: string;
    currentPeriodEnd: string | null;
  } | null;
  invoices: Array<{
    id: string;
    month: string;
    amount: number;
    status: string;
  }>;
};

export function BillingSection() {
  const { accessToken, setError } = useSettings();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [transactions, setTransactions] = useState<TokenTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [openingPortal, setOpeningPortal] = useState(false);

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      if (!accessToken) {
        setLoading(false);
        return;
      }

      const headers = buildAuthHeaders(accessToken);
      const [res, tokenRes] = await Promise.all([
        fetch("/api/billing/summary", { headers }),
        fetch("/api/tokens", { headers }),
      ]);
      const [data, tokenData] = await Promise.all([
        res.json().catch(() => null),
        tokenRes.json().catch(() => null),
      ]);

      if (!mounted) return;

      if (!res.ok) {
        setError(data?.error ?? "Unable to load billing summary.");
        setLoading(false);
        return;
      }

      setSummary(data as BillingSummary);
      if (tokenRes.ok) {
        setBalance(Number(tokenData?.balance));
        setTransactions(tokenData?.transactions ?? []);
      }
      setLoading(false);
    };

    void load();

    return () => {
      mounted = false;
    };
  }, [accessToken, setError]);

  const openBillingPortal = async () => {
    if (!accessToken) return;
    setError(null);
    setOpeningPortal(true);

    const res = await fetch("/api/billing/portal", {
      method: "POST",
      headers: buildAuthHeaders(accessToken, {
        "Content-Type": "application/json",
      }),
    });

    if (res.ok) {
      const data = await res.json();
      window.location.href = data.url;
      return;
    }

    const data = await res.json().catch(() => ({}));
    setError(data?.error ?? "Unable to open billing portal.");
    setOpeningPortal(false);
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Billing</h1>
        <p className="mt-2 text-sm text-muted-foreground">Manage your subscription, payment method, invoices, and Token usage.</p>
      </header>
      {loading ? (
        <div className="space-y-3" aria-label="Loading billing overview"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      ) : !summary?.configured ? (
        <p className="text-sm text-muted-foreground">
          Billing is not configured for this environment yet. Add matching Stripe keys, prices, and a webhook secret to accept payments.
        </p>
      ) : (
        <div className="space-y-6">
          {hasPaymentFailure(summary.subscription?.status) ? (
            <PaymentFailure
              className={cn(glassCardClass, "max-w-none border-destructive/30")}
              title="Payment method needs attention"
              subtitle="The latest subscription payment was not completed."
              message="Open the billing portal to update the payment method and retry."
              reasons={[
                "The card was declined",
                "The saved payment method expired",
                "Stripe requires another payment attempt",
              ]}
              retryButtonText="Resolve in Stripe"
              isRetrying={openingPortal}
              onRetry={() => void openBillingPortal()}
            />
          ) : null}

          <BentoGrid className="auto-rows-auto grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
            <div className={cn(glassCardClass, "p-5 lg:col-span-2")}>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Plan</p>
              <p className="mt-3 text-2xl font-semibold">{summary.subscription?.planName ?? "No plan"}</p>
            </div>
            <div className={cn(glassCardClass, "p-5 lg:col-span-2")}>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Status</p>
              <p className="mt-3 text-2xl font-semibold capitalize">{summary.subscription?.status?.replaceAll("_", " ") ?? "Inactive"}</p>
            </div>
            <div className={cn(glassCardClass, "p-5 sm:col-span-2 lg:col-span-2")}>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Balance</p>
              <p className="mt-3 text-2xl font-semibold">{balance === null ? "—" : formatTokens(balance)}</p>
            </div>
            <div className={cn(glassCardClass, "p-5 sm:col-span-2 lg:col-span-4")}>
              <p className="text-sm font-semibold text-foreground">
                Manage billing
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Open the Stripe portal to update payment methods, download
                invoices, or switch your subscription.
              </p>
              <GhostButton onClick={openBillingPortal} className={cn("mt-4", glassControlClass)} disabled={!summary.customer || openingPortal}>
                {openingPortal ? "Opening portal…" : summary.customer ? "Open billing portal" : "Portal available after checkout"}
              </GhostButton>
            </div>

            <div className={cn(glassCardClass, "p-5 sm:col-span-2 lg:col-span-2")}>
              <p className="text-sm font-semibold text-foreground">Purchase a plan</p>
              <p className="mt-1 text-sm text-muted-foreground">Open the secure in-app checkout to compare current Stripe prices and subscribe.</p>
              <Link href="/billing" className={cn("mt-4 inline-flex", glassControlClass, "rounded-lg border border-border px-4 py-2 text-sm font-medium")}>View plans</Link>
            </div>
          </BentoGrid>

          <BentoGrid className="auto-rows-auto grid-cols-1 gap-4">
          <UsageTable
            className={cn(glassCardClass, "w-full")}
            usageHistory={toUsageItems(transactions)}
            title="Recent usage"
            description="Token activity recorded by the secure usage ledger."
            limit={8}
          />

          </BentoGrid>

          {summary.invoices.length ? <InvoiceAnalytics invoices={summary.invoices} className={glassCardClass} /> : null}
        </div>
      )}
    </div>
  );
}
