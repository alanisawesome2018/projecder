import { venueName } from "@/lib/format";

export function VenueBadge({ venue }: { venue: string }) {
  return (
    <span className="inline-block w-[5.5rem] rounded border border-line px-1.5 py-0.5 text-center text-xs text-muted">
      {venueName(venue)}
    </span>
  );
}
