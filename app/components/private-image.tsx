import { useEffect, useState } from "react";

export function loadPrivateImage(
  id: string,
  kind: "source" | "output",
  onReady: (url: string) => void,
  onUnavailable: () => void,
  fetcher: typeof fetch = fetch,
  objectUrls: Pick<typeof URL, "createObjectURL" | "revokeObjectURL"> = URL,
) {
  const abort = new AbortController();
  let objectUrl: string | undefined;
  // App Bridge authenticates same-origin fetch calls; native img requests do not
  // receive its session-token header. The server still checks shop and expiry.
  void fetcher(`/app/request-media/${id}?kind=${kind}`, {
    cache: "no-store",
    signal: abort.signal,
  })
    .then(async (response) => {
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("image/")
      )
        throw new Error("unavailable");
      const blob = await response.blob();
      if (abort.signal.aborted) return;
      objectUrl = objectUrls.createObjectURL(blob);
      onReady(objectUrl);
    })
    .catch(() => {
      if (!abort.signal.aborted) onUnavailable();
    });
  return () => {
    abort.abort();
    if (objectUrl) objectUrls.revokeObjectURL(objectUrl);
  };
}

export function PrivateImage({
  id,
  kind,
  alt,
}: {
  id: string;
  kind: "source" | "output";
  alt: string;
}) {
  const [image, setImage] = useState<{
    id: string;
    kind: "source" | "output";
    url?: string;
    unavailable?: boolean;
  }>();
  const current = image?.id === id && image.kind === kind ? image : undefined;
  useEffect(
    () =>
      loadPrivateImage(
        id,
        kind,
        (url) => setImage({ id, kind, url }),
        () => setImage({ id, kind, unavailable: true }),
      ),
    [id, kind],
  );
  if (current?.unavailable)
    return (
      <s-paragraph>This temporary image is no longer available.</s-paragraph>
    );
  return current?.url ? (
    <img
      src={current.url}
      alt={alt}
      width={1024}
      height={1024}
      style={{ maxWidth: "100%", height: "auto" }}
    />
  ) : (
    <s-spinner accessibilityLabel="Loading private image" />
  );
}
