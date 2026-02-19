"use client";

import { useMemo, useState } from "react";
import { Prisma } from "@prisma/client";
import { authFetch, assertOk } from "@/lib/pos/auth-client";

type Order = {
  id: number;
  status: string;
  tableId: number | null;
  table?: { id: number; name: string } | null;
  totals: {
    subtotalAmount: string;
    discountAmount: string;
    serviceChargeAmount: string;
    taxAmount: string;
    totalAmount: string;
  };
  items: Array<{
    id: number;
    quantity: number;
    finalPrice: string;
    status?: string; // "ACTIVE" | "VOID"
    kdsStatus?: string;
    menuItem: { id: number; name: string; sku?: string | null };
  }>;
};

type Props = {
  order: Order | null;
  onRefresh: () => Promise<void> | void;
};

function money(s: string): string {
  try {
    return new Prisma.Decimal(s).toDecimalPlaces(2).toString();
  } catch {
    return s;
  }
}

async function voidItem(orderId: number, itemId: number, reason: string) {
  const res = await authFetch(`/api/pos/orders/${orderId}/items/${itemId}/void`, {
    method: "PATCH",
    body: JSON.stringify({ reason }),
  });

  return assertOk<{
    ok: true;
    alreadyVoided: boolean;
    item: { id: number; status: string };
    totals: unknown;
    kdsCleanup: {
      removedTicketItem: boolean;
      affectedTicketId: number | null;
      cancelledTicket: boolean;
    };
  }>(res);
}

export default function OrderPanel({ order, onRefresh }: Props) {
  const [busyVoidItemId, setBusyVoidItemId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const lines = useMemo(() => order?.items ?? [], [order]);

  async function handleVoid(itemId: number) {
    if (!order) return;

    const reason = window.prompt("Void reason (required):", "Mistake")?.trim() ?? "";
    if (!reason) return;

    setError(null);
    setBusyVoidItemId(itemId);

    try {
      await voidItem(order.id, itemId, reason);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    } finally {
      setBusyVoidItemId(null);
    }
  }

  const total = order ? money(order.totals.totalAmount) : "0.00";

  return (
    <div className="h-full border-l border-white/10 bg-black">
      <div className="p-4 border-b border-white/10 bg-white/[0.03]">
        <div className="text-sm text-white/60">Active order</div>
        <div className="mt-1 flex items-center justify-between gap-3">
          <div className="text-lg font-semibold">
            {order ? `#${order.id}` : "—"}
          </div>
          <button
            className="rounded-xl bg-white/10 hover:bg-white/15 transition px-3 py-2 text-sm font-semibold"
            onClick={() => void onRefresh()}
            disabled={!order}
          >
            Refresh
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between">
          <div className="text-sm text-white/60">Total</div>
          <div className="text-lg font-semibold">${total}</div>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100">
            {error}
          </div>
        )}
      </div>

      <div className="p-4 space-y-3">
        {lines.length === 0 ? (
          <div className="text-sm text-white/50">No items</div>
        ) : (
          lines.map((it) => {
            const isVoided = (it.status ?? "ACTIVE") === "VOID";
            const busy = busyVoidItemId === it.id;

            return (
              <div
                key={it.id}
                className="rounded-2xl border border-white/10 bg-white/[0.04] p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">{it.menuItem.name}</div>
                    <div className="mt-1 text-xs text-white/60">
                      Qty: {it.quantity} · ${money(it.finalPrice)}
                    </div>
                    <div className="mt-1 text-xs text-white/50">
                      Status: {isVoided ? "VOID" : "ACTIVE"}
                    </div>
                  </div>

                  <button
                    className="rounded-xl bg-white/10 hover:bg-white/15 transition px-3 py-2 text-xs font-semibold disabled:opacity-50"
                    onClick={() => void handleVoid(it.id)}
                    disabled={!order || busy || isVoided}
                  >
                    {isVoided ? "Voided" : busy ? "Voiding..." : "Void"}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-4 border-t border-white/10">
        <button
          className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 transition px-4 py-3 text-sm font-semibold"
          disabled={!order}
        >
          Pay
        </button>
      </div>
    </div>
  );
}