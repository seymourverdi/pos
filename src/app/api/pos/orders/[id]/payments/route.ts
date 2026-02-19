import { NextResponse } from "next/server";
import { Prisma, PaymentMethod, PaymentStatus, OrderStatus, ShiftStatus } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import { requireAuth } from "@/server/api/auth";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type CreatePaymentBody = {
  amount: string | number;
  tipAmount?: string | number;
  paymentMethod: PaymentMethod | string;
};

function parseId(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value <= 0) return null;
    return value;
  }
  if (typeof value === "string") {
    const n = Number(value.trim());
    if (!Number.isInteger(n) || n <= 0) return null;
    return n;
  }
  return null;
}

function parseDecimal(value: unknown, allowZero: boolean): Prisma.Decimal | null {
  if (value === null || value === undefined) return allowZero ? new Prisma.Decimal(0) : null;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (!allowZero && value <= 0) return null;
    if (allowZero && value < 0) return null;
    return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  }

  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return allowZero ? new Prisma.Decimal(0) : null;
    try {
      const d = new Prisma.Decimal(s).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      if (!allowZero && d.lte(0)) return null;
      if (allowZero && d.lt(0)) return null;
      return d;
    } catch {
      return null;
    }
  }

  return null;
}

function isPaymentMethod(x: unknown): x is PaymentMethod {
  return typeof x === "string" && Object.values(PaymentMethod).includes(x as PaymentMethod);
}

function d2(value: Prisma.Decimal) {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

async function getOpenShiftId(tx: Prisma.TransactionClient, auth: any): Promise<number | null> {
  if (typeof auth?.shiftId === "number" && Number.isInteger(auth.shiftId) && auth.shiftId > 0) {
    return auth.shiftId;
  }

  const shift = await tx.shift.findFirst({
    where: {
      locationId: auth.locationId,
      terminalId: auth.terminalId,
      userId: auth.userId,
      status: ShiftStatus.OPEN,
    },
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });

  return shift?.id ?? null;
}

async function calcPaidAndRemaining(tx: Prisma.TransactionClient, orderId: number, totalAmount: Prisma.Decimal) {
  const approved = await tx.payment.aggregate({
    where: { orderId, status: PaymentStatus.APPROVED },
    _sum: { amount: true },
  });

  const paid = approved._sum.amount ?? new Prisma.Decimal(0);
  const remaining = totalAmount.sub(paid);

  return {
    paid: d2(paid),
    remaining: d2(remaining.lt(0) ? new Prisma.Decimal(0) : remaining),
  };
}

export async function GET(req: Request, ctx: RouteContext) {
  try {
    const auth = await requireAuth(req);

    const { id: idParam } = await ctx.params;
    const orderId = parseId(idParam);
    if (!orderId) return NextResponse.json({ error: "Invalid order id" }, { status: 400 });

    const order = await prisma.order.findFirst({
      where: { id: orderId, locationId: auth.locationId },
      select: {
        id: true,
        status: true,
        totalAmount: true,
      },
    });

    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

    const payments = await prisma.payment.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        amount: true,
        tipAmount: true,
        paymentMethod: true,
        status: true,
        paidAt: true,
        createdAt: true,
      },
    });

    const { paid, remaining } = await calcPaidAndRemaining(prisma, order.id, order.totalAmount);

    return NextResponse.json(
      {
        ok: true as const,
        payments: payments.map((p) => ({
          id: p.id,
          amount: d2(p.amount).toString(),
          tipAmount: d2(p.tipAmount).toString(),
          paymentMethod: p.paymentMethod,
          status: p.status,
          paidAt: p.paidAt ? p.paidAt.toISOString() : null,
          createdAt: p.createdAt.toISOString(),
        })),
        summary: {
          totalAmount: d2(order.totalAmount).toString(),
          paidAmount: paid.toString(),
          remainingAmount: remaining.toString(),
          orderStatus: order.status,
        },
      },
      { status: 200 }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error";
    const status = message.toLowerCase().includes("unauthorized") ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST(req: Request, ctx: RouteContext) {
  try {
    const auth = await requireAuth(req);

    const { id: idParam } = await ctx.params;
    const orderId = parseId(idParam);
    if (!orderId) return NextResponse.json({ error: "Invalid order id" }, { status: 400 });

    let body: CreatePaymentBody;
    try {
      body = (await req.json()) as CreatePaymentBody;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (!isPaymentMethod(body.paymentMethod)) {
      return NextResponse.json({ error: "Invalid paymentMethod" }, { status: 400 });
    }

    const amount = parseDecimal(body.amount, false);
    const tipAmount = parseDecimal(body.tipAmount ?? "0", true);

    if (!amount) return NextResponse.json({ error: "amount must be a positive decimal" }, { status: 400 });
    if (!tipAmount) return NextResponse.json({ error: "tipAmount must be a non-negative decimal" }, { status: 400 });

    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, locationId: auth.locationId },
        select: {
          id: true,
          status: true,
          totalAmount: true,
          terminalId: true,
          shiftId: true,
        },
      });

      if (!order) return { ok: false as const, status: 404, message: "Order not found" };
      if (order.status === OrderStatus.VOIDED) return { ok: false as const, status: 409, message: "Order is voided" };

      const shiftId = (await getOpenShiftId(tx, auth)) ?? order.shiftId;
      if (!shiftId) return { ok: false as const, status: 409, message: "No open shift" };

      const terminalId = auth.terminalId ?? order.terminalId;
      if (!terminalId) return { ok: false as const, status: 409, message: "Missing terminal" };

      const created = await tx.payment.create({
        data: {
          orderId: order.id,
          shiftId,
          terminalId,
          amount: d2(amount),
          tipAmount: d2(tipAmount),
          paymentMethod: body.paymentMethod as PaymentMethod,
          provider: null,
          transactionId: null,
          status: PaymentStatus.APPROVED,
          paidAt: new Date(),
        },
        select: { id: true },
      });

      const { paid, remaining } = await calcPaidAndRemaining(tx, order.id, order.totalAmount);

      let nextStatus: OrderStatus = order.status;
      if (remaining.lte(0)) nextStatus = OrderStatus.PAID;
      else if (paid.gt(0) && order.status === OrderStatus.OPEN) nextStatus = OrderStatus.PARTIALLY_PAID;

      if (nextStatus !== order.status) {
        await tx.order.update({
          where: { id: order.id },
          data: { status: nextStatus },
          select: { id: true },
        });
      }

      return {
        ok: true as const,
        paymentId: created.id,
        orderStatus: nextStatus,
        paidAmount: paid.toString(),
        remainingAmount: remaining.toString(),
        totalAmount: d2(order.totalAmount).toString(),
      };
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.status });
    }

    return NextResponse.json(
      {
        ok: true as const,
        paymentId: result.paymentId,
        orderStatus: result.orderStatus,
        summary: {
          totalAmount: result.totalAmount,
          paidAmount: result.paidAmount,
          remainingAmount: result.remainingAmount,
        },
      },
      { status: 200 }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error";
    const status = message.toLowerCase().includes("unauthorized") ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}