import { z } from "zod";

export const createOrderSchema = z.object({
  tableId: z.number().int().positive(),
  orderType: z.enum(["DINE_IN", "TAKEAWAY", "DELIVERY", "BAR"]).optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
