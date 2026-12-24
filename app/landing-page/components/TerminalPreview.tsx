"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LandingGlare } from "./LandingGlass";
import styles from "../landing.module.css";

const commands = ["npm install -g krythiq@latest", "krythiq scan ."];

export function TerminalPreview() {
  const [status, setStatus] = useState("");

  async function copy(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setStatus(command);
    } catch {
      setStatus("Copy failed. Select the command to copy manually.");
    }
  }

  return (
    <div className={styles.laptop}>
      <div
        className={`${styles.laptopLid} border-white/15 bg-black/30 backdrop-blur-2xl`}
      >
        <LandingGlare radius="10px">
          <Card
            className={`${styles.terminal} w-full border border-white/15 bg-black/20 ring-0 backdrop-blur-2xl`}
          >
            <div className="flex items-center gap-3 border-b border-white/10 px-3 py-2 text-xs text-muted-foreground">
              <span className="flex gap-1.5" aria-hidden="true">
                <span className="size-2 rounded-full bg-[#ff6058]/80" />
                <span className="size-2 rounded-full bg-[#ffbd2e]/80" />
                <span className="size-2 rounded-full bg-[#28c840]/80" />
              </span>
              <span>Terminal · demo-app</span>
            </div>
            <CardContent className="space-y-1 px-3 py-3 font-mono text-xs leading-relaxed">
              {commands.map((command) => (
                <div
                  key={command}
                  className="group flex min-w-0 items-center justify-between gap-1"
                >
                  <p className={styles.terminalCommand}>
                    <span className="text-[#bfa3e9]" aria-hidden="true">
                      ${" "}
                    </span>
                    <code>{command}</code>
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="shrink-0 text-white/70 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={`Copy ${command}`}
                    onClick={() => copy(command)}
                  >
                    {status === command ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </Button>
                </div>
              ))}
              <span className="sr-only" role="status">
                {commands.includes(status) ? "Copied to clipboard" : status}
              </span>
            </CardContent>
          </Card>
        </LandingGlare>
      </div>
    </div>
  );
}
