"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function OptOutClient({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">(
    "idle",
  );
  const optOut = async () => {
    setState("saving");
    const response = await fetch("/api/referrals/opt-out", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    setState(response.ok ? "done" : "error");
  };
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center justify-center">
      <Card className="w-full min-w-0">
        <CardHeader>
          <CardTitle>
            <h1 className="text-balance">Referral email preferences</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm leading-6 text-muted-foreground">
            {state === "done"
              ? "You will not receive additional Krythiq referral invitations at this address."
              : "Stop future Krythiq referral invitations to this email address."}
          </p>
          {state !== "done" ? (
            <Button
              className="h-11 w-full whitespace-normal sm:h-10 sm:w-auto"
              onClick={() => void optOut()}
              disabled={!token || state === "saving"}
            >
              {state === "saving" ? "Saving…" : "Stop referral emails"}
            </Button>
          ) : null}
          {state === "error" ? (
            <p role="alert" className="text-sm text-red-500">
              This link is invalid or expired.
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
