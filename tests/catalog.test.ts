import assert from "node:assert/strict";
import test from "node:test";
import { getCatalog, resolveReferences } from "../app/services/catalog.server";

const preview = (url: string | null) => ({
  preview: { image: url ? { url } : null },
});
function variant(
  id: number,
  tracked: boolean,
  stock: number | null,
  policy = "DENY",
) {
  return {
    id: `gid://shopify/ProductVariant/${id}`,
    title: "Ivory",
    price: "24.00",
    inventoryQuantity: stock,
    inventoryPolicy: policy,
    inventoryItem: { tracked },
  };
}
function product(id: number, status = "ACTIVE", published = true) {
  return {
    id: `gid://shopify/Product/${id}`,
    title: "Ceramic vase",
    handle: "ceramic-vase",
    status,
    publishedAt: published ? "2020-01-01T00:00:00Z" : null,
    onlineStoreUrl: published
      ? "https://example.com/products/ceramic-vase"
      : null,
    featuredMedia: preview("https://cdn.shopify.com/product-cover.png"),
  };
}
function adminReturning(data: unknown) {
  const queries: string[] = [];
  return {
    queries,
    graphql: async (query: string) => {
      queries.push(query);
      return new Response(JSON.stringify({ data }));
    },
  };
}

test("catalog uses ready media previews and keeps active Online Store products only", async () => {
  const variants = [
    variant(1, false, 0),
    variant(2, true, 0),
    variant(3, true, 0, "CONTINUE"),
    variant(4, true, null),
  ];
  const admin = adminReturning({
    shop: { currencyCode: "KWD" },
    products: {
      nodes: [product(1), product(2, "DRAFT"), product(3, "ACTIVE", false)].map(
        (entry) => ({ ...entry, variants: { nodes: variants } }),
      ),
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  });
  const result = await getCatalog(admin, "");
  assert.equal(result.products.length, 1);
  assert.equal(
    result.products[0].imageUrl,
    "https://cdn.shopify.com/product-cover.png",
  );
  assert.deepEqual(
    result.products[0].variants.map((entry) => entry.available),
    [true, false, true, false],
  );
  assert.equal(
    result.currency,
    "KWD",
    "Admin base prices retain the shop currency",
  );
});

test("references prefer variant preview, fall back when preview is not ready, and allow untracked zero stock", async () => {
  const selected = {
    ...variant(1, false, 0),
    product: product(1),
    media: { nodes: [preview("https://cdn.shopify.com/variant.png")] },
  };
  const selection = [{ variantId: selected.id, quantity: 6 }];
  const admin = adminReturning({ nodes: [selected] });
  assert.deepEqual(await resolveReferences(admin, selection), [
    {
      ...selection[0],
      title: "Ceramic vase (Ivory)",
      imageUrl: "https://cdn.shopify.com/variant.png",
    },
  ]);
  selected.media.nodes = [preview(null)];
  assert.equal(
    (
      await resolveReferences(adminReturning({ nodes: [selected] }), selection)
    )[0].imageUrl,
    "https://cdn.shopify.com/product-cover.png",
  );
});

test("references reject insufficient tracked quantity, unpublished products, and missing ready previews", async () => {
  const selected = {
    ...variant(1, true, 1),
    product: product(1),
    media: { nodes: [preview("https://cdn.shopify.com/variant.png")] },
  };
  const selection = [{ variantId: selected.id, quantity: 2 }];
  await assert.rejects(
    resolveReferences(adminReturning({ nodes: [selected] }), selection),
    (error: unknown) => error instanceof Response && error.status === 409,
  );
  selected.inventoryItem.tracked = false;
  selected.product.publishedAt = null;
  await assert.rejects(
    resolveReferences(adminReturning({ nodes: [selected] }), selection),
    (error: unknown) => error instanceof Response && error.status === 409,
  );
  selected.product.publishedAt = "2020-01-01T00:00:00Z";
  selected.product.featuredMedia = preview(null);
  selected.media.nodes = [preview(null)];
  await assert.rejects(
    resolveReferences(adminReturning({ nodes: [selected] }), selection),
    (error: unknown) => error instanceof Response && error.status === 409,
  );
});

test("password-protected published products remain available and future publication is excluded", async () => {
  const published = {
    ...product(1),
    onlineStoreUrl: null,
    variants: { nodes: [variant(1, false, 0)] },
  };
  const scheduled = {
    ...product(2),
    publishedAt: new Date(Date.now() + 86400000).toISOString(),
    variants: { nodes: [variant(2, false, 0)] },
  };
  const malformed = {
    ...product(3),
    publishedAt: "invalid-date",
    variants: { nodes: [variant(3, false, 0)] },
  };
  const result = await getCatalog(
    adminReturning({
      shop: { currencyCode: "USD" },
      products: {
        nodes: [published, scheduled, malformed],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    }),
    "",
  );
  assert.deepEqual(
    result.products.map((p) => p.id),
    [published.id],
  );
  const selected = {
    ...variant(1, false, 0),
    product: published,
    media: { nodes: [] },
  };
  assert.equal(
    (
      await resolveReferences(adminReturning({ nodes: [selected] }), [
        { variantId: selected.id, quantity: 1 },
      ])
    ).length,
    1,
  );
  await assert.rejects(
    resolveReferences(
      adminReturning({ nodes: [{ ...selected, product: scheduled }] }),
      [{ variantId: selected.id, quantity: 1 }],
    ),
    (error: unknown) => error instanceof Response && error.status === 409,
  );
});
