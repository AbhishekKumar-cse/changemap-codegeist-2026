import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { createFitVerifier } from '../src/auth.js';

const appId = 'ari:cloud:ecosystem::app/11111111-1111-1111-1111-111111111111';

test('verifies Forge issuer, audience, app ID, and installation', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const sign = (claims, audience = appId) => new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('forge/invocation-token')
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(privateKey);
  const verify = createFitVerifier({ appId, jwks: publicKey });
  const valid = await sign({ app: { id: appId, installationId: 'installation-1' } });
  assert.deepEqual(await verify(valid), { installationId: 'installation-1' });
  const wrongAudience = await sign({ app: { id: appId, installationId: 'installation-1' } }, 'wrong-audience');
  await assert.rejects(() => verify(wrongAudience));
  const wrongApp = await sign({ app: { id: 'wrong-app', installationId: 'installation-1' } });
  await assert.rejects(() => verify(wrongApp), /no trusted installation/);
});
