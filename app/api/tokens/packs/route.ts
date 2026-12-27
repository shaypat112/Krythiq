import { NextResponse } from "next/server";
import { getStripeClient, getStripeConfig } from "@/app/lib/stripe";
import { TOKEN_PACKS, getConfiguredTokenPack } from "@/app/lib/token-packs";
import { RequestAuthError } from "@/app/lib/server/supabaseRest";
import { requireVerifiedRequestAuth } from "@/app/lib/server/requestAuth";
import { logServerError } from "@/app/lib/server/logger";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    await requireVerifiedRequestAuth(request);
    const config = getStripeConfig();

    if (!config.configured) {
      return NextResponse.json({ configured: false, testMode: true, packs: [] });
    }

    const stripe = getStripeClient();
    const packs = await Promise.all(
      Object.values(TOKEN_PACKS).map(async (catalogPack) => {
        const pack = getConfiguredTokenPack(catalogPack.id);
        if (!pack) return { ...catalogPack, available: false as const };

        const price = await stripe.prices.retrieve(pack.priceId);
        return {
          id: pack.id,
          name: pack.name,
          tokens: pack.tokens,
          description: pack.description,
          available: price.active && price.type === "one_time" && price.unit_amount !== null,
          unitAmount: price.unit_amount,
          currency: price.currency,
        };
      }),
    );

    return NextResponse.json({ configured: true, testMode: config.testMode, packs });
  } catch (error) {
    if (error instanceof RequestAuthError) {
      return NextResponse.json(
        { error: error.status === 403 ? "Verify your email to buy Tokens." : "Unauthorized" },
        { status: error.status },
      );
    }
    logServerError("tokens.packs.failed", error);
    return NextResponse.json({ error: "Unable to load token packs." }, { status: 500 });
  }
}
