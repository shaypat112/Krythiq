import { NextResponse } from "next/server";
import { isCheckoutSessionId } from "@/app/lib/billing-sync";
import { getStripeConfig, stripeConfigurationError } from "@/app/lib/stripe";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { requireOwnedStripeCustomer } from "@/app/lib/server/stripe-customer";
import { syncOwnedCheckoutSession } from "@/app/lib/server/stripe-billing";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const { accessToken, userId } = await requireVerifiedRequestAuth(request);
    const config = getStripeConfig();
    if (!config.configured) {
      return NextResponse.json({ error: stripeConfigurationError() }, { status: 503 });
    }

    const body = await request.json().catch(() => ({})) as { sessionId?: unknown };
    if (!isCheckoutSessionId(body.sessionId)) {
      return NextResponse.json({ error: "A valid checkout session is required." }, { status: 400 });
    }

    const customer = await requireOwnedStripeCustomer(userId, accessToken);
    if (!customer?.stripe_customer_id) {
      return NextResponse.json({ error: "No billing account is on file yet." }, { status: 404 });
    }

    const session = await syncOwnedCheckoutSession({
      userId,
      customerId: customer.stripe_customer_id,
      sessionId: body.sessionId.trim(),
      kind: "subscription",
    });

    return NextResponse.json({ ok: true, session });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: error.status });
    }
    logServerError("billing.sync.failed", error);
    return NextResponse.json({ error: "Unable to confirm checkout yet." }, { status: 500 });
  }
}
