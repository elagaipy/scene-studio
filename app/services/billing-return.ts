/** Called only after requireMerchant authenticates the request. */
export function authenticatedBillingReturnPath(
  request: Request,
  demo: boolean,
): string | null {
  const url = new URL(request.url);
  if (demo || !url.searchParams.has("plan_handle")) return null;
  // Preserve signed context, but never use its plan hint or a user-provided URL
  // to grant entitlement or choose the destination.
  return `/app/plans${url.search}`;
}
