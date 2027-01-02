export function isCheckoutSessionId(value: unknown): value is string {
  return typeof value === "string" && /^cs_(test|live)_[A-Za-z0-9]+$/.test(value.trim());
}

export function checkoutSyncMessage(kind: "subscription" | "tokens", status: string) {
  if (status === "complete" || status === "paid") {
    return kind === "tokens"
      ? "Payment received. Tokens appear after Stripe confirms the charge."
      : "Payment received. Your plan updates as soon as Stripe confirms the subscription.";
  }
  if (status === "open") {
    return "Checkout is still open. Finish payment to activate this purchase.";
  }
  if (status === "expired") {
    return "This checkout session expired. Start a new checkout to continue.";
  }
  return "Waiting for Stripe to confirm this payment.";
}
