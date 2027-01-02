"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { signInRedirect } from "@/app/lib/cli-session";
import { createClient } from "@/app/lib/supabase";
import { buildAuthHeaders } from "@/app/lib/http";
import { isMobileWorkspacePath } from "@/app/lib/mobile-workspace";
import {
  isLandingPath,
  isMarketingPath,
  isPublicAppPath,
} from "@/app/lib/public-routes";
import { TeamSwitcher } from "./TeamSwitcher";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BookOpen, FileSearch, FileText, Settings2, Bell, ChevronDown, Coins, UserRound } from "lucide-react";
import { formatTokens } from "@/app/lib/tokens";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DesktopRequired } from "./mobile/DesktopRequired";
import { BrandLogo } from "./BrandLogo";
import { SiteFooter } from "./SiteFooter";

const appLinks = [
  { href: "/scan", label: "Workspace", icon: FileSearch },
  { href: "/documentation", label: "Docs", icon: BookOpen },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

const mobileLinks = [
  { href: "/scan", label: "Scan", icon: FileSearch },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/documentation", label: "Docs", icon: BookOpen },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

type NotificationItem = {
  id: string;
  type: string;
  data: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
};

function getDisplayName(user: User) {
  const meta = user.user_metadata ?? {};
  return (
    meta.full_name || meta.name || meta.user_name || user.email || "Account"
  );
}

function getAvatarUrl(user: User) {
  const meta = user.user_metadata ?? {};
  return meta.avatar_url || meta.picture || null;
}

function formatNotificationTitle(type: string) {
  switch (type) {
    case "scan.completed":
      return "Scan completed";
    case "review.created":
      return "Review created";
    case "repository.published":
      return "Repository published";
    case "token.requested":
      return "Token request submitted";
    case "token.refund_requested":
      return "Token refund requested";
    case "token.approved":
      return "Token request approved";
    case "token.rejected":
      return "Token request rejected";
    case "team.joined":
      return "Team joined";
    case "repository.synced":
      return "GitHub projects updated";
    default:
      return type.replace(".", " ");
  }
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [tokenBalance, setTokenBalance] = useState<number | null>(null);

  const supabase = useMemo(() => createClient(), []);

  useEffect(() => {
    let mounted = true;

    const init = async () => {
      const { data } = await supabase.auth.getUser();
      if (mounted) {
        setUser(data.user ?? null);
        setLoading(false);
      }
    };

    init();

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null);
        setLoading(false);
      },
    );

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [supabase]);

  useEffect(() => {
    let mounted = true;

    const loadNotifications = async () => {
      if (!user) {
        setNotifications([]);
        return;
      }
      setNotifLoading(true);
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) {
        if (mounted) setNotifLoading(false);
        return;
      }
      const res = await fetch("/api/notifications", {
        headers: buildAuthHeaders(accessToken),
      });
      if (!mounted) return;
      if (res.ok) {
        const data = await res.json();
        setNotifications(data?.notifications ?? []);
      }
      setNotifLoading(false);
    };

    void loadNotifications();

    if (!user) return () => { mounted = false; };

    const channel = supabase
      .channel(`notifications:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        (payload) => {
          if (!mounted) return;
          if (payload.eventType === "INSERT") {
            const item = payload.new as NotificationItem;
            if (item.type.startsWith("social.")) return;
            setNotifications((current) => [item, ...current.filter((existing) => existing.id !== item.id)].slice(0, 10));
          } else if (payload.eventType === "UPDATE") {
            const item = payload.new as NotificationItem;
            if (item.type.startsWith("social.")) return;
            setNotifications((current) => current.map((existing) => existing.id === item.id ? item : existing));
          } else if (payload.eventType === "DELETE") {
            const deletedId = String(payload.old?.id ?? "");
            setNotifications((current) => current.filter((item) => item.id !== deletedId));
          }
        },
      )
      .subscribe();

    const refresh = () => void loadNotifications();
    window.addEventListener("notifications:updated", refresh);

    return () => {
      mounted = false;
      window.removeEventListener("notifications:updated", refresh);
      void supabase.removeChannel(channel);
    };
  }, [user, supabase]); // notifications are intentionally updated inside the realtime callback

  useEffect(() => {
    let mounted = true;
    const loadTokens = async () => {
      if (!user) {
        setTokenBalance(null);
        return;
      }
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken) return;
      const response = await fetch("/api/tokens", { headers: buildAuthHeaders(accessToken) });
      const payload = await response.json().catch(() => ({}));
      if (mounted && response.ok) setTokenBalance(Number(payload.balance));
    };
    void loadTokens();
    const refresh = () => void loadTokens();
    window.addEventListener("tokens:updated", refresh);
    return () => {
      mounted = false;
      window.removeEventListener("tokens:updated", refresh);
    };
  }, [user, supabase]);

  const displayName = user ? getDisplayName(user) : "";
  const avatarUrl = user ? getAvatarUrl(user) : null;
  const initials = displayName
    .split(" ")
    .filter((part: string) => part.length > 0)
    .map((part: string) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const signOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    setUser(null);
    router.replace("/");
    router.refresh();
  };

  const unreadCount = notifications.filter((item) => !item.read_at).length;
  const isLandingRoute = isLandingPath(pathname);
  const isMarketingRoute = isMarketingPath(pathname);
  const isPublicRoute = isPublicAppPath(pathname);

  const getNotificationLabel = (item: (typeof notifications)[number]) => {
    const repoName = item.data?.["repo_name"];
    const repoUrl = item.data?.["repo_url"];
    const requesterName = item.data?.["requesterName"];
    const company = item.data?.["company"];

    if (typeof repoName === "string" && repoName.length > 0) return repoName;
    if (typeof repoUrl === "string" && repoUrl.length > 0) return repoUrl;
    if (typeof requesterName === "string" && requesterName.length > 0) {
      return typeof company === "string" && company.length > 0
        ? `${requesterName} · ${company}`
        : requesterName;
    }
    if (typeof company === "string" && company.length > 0) return company;
    return "Activity update";
  };
  const getNotificationSeverity = (item: (typeof notifications)[number]) => {
    const sev = item.data?.["severity"];
    if (typeof sev === "string" && sev.length > 0) return sev;
    return "unknown";
  };

  const getNotificationIssues = (item: (typeof notifications)[number]) => {
    const issues = item.data?.["issues"];
    if (typeof issues === "number") return issues;
    if (typeof issues === "string") {
      const n = parseInt(issues, 10);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  };

  const markAllRead = async () => {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) return;
    const response = await fetch("/api/notifications", {
      method: "POST",
      headers: buildAuthHeaders(accessToken, {
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({ markAll: true }),
    });
    if (!response.ok) return;
    setNotifications((prev) =>
      prev.map((item) => ({
        ...item,
        read_at: item.read_at ?? new Date().toISOString(),
      })),
    );
  };

  useEffect(() => {
    if (loading || user || isPublicRoute || signingOut) return;
    router.replace(signInRedirect(pathname, window.location.search));
  }, [isPublicRoute, loading, router, signingOut, user]);

  if (isLandingRoute) return children;

  if (isMarketingRoute) {
    return (
      <div className="min-h-screen bg-transparent text-foreground transition-colors">
        <main>{children}</main>
        <SiteFooter />
      </div>
    );
  }

  if (loading && !isPublicRoute) {
    return (
      <div className="grid min-h-screen place-items-center bg-transparent" role="status" aria-label="Loading account">
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-foreground" />
          Loading your workspace…
        </div>
      </div>
    );
  }

  if (!user && !isPublicRoute) {
    return <div className="min-h-screen bg-transparent" />;
  }

  return (
    <DesktopRequired enabled={!isPublicRoute && !isMobileWorkspacePath(pathname)}>
    <div className={`min-h-dvh bg-transparent text-foreground transition-colors ${user && !isPublicRoute && isMobileWorkspacePath(pathname) ? "pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-0" : ""}`}>
      <a href="#main-content" className="sr-only z-[100] rounded-md bg-foreground px-4 py-2 text-background focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <header className="workspace-header sticky top-0 z-40 border-b border-white/[0.08] bg-transparent">
        <div className="mx-auto max-w-[1600px] px-4 py-2 sm:px-8 sm:py-3">
          <div className="flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Link href="/scan" aria-label="Krythiq security workspace" className="mr-3 flex shrink-0 items-center gap-2.5">
                <BrandLogo className="h-8 w-8 rounded-lg" priority /><span className="hidden text-base font-semibold tracking-tight lg:inline">Krythiq</span>
              </Link>
              {user ? <TeamSwitcher /> : null}
              <nav aria-label="Primary" className="workspace-navigation relative hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto px-0.5 py-1 text-sm text-muted-foreground sm:flex">

                {appLinks.map((link) => {
                  const active = pathname === link.href || pathname?.startsWith(`${link.href}/`);
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={active ? "page" :
                        undefined}
                      className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md px-2.5 py-1.5 transition-colors hover:bg-muted hover:text-foreground ${active ? "bg-accent font-medium text-accent-foreground" : ""}`}
                    >
                      <link.icon className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only sm:not-sr-only">{link.label}</span>
                    </Link>
                  );
                })}

              </nav>
            </div>

	            {!loading && user ? (
	              <div className="flex items-center gap-3">
                  <Link
                    href="/settings?section=tokens"
                    className="hidden h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium transition hover:bg-muted sm:inline-flex"
                    aria-label={tokenBalance === null ? "Loading Token balance" : formatTokens(tokenBalance)}
                  >
                    <Coins className="h-4 w-4 text-amber-500" />
                    <span>{tokenBalance === null ? "…" : tokenBalance.toLocaleString()}</span>
                    <span className="hidden text-muted-foreground sm:inline">Tokens</span>
                  </Link>
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <DropdownMenuTrigger asChild>
                        <button aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`} className="relative flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-foreground transition hover:bg-muted">
                      <Bell size={16} />
                      {unreadCount > 0 ? (
                        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] text-white">
                          {unreadCount}
                        </span>
                      ) : null}
                        </button>
                      </DropdownMenuTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      {unreadCount ? `${unreadCount} unread notifications` : "Notifications"}
                    </TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent
                    align="end"
                    className="w-72 bg-popover text-foreground"
                  >
                    <DropdownMenuLabel>Notifications</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {notifLoading ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">
                        Loading...
                      </div>
                    ) : notifications.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">
                        No notifications yet.
                      </div>
                    ) : (
                      <div className="max-h-64 overflow-auto">
                        {notifications.map((item) => (
                          <Link
                            key={item.id}
                            href={typeof item.data?.["href"] === "string" && String(item.data["href"]).startsWith("/") && !String(item.data["href"]).startsWith("//") ? String(item.data["href"]) : "/settings?section=notifications"}
                            className="block px-3 py-2 text-xs text-foreground transition hover:bg-muted"
                          >
                            <div className="font-medium">
                              {formatNotificationTitle(item.type)}
                            </div>
                            <div className="text-muted-foreground">
                              {getNotificationLabel(item)}
                            </div>
                            {item.type === "scan.completed" ? (
                              <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
                                {getNotificationSeverity(item)} severity ·{" "}
                                {getNotificationIssues(item)} issues
                              </div>
                            ) : null}
                            <div className="text-[10px] text-muted-foreground">
                              {new Date(item.created_at).toLocaleString()}
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={markAllRead} disabled={unreadCount === 0}>
                      Mark all read
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <DropdownMenuTrigger asChild>
                        <button aria-label="Open account menu" className="flex min-h-11 items-center gap-3 rounded-full border border-border bg-card px-2 py-1.5 text-sm text-foreground transition hover:bg-muted">
                      {avatarUrl ? (
                        <Image
                          src={avatarUrl}
                          alt={displayName}
                          width={28}
                          height={28}
                          unoptimized
                          className="h-7 w-7 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-foreground">
                          {initials || "U"}
                        </span>
                      )}
                      <span className="hidden sm:inline text-xs font-medium text-muted-foreground">
                        {displayName}
                      </span>
                      <ChevronDown className="hidden sm:inline h-3 w-3 text-muted-foreground ml-1" />
                        </button>
                      </DropdownMenuTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">Account and billing</TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent
                    align="end"
                    className="bg-popover text-foreground"
                  >
                    <DropdownMenuLabel>{displayName}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link href="/settings?section=account" className="flex items-center gap-2">
                        <UserRound className="h-4 w-4" />
                        Account settings
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={signOut}
                      className="text-red-500 hover:bg-red-500/10 hover:text-red-400 focus:bg-red-500/10 focus:text-red-400"
                    >
                      Sign out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <Button asChild size="sm" variant="outline">
                  <Link href="/auth">Sign in</Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="workspace-content mx-auto max-w-[1600px] px-4 py-4 sm:px-8 sm:py-8">{children}</main>
      <SiteFooter />
      {user && !isPublicRoute && isMobileWorkspacePath(pathname) ? (
        <nav aria-label="Mobile navigation" className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-50 grid grid-cols-4 border-t border-border bg-background/95 px-2 pt-1 backdrop-blur-xl sm:hidden">
          {mobileLinks.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname?.startsWith(`${href}/`);
            return (
              <Link key={href} href={href} aria-current={active ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium transition-colors ${active ? "text-foreground" : "text-muted-foreground"}`}>
                <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.7} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
    </DesktopRequired>
  );
}
