/**
 * Whether a CSPRNG (`crypto.getRandomValues`) is available — browser, node >= 20
 * global crypto, or a `require('crypto')` in commonjs. Used by KicadUuid to
 * generate version-4 random UUIDs the way boost's random_generator does.
 */
export const useCrypto: boolean =
	(typeof globalThis !== 'undefined' && typeof (globalThis as any).crypto?.getRandomValues === 'function');
