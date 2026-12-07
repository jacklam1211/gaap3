import { describe, expect, it } from 'vitest';
import {
  buildAad,
  decryptBytes,
  decryptJson,
  derivePasscodeKeys,
  encryptBytes,
  encryptJson,
  extractKeyFromUrlHash,
  extractSquadCodeAndKey,
  generateClientId,
  generateClientSquadCode,
  generateSquadKey,
  generatePasscodeSalt,
  importSquadKey,
  isValidSquadKeyString,
  unwrapSquadKey,
  wrapSquadKey,
} from '../e2ee';

describe('E2EE Web Crypto module', () => {
  it('generates and imports valid 256-bit squad keys and rejects invalid lengths', async () => {
    const { rawBase64Url, key } = await generateSquadKey();
    expect(isValidSquadKeyString(rawBase64Url)).toBe(true);
    expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });

    const reimported = await importSquadKey(rawBase64Url);
    expect(reimported.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });

    expect(isValidSquadKeyString('short')).toBe(false);
    expect(isValidSquadKeyString('not!valid!base64')).toBe(false);
    await expect(importSquadKey('AAAA')).rejects.toThrow();
  });

  it('encrypts and decrypts JSON with fresh IVs and enforces AAD & ciphertext integrity', async () => {
    const { key } = await generateSquadKey();
    const { key: wrongKey } = await generateSquadKey();
    const aad = buildAad('TOKYO26', 'expense', 'exp_123');
    const data = { item: 'Shinjuku Yakiniku', baseAmountMinor: 42500, splitMemberIds: ['m1', 'm2'] };

    const enc1 = await encryptJson(key, data, aad);
    const enc2 = await encryptJson(key, data, aad);
    expect(enc1.iv).not.toBe(enc2.iv);
    expect(enc1.payload).not.toBe(enc2.payload);

    const dec = await decryptJson<typeof data>(key, enc1, aad);
    expect(dec).toEqual(data);

    // Wrong key fails
    await expect(decryptJson(wrongKey, enc1, aad)).rejects.toThrow();

    // AAD mismatch (different squadCode, scope, or recordId) fails
    await expect(decryptJson(key, enc1, buildAad('OTHER99', 'expense', 'exp_123'))).rejects.toThrow();
    await expect(decryptJson(key, enc1, buildAad('TOKYO26', 'member', 'exp_123'))).rejects.toThrow();
    await expect(decryptJson(key, enc1, buildAad('TOKYO26', 'expense', 'exp_999'))).rejects.toThrow();

    // Tampered ciphertext fails
    const tampered = `${enc1.payload.slice(0, -2)}${enc1.payload.endsWith('AA') ? 'BB' : 'AA'}`;
    await expect(decryptJson(key, { payload: tampered, iv: enc1.iv }, aad)).rejects.toThrow();
  });

  it('encrypts and decrypts binary receipt bytes with AAD', async () => {
    const { key } = await generateSquadKey();
    const aad = buildAad('BBQ999', 'receipt', 'rcp_abc');
    const buf = new ArrayBuffer(5);
    const plain = new Uint8Array(buf);
    plain.set([137, 80, 78, 71, 13]);

    const enc = await encryptBytes(key, plain, aad);
    const dec = await decryptBytes(key, enc.dataBase64, enc.dataIv, aad);
    expect(Array.from(dec)).toEqual([137, 80, 78, 71, 13]);

    await expect(
      decryptBytes(key, enc.dataBase64, enc.dataIv, buildAad('BBQ999', 'receipt', 'rcp_other')),
    ).rejects.toThrow();
  });

  it('derives passcode keys via PBKDF2 + HKDF and wraps/unwraps squad key cleanly', async () => {
    const { rawBase64Url: squadKeyRaw } = await generateSquadKey();
    const salt = generatePasscodeSalt();
    const squadCode = 'TOKYO26';

    // Use smaller iteration count in unit test for fast CI while exercising exact PBKDF2+HKDF path
    const { authVerifier, wrapKey } = await derivePasscodeKeys('sashimi-2026', salt, squadCode, 10_000);
    const wrapped = await wrapSquadKey(squadKeyRaw, wrapKey, squadCode);

    // Same passcode + salt + squadCode recovers identical verifier and squad key
    const recovered = await derivePasscodeKeys('sashimi-2026', salt, squadCode, 10_000);
    expect(recovered.authVerifier).toBe(authVerifier);
    const unwrapped = await unwrapSquadKey(wrapped, recovered.wrapKey, squadCode);
    expect(unwrapped).toBe(squadKeyRaw);

    // Wrong passcode yields different authVerifier and fails unwrap
    const wrongPass = await derivePasscodeKeys('wrong-pass', salt, squadCode, 10_000);
    expect(wrongPass.authVerifier).not.toBe(authVerifier);
    await expect(unwrapSquadKey(wrapped, wrongPass.wrapKey, squadCode)).rejects.toThrow();

    // Different squadCode fails unwrap due to HKDF info + AAD domain separation
    const otherSquad = await derivePasscodeKeys('sashimi-2026', salt, 'OTHER99', 10_000);
    expect(otherSquad.authVerifier).not.toBe(authVerifier);
    await expect(unwrapSquadKey(wrapped, otherSquad.wrapKey, 'OTHER99')).rejects.toThrow();
  });

  it('extracts squadCode and key from URL fragments and bare codes', async () => {
    const { rawBase64Url } = await generateSquadKey();
    const url = `https://gaap3.pages.dev/s/tokyo26#k=${rawBase64Url}`;

    expect(extractKeyFromUrlHash(`#k=${rawBase64Url}`)).toBe(rawBase64Url);
    expect(extractKeyFromUrlHash(url)).toBe(rawBase64Url);
    expect(extractKeyFromUrlHash(rawBase64Url)).toBe(rawBase64Url);
    expect(extractKeyFromUrlHash('#k=invalid')).toBe('');

    expect(extractSquadCodeAndKey(url)).toEqual({ squadCode: 'TOKYO26', key: rawBase64Url });
    expect(extractSquadCodeAndKey('bbq999')).toEqual({ squadCode: 'BBQ999', key: '' });

    expect(generateClientSquadCode(8)).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    expect(generateClientId('exp')).toMatch(/^exp_[0-9a-f]{16}$/);
  });
});
