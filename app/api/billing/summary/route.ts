import { NextResponse } from "next/server";
import { formatPlanName } from "@/app/lib/billing-plans";
import { getStripeClient, getStripeConfig } from "@/app/lib/stripe";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { loadBillingCustomer } from "@/app/lib/server/stripe-customer";
import { subscriptionPeriodEnd } from "@/app/lib/server/stripe-billing";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const { accessToken, userId } = await requireVerifiedRequestAuth(request);
    const config = getStripeConfig();

    if (!config.configured) {
      return NextResponse.json({
        configured: false,
        testMode: true,
        customer: null,
        subscription: null,
        invoices: [],
      });
    }

    const customer = await loadBillingCustomer(userId, accessToken);
    const customerId = customer?.stripe_customer_id ?? null;
    if (!customerId) {
      return NextResponse.json({
        configured: true,
        testMode: config.testMode,
        customer: null,
        subscription: null,
        invoices: [],
      });
    }

    const stripe = getStripeClient();
    const invoiceList = await stripe.invoices.list({
      customer: customerId,
      limit: 6,
    });

    let status = customer?.status ?? "inactive";
    let priceId = customer?.price_id ?? null;
    let currentPeriodEnd = customer?.current_period_end ?? null;

    if (customer?.stripe_subscription_id) {
      try {
        const live = await stripe.subscriptions.retrieve(customer.stripe_subscription_id);
        status = live.status;
        priceId = live.items.data[0]?.price?.id ?? priceId;
        currentPeriodEnd = subscriptionPeriodEnd(live) ?? currentPeriodEnd;
      } catch (error) {
        logServerError("billing.summary.subscription_refresh_failed", error);
      }
    }

    const invoices = invoiceList.data
      .slice()
      .reverse()
      .map((invoice) => ({
        id: invoice.id,
        month: new Date(invoice.created * 1000).toLocaleString("en-US", {
          month: "short",
        }),
        amount: (invoice.amount_paid || invoice.amount_due || 0) / 100,
        status: invoice.status ?? "draft",
      }));

    return NextResponse.json({
      configured: true,
      testMode: config.testMode,
      customer: {
        stripeCustomerId: customerId,
      },
      subscription: {
        status,
        priceId,
        planName: formatPlanName(priceId, config),
        currentPeriodEnd,
      },
      invoices,
    });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Verify your email to view billing." : "Unauthorized" },
        { status: error.status },
      );
    }
    logServerError("billing.summary.failed", error);
    return NextResponse.json({ error: "Unable to load billing summary." }, { status: 500 });
  }
}
