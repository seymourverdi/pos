"use client";

import { useEffect, useMemo } from "react";

export type ModifierOptionDto = {
  id: number;
  name: string;
  priceDelta: string; // "0.00"
};

export type ModifierGroupDto = {
  id: number;
  name: string;
  isRequired: boolean;
  minSelected: number | null;
  maxSelected: number | null;
  options: ModifierOptionDto[];
};

type SelectionMap = Record<number, number[]>; // groupId -> optionIds[]

function cn(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}

function toNumberSafe(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function fmtMoney(n: number) {
  return n.toFixed(2);
}

function groupRuleText(g: ModifierGroupDto) {
  const min = g.minSelected ?? 0;
  const max = g.maxSelected ?? 0;

  if (g.isRequired && (min > 0 || max > 0)) return `Required: ${min}${max ? `–${max}` : ""}`;
  if (g.isRequired) return "Required";
  if (min > 0 || max > 0) return `Optional: ${min}${max ? `–${max}` : ""}`;
  return "Optional";
}

function validate(groups: ModifierGroupDto[], sel: SelectionMap) {
  const errors: string[] = [];

  for (const g of groups) {
    const chosen = sel[g.id] ?? [];
    const count = chosen.length;

    const min = g.minSelected ?? (g.isRequired ? 1 : 0);
    const max = g.maxSelected ?? 0;

    if (min > 0 && count < min) {
      errors.push(`"${g.name}" requires at least ${min} selection(s).`);
    }
    if (max > 0 && count > max) {
      errors.push(`"${g.name}" allows at most ${max} selection(s).`);
    }
  }

  return errors;
}

export default function ModifiersModal(props: {
  open: boolean;
  title: string;
  groups: ModifierGroupDto[];
  selection: SelectionMap;
  onChangeSelection: (next: SelectionMap) => void;

  busy?: boolean;
  error?: string | null;

  onClose: () => void;
  onConfirm: () => void;
}) {
  const rulesErrors = useMemo(() => validate(props.groups, props.selection), [props.groups, props.selection]);

  const selectedOptionIds = useMemo(() => {
    const out: number[] = [];
    for (const g of props.groups) {
      const ids = props.selection[g.id] ?? [];
      for (const id of ids) out.push(id);
    }
    return out;
  }, [props.groups, props.selection]);

  const extraTotal = useMemo(() => {
    let sum = 0;
    const optPrice = new Map<number, number>();
    for (const g of props.groups) {
      for (const o of g.options) optPrice.set(o.id, toNumberSafe(o.priceDelta));
    }
    for (const id of selectedOptionIds) sum += optPrice.get(id) ?? 0;
    return sum;
  }, [props.groups, selectedOptionIds]);

  useEffect(() => {
    if (!props.open) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") props.onClose();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.open, props.onClose]);

  if (!props.open) return null;

  function toggleOption(group: ModifierGroupDto, optionId: number) {
    const current = props.selection[group.id] ?? [];
    const isSelected = current.includes(optionId);

    const max = group.maxSelected ?? 0;

    let next: number[] = current.slice();

    if (isSelected) {
      next = next.filter((x) => x !== optionId);
    } else {
      if (max === 1) {
        next = [optionId];
      } else if (max > 0 && current.length >= max) {
        
        return;
      } else {
        next.push(optionId);
      }
    }

    props.onChangeSelection({ ...props.selection, [group.id]: next });
  }

  function clearAll() {
    const next: SelectionMap = {};
    props.onChangeSelection(next);
  }

  const canConfirm = rulesErrors.length === 0 && !props.busy;

  return (
    <div className="fixed inset-0 z-50">
      <div
        className="absolute inset-0 bg-black/70"
        onClick={() => {
          if (!props.busy) props.onClose();
        }}
      />

      <div className="absolute inset-0 flex items-center justify-center p-6">
        <div className="w-full max-w-[760px] rounded-2xl border border-white/10 bg-zinc-950 text-white shadow-xl">
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
            <div>
              <div className="text-lg font-semibold">{props.title}</div>
              <div className="mt-1 text-sm text-white/60">
                Extra: ${fmtMoney(extraTotal)} · Selected: {selectedOptionIds.length}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                className="rounded-xl bg-white/10 hover:bg-white/15 transition px-4 py-2 text-sm font-semibold disabled:opacity-60"
                disabled={props.busy}
                onClick={clearAll}
              >
                Clear
              </button>

              <button
                className="rounded-xl bg-white/10 hover:bg-white/15 transition px-4 py-2 text-sm font-semibold disabled:opacity-60"
                disabled={props.busy}
                onClick={props.onClose}
              >
                Close
              </button>
            </div>
          </div>

          <div className="px-6 py-5 max-h-[70vh] overflow-auto">
            {props.groups.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-white/5 p-5 text-sm text-white/70">
                No modifiers available.
              </div>
            ) : null}

            <div className="space-y-4">
              {props.groups.map((g) => {
                const chosen = props.selection[g.id] ?? [];
                const max = g.maxSelected ?? 0;
                const min = g.minSelected ?? (g.isRequired ? 1 : 0);

                return (
                  <div key={g.id} className="rounded-2xl border border-white/10 bg-white/5">
                    <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold">{g.name}</div>
                        <div className="mt-1 text-sm text-white/60">
                          {groupRuleText(g)} · Selected: {chosen.length}
                          {max > 0 ? ` / ${max}` : ""}
                          {min > 0 ? ` (min ${min})` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="p-4 grid grid-cols-2 gap-3">
                      {g.options.map((o) => {
                        const selected = chosen.includes(o.id);
                        const disabled = !selected && max > 0 && chosen.length >= max && max !== 1;

                        return (
                          <button
                            key={o.id}
                            type="button"
                            disabled={disabled || props.busy}
                            onClick={() => toggleOption(g, o.id)}
                            className={cn(
                              "text-left rounded-xl border px-4 py-3 transition",
                              selected
                                ? "border-emerald-500/30 bg-emerald-500/10"
                                : "border-white/10 bg-white/5 hover:bg-white/10",
                              "disabled:opacity-60",
                            )}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-semibold">{o.name}</div>
                              <div className="text-sm text-white/70">
                                {toNumberSafe(o.priceDelta) === 0 ? "+0.00" : `+${fmtMoney(toNumberSafe(o.priceDelta))}`}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {props.error ? (
              <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-200">
                {props.error}
              </div>
            ) : null}

            {rulesErrors.length > 0 ? (
              <div className="mt-4 rounded-2xl border border-yellow-500/20 bg-yellow-500/10 p-4 text-sm text-yellow-100">
                <div className="font-semibold">Check selections</div>
                <ul className="mt-2 list-disc pl-5 space-y-1">
                  {rulesErrors.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <div className="px-6 py-4 border-t border-white/10 flex items-center justify-between gap-3">
            <div className="text-sm text-white/60">
              {canConfirm ? "Ready to add item." : "Select required modifiers to continue."}
            </div>

            <button
              className="rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 transition px-5 py-3 text-sm font-semibold border border-emerald-500/30 disabled:opacity-60"
              disabled={!canConfirm}
              onClick={props.onConfirm}
            >
              {props.busy ? "Adding..." : "Add to order"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}