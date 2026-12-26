import * as fs from "node:fs";
import * as tls from "node:tls";
import { resolveCaPath } from "./searsearch-core.ts";

let applied = false;

/**
 * Trust our private CA inside the Pi process. Node 24 exposes
 * tls.setDefaultCACertificates(), which updates the default store used by
 * fetch/undici and https, so StrixFold and SearXNG work without requiring
 * NODE_EXTRA_CA_CERTS to be set before launch.
 */
export function trustPrivateCa(): string | undefined {
  if (applied) return undefined;
  const caPath = resolveCaPath();
  if (!caPath) return undefined;
  try {
    if (!fs.existsSync(caPath)) return undefined;
    const ca = fs.readFileSync(caPath, "utf8");
    const setDefault = (tls as unknown as { setDefaultCACertificates?: (certs: string[]) => void })
      .setDefaultCACertificates;
    if (typeof setDefault === "function") {
      const getCerts = (tls as unknown as { getCACertificates?: (type: string) => string[] }).getCACertificates;
      const existing = typeof getCerts === "function" ? getCerts("default") : [...tls.rootCertificates];
      if (!existing.includes(ca)) setDefault([...existing, ca]);
      applied = true;
      return caPath;
    }
    applied = true;
  } catch {
    // Never fail extension load because of CA setup.
    return undefined;
  }
  return caPath;
}
