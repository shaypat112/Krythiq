"use client";

import { PageHeading } from "@/app/components/PageHeading";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { buildAuthHeaders } from "@/app/lib/http";
import { createClient } from "@/app/lib/supabase";
import { AlertCircle, Coins, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { readScanTier, scanLevelConfig } from "@/app/lib/scanner/scan-levels";
import { readCheckoutReturn } from "@/app/lib/billing-plans";
import { formatTokens } from "@/app/lib/tokens";
import { PricingTableThree } from "@/components/billingsdk/pricing-table-three";
import type { Plan as PricingPlan } from "@/lib/billingsdk-config";
import { checkoutSyncMessage } from "@/app/lib/billing-sync";
import { fallbackPlans, YEARLY_DISCOUNT_PERCENT } from "@/app/lib/billing-plans";
import { hasPaymentFailure } from "@/app/lib/billing-usage";
import {
  destroyStripeCheckout,
  mountStripeCheckout,
} from "@/app/lib/stripe-embedded-client";

type CheckoutReturn = { state: "complete" | "canceled" | "idle"; sessionId: string | null };
type BillingSummary = {
  configured: boolean;
  testMode?: boolean;
  subscription: { status: string; planName: string; currentPeriodEnd: string | null } | null;
  invoices: Array<{ id: string; month: string; amount: number; status: string }>;
};
type Plan = {
  id: string;
  name: string;
  description: string;
  amount: number;
  yearlyAmount: number | null;
  yearlyPriceId: string | null;
  yearlyDiscountPercent?: number;
  currency: string;
  interval: string;
  features: string[];
  checkoutAvailable?: boolean;
};

function currencySymbol(code: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: code.toUpperCase(),
    currencyDisplay: "narrowSymbol",
  }).formatToParts(0).find((part) => part.type === "currency")?.value ?? "$";
}

function EmbeddedCheckout({
  clientSecret,
  publishableKey,
  testMode,
  onClose,
}: {
  clientSecret: string;
  publishableKey: string;
  testMode: boolean;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let checkout: Awaited<ReturnType<typeof mountStripeCheckout>> = null;
    void mountStripeCheckout({
      clientSecret,
      publishableKey,
      target: "#krythiq-embedded-checkout",
      signal: controller.signal,
    })
      .then((instance) => {
        checkout = instance;
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Unable to load checkout.");
        }
      });
    return () => {
      controller.abort();
      void destroyStripeCheckout(checkout);
    };
  }, [clientSecret, publishableKey]);

  return (
    <Card className="border-primary/30">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle>{testMode ? "Stripe test checkout" : "Secure checkout"}</CardTitle>
            <CardDescription>
              {testMode
                ? "No real payment will be processed. Use card 4242 4242 4242 4242, any future expiry, and any CVC."
                : "Payments are processed by Stripe. Krythiq never stores your full card number."}
            </CardDescription>
          </div>
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </CardHeader>
      <CardContent>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <div id="krythiq-embedded-checkout" className="min-h-96" />}
      </CardContent>
    </Card>
  );
}

