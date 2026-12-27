import { BlockList, isIP } from 'node:net';

export interface SSRFValidationResult {
  safe: boolean;
  reason?: string;
}

const closed = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) closed.addSubnet(net, prefix, 'ipv4');
// The last three carry an IPv4 address inside, which would have to be unpacked to be judged. No public site is reached through them.
for (const [net, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 9], ['ff00::', 8], ['64:ff9b::', 32], ['2002::', 16], ['2001::', 32]] as const) closed.addSubnet(net, prefix, 'ipv6');

/** Whether an address belongs to this computer, its network, or nobody in public. */
export function isPrivateIP(address: string): boolean {
  const kind = isIP(address);
  // BlockList judges ::ffff:a.b.c.d by its IPv4 rules.
  return kind !== 0 && closed.check(address, kind === 6 ? 'ipv6' : 'ipv4');
}

export function validateUrlForSSRF(url: string): SSRFValidationResult {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(url);
  } catch {
    return { safe: false, reason: 'Invalid URL' };
  }

  // Block file:// protocol
  if (parsedUrl.protocol === 'file:') {
    return { safe: false, reason: 'file:// protocol is not allowed' };
  }

  const hostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

  // Block localhost
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return { safe: false, reason: 'localhost is not allowed' };
  }

  // Block *.local domains
  if (hostname.endsWith('.local')) {
    return { safe: false, reason: '.local domains are not allowed' };
  }

  // Check for private IP ranges
  if (isPrivateIP(hostname)) {
    return { safe: false, reason: 'Private IP addresses are not allowed' };
  }

  return { safe: true };
}
