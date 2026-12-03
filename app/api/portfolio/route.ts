import { currentUserId, portfolio, resetAccount } from "@/lib/account";

export async function GET() {
  try {
    return Response.json(await portfolio(await currentUserId()));
  } catch (err) {
    return Response.json({ error: String((err as Error).message) }, { status: 500 });
  }
}

/** Reset the paper account to its starting balance. */
export async function DELETE() {
  const userId = await currentUserId();
  resetAccount(userId);
  return Response.json(await portfolio(userId));
}
