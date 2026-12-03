import { searchContracts } from "@/lib/screener";

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const list = (name: string) => (p.get(name) ?? "").split(",").filter(Boolean);
  const number = (name: string) => {
    const raw = p.get(name);
    const n = raw === null || raw === "" ? NaN : Number(raw);
    return Number.isFinite(n) ? n : undefined;
  };
  try {
    const maxAskCents = number("maxAsk");
    return Response.json(
      await searchContracts({
        q: p.get("q") ?? "",
        types: list("types"),
        categories: list("categories"),
        venue: p.get("venue") ?? "all",
        maxDays: number("maxDays"),
        moneyness: p.get("moneyness") ?? "any",
        maxAsk: maxAskCents === undefined ? undefined : maxAskCents / 100,
        sort: p.get("sort") ?? "volume",
        limit: number("limit"),
      }),
    );
  } catch (err) {
    return Response.json({ error: String((err as Error).message) }, { status: 502 });
  }
}
