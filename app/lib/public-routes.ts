export function isLandingPath(pathname: string | null | undefined) {
  return pathname === "/" || Boolean(pathname?.startsWith("/landing-page"));
}

export function isMarketingPath(pathname: string | null | undefined) {
  return isLandingPath(pathname) || Boolean(pathname?.startsWith("/auth"));
}

export function isPublicAppPath(pathname: string | null | undefined) {
  if (isMarketingPath(pathname)) return true;
  if (!pathname) return false;
  return (
    pathname === "/cli/connect" ||
    pathname.startsWith("/documentation") ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/referrals/opt-out"
  );
}
