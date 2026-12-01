import { createRemoteJWKSet, jwtVerify } from 'jose';

const FORGE_JWKS_URL = 'https://forge.cdn.prod.atlassian-dev.net/.well-known/jwks.json';

export function createFitVerifier({ appId, jwks = createRemoteJWKSet(new URL(FORGE_JWKS_URL)) }) {
  if (!appId?.startsWith('ari:cloud:ecosystem::app/')) {
    throw new Error('A registered Forge app ID is required');
  }

  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, {
      audience: appId,
      issuer: 'forge/invocation-token',
    });
    if (payload.app?.id !== appId || typeof payload.app?.installationId !== 'string') {
      throw new Error('Forge invocation token has no trusted installation');
    }
    return { installationId: payload.app.installationId };
  };
}
