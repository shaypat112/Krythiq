import Image from "next/image";

import { cn } from "@/app/lib/utils";

export function BrandLogo({
  className,
  priority = false,
}: {
  className?: string;
  priority?: boolean;
}) {
  return (
    <span
      className={cn(
        "relative inline-block shrink-0",
        className,
      )}
    >
      <Image
        src="/krythiq-mark.png"
        alt=""
        fill
        loading={priority ? "eager" : undefined}
        sizes="48px"
        className="object-contain grayscale"
      />
    </span>
  );
}
