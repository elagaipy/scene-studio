import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile(".env");
export const isDemo =
  process.env.DEMO_MODE === "true" && process.env.NODE_ENV !== "production";
if (process.env.NODE_ENV === "production" && process.env.DEMO_MODE === "true") {
  throw new Error("DEMO_MODE must be disabled in production.");
}
export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value)
    throw new Error(
      `Configure ${name} on the server before using this feature.`,
    );
  return value;
}
export const retentionMinutes = 15;
