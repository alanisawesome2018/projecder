import { TradeError, currentUserId, executeOrder } from "@/lib/account";

/**
 * Body: { venue, marketId, expiry, side, qty } plus either a single contract
 * ({ type, strike }) or a strategy ({ legs: [{ type, strike, dir }] }).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const userId = await currentUserId();
    const rawLegs = Array.isArray(body.legs) ? body.legs : [{ type: body.type, strike: body.strike, dir: 1 }];
    const fill = await executeOrder(userId, {
      venue: body.venue,
      marketId: String(body.marketId ?? ""),
      expiry: Number(body.expiry),
      side: body.side,
      qty: Number(body.qty),
      legs: rawLegs.map((l: { type: never; strike: unknown; dir: unknown }) => ({
        type: l?.type,
        strike: Number(l?.strike),
        dir: Number(l?.dir ?? 1),
      })),
    });
    return Response.json(fill);
  } catch (err) {
    const status = err instanceof TradeError ? 400 : 502;
    return Response.json({ error: String((err as Error).message) }, { status });
  }
}
