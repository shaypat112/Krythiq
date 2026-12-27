import { NextResponse } from "next/server";
import { checkoutReturnPath } from "@/app/lib/billing-plans";
import { publicAppOrigin } from "@/app/lib/public-origin";
import { getStripeClient, getStripeConfig, stripeConfigurationError } from "@/app/lib/stripe";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { getOrCreateStripeCustomer } from "@/app/lib/server/stripe-customer";
import { getConfiguredTokenPack, isTokenPackId } from "@/app/lib/token-packs";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { accessToken, userId, user } = await requireVerifiedRequestAuth(request);
    const body = await request.json().catch(() => ({}));
    if (!isTokenPackId(body?.packId)) {
      return NextResponse.json({ error: "Invalid token pack." }, { status: 400 });
    }

    const pack = getConfiguredTokenPack(body.packId);
    const config = getStripeConfig();
    if (!config.configured) {
      return NextResponse.json({ error: stripeConfigurationError() }, { status: 503 });
    }
    if (!pack) {
      return NextResponse.json({ error: "This token pack is not configured." }, { status: 503 });
    }

    const stripe = getStripeClient();
    const price = await stripe.prices.retrieve(pack.priceId);
    if (!price.active || price.type !== "one_time" || price.unit_amount === null) {
      return NextResponse.json({ error: "This token pack is unavailable." }, { status: 409 });
    }

    const idempotencyKey = request.headers.get("idempotency-key")?.trim();
    if (!idempotencyKey || !/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey)) {
      return NextResponse.json({ error: "A valid idempotency key is required." }, { status: 400 });
    }

    const customerId = await getOrCreateStripeCustomer({
      userId,
      accessToken,
      email: user.email,
    });

    const metadata = {
      kind: "token_purchase",
      user_id: userId,
      pack_id: pack.id,
    };
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        ui_mode: "embedded",
        customer: customerId,
        client_reference_id: userId,
        line_items: [{ price: pack.priceId, quantity: 1 }],
        return_url: `${publicAppOrigin(request)}${checkoutReturnPath("tokens")}`,
        redirect_on_completion: "if_required",
        metadata,
        payment_intent_data: { metadata },
      },
      { idempotencyKey: `token:${userId}:${pack.id}:${idempotencyKey}` },
    );

    if (!session.client_secret) {
      return NextResponse.json({ error: "Checkout could not be initialized." }, { status: 500 });
    }
    return NextResponse.json({
      clientSecret: session.client_secret,
      publishableKey: config.publishableKey,
      testMode: config.testMode,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Verify your email before buying Tokens." : "Unauthorized" },
        { status: error.status },
      );
    }
    logServerError("tokens.checkout.failed", error);
    return NextResponse.json({ error: "Unable to start token checkout." }, { status: 500 });
  }
}
