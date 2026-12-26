import * as tls from "node:tls";
import { readCaCert, resolveCaPath } from "./searsearch-core.ts";

/**
 * Trust our private CA inside the Pi process. Node 24 exposes
 * tls.setDefaultCACertificates(), which updates the default store used by
 * fetch/undici and https, so StrixFold and SearXNG work without requiring
 * NODE_EXTRA_CA_CERTS to be set before launch.
 *
 * The CA path is re-resolved on each call so a changed env var or path is
 * picked up on reload. Returns undefined when the TLS API is missing or the
 * cert is invalid.
 */
export function trustPrivateCa(): string | undefined {
  const caPath = resolveCaPath();
  if (!caPath) return undefined;
  const ca = readCaCert(caPath);
  if (!ca) return undefined;
  try {
    const setDefault = (tls as unknown as { setDefaultCACertificates?: (certs: string[]) => void })
      .setDefaultCACertificates;
    if (typeof setDefault !== "function") return undefined;
    const getCerts = (tls as unknown as { getCACertificates?: (type: string) => string[] }).getCACertificates;
    const existing = typeof getCerts === "function" ? getCerts("default") : [...tls.rootCertificates];
    if (!existing.includes(ca)) setDefault([...existing, ca]);
    return caPath;
  } catch {
    // Never fail extension load because of CA setup.
    return undefined;
  }
}
