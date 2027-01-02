import { NextResponse } from "next/server";
import { getStripeClient, getStripeConfig, stripeConfigurationError } from "@/app/lib/stripe";
import { billingPortalReturnPath } from "@/app/lib/billing-plans";
import { publicAppOrigin } from "@/app/lib/public-origin";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { requireOwnedStripeCustomer } from "@/app/lib/server/stripe-customer";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { accessToken, userId } = await requireVerifiedRequestAuth(request);
    const config = getStripeConfig();
    if (!config.configured) {
      return NextResponse.json({ error: stripeConfigurationError() }, { status: 503 });
    }

    const customer = await requireOwnedStripeCustomer(userId, accessToken);
    if (!customer?.stripe_customer_id) {
      return NextResponse.json(
        { error: "No billing account is on file yet. Choose a plan to get started." },
        { status: 404 },
      );
    }

    const stripe = getStripeClient();
    const session = await stripe.billingPortal.sessions.create({
      customer: customer.stripe_customer_id,
      return_url: `${publicAppOrigin(request)}${billingPortalReturnPath()}`,
    });

    return NextResponse.json({ url: session.url });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Verify your email before managing billing." : "Unauthorized" },
        { status: error.status },
      );
    }
    logServerError("billing.portal.failed", error);
    return NextResponse.json({ error: "Unable to open the billing portal." }, { status: 500 });
  }
}
