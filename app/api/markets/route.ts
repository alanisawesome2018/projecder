import { listMarkets } from "@/lib/venues";

export async function GET() {
  try {
    return Response.json(await listMarkets());
  } catch (err) {
    return Response.json({ markets: [], errors: [String((err as Error).message)] }, { status: 502 });
  }
}
