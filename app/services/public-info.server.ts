import { data } from "react-router";
import { publicIdentity } from "../../scripts/public-identity.mjs";

type PublicEnvironment = Record<string, string | undefined>;

export function publicPageInfo(
  request: Request,
  environment: PublicEnvironment,
  demoMode = false,
) {
  const identity = publicIdentity(environment);
  const demoPreview =
    demoMode &&
    environment.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname);

  return {
    available: identity.configured || demoPreview,
    draft: !identity.configured && demoPreview,
    publisherName: identity.configured ? identity.publisherName : null,
    supportEmail: identity.configured ? identity.supportEmail : null,
    supportHref: identity.configured ? identity.supportHref : null,
  };
}

export type PublicPageInfo = ReturnType<typeof publicPageInfo>;

export function publicPageResponse(
  request: Request,
  environment: PublicEnvironment,
  demoMode = false,
) {
  const info = publicPageInfo(request, environment, demoMode);
  return data(info, {
    status: info.available ? 200 : 503,
    headers: {
      "Cache-Control": "no-store",
      ...(!info.available || info.draft
        ? { "X-Robots-Tag": "noindex, nofollow" }
        : {}),
    },
  });
}
