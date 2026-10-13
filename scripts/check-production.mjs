import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile(".env");
if (process.env.NODE_ENV !== "production")
  throw new Error(
    "Set NODE_ENV=production for the production server. Use npm run dev:local for the demo.",
  );
if (process.env.DEMO_MODE === "true")
  throw new Error("DEMO_MODE cannot be used in production.");
const required = [
  "DATABASE_URL",
  "SHOPIFY_API_KEY",
  "SHOPIFY_API_SECRET",
  "SHOPIFY_APP_URL",
  "SHOPIFY_APP_HANDLE",
  "SHOPIFY_PARTNER_ORG_ID",
  "SHOPIFY_PARTNER_ACCESS_TOKEN",
  "SHOPIFY_PARTNER_APP_ID",
  "OPENAI_API_KEY",
  "OPENAI_IMAGE_MODEL",
  "SESSION_ENCRYPTION_KEY",
  "OPERATOR_PASSWORD_HASH",
  "OPERATOR_SESSION_SECRET",
  "STOREFRONT_SESSION_SECRET",
  "PRIVATE_STORAGE_PATH",
];
const missing = required.filter((key) => !process.env[key]);
if (missing.length)
  throw new Error("Missing production settings: " + missing.join(", "));
if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL))
  throw new Error("Production requires a separate PostgreSQL database.");
if (new URL(process.env.SHOPIFY_APP_URL).protocol !== "https:")
  throw new Error("SHOPIFY_APP_URL must use HTTPS.");
if (!/^[a-f0-9]{64}$/i.test(process.env.SESSION_ENCRYPTION_KEY))
  throw new Error("SESSION_ENCRYPTION_KEY must contain 64 hex characters.");
for (const key of ["OPERATOR_SESSION_SECRET", "STOREFRONT_SESSION_SECRET"])
  if (process.env[key].length < 32)
    throw new Error(key + " must be at least32 characters.");
if (process.env.SHOPIFY_NO_CHARGE_TESTING === "true")
  throw new Error("No-charge testing must be disabled for production.");
console.log(
  "Production settings checked. This does not verify external services.",
);
