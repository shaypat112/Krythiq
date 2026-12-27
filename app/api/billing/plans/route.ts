import { NextResponse } from "next/server";
import Stripe from "stripe";
import { getStripeClient, getStripeConfig } from "@/app/lib/stripe";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

type ProductMetadata = { plan_id?: string; features?: string };

export async function GET(request: Request) {
  try {
    await requireVerifiedRequestAuth(request);
    const config = getStripeConfig();
    if (!config.configured || !config.pricePro || !config.priceTeam) {
      return NextResponse.json({ configured: false, testMode: config.testMode, plans: [] });
    }

    const stripe = getStripeClient();
    const planPrices = [
      { planId: "pro" as const, monthlyId: config.pricePro, yearlyId: config.priceProYearly },
      { planId: "team" as const, monthlyId: config.priceTeam, yearlyId: config.priceTeamYearly },
    ];
    const plans = await Promise.all(planPrices.map(async ({ planId, monthlyId, yearlyId }) => {
      const [price, yearlyPrice] = await Promise.all([
        stripe.prices.retrieve(monthlyId, { expand: ["product"] }),
        yearlyId ? stripe.prices.retrieve(yearlyId) : Promise.resolve(null),
      ]);
      const product = price.product as Stripe.Product;
      const metadata = product.metadata as ProductMetadata;
      let features: string[] = [];
      try { features = JSON.parse(metadata.features ?? "[]") as string[]; } catch { features = []; }
      const entitlementFeatures = planId === "pro"
        ? ["2,000 Tokens refreshed every week", "Unlimited teams"]
        : ["Fair-use unlimited Tokens", "Unlimited teams", "Rate limits protect platform availability"];
      return {
        id: planId,
        name: planId === "team" ? "Plus" : "Pro",
        description: product.description ?? "Recurring security scanning subscription.",
        priceId: price.id,
        amount: price.unit_amount ?? 0,
        currency: price.currency,
        interval: price.recurring?.interval ?? "month",
        yearlyAmount: yearlyPrice?.unit_amount ?? null,
        yearlyPriceId: yearlyPrice?.active ? yearlyPrice.id : null,
        features: [...entitlementFeatures, ...features.filter((feature) => !entitlementFeatures.includes(feature))],
      };
    }));
    return NextResponse.json({ configured: true, testMode: config.testMode, plans });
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
