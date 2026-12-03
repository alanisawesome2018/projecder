import { inventory, marketContext } from "@/lib/account";
import { chainStrikes, listExpiries, optionKey, quote } from "@/lib/options";
import type { OptionType } from "@/lib/pricing";
import type { Venue } from "@/lib/venues";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ venue: string; id: string }> },
) {
  const { venue: v, id } = await ctx.params;
  if (v !== "polymarket" && v !== "kalshi") {
    return Response.json({ error: "Unknown venue" }, { status: 404 });
  }
  const venue = v as Venue;
  try {
    const { market, history, vol } = await marketContext(venue, id);
    const now = Math.floor(Date.now() / 1000);
    const inv = inventory(venue, id);
    const side = (type: OptionType, strike: number, expiry: number) => {
      const key = optionKey({ venue, marketId: id, type, strike, expiry });
      return { key, ...quote(type, strike, expiry, market.price, vol, now, inv.get(key) ?? 0) };
    };
    const expiries = market.resolved
      ? []
      : listExpiries(now, market.endTs).map((expiry) => ({
          expiry,
          rows: chainStrikes(market.price, vol, expiry, now).map((strike) => ({
            strike,
            call: side("call", strike, expiry),
            put: side("put", strike, expiry),
            above: side("above", strike, expiry),
            below: side("below", strike, expiry),
          })),
        }));
    return Response.json({ market, history, vol, now, expiries });
  } catch (err) {
    return Response.json({ error: String((err as Error).message) }, { status: 502 });
  }
}
