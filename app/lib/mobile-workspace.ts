const MOBILE_WORKSPACE_PATHS = new Set([
  "/scan",
  "/settings",
  "/billing",
  "/buy-tokens",
  "/onboarding",
  "/teams/invitations/accept",
]);

export function isMobileWorkspacePath(pathname: string | null | undefined) {
  if (!pathname) return false;
  if (MOBILE_WORKSPACE_PATHS.has(pathname)) return true;
  if (pathname.startsWith("/scan/")) return true;
  if (pathname.startsWith("/reports")) return true;
  return false;
}

export function onboardingDestination(
  next: string | null | undefined,
  isMobile: boolean,
) {
  const requested =
    next?.startsWith("/") && !next.startsWith("//") ? next : null;
  if (requested && requested !== "/dashboard") return requested;
  return isMobile ? "/scan" : "/dashboard";
}
