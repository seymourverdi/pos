"use client";

import { useMemo, useState } from "react";
import { Prisma } from "@prisma/client";
import { authFetch, assertOk } from "@/lib/pos/auth-client";
import ModifiersModal from "@/components/pos/ModifiersModal";

type ModifierLine = {
  id: number;
  modifierOptionId: number;
  priceDelta: string | null;
  option: {
    id: number;
    name: string;
    group: { id: number; name: string };
  };
};

type OrderItem = {
  id: number;
  menuItemId: number;
  quantity: number;
  finalPrice: string;
  status?: string; // "ACTIVE" | "VOID"
  kdsStatus?: string;
  menuItem: { id: number; name: string; sku?: string | null };
  modifiers?: ModifierLine[];
};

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
  items: OrderItem[];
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

function isVoidedItem(status: string | undefined): boolean {
  return (status ?? "ACTIVE") === "VOID";
}

function formatModifiersInline(mods: ModifierLine[] | undefined): string | null {
  if (!mods || mods.length === 0) return null;

  const groups = new Map<string, string[]>();

  for (const m of mods) {
    const g = m.option.group.name;
    const o = m.option.name;
    const arr = groups.get(g) ?? [];
    arr.push(o);
    groups.set(g, arr);
  }

  const parts = Array.from(groups.entries()).map(([g, opts]) => `${g}: ${opts.join(", ")}`);
  return parts.join(" · ");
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

async function sendToKitchen(orderId: number) {
  const res = await authFetch(`/api/pos/orders/${orderId}/send-to-kitchen`, {
    method: "POST",
  });

  return assertOk<{ ok: true }>(res);
}

export default function OrderPanel({ order, onRefresh }: Props) {
  const [busyVoidItemId, setBusyVoidItemId] = useState<number | null>(null);
  const [busySend, setBusySend] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalsOpenItemId, setModalsOpenItemId] = useState<number | null>(null);

  const lines = useMemo(() => order?.items ?? [], [order]);

  const activeItemForModal = useMemo(() => {
    if (!order) return null;
    if (!modalsOpenItemId) return null;
    return order.items.find((x) => x.id === modalsOpenItemId) ?? null;
  }, [order, modalsOpenItemId]);

  const hasActiveItems = useMemo(() => {
    return lines.some((it) => !isVoidedItem(it.status));
  }, [lines]);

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

  async function handleSendToKitchen() {
    if (!order) return;

    setError(null);
    setBusySend(true);

    try {
      await sendToKitchen(order.id);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    } finally {
      setBusySend(false);
    }
  }

  const total = order ? money(order.totals.totalAmount) : "0.00";

  return (
    <div className="h-full border-l border-white/10 bg-black">
      <div className="p-4 border-b border-white/10 bg-white/[0.03]">
        <div className="text-sm text-white/60">Active order</div>

        <div className="mt-1 flex items-center justify-between gap-3">
          <div className="text-lg font-semibold">{order ? `#${order.id}` : "—"}</div>

          <button
            className="rounded-xl bg-white/10 hover:bg-white/15 transition px-3 py-2 text-sm font-semibold disabled:opacity-50"
            onClick={() => void onRefresh()}
            disabled={!order || busySend}
            type="button"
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

        <div className="mt-4 grid grid-cols-2 gap-3">
          <button
            className="rounded-xl bg-indigo-600 hover:bg-indigo-500 transition px-4 py-3 text-sm font-semibold disabled:opacity-50"
            onClick={() => void handleSendToKitchen()}
            disabled={!order || busySend || !hasActiveItems}
            type="button"
          >
            {busySend ? "Sending..." : "Send to kitchen"}
          </button>

          <button
            className="rounded-xl bg-emerald-600 hover:bg-emerald-500 transition px-4 py-3 text-sm font-semibold disabled:opacity-50"
            disabled={!order || busySend}
            type="button"
          >
            Pay
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {lines.length === 0 ? (
          <div className="text-sm text-white/50">No items</div>
        ) : (
          lines.map((it) => {
            const isVoided = isVoidedItem(it.status);
            const busy = busyVoidItemId === it.id;

            const modsInline = formatModifiersInline(it.modifiers);
            const canEditMods = !isVoided;

            return (
              <div
                key={it.id}
                className="rounded-2xl border border-white/10 bg-white/[0.04] p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">{it.menuItem.name}</div>
                    <div className="mt-1 text-xs text-white/60">
                      Qty: {it.quantity} · ${money(it.finalPrice)}
                    </div>
                    <div className="mt-1 text-xs text-white/50">
                      Status: {isVoided ? "VOID" : "ACTIVE"}
                      {it.kdsStatus ? ` · KDS: ${it.kdsStatus}` : ""}
                    </div>

                    {modsInline && (
                      <div className="mt-2 text-xs text-white/70 truncate">
                        {modsInline}
                      </div>
                    )}

                    {canEditMods && (
                      <div className="mt-2">
                        <button
                          className="rounded-xl bg-white/10 hover:bg-white/15 transition px-3 py-2 text-xs font-semibold disabled:opacity-50"
                          onClick={() => setModalsOpenItemId(it.id)}
                          disabled={!order || busySend}
                          type="button"
                        >
                          Edit modifiers
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    className="rounded-xl bg-white/10 hover:bg-white/15 transition px-3 py-2 text-xs font-semibold disabled:opacity-50"
                    onClick={() => void handleVoid(it.id)}
                    disabled={!order || busy || isVoided || busySend}
                    type="button"
                  >
                    {isVoided ? "Voided" : busy ? "Voiding..." : "Void"}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {order && activeItemForModal && (
        <ModifiersModal
          open={!!modalsOpenItemId}
          orderId={order.id}
          itemId={activeItemForModal.id}
          menuItemId={activeItemForModal.menuItemId}
          itemName={activeItemForModal.menuItem.name}
          initialModifiers={activeItemForModal.modifiers ?? []}
          onClose={() => setModalsOpenItemId(null)}
          onSaved={async () => {
            setModalsOpenItemId(null);
            await onRefresh();
          }}
        />
      )}
    </div>
  );
}