export function BillingClient() {
  const searchParams = useSearchParams();
  const checkoutReturn = readCheckoutReturn(searchParams);
  const insufficientScanTier = searchParams.get("reason") === "insufficient_tokens"
    ? readScanTier(searchParams.get("tier"))
    : null;
  const supabase = useMemo(() => createClient(), []);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    checkoutReturn.state === "canceled"
      ? "Checkout was canceled. You can choose a plan whenever you are ready."
      : null,
  );
  const [checkout, setCheckout] = useState<{ clientSecret: string; publishableKey: string; testMode: boolean } | null>(null);
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [tokenBalance, setTokenBalance] = useState<number | null>(null);
  const testMode = summary?.testMode !== false;

  const token = useCallback(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null, [supabase]);
  const load = useCallback(async () => {
    const accessToken = await token();
    if (!accessToken) { setError("Sign in to view plans and make a payment."); setLoading(false); return; }
    const headers = buildAuthHeaders(accessToken);
    const [summaryResponse, plansResponse, tokenResponse] = await Promise.all([
      fetch("/api/billing/summary", { headers }),
      fetch("/api/billing/plans", { headers }),
      fetch("/api/tokens", { headers }),
    ]);
    const [summaryData, plansData, tokenData] = await Promise.all([
      summaryResponse.json().catch(() => ({})),
      plansResponse.json().catch(() => ({})),
      tokenResponse.json().catch(() => ({})),
    ]);
    if (!summaryResponse.ok) setError(summaryData.error ?? "Unable to load billing.");
    else setSummary(summaryData as BillingSummary);
    if (plansResponse.ok || Array.isArray(plansData.plans)) setPlans(plansData.plans?.length ? plansData.plans : fallbackPlans());
    else setPlans(fallbackPlans());
    if (!plansResponse.ok && plansData.error) setError(plansData.error);
    if (tokenResponse.ok) {
      setTokenBalance(Number(tokenData.balance));
    }
    setLoading(false);
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (checkoutReturn.state !== "complete" || !checkoutReturn.sessionId) return;

    let cancelled = false;
    const confirm = async () => {
      const accessToken = await token();
      if (!accessToken) return;
      setNotice(checkoutSyncMessage("subscription", "pending"));
      for (let attempt = 0; attempt < 6 && !cancelled; attempt += 1) {
        const response = await fetch("/api/billing/sync", {
          method: "POST",
          headers: buildAuthHeaders(accessToken, { "Content-Type": "application/json" }),
          body: JSON.stringify({ sessionId: checkoutReturn.sessionId }),
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok) {
          setNotice(checkoutSyncMessage("subscription", payload.session?.paymentStatus === "paid" ? "paid" : payload.session?.status ?? "pending"));
          await load();
          if (payload.session?.paymentStatus === "paid" || payload.session?.status === "complete") return;
        } else if (attempt === 5) {
          setError(payload.error ?? "Payment is still confirming. Refresh this page in a moment.");
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    };
    void confirm();
    return () => { cancelled = true; };
  }, [checkoutReturn.sessionId, checkoutReturn.state, load, token]);

  const beginCheckout = async (planId: string, billingCycle: "monthly" | "yearly") => {
    const accessToken = await token(); if (!accessToken) { setError("Sign in to make a payment."); return; }
    setLoadingPlan(planId); setError(null); setNotice(null);
    try {
      const response = await fetch("/api/billing/checkout", { method: "POST", headers: buildAuthHeaders(accessToken, { "Content-Type": "application/json" }), body: JSON.stringify({ planId, billingCycle }) });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && data.code === "SUBSCRIPTION_EXISTS") {
        throw new Error(data.error ?? "You already have an active subscription.");
      }
      if (!response.ok || !data.clientSecret || !data.publishableKey) throw new Error(data.error ?? "Checkout could not be started.");
      setCheckout({ clientSecret: data.clientSecret, publishableKey: data.publishableKey, testMode: Boolean(data.testMode) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Checkout could not be started."); }
    finally { setLoadingPlan(null); }
  };

  if (loading) return <div role="status" className="flex min-h-80 items-center justify-center"><Loader2 className="animate-spin" /><span className="sr-only">Loading billing</span></div>;
  const visiblePlans = plans.length ? plans : fallbackPlans();
  const pricingPlans: PricingPlan[] = visiblePlans.map((plan) => ({
    id: plan.id,
    title: plan.name,
    description: plan.description,
    currency: currencySymbol(plan.currency),
    monthlyPrice: (plan.amount / 100).toFixed(plan.amount % 100 === 0 ? 0 : 2),
    yearlyPrice: ((plan.yearlyAmount ?? Math.round(plan.amount * 12 * 0.8)) / 100).toFixed(((plan.yearlyAmount ?? Math.round(plan.amount * 12 * 0.8)) % 100 === 0) ? 0 : 2),
    yearlyAvailable: plan.yearlyAmount !== null,
    buttonText: loadingPlan === plan.id ? "Starting checkout…" : "Choose plan",
    badge: plan.id === "max" ? "Top tier" : plan.id === "pro" ? "Most popular" : undefined,
    highlight: insufficientScanTier ? plan.id === "pro" : plan.id === "max",
    disabled: loadingPlan !== null || plan.checkoutAvailable === false,
    features: plan.features.map((feature) => ({
      name: feature,
      icon: "check",
    })),
  }));

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeading
        title="Billing"
        description={testMode
          ? "Manage subscriptions, Tokens, and invoices. This environment is using Stripe test mode."
          : "Manage your subscription, Tokens, and invoices."}
      />
      {insufficientScanTier ? <Card className="border-amber-500/30 bg-amber-500/10"><CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"><div className="flex gap-3"><Coins className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" /><div><p className="font-medium">More Tokens are required for {scanLevelConfig[insufficientScanTier].label}</p><p className="mt-1 text-sm text-muted-foreground">This scan requires {formatTokens(scanLevelConfig[insufficientScanTier].cost)}. Your current balance is {tokenBalance === null ? "loading…" : formatTokens(tokenBalance)}. Review the available plans below.</p></div></div><Button asChild variant="outline" className="shrink-0"><a href="#plans">View plans</a></Button></CardContent></Card> : null}
      {notice ? <div role="status" className="rounded-xl border border-primary/30 bg-primary/10 p-4 text-sm">{notice}</div> : null}
      {error && <div role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{error}</div>}
      {!summary?.configured ? <Card><CardContent className="p-6 text-sm text-muted-foreground">Billing is not configured for this environment yet. You can still use free scans while Stripe keys and prices are added.</CardContent></Card> : null}
      {summary?.subscription && <Card><CardContent className="flex flex-wrap items-center justify-between gap-4 p-5"><div><p className="font-medium">{summary.subscription.planName}</p><p className="text-sm text-muted-foreground">{summary.subscription.currentPeriodEnd ? `Renews ${new Date(summary.subscription.currentPeriodEnd).toLocaleDateString()}` : "Subscription period pending sync"}</p></div><span className="text-xs uppercase tracking-[0.14em] text-muted-foreground">{summary.subscription.status.replaceAll("_", " ")}</span></CardContent></Card>}
      {hasPaymentFailure(summary?.subscription?.status) ? <Card className="border-destructive/30"><CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-medium">Payment method needs attention</p><p className="mt-1 text-sm text-muted-foreground">Update the card on file to restore uninterrupted access.</p></div><Button asChild variant="outline"><a href="/settings?section=billing">Open billing settings</a></Button></CardContent></Card> : null}
      {checkout ? <EmbeddedCheckout {...checkout} onClose={() => setCheckout(null)} /> : <section id="plans" className="scroll-mt-24"><div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"><h2 className="text-xl font-semibold">Choose a plan</h2><p className="text-sm text-muted-foreground">Yearly billing is {YEARLY_DISCOUNT_PERCENT}% off: Pro $16/mo, Plus $80/mo, Max $200/mo.</p></div>{pricingPlans.length > 0 ? <PricingTableThree plans={pricingPlans} onPlanSelect={(planId, billingCycle) => void beginCheckout(planId, billingCycle)} billingMode="toggle" showFooter={false} className="mt-5" /> : <Card className="mt-4"><CardContent className="p-6 text-sm text-muted-foreground">Plans appear here after Stripe products and prices are configured.</CardContent></Card>}</section>}
    </div>
  );
}
