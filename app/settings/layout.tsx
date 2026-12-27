"use client";
import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  User,
  CreditCard,
  Webhook,
  Database,
  Users,
  Plug,
  BellRing,
  Mail,
  Coins,
  Terminal,
  Smartphone,
} from "lucide-react";
import { cn } from "../lib/utils";
import { SettingsProvider, useSettings } from "./profile/context";
import { glassControlClass } from "../lib/glass-surface";

const NAV_SECTIONS = [
  { id: "account", label: "Account", icon: User },
  { id: "billing", label: "Billing", icon: CreditCard },
  { id: "webhooks", label: "Webhooks", icon: Webhook },
  { id: "retention", label: "Data", icon: Database },
  { id: "teams", label: "Teams", icon: Users },
  { id: "integrations", label: "Integrations", icon: Plug },
  { id: "cli", label: "CLI", icon: Terminal },
  { id: "mobile", label: "Mobile Cloud", icon: Smartphone },
  { id: "email", label: "Email", icon: Mail },
  { id: "tokens", label: "Tokens", icon: Coins },
  { id: "notifications", label: "Notifications", icon: BellRing },
] as const;

export type SectionId = (typeof NAV_SECTIONS)[number]["id"];

function Sidebar({ active }: { active: SectionId }) {
  const { save, saving } = useSettings();
  const sections = NAV_SECTIONS;
  const glass = active === "billing";

  return (
    <aside className="section-sidebar clear-navigation sticky top-24 hidden w-56 shrink-0 flex-col bg-transparent sm:flex">
      <div className="px-3 pb-4"><p className="text-sm font-semibold">Settings</p><p className="mt-1 text-xs text-muted-foreground">Your account and workspace</p></div>
      <nav aria-label="Settings sections" className="flex-1 overflow-y-auto py-1">
        {sections.map(({ id, label, icon: Icon }) => (
          <Link
            key={id}
            href={`/settings?section=${id}`}
            aria-current={active === id ? "page" : undefined}
            className={cn(
              "group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-all",
              active === id
                ? glass
                  ? cn(glassControlClass, "text-accent-foreground")
                  : "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon
              className={cn(
                "h-4 w-4 shrink-0 transition-colors",
                active === id
                  ? "text-accent-foreground"
                  : "text-muted-foreground group-hover:text-foreground",
              )}
            />
            {label}
            {active === id && (
              <ChevronRight className="ml-auto h-3.5 w-3.5 text-muted-foreground" />
            )}
          </Link>
        ))}
      </nav>

      <div className="shrink-0 border-t border-border p-3">
        <button
          onClick={save}
          disabled={saving}
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-lg bg-foreground py-2 text-sm font-medium text-background",
            "transition-all hover:opacity-90 active:scale-[0.98]",
            "disabled:opacity-50 disabled:cursor-not-allowed",
          )}
        >
          {saving ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…
            </>
          ) : (
            <>
              <Check className="h-3.5 w-3.5" /> Save changes
            </>
          )}
        </button>
      </div>
    </aside>
  );
}

function MobileSettingsNav({ active }: { active: SectionId }) {
  const { save, saving } = useSettings();
  const router = useRouter();
  const sections = NAV_SECTIONS;

  return (
    <div className="mobile-sticky-nav clear-navigation sticky top-[4.25rem] z-20 -mx-4 mb-3 space-y-2 px-4 py-3 sm:hidden">
      <label className="block text-sm">
        <span className="mb-1.5 block font-medium">Settings</span>
        <select
          aria-label="Settings sections"
          className="h-11 w-full rounded-lg border border-border bg-background px-3 text-base"
          value={active}
          onChange={(event) => {
            router.push(`/settings?section=${event.target.value}`);
          }}
        >
          {sections.map(({ id, label }) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
      </label>
      <button
        onClick={save}
        disabled={saving}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-foreground text-sm font-medium text-background disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        {saving ? "Saving…" : "Save changes"}
      </button>
    </div>
  );
}

function SettingsInner({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();
  const { loading } = useSettings();

  const requestedSection = searchParams?.get("section");
  const active = NAV_SECTIONS.some((section) => section.id === requestedSection)
    ? requestedSection as SectionId
    : "account";

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-transparent">
        <div className="w-full max-w-2xl space-y-4"><Skeleton className="h-10 w-40" /><Skeleton className="h-72" /></div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "settings-surfaces flex min-h-[calc(100svh-9rem)] min-w-0 items-start gap-4 bg-transparent text-foreground sm:gap-8",
        active === "billing" && "settings-glass",
      )}
    >
      <Sidebar active={active} />
      <div className="min-w-0 flex-1">
        <MobileSettingsNav active={active} />

      <div className="px-1 py-2 pt-3 sm:px-0 sm:py-1">
        <div className="mx-auto max-w-5xl space-y-6">
          {children}
        </div>
      </div>
      </div>
    </div>
  );
}

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <SettingsProvider>
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-transparent">
            <div className="w-full max-w-2xl space-y-4"><Skeleton className="h-10 w-40" /><Skeleton className="h-72" /></div>
          </div>
        }
      >
        <SettingsInner>{children}</SettingsInner>
      </Suspense>
    </SettingsProvider>
  );
}
