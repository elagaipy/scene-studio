(() => {
  if (window.SceneStudioWidget) {
    window.SceneStudioWidget.mount(document);
    return;
  }
  const instances = new Map();
  const init = async (root) => {
    if (instances.has(root)) return;
    root.dataset.ready = "true";
    const base = root.dataset.proxy || "/apps/scene-studio";
    if (!/^\/(?!\/)[a-zA-Z0-9/_-]+$/.test(base)) return;
    const lifecycle = new AbortController();
    let catalogRequest;
    let wake;
    let resetProgress = () => {};
    const destroy = () => {
      lifecycle.abort();
      catalogRequest?.abort();
      wake?.();
      resetProgress();
      instances.delete(root);
      delete root.dataset.ready;
    };
    instances.set(root, destroy);
    root.addEventListener("scene:destroy", destroy, {
      once: true,
      signal: lifecycle.signal,
    });
    const request = (path, options = {}) =>
      fetch(path, {
        credentials: "same-origin",
        ...options,
        signal: options.signal || lifecycle.signal,
      });
    const pause = (ms) =>
      new Promise((resolve) => {
        const timer = setTimeout(done, ms);
        function done() {
          clearTimeout(timer);
          wake = null;
          resolve();
        }
        wake = done;
      });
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
      cartPending = false,
      aiProviderLabel = "OpenAI",
      aiProvider = "openai",
      aiConfigVersion = 0,
      branding = { required: true, url: null };
    const url = (params) => `${base}?${new URLSearchParams(params)}`;
    const api = async (params, options) => {
      const response = await request(url(params), {
        cache: "no-store",
        credentials: "same-origin",
        ...options,
      });
      const type = response.headers.get("content-type") || "";
      const body = type.includes("json")
        ? await response.json()
        : { error: "Styling is temporarily unavailable. Try again later." };
      if (!response.ok)
        throw Object.assign(
          new Error(
            body.error ||
              body.message ||
              `Styling unavailable (${response.status}).`,
          ),
          { code: body.code },
        );
      return body;
    };
    const heading = el("h2", "", { "data-scene-heading": "" });
    const description = el("p", "", { "data-scene-description": "" });
    const credit = el("p", "", {
      class: "scene-branding",
      "data-scene-branding": "",
    });
    root.replaceChildren(heading, description);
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
    const consentText = el("span", "", { "data-scene-consent-text": "" });
    consentLabel.append(consent, consentText);
    controls.append(consentLabel);
    const disclosure = el("p", "", { class: "scene-muted scene-disclosure" }),
      processorText = el("span", "", { "data-scene-processor": "" }),
      privacyLink = el("a", "Read the privacy policy", {
        href: "https://scene-studio.online/privacy",
        target: "_blank",
        rel: "noopener noreferrer",
      });
    disclosure.append(processorText, " ", privacyLink);
    controls.append(
      el(
        "p",
        "Previews are illustrative. Shape, placement and scale may vary.",
        { class: "scene-muted" },
      ),
      disclosure,
    );
    const generate = el("button", "Generate a preview", {
        type: "submit",
        class: "scene-full",
        "data-scene-generate": "",
        disabled: "",
      }),
      preview = el("div", "", {
        class: "scene-preview",
        "aria-live": "polite",
      });
    controls.append(generate);
    const progress = el("div", "", { class: "scene-progress" }),
      progressArt = el("div", "", {
        class: "scene-progress-art",
        "aria-hidden": "true",
      }),
      progressText = el("p", "", {
        class: "scene-progress-title",
        role: "status",
        "aria-live": "polite",
        "aria-atomic": "true",
      }),
      progressSteps = el("div", "", {
        class: "scene-progress-steps",
        "aria-hidden": "true",
      });
    for (const shape of ["table", "vase", "cup", "plate", "spark"])
      progressArt.append(el("span", "", { class: `scene-art-${shape}` }));
    const stages = ["queued", "creating", "delivering"];
    const stageNodes = stages.map((stage) =>
      el(
        "span",
        root.dataset[`label${stage[0].toUpperCase() + stage.slice(1)}`] ||
          stage[0].toUpperCase() + stage.slice(1),
      ),
    );
    progressSteps.append(...stageNodes);
    progress.append(progressArt, progressText, progressSteps);
    progress.hidden = true;
    panel.append(progress, preview);
    const setStage = (stage) => {
      if (progress.dataset.stage === stage) return;
      progress.dataset.stage = stage;
      progress.hidden = false;
      preview.setAttribute("aria-busy", "true");
      const labels = {
        submitting:
          root.dataset.stageSubmitting || "Sending your preview request…",
        queued: root.dataset.stageQueued || "Your scene is in the queue",
        creating: demo
          ? root.dataset.stageDemo || "Preparing your sample scene"
          : root.dataset.stageCreating || "Creating your scene",
        delivering:
          root.dataset.stageDelivering || "Loading your finished preview…",
      };
      progressText.textContent = labels[stage];
      const current = stages.indexOf(stage);
      stageNodes.forEach((node, index) => {
        node.className =
          index === current
            ? "scene-stage-active"
            : index < current
              ? "scene-stage-complete"
              : "";
      });
    };
    resetProgress = () => {
      progress.hidden = true;
      delete progress.dataset.stage;
      progressText.textContent = "";
      preview.setAttribute("aria-busy", "false");
    };
    const loadPreview = (image, imageUrl) =>
      new Promise((resolve, reject) => {
        const timeout = setTimeout(() => failed(), 30000);
        const loaded = () => finish();
        const failed = () =>
          finish(
            new Error(
              root.dataset.previewLoadError ||
                "The preview could not load. Try again to retrieve your preview.",
            ),
          );
        const aborted = () =>
          finish(
            Object.assign(new Error("Aborted"), {
              name: "AbortError",
            }),
          );
        function finish(error) {
          clearTimeout(timeout);
          image.removeEventListener("load", loaded);
          image.removeEventListener("error", failed);
          lifecycle.signal.removeEventListener("abort", aborted);
          if (error) {
            image.remove();
            reject(error);
          } else resolve();
        }
        image.addEventListener("load", loaded, { once: true });
        image.addEventListener("error", failed, { once: true });
        lifecycle.signal.addEventListener("abort", aborted, { once: true });
        if (lifecycle.signal.aborted) aborted();
        else image.setAttribute("src", imageUrl);
      });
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
    root.append(credit);
    const appearance = () => {
      heading.textContent = root.dataset.heading || "Set your scene";
      description.textContent =
        root.dataset.description ??
        "Find your pieces. See them together. Bring your selection home.";
      description.hidden = !description.textContent;
      if (!polling)
        generate.textContent = root.dataset.buttonLabel || "Generate a preview";
      credit.hidden =
        branding.required === false && root.dataset.hideBranding === "true";
      const creditLabel = root.dataset.creditLabel || "Powered by Scene Studio";
      const creditUrl =
        typeof branding.url === "string" &&
        /^https:\/\/apps\.shopify\.com\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(
          branding.url,
        )
          ? branding.url
          : "https://scene-studio.online/";
      const creditLink = el("a", "", {
        href: creditUrl,
        target: "_blank",
        rel: "noopener noreferrer",
        "aria-label": creditLabel,
        title: creditLabel,
      });
      creditLink.append(
        el("img", "", {
          src: root.dataset.creditIconUrl || "/brand/scene-studio-icon.png",
          alt: "",
          width: "24",
          height: "24",
          loading: "lazy",
          decoding: "async",
        }),
      );
      credit.replaceChildren(creditLink);
      const storeName = root.dataset.storeName?.trim() || "this store";
      consentText.textContent = (
        root.dataset.consentTemplate ||
        "I agree to send this photo to [store name] to create a preview. Preview access expires after 15 minutes, and temporary images are automatically deleted."
      ).replace("[store name]", () => storeName);
      processorText.textContent = demo
        ? root.dataset.demoDisclosure ||
          "This sample workspace uses sample images. No photo or prompt is sent to an AI provider."
        : (
            root.dataset.providerDisclosure ||
            "Scene Studio sends your prompt, selected product images and any uploaded photo to [provider] to create the preview. Provider retention follows its own data policy, separately from app storage."
          ).replace("[provider]", () => aiProviderLabel);
      privacyLink.textContent =
        root.dataset.privacyLabel || "Read the privacy policy";
      root.style.setProperty("--scene-theme-ink", getComputedStyle(root).color);
      let ancestor = root;
      let surface;
      while (ancestor) {
        const background = getComputedStyle(ancestor).backgroundColor;
        if (background !== "rgba(0, 0, 0, 0)" && background !== "transparent") {
          surface = background;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      root.style.setProperty("--scene-theme-surface", surface || "Canvas");
    };
    root.addEventListener("scene:appearance", appearance, {
      signal: lifecycle.signal,
    });
    appearance();
    let formatter;
    let formattedCurrency;
    const money = (cents) => {
      if (formattedCurrency !== currency) {
        formatter = new Intl.NumberFormat(
          document.documentElement.lang || "en",
          { style: "currency", currency },
        );
        formattedCurrency = currency;
      }
      return formatter.format(cents / 100);
    };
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
      cart.disabled = !session || !selected.size || demo || busy;
      for (const input of [style, prompt, width, photo, consent])
        input.disabled = busy;
    };
    const load = async (append) => {
      catalogRequest?.abort();
      const activeRequest = new AbortController();
      catalogRequest = activeRequest;
      more.disabled = true;
      grid.setAttribute("aria-busy", "true");
      try {
        const result = await api(
          {
            intent: "catalog",
            q: search.value,
            ...(append && cursor ? { after: cursor } : {}),
          },
          { signal: activeRequest.signal },
        );
        if (activeRequest.signal.aborted || lifecycle.signal.aborted) return;
        currency = result.currency;
        const fragment = document.createDocumentFragment();
        for (const product of result.products) {
          const card = el("article", "", { class: "scene-product" });
          if (product.imageUrl) {
            const image = el("img", "", {
              src: product.imageUrl,
              alt: product.title,
              loading: "lazy",
              decoding: "async",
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
          select.value =
            product.variants.find((variant) => variant.available)?.id || "";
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
          fragment.append(card);
        }
        if (!result.products.length && !append)
          fragment.append(el("p", "No matching products. Try another search."));
        if (!append) grid.replaceChildren(fragment);
        else grid.append(fragment);
        cursor = result.pageInfo.endCursor;
        more.classList.toggle("scene-hidden", !result.pageInfo.hasNextPage);
        renderSelection();
      } catch (error) {
        if (error.name !== "AbortError") message(error.message, true);
      } finally {
        if (catalogRequest === activeRequest) {
          more.disabled = false;
          grid.setAttribute("aria-busy", "false");
        }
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
      if (polling || cartPending || !session || !selected.size) return;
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
      setStage("submitting");
      try {
        requestId = requestId || uid();
        const form = new FormData();
        form.set("session", session);
        form.set("requestId", requestId);
        form.set("aiProvider", aiProvider);
        form.set("aiConfigVersion", String(aiConfigVersion));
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
        if (lifecycle.signal.aborted || !root.isConnected) return;
        setStage("queued");
        message(
          demo
            ? "Creating a sample preview. No AI request or Shopify charge."
            : "Your preview is queued. You can keep browsing while it is created.",
        );
        const started = Date.now();
        while (
          !lifecycle.signal.aborted &&
          root.isConnected &&
          Date.now() - started < 4 * 60000
        ) {
          await pause(document.hidden ? 5000 : 1500);
          if (lifecycle.signal.aborted || !root.isConnected) return;
          const state = await api({
            intent: "status",
            job: result.jobId,
            token: result.token,
          });
          if (lifecycle.signal.aborted || !root.isConnected) return;
          if (state.status === "succeeded") {
            setStage("delivering");
            const image = el("img", "", {
              alt: "Illustrative styling preview of your selection",
              width: "1024",
              height: "1024",
            });
            image.hidden = true;
            preview.append(image);
            await loadPreview(
              image,
              url({
                intent: "image",
                job: result.jobId,
                token: result.token,
              }),
            );
            if (lifecycle.signal.aborted || !root.isConnected) return;
            image.hidden = false;
            preview.append(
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
          if (state.status === "running") setStage("creating");
          else if (state.status === "queued") setStage("queued");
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
        if (error.code === "AI_CONFIGURATION_CHANGED") {
          consent.checked = false;
          session = null;
          message(
            root.dataset.providerChanged ||
              "The image provider has changed. Refresh this page, review the updated privacy disclosure, and consent again before sending your photo.",
            true,
          );
          return;
        }
        if (error.name !== "AbortError") message(error.message, true);
      } finally {
        resetProgress();
        polling = false;
        generate.textContent = root.dataset.buttonLabel || "Generate a preview";
        renderSelection();
      }
    });
    cart.addEventListener("click", async () => {
      if (cartPending || polling || !session || !selected.size) return;
      if (demo) {
        message("Cart changes are disabled for the sample catalog.");
        return;
      }
      cartPending = true;
      renderSelection();
      try {
        const route =
          root.dataset.cartRoot || window.Shopify?.routes?.root || "/";
        const cartRoot = /^\/(?!\/)[a-zA-Z0-9/_-]*$/.test(route)
          ? `${route.replace(/\/$/, "")}/`
          : "/";
        const localized = await Promise.all(
          [...selected.values()].map(async (item) => {
            const response = await request(
              `${cartRoot}products/${encodeURIComponent(item.handle)}.js`,
            );
            if (!response.ok)
              throw new Error("A product is unavailable. Refresh the catalog.");
            const product = await response.json(),
              variant = product.variants.find(
                (v) => String(v.id) === item.variant.id.split("/").pop(),
              );
            if (!variant?.available)
              throw new Error(`${item.title} is no longer available.`);
            return { item, variant };
          }),
        );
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
        const response = await request(`${cartRoot}cart/add.js`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            items: [...selected].map(([variantId, item]) => ({
              id: variantId.split("/").pop(),
              quantity: item.quantity,
            })),
          }),
        });
        const result = await response.json();
        if (!response.ok)
          throw new Error(
            result.description || "Could not add your selection.",
          );
        message("Your selection was added to your bag.");
        const link = el("a", "View your bag", {
          class: "scene-cart-link",
          href: `${cartRoot}cart`,
        });
        panel.querySelector(".scene-cart-link")?.remove();
        panel.append(link);
      } catch (error) {
        if (error.name !== "AbortError") message(error.message, true);
      } finally {
        cartPending = false;
        renderSelection();
      }
    });
    const catalogLoad = load(false);
    try {
      const result = await api({ intent: "session" });
      session = result.token;
      demo = result.demo;
      branding = result.branding || { required: true, url: null };
      aiProviderLabel =
        result.aiProviderLabel === "Google Gemini" ? "Google Gemini" : "OpenAI";
      aiProvider = result.aiProvider === "gemini" ? "gemini" : "openai";
      aiConfigVersion =
        Number.isSafeInteger(result.aiConfigVersion) &&
        result.aiConfigVersion >= 0
          ? result.aiConfigVersion
          : 0;
      appearance();
      if (demo)
        message(
          "Sample catalog and sample images. Cart changes and AI charges are disabled.",
        );
      renderSelection();
      await catalogLoad;
    } catch (error) {
      if (error.name !== "AbortError") message(error.message, true);
    }
  };
  const roots = (scope) => [
    ...(scope.matches?.("[data-scene-stylist]") ? [scope] : []),
    ...scope.querySelectorAll("[data-scene-stylist]"),
  ];
  const mount = (scope = document) => {
    for (const [root, destroy] of instances) if (!root.isConnected) destroy();
    roots(scope).forEach(init);
  };
  const unmount = (scope) =>
    roots(scope).forEach((root) => instances.get(root)?.());
  window.SceneStudioWidget = { mount, unmount };
})();
