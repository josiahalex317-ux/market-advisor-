export function isSameOriginRequest(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    const originUrl = new URL(origin);
    const configuredOrigin = process.env.PAPER_BOT_APP_ORIGIN;
    if (configuredOrigin) {
      return originUrl.origin === new URL(configuredOrigin).origin;
    }

    const forwardedHost = request.headers
      .get("x-forwarded-host")
      ?.split(",")[0]
      .trim();
    const host = forwardedHost || request.headers.get("host");
    const forwardedProtocol = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      .trim();
    const protocol = forwardedProtocol
      ? `${forwardedProtocol.replace(/:$/, "")}:`
      : new URL(request.url).protocol;

    return Boolean(
      host &&
      originUrl.host.toLowerCase() === host.toLowerCase() &&
      originUrl.protocol === protocol
    );
  } catch {
    return false;
  }
}
