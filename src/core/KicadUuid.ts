/**
 * KIID — KiCad unique ID, TS port of include/kiid.h + common/kiid.cpp.
 *
 * A KIID is a 16-byte RFC 4122 UUID plus a legacy-timestamp encoding: KiCad
 * boards written by older versions stored a 32-bit creation timestamp, which
 * is carried in the LAST FOUR bytes of the 16-byte UUID (bytes 12..15) with
 * bytes 8..11 all zero. `IsLegacyTimestamp()` detects that form and
 * `AsLegacyTimestamp()` recovers the timestamp.
 *
 * `AsString()` returns the standard dashed lowercase UUID form
 * (8-4-4-4-12), which is exactly what appears in `.kicad_pcb` / `.kicad_sch`
 * `(uuid "...")` fields.
 */
import { useCrypto } from './random';

export type UuidBytes = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];

function randomBytes16(): Uint8Array {
	if (useCrypto) {
		const b = new Uint8Array(16);
		(globalThis as any).crypto.getRandomValues(b);
		return b;
	}
	const b = new Uint8Array(16);
	for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
	return b;
}

/** Generate a version-4 random UUID (boost's random_generator). */
function randomUuid(): Uint8Array {
	const b = randomBytes16();
	// RFC 4122: version 4 (bits of byte 6: set to 4), variant (byte 8: 10xxxxxx).
	b[6] = (b[6]! & 0x0f) | 0x40;
	b[8] = (b[8]! & 0x3f) | 0x80;
	return b;
}

function nilUuidBytes(): Uint8Array {
	return new Uint8Array(16);
}

function stringToUuid(str: string): Uint8Array {
	// Parse the dashed 8-4-4-4-12 form (also accept a bare 32-hex form for leniency).
	const cleaned = str.replace(/-/g, '').toLowerCase();
	const out = new Uint8Array(16);
	for (let i = 0; i < 16; i++) {
		const hex = cleaned.substr(i * 2, 2);
		if (hex.length !== 2) throw new Error(`Invalid UUID string: ${ str }`);
		out[i] = parseInt(hex, 16);
	}
	return out;
}

function uuidToString(bytes: Uint8Array): string {
	const hex = [...bytes].map(b => b!.toString(16).padStart(2, '0')).join('');
	return `${ hex.slice(0, 8) }-${ hex.slice(8, 12) }-${ hex.slice(12, 16) }-${ hex.slice(16, 20) }-${ hex.slice(20) }`;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
	return true;
}

export class KicadUuid {
	private data: Uint8Array;

	constructor(bytes?: Uint8Array) {
		this.data = bytes ? Uint8Array.from(bytes) : randomUuid();
	}

	/** nil UUID (from KIID(0)). */
	static nil(): KicadUuid {
		return new KicadUuid(nilUuidBytes());
	}

	/** From an RFC 4122 dashed string, or a legacy timestamp string (<=8 hex digits). */
	static fromString(str: string): KicadUuid {
		if (str.length > 0 && str.length <= 8 && /^[0-9a-fA-F]+$/.test(str)) {
			// Legacy timestamp → last four bytes.
			const out = new Uint8Array(16);
			const padded = str.padStart(8, '0');
			for (let i = 0; i < 4; i++) {
				out[12 + i] = parseInt(padded.substr(i * 2, 2), 16);
			}
			return new KicadUuid(out);
		}
		return new KicadUuid(stringToUuid(str));
	}

	/** From a raw 16-byte array. */
	static fromBytes(bytes: Uint8Array): KicadUuid {
		return new KicadUuid(bytes);
	}

	/** From a legacy 32-bit timestamp (KIID(timestamp_t)). */
	static fromTimestamp(timestamp: number): KicadUuid {
		const out = new Uint8Array(16);
		out[12] = (timestamp >> 24) & 0xff;
		out[13] = (timestamp >> 16) & 0xff;
		out[14] = (timestamp >> 8) & 0xff;
		out[15] = timestamp & 0xff;
		return new KicadUuid(out);
	}

	asString(): string {
		return uuidToString(this.data);
	}

	isNil(): boolean {
		return bytesEqual(this.data, nilUuidBytes());
	}

	/** True if this is a legacy 4-byte-timestamp-based UUID (bytes 8..11 zero). */
	isLegacyTimestamp(): boolean {
		return !this.data[8] && !this.data[9] && !this.data[10] && !this.data[11];
	}

	asLegacyTimestamp(): number {
		return (
			((this.data[12]! << 24) | (this.data[13]! << 16) | (this.data[14]! << 8) | this.data[15]!) >>> 0
		);
	}

	asLegacyTimestampString(): string {
		return this.asLegacyTimestamp().toString(16).toUpperCase().padStart(8, '0');
	}

	asBytes(): Uint8Array {
		return Uint8Array.from(this.data);
	}

	/** Deterministic XOR combination of two UUIDs (KIID::Combine). */
	static combine(a: KicadUuid, b: KicadUuid): KicadUuid {
		const out = new Uint8Array(16);
		for (let i = 0; i < 16; i++) out[i] = a.data[i]! ^ b.data[i]!;
		return new KicadUuid(out);
	}

	/** Deterministic increment (KIID::Increment) — for de-duplicating IDs. */
	increment(): void {
		for (let i = 15; i >= 0; i--) {
			this.data[i] = (this.data[i]! + 1) & 0xff;
			if (this.data[i] !== 0) break;
		}
	}

	clone(): KicadUuid {
		return new KicadUuid(this.data);
	}

	equals(other: KicadUuid): boolean {
		return bytesEqual(this.data, other.data);
	}

	toString(): string {
		return this.asString();
	}
}

/** The shared nil KIID (KiCad's NilUuid()). */
export const nilUuid: KicadUuid = KicadUuid.nil();
