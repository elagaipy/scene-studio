import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { publicIdentity } from "./public-identity.mjs";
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
  "PUBLIC_PUBLISHER_NAME",
  "PUBLIC_SUPPORT_EMAIL",
];
const missing = required.filter((key) => !process.env[key]);
if (missing.length)
  throw new Error("Missing production settings: " + missing.join(", "));
if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL))
  throw new Error("Production requires a separate PostgreSQL database.");
if (!publicIdentity(process.env).configured)
  throw new Error(
    "Set a valid PUBLIC_PUBLISHER_NAME and PUBLIC_SUPPORT_EMAIL before production startup.",
  );
if (new URL(process.env.SHOPIFY_APP_URL).protocol !== "https:")
  throw new Error("SHOPIFY_APP_URL must use HTTPS.");
if (process.env.APP_DOMAIN) {
  const domain = process.env.APP_DOMAIN;
  const labels = domain.split(".");
  if (
    domain.length > 253 ||
    labels.length < 2 ||
    labels.some(
      (label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
    ) ||
    !/[a-z]/i.test(labels.at(-1))
  )
    throw new Error(
      "APP_DOMAIN must be a DNS hostname without a scheme, port, path or whitespace.",
    );
  if (
    domain.toLowerCase() !==
    new URL(process.env.SHOPIFY_APP_URL).hostname.toLowerCase()
  )
    throw new Error("APP_DOMAIN must match the hostname in SHOPIFY_APP_URL.");
}
if (!/^[a-f0-9]{64}$/i.test(process.env.SESSION_ENCRYPTION_KEY))
  throw new Error("SESSION_ENCRYPTION_KEY must contain 64 hex characters.");
if (!/^[a-f0-9]{48}:[a-f0-9]{128}$/i.test(process.env.OPERATOR_PASSWORD_HASH))
  throw new Error(
    "OPERATOR_PASSWORD_HASH must be generated with npm run hash-password.",
  );
for (const key of ["OPERATOR_SESSION_SECRET", "STOREFRONT_SESSION_SECRET"])
  if (process.env[key].length < 32)
    throw new Error(key + " must be at least 32 characters.");
if (process.env.SHOPIFY_NO_CHARGE_TESTING === "true")
  throw new Error("No-charge testing must be disabled for production.");
const privateStorage = process.env.PRIVATE_STORAGE_PATH;
if (!isAbsolute(privateStorage))
  throw new Error(
    "PRIVATE_STORAGE_PATH must be an absolute path in production.",
  );
for (const publicRoot of ["public", "build/client"]) {
  const within = relative(resolve(publicRoot), resolve(privateStorage));
  if (
    within === "" ||
    (!within.startsWith(`..${sep}`) && within !== ".." && !isAbsolute(within))
  )
    throw new Error(
      "Private image storage cannot be inside a public asset directory.",
    );
}
try {
  mkdirSync(privateStorage, { recursive: true, mode: 0o700 });
  accessSync(privateStorage, constants.R_OK | constants.W_OK);
} catch {
  throw new Error(
    "PRIVATE_STORAGE_PATH must be a readable, writable persistent directory.",
  );
}
console.log(
  "Production settings checked. This does not verify external services.",
);
