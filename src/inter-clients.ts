/**
 * Provedores de token do Inter: leitura sempre; escrita só com WRITE_LEVEL=high (C14).
 * Os dois compartilham UM limitador, para que somados nunca passem da cota do Inter (C15).
 */
import type { Config } from "./config.js";
import { READ_SCOPES, WRITE_SCOPES } from "./constants.js";
import { type TokenProvider, type TokenProviderDeps, createTokenLimiter, createTokenProvider } from "./inter-auth.js";

export interface InterAuth {
  auth: TokenProvider;
  writeAuth: TokenProvider | undefined;
}

export function createInterAuth(
  deps: Omit<TokenProviderDeps, "scopes" | "limiter" | "config"> & { config: TokenProviderDeps["config"] & Pick<Config, "writeLevel"> }
): InterAuth {
  const limiter = createTokenLimiter();
  const auth = createTokenProvider({ ...deps, scopes: READ_SCOPES, limiter });
  const writeAuth = deps.config.writeLevel === "high" ? createTokenProvider({ ...deps, scopes: WRITE_SCOPES, limiter }) : undefined;
  return { auth, writeAuth };
}
