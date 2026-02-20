"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { assertOk, setPosToken } from "@/lib/pos/auth-client";
import { clearSelectedTableId } from "@/lib/pos/pos-state";
import { PinNumpad } from "@/components/pos/PinNumpad";

type PinAuthResponse = {
  token: string;
  expiresAt: string;
  location: { id: number; code: string | null; name: string; timezone: string | null };
  terminal: { id: number; code: string | null; name: string; deviceType: string };
  user: { id: number; firstName: string; lastName: string; roleId: number };
};

async function pinLogin(locationCode: string, terminalCode: string, pinCode: string) {
  const res = await fetch("/api/auth/pin", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ locationCode, terminalCode, pinCode }),
  });

  return assertOk<PinAuthResponse>(res);
}

function onlyDigits(s: string) {
  return s.replace(/\D+/g, "");
}

export default function Page() {
  const router = useRouter();
  const sp = useSearchParams();

  const next = useMemo(() => {
    const n = sp.get("next");
    if (!n) return null;
    if (!n.startsWith("/")) return null;
    return n;
  }, [sp]);

  const [locationCode, setLocationCode] = useState("DEMO");
  const [terminalCode, setTerminalCode] = useState("POS-1");
  const [pinCode, setPinCode] = useState("1111");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pinMasked = useMemo(() => "•".repeat(pinCode.length), [pinCode.length]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (busy) return;

      if (e.key >= "0" && e.key <= "9") {
        setPinCode((p) => {
          if (p.length >= 6) return p;
          return p + e.key;
        });
        return;
      }

      if (e.key === "Backspace") {
        setPinCode((p) => p.slice(0, -1));
        return;
      }

      if (e.key === "Escape") {
        setPinCode("");
      }

      if (e.key === "Enter") {
        void onSubmit();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, locationCode, terminalCode, pinCode, next]);

  async function onSubmit() {
    setBusy(true);
    setError(null);

    try {
      const r = await pinLogin(locationCode.trim(), terminalCode.trim(), pinCode.trim());

      setPosToken(r.token);
      clearSelectedTableId();

      router.replace(next ?? "/pos");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-black text-white flex items-center justify-center px-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.04] p-6">
        <div className="text-sm text-white/60">POS Login</div>
        <div className="mt-1 text-xl font-semibold">Enter PIN</div>

        {error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100">
            {error}
          </div>
        )}

        <div className="mt-5 space-y-3">
          <label className="block">
            <div className="text-xs text-white/60">Location code</div>
            <input
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm"
              value={locationCode}
              onChange={(e) => setLocationCode(e.target.value)}
              autoComplete="off"
              disabled={busy}
            />
          </label>

          <label className="block">
            <div className="text-xs text-white/60">Terminal code</div>
            <input
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm"
              value={terminalCode}
              onChange={(e) => setTerminalCode(e.target.value)}
              autoComplete="off"
              disabled={busy}
            />
          </label>

          <label className="block">
            <div className="text-xs text-white/60">PIN</div>
            <input
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm tracking-widest"
              value={pinMasked}
              readOnly
              inputMode="none"
              autoComplete="off"
              onFocus={(e) => e.currentTarget.blur()}
            />
            <div className="mt-3">
              <PinNumpad
                value={pinCode}
                onChange={(v) => setPinCode(onlyDigits(v).slice(0, 6))}
                maxLength={6}
                disabled={busy}
              />
            </div>
          </label>

          <button
            className="mt-2 w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 transition px-4 py-3 text-sm font-semibold disabled:opacity-50"
            onClick={() => void onSubmit()}
            disabled={busy}
            type="button"
          >
            {busy ? "Signing in..." : "Sign in"}
          </button>

          {next ? <div className="text-xs text-white/50">After login: {next}</div> : null}
        </div>
      </div>
    </div>
  );
}