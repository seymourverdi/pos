"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { authFetch, assertOk, clearPosToken } from "@/lib/pos/auth-client";
import { clearSelectedTableId } from "@/lib/pos/pos-state";
import { useRouter } from "next/navigation";
import RequirePosAuth from "@/components/pos/RequirePosAuth";

type KdsStation = {
  id: number;
  name: string;
};

type KdsStatus = "PENDING" | "IN_PROGRESS" | "READY" | "SERVED";

type KdsTicketItem = {
  ticketItemId: number;
  orderItemId: number;
  quantity: number;
  createdAt: string;
  orderItem: {
    id: number;
    seatNumber: number | null;
    kdsStatus: KdsStatus;
    updatedAt: string;
    comment: string | null;
    finalPrice: string;
    menuItem: { id: number; name: string; sku: string | null };
    modifiers: Array<unknown>;
  };
};

type KdsTicket = {
  id: number;
  status: "OPEN" | "COMPLETED" | "CANCELLED";
  createdAt: string;
  orderId: number;
  tableId: number | null;
  kdsStationId: number | null;
  terminalId: number;
  createdByUserId: number;

  table: { id: number; name: string } | null;
  kdsStation: { id: number; name: string } | null;
  order: {
    id: number;
    status: string;
    orderType: string;
    openedAt: string;
    note: string | null;
    totalAmount: string;
  } | null;

  items: KdsTicketItem[];
};

type TicketsResponse = {
  ok: true;
  tickets: KdsTicket[];
  page: { limit: number; nextCursor: string | null };
};

type StationsResponse = {
  ok: true;
  stations: KdsStation[];
};

type PatchItemResponse = {
  ok: true;
  ticketItemId?: number;
  orderItemId?: number;
  kdsStatus?: KdsStatus;
};

function formatTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function minutesAgo(iso: string) {
  const d = new Date(iso);
  const now = Date.now();
  if (Number.isNaN(d.getTime())) return null;
  const diff = Math.max(0, Math.floor((now - d.getTime()) / 60000));
  return diff;
}

function nextStatus(s: KdsStatus): KdsStatus | null {
  if (s === "PENDING") return "IN_PROGRESS";
  if (s === "IN_PROGRESS") return "READY";
  if (s === "READY") return "SERVED";
  return null;
}

function statusLabel(s: KdsStatus) {
  if (s === "PENDING") return "Pending";
  if (s === "IN_PROGRESS") return "In progress";
  if (s === "READY") return "Ready";
  return "Served";
}

function actionLabel(s: KdsStatus) {
  if (s === "PENDING") return "Start";
  if (s === "IN_PROGRESS") return "Mark ready";
  if (s === "READY") return "Mark served";
  return "Done";
}

function statusPriority(s: KdsStatus): number {
  if (s === "IN_PROGRESS") return 4;
  if (s === "PENDING") return 3;
  if (s === "READY") return 2;
  return 1;
}

function itemStyle(s: KdsStatus) {
  if (s === "READY") return "border-emerald-500/30 bg-emerald-500/10";
  if (s === "IN_PROGRESS") return "border-amber-500/30 bg-amber-500/10";
  if (s === "PENDING") return "border-white/10 bg-black/30";
  return "border-white/10 bg-white/[0.03] opacity-60";
}

async function fetchStations() {
  const res = await authFetch("/api/pos/kds/stations", { method: "GET" });
  return assertOk<StationsResponse>(res);
}

async function fetchTickets(limit: number) {
  const qs = new URLSearchParams({ limit: String(limit) });
  const res = await authFetch(`/api/pos/kds/tickets?${qs.toString()}`, { method: "GET" });
  return assertOk<TicketsResponse>(res);
}

async function patchTicketItem(ticketItemId: number, kdsStatus: KdsStatus) {
  const res = await authFetch(`/api/pos/kds/items/${ticketItemId}`, {
    method: "PATCH",
    body: JSON.stringify({ kdsStatus }),
  });

  return assertOk<PatchItemResponse>(res);
}

export default function KdsScreen() {
  return (
    <RequirePosAuth>
      <KdsScreenInner />
    </RequirePosAuth>
  );
}

