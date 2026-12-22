import "server-only";

import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const DEFAULT_TIMEOUT_MS = 10_000;
const blockedNetworks = new BlockList();

const IPV4_BLOCKED: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const IPV6_BLOCKED: Array<[string, number]> = [
  ["::", 8],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:2::", 48],
  ["2001:10::", 28],
  ["2001:20::", 28],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
];

for (const [network, prefix] of IPV4_BLOCKED) blockedNetworks.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of IPV6_BLOCKED) blockedNetworks.addSubnet(network, prefix, "ipv6");

function isPrivateIp(address: string) {
  const family = isIP(address);
  if (family === 4) return blockedNetworks.check(address, "ipv4");
  if (family === 6) return blockedNetworks.check(address, "ipv6");
  return false;
}

export async function validatePublicHttpsUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new Error("Invalid webhook URL.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid webhook URL.");
  }

  const hostname = url.hostname.startsWith("[") && url.hostname.endsWith("]")
    ? url.hostname.slice(1, -1)
    : url.hostname;

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local")
  ) {
    throw new Error("Webhook URL must use standard HTTPS on a public host.");
  }

  const addresses = isIP(hostname)
    ? [{ address: hostname }]
    : await lookup(hostname, { all: true, verbatim: true });

  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateIp(address))) {
    throw new Error("Webhook URL must resolve only to public addresses.");
  }

  return url.toString();
}

export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;
  return fetch(input, { ...init, signal, redirect: "error" });
}
