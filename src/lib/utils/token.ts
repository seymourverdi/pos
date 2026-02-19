import crypto from "crypto";

export function createSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}
