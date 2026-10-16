import { SaveBar } from "@shopify/app-bridge-react";
import { useCallback, useEffect, type RefObject } from "react";
import { useBeforeUnload, useBlocker, useNavigation } from "react-router";

/** One controlled save bar per merchant settings form; never used in local demos. */
export function MerchantSaveBar({
  id,
  enabled,
  dirty,
  formRef,
  onDiscard,
}: {
  id: string;
  enabled: boolean;
  dirty: boolean;
  formRef: RefObject<HTMLFormElement>;
  onDiscard: () => void;
}) {
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const shouldProtect = enabled && dirty;
  // App Bridge protects native admin navigation. React Router also needs a
  // blocker for app links, back/forward, and its programmatic navigation.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      shouldProtect &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    let active = true;
    // Ensure the bar is visible before requesting confirmation, even if a
    // route change happens immediately after the first edit.
    window.shopify.saveBar
      .show(id)
      .then(() => window.shopify.saveBar.leaveConfirmation())
      .then(
        () => {
          if (active) blocker.proceed();
        },
        () => {
          if (active) blocker.reset();
        },
      );
    return () => {
      active = false;
    };
  }, [blocker, id]);

  useBeforeUnload(
    useCallback(
      (event) => {
        if (!shouldProtect) return;
        event.preventDefault();
        event.returnValue = "";
      },
      [shouldProtect],
    ),
  );

  if (!enabled) return null;
  return (
    <SaveBar id={id} open={dirty}>
      <button
        variant="primary"
        disabled={busy}
        {...(busy ? { loading: true } : {})}
        onClick={() => formRef.current?.requestSubmit()}
      >
        Save
      </button>
      <button disabled={busy} onClick={onDiscard}>
        Discard
      </button>
    </SaveBar>
  );
}
