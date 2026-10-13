import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { EncryptedPrismaSessionStorage } from "./services/session-storage.server";
import prisma from "./db.server";
import { isDemo } from "./services/config.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY || (isDemo ? "local-preview" : ""),
  apiSecretKey:
    process.env.SHOPIFY_API_SECRET || (isDemo ? "local-preview" : ""),
  apiVersion: ApiVersion.October26,
  scopes: process.env.SCOPES?.split(","),
  appUrl:
    process.env.SHOPIFY_APP_URL || (isDemo ? "http://localhost:3000" : ""),
  authPathPrefix: "/auth",
  sessionStorage: new EncryptedPrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  future: {
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = ApiVersion.October26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
