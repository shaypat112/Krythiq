import { NextResponse } from "next/server";
import Stripe from "stripe";
import { getStripeConfig, getStripeWebhookVerifier } from "@/app/lib/stripe";
import {
  claimStripeWebhookEvent,
  processStripeEvent,
  recordStripeWebhookEvent,
} from "@/app/lib/server/stripe-billing";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const config = getStripeConfig();
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature || !config.webhookSecret) {
    return NextResponse.json({ error: "Missing Stripe signature." }, { status: 400 });
  }
  if (!config.secretKey) {
    return NextResponse.json({ error: "Stripe is not configured." }, { status: 503 });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
    return NextResponse.json({ error: "Billing storage is not configured." }, { status: 503 });
  }

  let event: Stripe.Event;
  try {
    event = getStripeWebhookVerifier().webhooks.constructEvent(
      body,
      signature,
      config.webhookSecret,
    );
  } catch (error) {
    logServerError("stripe.webhook.signature_invalid", error);
    return NextResponse.json({ error: "Webhook signature verification failed." }, { status: 400 });
  }

  const expectedLiveMode = config.mode === "live";
  if (event.livemode !== expectedLiveMode) {
    return NextResponse.json(
      { error: "Stripe event mode does not match the configured keys." },
      { status: 400 },
    );
  }

  try {
    const claim = await claimStripeWebhookEvent(event);
    if (claim === "duplicate") {
      return NextResponse.json({ received: true, duplicate: true });
    }

    await processStripeEvent(event);
    if (claim === "fresh") {
      await recordStripeWebhookEvent(event);
    }
    return NextResponse.json({ received: true });
  } catch (error) {
    logServerError("stripe.webhook.handler_failed", error, { eventType: event.type });
    return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
  }
}
