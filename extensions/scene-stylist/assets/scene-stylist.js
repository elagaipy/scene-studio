(() => {
  if (window.SceneStudioLoader) {
    window.SceneStudioLoader.mount(document);
    return;
  }
  const source = document.currentScript?.src;
  const watched = new Map();
  let runtime;
  const roots = (scope) => [
    ...(scope.matches?.("[data-scene-stylist]") ? [scope] : []),
    ...scope.querySelectorAll("[data-scene-stylist]"),
  ];
  const load = (root) => {
    if (window.SceneStudioWidget) return Promise.resolve();
    if (!runtime) {
      runtime = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src =
          root.dataset.runtimeUrl ||
          new URL("scene-stylist-runtime.js", source).href;
        script.async = true;
        script.onload = () =>
          window.SceneStudioWidget
            ? resolve()
            : reject(new Error("Widget unavailable"));
        script.onerror = () => {
          script.remove();
          reject(new Error("Widget unavailable"));
        };
        document.head.append(script);
      }).catch((error) => {
        runtime = null;
        throw error;
      });
    }
    return runtime;
  };
  const activate = (root) => {
    observer?.unobserve(root);
    load(root)
      .then(() => {
        if (root.isConnected && watched.has(root))
          window.SceneStudioWidget.mount(root);
      })
      .catch(() => {
        if (
          !root.isConnected ||
          !watched.has(root) ||
          root.querySelector("[data-scene-load-error]")
        )
          return;
        const message = document.createElement("p");
        message.dataset.sceneLoadError = "";
        message.setAttribute("role", "status");
        message.textContent =
          root.dataset.loadError ||
          "The styling workspace could not load. Refresh the page to try again.";
        root.append(message);
      });
  };
  const observer =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) =>
            entries.forEach((entry) => {
              if (entry.isIntersecting) activate(entry.target);
            }),
          { rootMargin: "200px" },
        )
      : null;
  const unmount = (scope) =>
    roots(scope).forEach((root) => {
      observer?.unobserve(root);
      watched.get(root)?.();
      watched.delete(root);
      window.SceneStudioWidget?.unmount(root);
    });
  const mount = (scope = document) => {
    for (const root of watched.keys()) if (!root.isConnected) unmount(root);
    roots(scope).forEach((root) => {
      if (watched.has(root)) return;
      const start = () => activate(root);
      const stop = () => unmount(root);
      root.addEventListener("focusin", start);
      root.addEventListener("pointerdown", start);
      root.addEventListener("scene:destroy", stop);
      watched.set(root, () => {
        root.removeEventListener("focusin", start);
        root.removeEventListener("pointerdown", start);
        root.removeEventListener("scene:destroy", stop);
      });
      if (observer && !window.Shopify?.designMode) observer.observe(root);
      else activate(root);
    });
  };
  window.SceneStudioLoader = { mount, unmount };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", () => mount(), {
      once: true,
    });
  else mount();
  document.addEventListener("shopify:section:load", (event) =>
    mount(event.target),
  );
  document.addEventListener("shopify:section:unload", (event) =>
    unmount(event.target),
  );
})();
