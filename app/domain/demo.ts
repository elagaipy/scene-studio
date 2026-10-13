export const DEMO_SHOP_DOMAINS = [
  "demo.myshopify.com",
  "demo-second.myshopify.com",
] as const;
export function isDemoShop(domain: string): boolean {
  return (DEMO_SHOP_DOMAINS as readonly string[]).includes(domain);
}
