(() => {
  const init = async (root) => {
    if (root.dataset.ready) return;
    root.dataset.ready = "true";
    const base = root.dataset.proxy || "/apps/scene-studio";
    if (!/^\/(?!\/)[a-zA-Z0-9/_-]+$/.test(base)) return;
    const el = (tag, text, attrs = {}) => {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else node.setAttribute(k, v);
      }
      return node;
    };
    const uid = () => crypto.randomUUID();
    const id = uid();
    const selected = new Map();
    let session,
      demo = false,
      currency = "USD",
      cursor = null,
      requestId = null,
      polling = false,
      cartPending = false;
    const url = (params) => `${base}?${new URLSearchParams(params)}`;
    const api = async (params, options) => {
      const response = await fetch(url(params), {
        cache: "no-store",
        credentials: "same-origin",
        ...options,
      });
      const type = response.headers.get("content-type") || "";
      const body = type.includes("json")
        ? await response.json()
        : { error: "Styling is temporarily unavailable. Try again later." };
      if (!response.ok)
        throw new Error(
          body.error ||
            body.message ||
            `Styling unavailable (${response.status}).`,
        );
      return body;
    };
    root.replaceChildren(
      el("p", "SCENE STUDIO", { class: "scene-eyebrow" }),
      el("h2", root.dataset.heading || "Set your scene"),
      el(
        "p",
        "Find your pieces. See them together. Bring your selection home.",
      ),
    );
    const notice = el("p", "", {
      class: "scene-notice scene-hidden",
      role: "status",
      "aria-live": "polite",
    });
    root.append(notice);
    const message = (text, error = false) => {
      notice.textContent = text;
      notice.className = `scene-notice${error ? " scene-error" : ""}`;
      notice.setAttribute("role", error ? "alert" : "status");
    };
    const columns = el("div", "", { class: "scene-columns" }),
      catalog = el("section"),
      panel = el("section", "", { class: "scene-panel" });
    columns.append(catalog, panel);
    root.append(columns);
    const searchForm = el("form", "", { class: "scene-search" }),
      searchWrap = el("div"),
      search = el("input", "", {
        type: "search",
        id: `scene-search-${id}`,
        maxlength: "100",
        placeholder: "Try trays, coffee cups, or a vase",
      });
    searchWrap.append(
      el("label", "Explore the catalog", { for: search.id }),
      search,
    );
    searchForm.append(searchWrap, el("button", "Search", { type: "submit" }));
    catalog.append(searchForm);
    const grid = el("div", "", { class: "scene-products" }),
      more = el("button", "Load more products", {
        type: "button",
        class: "scene-secondary scene-load scene-hidden",
      });
    catalog.append(grid, more);
    panel.append(el("h3", "Your selection"));
    const list = el("ul", "", { class: "scene-selection" }),
      empty = el("p", "Choose pieces from the catalog to begin.", {
        class: "scene-muted",
      }),
      total = el("p", "", { class: "scene-total" });
    panel.append(empty, list, total);
    const controls = el("form", "", { class: "scene-controls" });
    panel.append(controls);
    const field = (label, node) => {
      const box = el("div");
      node.id = `scene-${uid()}`;
      box.append(el("label", label, { for: node.id }), node);
      controls.append(box);
      return node;
    };
    const style = field(
      "Styling direction",
      el("select", "", { name: "style" }),
    );
    [
      ["minimal", "Quiet & minimal"],
      ["celebration", "An occasion to celebrate"],
      ["everyday", "Everyday hosting"],
    ].forEach(([v, t]) => style.append(el("option", t, { value: v })));
    const prompt = field(
      "What are you planning?",
      el("textarea", "", {
        name: "prompt",
        rows: "2",
        maxlength: "1200",
        placeholder: "A relaxed coffee gathering in natural light",
      }),
    );
    const width = field(
      "Table width (cm, optional)",
      el("input", "", {
        type: "number",
        name: "width",
        min: "20",
        max: "600",
        step: "1",
      }),
    );
    const photo = field(
      "Upload your table (optional)",
      el("input", "", {
        type: "file",
        name: "photo",
        accept: "image/jpeg,image/png,image/webp",
      }),
    );
    const consent = el("input", "", {
        type: "checkbox",
        name: "consent",
        value: "yes",
        id: `scene-consent-${id}`,
      }),
      consentLabel = el("label", "", {
        class: "scene-consent",
        for: consent.id,
      });
    consentLabel.append(
      consent,
      el(
        "span",
        "I agree to send this photo to OpenAI to create a preview. Preview access expires after 15 minutes, and temporary images are automatically deleted.",
      ),
    );
    controls.append(consentLabel);
    controls.append(
      el(
        "p",
        "Previews are illustrative. Shape, placement and scale may vary. OpenAI retention is governed by its data policy, separately from app storage.",
        { class: "scene-muted" },
      ),
    );
    const generate = el("button", "Generate a preview", {
        type: "submit",
        class: "scene-full",
        disabled: "",
      }),
      preview = el("div", "", {
        class: "scene-preview",
        "aria-live": "polite",
      });
    controls.append(generate);
    panel.append(preview);
    const cart = el("button", "Add selection to bag", {
      type: "button",
      class: "scene-secondary scene-full",
      disabled: "",
    });
    panel.append(
      cart,
      el(
        "p",
        "Catalog prices use the store currency. Market prices and availability are checked again before adding your selection to your bag.",
        { class: "scene-muted" },
      ),
    );
    const money = (cents) =>
      new Intl.NumberFormat(document.documentElement.lang || "en", {
        style: "currency",
        currency,
      }).format(cents / 100);
    const updateTotal = () => {
      let sum = 0;
      for (const item of selected.values())
        sum += Math.round(Number(item.variant.price) * 100) * item.quantity;
      total.textContent = selected.size ? `Estimated total: ${money(sum)}` : "";
    };
    const renderSelection = () => {
      list.replaceChildren();
      const busy = polling || cartPending;
      for (const [variantId, item] of selected) {
        const row = el("li"),
          quantity = el("input", "", {
            type: "number",
            min: "1",
            max: "6",
            value: String(item.quantity),
            "aria-label": `Quantity of ${item.title}`,
          }),
          remove = el("button", "Remove", {
            type: "button",
            class: "scene-secondary",
            "aria-label": `Remove ${item.title}`,
          });
        quantity.disabled = busy;
        remove.disabled = busy;
        quantity.addEventListener("input", () => {
          const q = Number(quantity.value);
          if (Number.isInteger(q) && q >= 1 && q <= 6) {
            item.quantity = q;
            requestId = null;
            updateTotal();
          }
        });
        quantity.addEventListener("change", () => {
          const q = Number(quantity.value);
          if (!Number.isInteger(q) || q < 1 || q > 6) {
            quantity.value = String(item.quantity);
            return;
          }
          item.quantity = q;
          requestId = null;
          updateTotal();
        });
        remove.addEventListener("click", () => {
          selected.delete(variantId);
          requestId = null;
          renderSelection();
        });
        row.append(
          el("span", `${item.title} · ${item.variant.title}`),
          quantity,
          remove,
        );
        list.append(row);
      }
      empty.hidden = selected.size > 0;
      updateTotal();
      generate.disabled = !session || !selected.size || busy;
      cart.disabled = !selected.size || demo || busy;
      for (const input of [style, prompt, width, photo, consent])
        input.disabled = busy;
    };
    const load = async (append) => {
      more.disabled = true;
      try {
        const result = await api({
          intent: "catalog",
          q: search.value,
          ...(append && cursor ? { after: cursor } : {}),
        });
        currency = result.currency;
        if (!append) grid.replaceChildren();
        for (const product of result.products) {
          const card = el("article", "", { class: "scene-product" });
          if (product.imageUrl) {
            const image = el("img", "", {
              src: product.imageUrl,
              alt: product.title,
              loading: "lazy",
              width: "400",
              height: "400",
            });
            card.append(image);
          }
          card.append(el("h4", product.title));
          const select = el("select", "", {
            "aria-label": `Variant of ${product.title}`,
          });
          for (const variant of product.variants) {
            const option = el("option", variant.title, { value: variant.id });
            option.disabled = !variant.available;
            select.append(option);
          }
          const price = el("p", "", { class: "scene-price" }),
            add = el("button", "Add to selection", {
              type: "button",
              class: "scene-secondary",
            });
          const setPrice = () => {
            const variant = product.variants.find((v) => v.id === select.value);
            price.textContent = variant
              ? money(Math.round(Number(variant.price) * 100))
              : "";
            add.disabled = !variant?.available;
          };
          select.addEventListener("change", setPrice);
          setPrice();
          add.addEventListener("click", () => {
            if (polling || cartPending) {
              message(
                "Wait for the current request before changing your selection.",
              );
              return;
            }
            if (selected.size >= 6 && !selected.has(select.value)) {
              message("Select up to six products for each scene.", true);
              return;
            }
            const variant = product.variants.find((v) => v.id === select.value);
            selected.set(variant.id, {
              title: product.title,
              handle: product.handle,
              variant,
              quantity: 1,
            });
            requestId = null;
            renderSelection();
            message(`${product.title} added to your selection.`);
          });
          card.append(select, price, add);
          grid.append(card);
        }
        if (!result.products.length && !append)
          grid.append(el("p", "No matching products. Try another search."));
        cursor = result.pageInfo.endCursor;
        more.classList.toggle("scene-hidden", !result.pageInfo.hasNextPage);
        renderSelection();
      } catch (error) {
        message(error.message, true);
      } finally {
        more.disabled = false;
      }
    };
    searchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      load(false);
    });
    more.addEventListener("click", () => load(true));
    for (const input of [style, prompt, width, photo, consent])
      input.addEventListener("change", () => {
        requestId = null;
      });
    controls.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (polling || cartPending) return;
      if (
        photo.files[0] &&
        (!consent.checked || photo.files[0].size > 6 * 1024 * 1024)
      ) {
        message(
          !consent.checked
            ? "Please consent before sending your photo."
            : "Please choose a photo smaller than 6 MB.",
          true,
        );
        return;
      }
      polling = true;
      renderSelection();
      generate.textContent = "Creating your preview…";
      preview.replaceChildren();
      try {
        requestId = requestId || uid();
        const form = new FormData();
        form.set("session", session);
        form.set("requestId", requestId);
        form.set(
          "selection",
          JSON.stringify(
            [...selected].map(([variantId, item]) => ({
              variantId,
              quantity: item.quantity,
            })),
          ),
        );
        form.set("style", style.value);
        form.set("prompt", prompt.value);
        form.set("width", width.value);
        if (photo.files[0]) form.set("photo", photo.files[0]);
        if (consent.checked) form.set("consent", "yes");
        const result = await api({}, { method: "POST", body: form });
        message(
          demo
            ? "Creating a sample preview. No AI request or Shopify charge."
            : "Your preview is queued. You can keep browsing while it is created.",
        );
        const started = Date.now();
        while (root.isConnected && Date.now() - started < 4 * 60000) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const state = await api({
            intent: "status",
            job: result.jobId,
            token: result.token,
          });
          if (state.status === "succeeded") {
            const image = el("img", "", {
              src: url({
                intent: "image",
                job: result.jobId,
                token: result.token,
              }),
              alt: "Illustrative styling preview of your selection",
              width: "1024",
              height: "1024",
            });
            preview.append(
              image,
              el(
                "p",
                demo
                  ? "Sample scene · not an AI generated result"
                  : "Your preview expires 15 minutes after submission.",
                { class: "scene-muted" },
              ),
            );
            message("Your preview is ready.");
            requestId = null;
            break;
          }
          if (["failed", "uncertain"].includes(state.status))
            throw new Error(state.message || "Preview could not be delivered.");
        }
        if (!preview.children.length)
          message(
            "Still processing. Keep this request reference for support: " +
              result.jobId,
            true,
          );
      } catch (error) {
        message(error.message, true);
      } finally {
        polling = false;
        generate.textContent = "Generate a preview";
        renderSelection();
      }
    });
    cart.addEventListener("click", async () => {
      if (cartPending || polling) return;
      if (demo) {
        message("Cart changes are disabled for the sample catalog.");
        return;
      }
      cartPending = true;
      renderSelection();
      try {
        const localized = [];
        for (const item of selected.values()) {
          const response = await fetch(
            `${window.Shopify?.routes?.root || "/"}products/${encodeURIComponent(item.handle)}.js`,
            { credentials: "same-origin" },
          );
          if (!response.ok)
            throw new Error("A product is unavailable. Refresh the catalog.");
          const product = await response.json(),
            variant = product.variants.find(
              (v) => String(v.id) === item.variant.id.split("/").pop(),
            );
          if (!variant?.available)
            throw new Error(`${item.title} is no longer available.`);
          localized.push({ item, variant });
        }
        if (
          localized.some(
            ({ item, variant }) =>
              Math.round(Number(item.variant.price) * 100) !== variant.price,
          )
        ) {
          for (const { item, variant } of localized)
            item.variant.price = String(variant.price / 100);
          renderSelection();
          message(
            "Prices were updated for your market. Review the total, then add your selection again.",
          );
          return;
        }
        const response = await fetch(
          `${window.Shopify?.routes?.root || "/"}cart/add.js`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({
              items: [...selected].map(([variantId, item]) => ({
                id: variantId.split("/").pop(),
                quantity: item.quantity,
              })),
            }),
          },
        );
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.description || "Could not add your selection.",
          );
        message("Your selection was added to your bag.");
        const link = el("a", "View your bag", {
          class: "scene-cart-link",
          href: `${window.Shopify?.routes?.root || "/"}cart`,
        });
        panel.append(link);
      } catch (error) {
        message(error.message, true);
      } finally {
        cartPending = false;
        renderSelection();
      }
    });
    try {
      const result = await api({ intent: "session" });
      session = result.token;
      demo = result.demo;
      if (demo)
        message(
          "Sample catalog and sample images. Cart changes and AI charges are disabled.",
        );
      await load(false);
    } catch (error) {
      message(error.message, true);
    }
  };
  const mount = () =>
    document.querySelectorAll("[data-scene-stylist]").forEach(init);
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
  document.addEventListener("shopify:section:load", mount);
})();