function KdsScreenInner() {
  const router = useRouter();

  const [stations, setStations] = useState<KdsStation[]>([]);
  const [selectedStationId, setSelectedStationId] = useState<number | "ALL">("ALL");

  const [tickets, setTickets] = useState<KdsTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [busyItemId, setBusyItemId] = useState<number | null>(null);

  const [autoRefresh, setAutoRefresh] = useState(true);
  const [hideServed, setHideServed] = useState(true);

  const intervalRef = useRef<number | null>(null);

  function handleUnauthorized(message: string) {
    const msg = message.toLowerCase();
    const isUnauthorized = msg.includes("unauthorized") || msg.includes("401");
    if (!isUnauthorized) return false;

    clearPosToken();
    clearSelectedTableId();
    router.replace("/");
    return true;
  }

  async function bootstrap() {
    setLoading(true);
    setError(null);

    try {
      const [st, tk] = await Promise.all([fetchStations(), fetchTickets(50)]);
      setStations(st.stations);
      setTickets(tk.tickets);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error";
      setError(msg);
      handleUnauthorized(msg);
    } finally {
      setLoading(false);
    }
  }

  async function refresh() {
    if (refreshing) return;
    if (busyItemId !== null) return;

    setRefreshing(true);
    setError(null);

    try {
      const tk = await fetchTickets(50);
      setTickets(tk.tickets);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error";
      setError(msg);
      handleUnauthorized(msg);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!autoRefresh) {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }

    if (intervalRef.current !== null) return;

    intervalRef.current = window.setInterval(() => {
      void refresh();
    }, 5000);

    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, busyItemId, refreshing]);

  async function advanceItem(ticketItemId: number, current: KdsStatus) {
    const next = nextStatus(current);
    if (!next) return;

    setBusyItemId(ticketItemId);
    setError(null);

    try {
      await patchTicketItem(ticketItemId, next);
      await refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Error";
      setError(msg);
      handleUnauthorized(msg);
    } finally {
      setBusyItemId(null);
    }
  }

  const filteredTickets = useMemo(() => {
    const stationFiltered =
      selectedStationId === "ALL"
        ? tickets
        : tickets.filter((t) => t.kdsStationId === selectedStationId);

    if (!hideServed) return stationFiltered;

    const withoutServed = stationFiltered.map((t) => ({
      ...t,
      items: t.items.filter((it) => it.orderItem.kdsStatus !== "SERVED"),
    }));

    return withoutServed.filter((t) => t.items.length > 0);
  }, [tickets, selectedStationId, hideServed]);

  const grouped = useMemo(() => {
    const map = new Map<string, KdsTicket[]>();

    for (const t of filteredTickets) {
      const key = t.kdsStation?.name ?? "Unassigned";
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }

    function ticketPriority(t: KdsTicket) {
      let p = 0;
      for (const it of t.items) {
        p = Math.max(p, statusPriority(it.orderItem.kdsStatus));
      }
      return p;
    }

    const entries = Array.from(map.entries()).map(([stationName, list]) => {
      const ticketsSorted = [...list].sort((a, b) => {
        const pa = ticketPriority(a);
        const pb = ticketPriority(b);
        if (pa !== pb) return pb - pa;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });

      const normalizedTickets = ticketsSorted.map((t) => {
        const itemsSorted = [...t.items].sort((a, b) => {
          const pa = statusPriority(a.orderItem.kdsStatus);
          const pb = statusPriority(b.orderItem.kdsStatus);
          if (pa !== pb) return pb - pa;
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        });

        return { ...t, items: itemsSorted };
      });

      return [stationName, normalizedTickets] as const;
    });

    return entries;
  }, [filteredTickets]);

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-black text-white flex items-center justify-center">
        <div className="rounded-2xl border border-white/10 bg-white/5 px-6 py-5 text-sm text-white/70">
          Loading KDS…
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-black text-white">
      <div className="border-b border-white/10 bg-white/[0.03]">
        <div className="mx-auto max-w-[1600px] px-6 py-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm text-white/60">Kitchen Display System</div>
            <div className="text-xl font-semibold">Tickets</div>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-white/70 select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              Auto-refresh
            </label>

            <label className="flex items-center gap-2 text-sm text-white/70 select-none">
              <input
                type="checkbox"
                checked={hideServed}
                onChange={(e) => setHideServed(e.target.checked)}
              />
              Hide served
            </label>

            <div className="flex items-center gap-2">
              <div className="text-xs text-white/60">Station</div>
              <select
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm"
                value={String(selectedStationId)}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "ALL") setSelectedStationId("ALL");
                  else setSelectedStationId(Number(v));
                }}
              >
                <option value="ALL">All</option>
                {stations.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              className="rounded-xl bg-white/10 hover:bg-white/15 transition px-4 py-3 text-sm font-semibold disabled:opacity-50"
              onClick={() => void refresh()}
              disabled={refreshing || busyItemId !== null}
              type="button"
            >
              {refreshing ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-[1600px] px-6 py-6">
        {error && (
          <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-100">
            {error}
          </div>
        )}

        {grouped.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 text-sm text-white/70">
            No tickets.
          </div>
        ) : (
          <div className="space-y-8">
            {grouped.map(([stationName, list]) => (
              <div key={stationName}>
                <div className="flex items-center justify-between">
                  <div className="text-sm text-white/60">Station</div>
                  <div className="text-sm font-semibold">{stationName}</div>
                </div>

                <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {list.map((t) => {
                    const createdMins = minutesAgo(t.createdAt);
                    const tableName = t.table?.name ?? (t.tableId ? `Table ${t.tableId}` : "—");
                    const orderId = t.orderId;

                    return (
                      <div
                        key={t.id}
                        className="rounded-2xl border border-white/10 bg-white/[0.04] overflow-hidden"
                      >
                        <div className="p-4 border-b border-white/10 bg-white/[0.03]">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="text-xs text-white/60">Table</div>
                              <div className="text-lg font-semibold">{tableName}</div>
                            </div>

                            <div className="text-right">
                              <div className="text-xs text-white/60">Ticket</div>
                              <div className="text-sm font-semibold">#{t.id}</div>
                            </div>
                          </div>

                          <div className="mt-3 flex items-center justify-between text-xs text-white/60">
                            <div>Order #{orderId}</div>
                            <div>
                              {createdMins === null ? formatTime(t.createdAt) : `${createdMins}m ago`}
                            </div>
                          </div>
                        </div>

                        <div className="p-4 space-y-3">
                          {t.items.length === 0 ? (
                            <div className="text-sm text-white/60">No items</div>
                          ) : (
                            t.items.map((it) => {
                              const s = it.orderItem.kdsStatus;
                              const next = nextStatus(s);
                              const busy = busyItemId === it.ticketItemId;

                              return (
                                <div
                                  key={it.ticketItemId}
                                  className={`rounded-xl border p-3 ${itemStyle(s)}`}
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                      <div className="text-sm font-semibold truncate">
                                        {it.orderItem.menuItem.name}
                                      </div>
                                      <div className="mt-1 text-xs text-white/60">
                                        Qty: {it.quantity}
                                        {it.orderItem.menuItem.sku
                                          ? ` · ${it.orderItem.menuItem.sku}`
                                          : ""}
                                      </div>
                                      <div className="mt-1 text-xs text-white/60">
                                        Status: {statusLabel(s)}
                                      </div>
                                      {it.orderItem.comment ? (
                                        <div className="mt-2 text-xs text-white/70">
                                          Note: {it.orderItem.comment}
                                        </div>
                                      ) : null}
                                    </div>

                                    <button
                                      className="rounded-xl bg-white/10 hover:bg-white/15 transition px-3 py-2 text-xs font-semibold disabled:opacity-50"
                                      disabled={!next || busy || refreshing}
                                      onClick={() => void advanceItem(it.ticketItemId, s)}
                                      type="button"
                                    >
                                      {busy ? "Updating..." : actionLabel(s)}
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>

                        <div className="p-4 border-t border-white/10 text-xs text-white/50 flex items-center justify-between">
                          <div>Status: {t.status}</div>
                          <div>Created: {formatTime(t.createdAt)}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}