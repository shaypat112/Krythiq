import { NextResponse } from "next/server";
import Stripe from "stripe";
import {
  BILLING_PLAN_IDS,
  PLAN_CATALOG,
  fallbackPlans,
  planPriceId,
  yearlyDiscountPercent,
  type BillingPlanId,
} from "@/app/lib/billing-plans";
import { getStripeClient, getStripeConfig } from "@/app/lib/stripe";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

type ProductMetadata = { plan_id?: string; features?: string };

async function loadConfiguredPlan(planId: BillingPlanId) {
  const config = getStripeConfig();
  const catalog = PLAN_CATALOG[planId];
  const monthlyId = planPriceId(planId, "monthly", config);
  const yearlyId = planPriceId(planId, "yearly", config);
  if (!monthlyId) {
    return {
      ...fallbackPlans().find((plan) => plan.id === planId)!,
      checkoutAvailable: false,
    };
  }

  const stripe = getStripeClient();
  const [price, yearlyPrice] = await Promise.all([
    stripe.prices.retrieve(monthlyId, { expand: ["product"] }),
    yearlyId ? stripe.prices.retrieve(yearlyId) : Promise.resolve(null),
  ]);
  const product = price.product as Stripe.Product;
  const metadata = product.metadata as ProductMetadata;
  let features: string[] = [];
  try { features = JSON.parse(metadata.features ?? "[]") as string[]; } catch { features = []; }
  const amount = price.unit_amount ?? catalog.monthlyAmount;
  const yearlyAmount = yearlyPrice?.unit_amount ?? catalog.yearlyAmount;
  return {
    id: planId,
    name: catalog.name,
    description: product.description ?? catalog.description,
    priceId: price.id,
    amount,
    currency: price.currency,
    interval: price.recurring?.interval ?? "month",
    yearlyAmount,
    yearlyPriceId: yearlyPrice?.active ? yearlyPrice.id : null,
    yearlyDiscountPercent: yearlyDiscountPercent(amount, yearlyAmount),
    features: [...catalog.features, ...features.filter((feature) => !catalog.features.includes(feature))],
    checkoutAvailable: price.active,
  };
}

export async function GET(request: Request) {
  try {
    await requireVerifiedRequestAuth(request);
    const config = getStripeConfig();
    if (!config.configured) {
      return NextResponse.json({
        configured: false,
        testMode: config.testMode,
        yearlyDiscountPercent: 20,
        plans: fallbackPlans(),
      });
    }

    const plans = await Promise.all(BILLING_PLAN_IDS.map((planId) => loadConfiguredPlan(planId)));
    return NextResponse.json({
      configured: true,
      testMode: config.testMode,
      yearlyDiscountPercent: 20,
      plans,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Verify your email to view plans." : "Unauthorized" },
        { status: error.status },
      );
    }
    logServerError("billing.plans.failed", error);
    return NextResponse.json({ error: "Unable to load plans." }, { status: 500 });
  }
}
