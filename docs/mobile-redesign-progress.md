# Mobile redesign progress

This is the first slice of the mobile redesign, not a completed product-wide audit.

- The authenticated mobile shell has safe-area-aware navigation to Scan, Reports, Docs and Settings. Existing scan subnavigation and Mobile Cloud workflows remain in place.
- The landing page exposes a labeled example report and CLI preview on mobile. Its primary action and shared dark surfaces use neutral colors.
- Scan progress displays the reported stage rather than a percentage inferred from stage order.
- The existing web app manifest uses a black background and the viewport supports safe-area insets. The existing colored install icons remain; offline support has not been added or tested.

Dark tokens include background `#000000`, secondary surface `#0a0a0a`, card `#101010`, elevated surface `#171717`, interactive surface `#222222`, border `#292929`, strong border `#404040`, foreground `#f5f4f0`, and muted foreground `#a3a3a3`.

Remaining work includes a complete color and asset audit, a tested light theme (the current provider forces dark), redesigned mobile report and finding details, dashboard and onboarding improvements, accessible filtering sheets, PWA install icons and offline strategy, and real-provider workflow and accessibility testing. The existing dashboard redirects to account settings, so it is not presented as a mobile destination.
