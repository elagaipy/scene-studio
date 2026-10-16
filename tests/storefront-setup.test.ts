import assert from "node:assert/strict";
import { test } from "node:test";
import type { ShopifyGlobal } from "@shopify/app-bridge-types";
import { publishedBlockStatus } from "../app/services/storefront-setup";

type Extensions = Awaited<ReturnType<ShopifyGlobal["app"]["extensions"]>>;
const block = (
  status: "active" | "available" | "unavailable",
  placements = true,
): Extensions => [
  {
    handle: "scene-stylist",
    type: "theme_app_extension",
    activations: [
      {
        handle: "scene-stylist",
        name: "Scene styling workspace",
        target: "section",
        status,
        activations: placements
          ? [
              {
                themeId: "gid://shopify/OnlineStoreTheme/1",
                target: "template--index/apps/block",
              },
            ]
          : [],
      },
    ],
  },
];

test("only our active block with a published placement is reported active", () => {
  assert.equal(publishedBlockStatus(block("active")), "active");
  assert.equal(publishedBlockStatus(block("active", false)), "unknown");
});

test("available or disabled blocks do not claim a working published placement", () => {
  assert.equal(publishedBlockStatus(block("available", false)), "not-added");
  assert.equal(publishedBlockStatus(block("unavailable")), "unavailable");
  assert.equal(publishedBlockStatus([]), "not-added");
});

test("unrelated admin and theme extensions cannot mark the Scene Studio block active", () => {
  const extensions = block("active");
  const activation = extensions[0].activations[0];
  if ("handle" in activation) activation.handle = "another-block";
  extensions.push({
    handle: "admin-action",
    type: "ui_extension",
    activations: [{ target: "admin.product-details.action.render" }],
  });
  assert.equal(publishedBlockStatus(extensions), "not-added");
});
