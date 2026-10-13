import { isDemo } from "./config.server";
export type ProductReference = {
  variantId: string;
  title: string;
  imageUrl: string;
  quantity: number;
};
export type CatalogProduct = {
  id: string;
  title: string;
  handle: string;
  imageUrl: string | null;
  variants: { id: string; title: string; price: string; available: boolean }[];
};
type GraphqlClient = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};
const catalogQuery = `query SceneCatalog($query: String!, $after: String) {
  shop { id name currencyCode }
  products(first:20,query:$query,after:$after) {
    nodes {
      id title handle status publishedAt
      featuredMedia { preview { image { url altText } } }
      variants(first:20) {
        nodes { id title price inventoryQuantity inventoryPolicy inventoryItem { tracked } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;
const selectedQuery = `query SceneSelectedVariants($ids:[ID!]!) {
  nodes(ids:$ids) {
    ... on ProductVariant {
      id title inventoryQuantity inventoryPolicy inventoryItem { tracked }
      media(first:1) { nodes { preview { image { url } } } }
      product { id title status publishedAt featuredMedia { preview { image { url } } } }
    }
  }
}`;
export const identityQuery = `query SceneShopIdentity {shop {id name}}`;
async function query<T>(
  admin: GraphqlClient,
  operation: string,
  variables?: Record<string, unknown>,
): Promise<T> {
  const response = await admin.graphql(operation, { variables });
  const result = await response.json();
  if (!response.ok || result.errors?.length || !result.data)
    throw new Response("Catalog temporarily unavailable", { status: 503 });
  return result.data as T;
}
export const demoCatalog: CatalogProduct[] = [
  {
    id: "demo-tray",
    title: "Brushed brass serving tray",
    handle: "brass-tray",
    imageUrl: "/demo/tray.svg",
    variants: [
      {
        id: "gid://shopify/ProductVariant/1001",
        title: "Small",
        price: "24.00",
        available: true,
      },
      {
        id: "gid://shopify/ProductVariant/1002",
        title: "Large",
        price: "36.00",
        available: true,
      },
    ],
  },
  {
    id: "demo-cups",
    title: "Porcelain coffee cups",
    handle: "coffee-cups",
    imageUrl: "/demo/cups.svg",
    variants: [
      {
        id: "gid://shopify/ProductVariant/2001",
        title: "Set of four",
        price: "28.00",
        available: true,
      },
    ],
  },
  {
    id: "demo-vase",
    title: "Sculptural ceramic vase",
    handle: "ceramic-vase",
    imageUrl: "/demo/vase.svg",
    variants: [
      {
        id: "gid://shopify/ProductVariant/3001",
        title: "Ivory",
        price: "32.00",
        available: true,
      },
    ],
  },
  {
    id: "demo-plates",
    title: "Everyday stoneware plates",
    handle: "stoneware-plates",
    imageUrl: "/demo/plates.svg",
    variants: [
      {
        id: "gid://shopify/ProductVariant/4001",
        title: "Set of two",
        price: "18.00",
        available: true,
      },
    ],
  },
];
type RawMedia = { preview: { image: { url: string } | null } | null };
type RawVariant = {
  id: string;
  title: string;
  inventoryQuantity: number | null;
  inventoryPolicy: string;
  inventoryItem: { tracked: boolean };
};
type RawProductSummary = {
  id: string;
  title: string;
  status: string;
  publishedAt: string | null;
  featuredMedia: RawMedia | null;
};
type RawSelectedVariant = RawVariant & {
  media: { nodes: RawMedia[] };
  product: RawProductSummary;
};
function imageUrl(media: RawMedia | null | undefined): string | null {
  return media?.preview?.image?.url || null;
}
function isPublished(product: RawProductSummary): boolean {
  // A password-protected store can have published products with no public URL.
  const publishedAt = product.publishedAt
    ? Date.parse(product.publishedAt)
    : NaN;
  return (
    product.status === "ACTIVE" &&
    Number.isFinite(publishedAt) &&
    publishedAt <= Date.now()
  );
}
function hasStock(variant: RawVariant, quantity = 1): boolean {
  return (
    variant.inventoryPolicy === "CONTINUE" ||
    variant.inventoryItem.tracked === false ||
    (typeof variant.inventoryQuantity === "number" &&
      variant.inventoryQuantity >= quantity)
  );
}
export async function getCatalog(
  admin: GraphqlClient | null,
  search: string,
  after?: string,
) {
  if (isDemo && !admin)
    return {
      products: demoCatalog.filter((p) =>
        p.title.toLowerCase().includes(search.toLowerCase()),
      ),
      currency: "USD",
      pageInfo: { hasNextPage: false, endCursor: null as string | null },
    };
  if (!admin) throw new Response("Authentication required", { status: 401 });
  const term = search
    .trim()
    .slice(0, 100)
    .replace(/[\\"*():]/g, " ");
  type RawProduct = RawProductSummary & {
    handle: string;
    variants: { nodes: (RawVariant & { price: string })[] };
  };
  const result = await query<{
    shop: { currencyCode: string };
    products: {
      nodes: RawProduct[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  }>(admin, catalogQuery, {
    query: `status:active AND published_status:published${term ? ` AND title:*${term}*` : ""}`,
    after: after || null,
  });
  return {
    products: result.products.nodes.filter(isPublished).map((p) => ({
      id: p.id,
      title: p.title,
      handle: p.handle,
      imageUrl: imageUrl(p.featuredMedia),
      variants: p.variants.nodes.map((v) => ({
        id: v.id,
        title: v.title,
        price: v.price,
        available: hasStock(v),
      })),
    })),
    currency: result.shop.currencyCode,
    pageInfo: result.products.pageInfo,
  };
}
export async function resolveReferences(
  admin: GraphqlClient | null,
  selection: unknown,
): Promise<ProductReference[]> {
  if (!Array.isArray(selection) || selection.length < 1 || selection.length > 6)
    throw new Response("Select between one and six products.", { status: 400 });
  const items = selection.map((item) => {
    if (
      !item ||
      typeof item.variantId !== "string" ||
      !/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(item.variantId) ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 6
    )
      throw new Response("Invalid product selection", { status: 400 });
    return {
      variantId: item.variantId as string,
      quantity: item.quantity as number,
    };
  });
  if (new Set(items.map((i) => i.variantId)).size !== items.length)
    throw new Response("Duplicate variants are not allowed", { status: 400 });
  if (isDemo && !admin)
    return items.map((item) => {
      const product = demoCatalog.find((p) =>
        p.variants.some((v) => v.id === item.variantId),
      );
      if (!product) throw new Response("Product not found", { status: 400 });
      return { ...item, title: product.title, imageUrl: product.imageUrl! };
    });
  if (!admin) throw new Response("Authentication required", { status: 401 });
  const result = await query<{ nodes: (RawSelectedVariant | null)[] }>(
    admin,
    selectedQuery,
    { ids: items.map((i) => i.variantId) },
  );
  return items.map((item) => {
    const v = result.nodes.find((v) => v?.id === item.variantId);
    const image =
      imageUrl(v?.media.nodes[0]) || imageUrl(v?.product.featuredMedia);
    if (!v || !isPublished(v.product) || !image || !hasStock(v, item.quantity))
      throw new Response(
        "A selected product is unavailable. Update your selection.",
        { status: 409 },
      );
    return {
      ...item,
      title: `${v.product.title} (${v.title})`,
      imageUrl: image,
    };
  });
}
