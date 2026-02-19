import { z } from "zod";

export const pinLoginSchema = z.object({
  locationCode: z.string().min(1),
  terminalCode: z.string().min(1),
  pinCode: z.string().min(4).max(12),
});

export type PinLoginInput = z.infer<typeof pinLoginSchema>;
