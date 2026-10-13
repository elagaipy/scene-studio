import { randomBytes } from "node:crypto";

export function demoEnvironment(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: "development",
    DEMO_MODE: "true",
    DATABASE_URL: "file:./demo.sqlite",
    PRIVATE_STORAGE_PATH: "./storage/demo-private",
    SHOPIFY_API_KEY: "local-preview",
    SHOPIFY_API_SECRET: "local-preview",
    SHOPIFY_APP_URL: "http://localhost:3000",
    STOREFRONT_SESSION_SECRET: randomBytes(32).toString("hex"),
  };
}
