import { NextResponse } from "next/server";
import { getStripeClient, getStripeConfig, stripeConfigurationError } from "@/app/lib/stripe";
import { parseCheckoutSelection, planPriceId, checkoutReturnPath, isActiveSubscriptionStatus } from "@/app/lib/billing-plans";
import { publicAppOrigin } from "@/app/lib/public-origin";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { getOrCreateStripeCustomer, loadBillingCustomer } from "@/app/lib/server/stripe-customer";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { accessToken, userId, user } = await requireVerifiedRequestAuth(request);
    const selection = parseCheckoutSelection(await request.json().catch(() => ({})));
    if (!selection.ok) {
      return NextResponse.json({ error: selection.error }, { status: 400 });
    }

    const config = getStripeConfig();
    if (!config.configured) {
      return NextResponse.json({ error: stripeConfigurationError() }, { status: 503 });
    }

    const priceId = planPriceId(selection.planId, selection.billingCycle, config);
    if (!priceId) {
      return NextResponse.json(
        { error: "That plan is not available for the selected billing cycle." },
        { status: 400 },
      );
    }

    const stripe = getStripeClient();
    const price = await stripe.prices.retrieve(priceId);
    if (!price.active || price.type !== "recurring" || !price.recurring) {
      return NextResponse.json({ error: "That plan is currently unavailable." }, { status: 409 });
    }

    const existing = await loadBillingCustomer(userId, accessToken);
    if (existing?.stripe_subscription_id && isActiveSubscriptionStatus(existing.status)) {
      return NextResponse.json(
        {
          error: "You already have an active subscription. Use the billing portal to change plans.",
          code: "SUBSCRIPTION_EXISTS",
        },
        { status: 409 },
      );
    }

    const customerId = await getOrCreateStripeCustomer({
      userId,
      accessToken,
      email: user.email,
    });

    const origin = publicAppOrigin(request);
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      ui_mode: "embedded",
      customer: customerId,
      client_reference_id: userId,
      line_items: [{ price: price.id, quantity: 1 }],
      return_url: `${origin}${checkoutReturnPath("subscription")}`,
      redirect_on_completion: "if_required",
      metadata: {
        user_id: userId,
        plan_id: selection.planId,
        price_id: price.id,
        billing_cycle: selection.billingCycle,
      },
      subscription_data: {
        metadata: {
          user_id: userId,
          plan_id: selection.planId,
          price_id: price.id,
        },
      },
    });

    if (!session.client_secret) {
      return NextResponse.json({ error: "Checkout session could not be initialized." }, { status: 500 });
    }
    return NextResponse.json({
      clientSecret: session.client_secret,
      publishableKey: config.publishableKey,
      testMode: config.testMode,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Verify your email before starting checkout." : "Unauthorized" },
        { status: error.status },
      );
    }
    logServerError("billing.checkout.failed", error);
    return NextResponse.json({ error: "Checkout could not be started." }, { status: 500 });
  }
}
