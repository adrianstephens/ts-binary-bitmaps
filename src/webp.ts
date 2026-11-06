import * as bin from '@isopodlabs/binary';
import {Image, Options, Result, saveable, clamp8} from './common.js';
import * as vp8 from './vp8.js';

const u16	= bin.UINT16_LE;
const u24	= bin.UINT(24, false);
const u32	= bin.UINT32_LE;

//-----------------------------------------------------------------------------
// container
//-----------------------------------------------------------------------------

const boolbit	= {bits: 1, to: (v: number) => !!v, from: (v: boolean) => v ? 1 : 0};
const plus1_ 	= {to: (v: number) => v + 1, from: (v: number) => v - 1};
const plus1		= bin.as(u24, plus1_);
const times2	= bin.as(u24, {to: (v: number) => v * 2, from: (v: number) => v >> 1});

const WebPChunk = {
	type:	bin.String(4, 'latin1'),
	_:		bin.Merge(bin.Size(u32, bin.Switch('type', {
		VP8X: {
			flags:		bin.BitFields({reserved0: 1, animation: 1, xmp: 1, exif: 1, alpha: 1, icc: 1, reserved: 2}),
			reserved:	u24,
			width:		plus1,
			height:		plus1,
		},
		ANIM: {
			background:	u32,		// b, g, r, a from the low byte: a hint, which libwebp ignores (as we do)
			loops:		u16,		// 0 for forever
		},
		ANMF: {
			x:			times2,
			y:			times2,
			width:		plus1,
			height:		plus1,
			duration:	u24,		// milliseconds
			flags:		bin.BitFields({dispose: 1, noblend: 1, reserved: 6}),
			data:		bin.FuncType((): any => WebPChunks),	// the frame's own chunks (lazy: WebPChunks isn't defined yet)
		},
		ALPH: {
			header:		bin.BitFields({compression: 2, filter: 2, preprocessing: 2, reserved: 2}),
			data:		bin.Remainder,
		},
		'VP8 ': {
			data:		bin.Remainder,
		},
		VP8L: {
			signature:	bin.Expect(bin.UINT8, 0x2f),
			bits:		bin.Merge(bin.BitFields({width: {bits:14, ...plus1_}, height: {bits:14, ...plus1_}, alpha: boolbit, reserved: 3})),
			data:		bin.Remainder,
		},
		default: {
			data:		bin.Remainder,
		},
	}))),
	pad:		bin.AlignType(2),	// after the body, so a final chunk's missing pad is harmless
};

type WebPChunk = bin.ReadType<typeof WebPChunk>;

const WebPChunks = bin.RemainingArray(WebPChunk);

const WebPSpec = {
	riff:	bin.Expect(bin.String(4, 'latin1'), 'RIFF'),
	body:	bin.Size(u32, {
		webp:	bin.Expect(bin.String(4, 'latin1'), 'WEBP'),
		chunks:	WebPChunks,
	}),
};

//-----------------------------------------------------------------------------
// VP8L: lossless (RFC 9649)
//-----------------------------------------------------------------------------

const enum Transform { Predictor, CrossColor, SubtractGreen, ColorIndexing }

const CODE_LENGTH_ORDER	= [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const CODE_LENGTH_EXTRA	= [2, 3, 7], CODE_LENGTH_OFFSET = [3, 3, 11];

// the distance codes for the pixels nearest one: each is the pixels up << 4 | 8 - the pixels to the left
const CODE_TO_PLANE = Uint8Array.of(
	0x18, 0x07, 0x17, 0x19, 0x28, 0x06, 0x27, 0x29, 0x16, 0x1a, 0x26, 0x2a, 0x38, 0x05, 0x37, 0x39, 0x15, 0x1b, 0x36, 0x3a,
	0x25, 0x2b, 0x48, 0x04, 0x47, 0x49, 0x14, 0x1c, 0x35, 0x3b, 0x46, 0x4a, 0x24, 0x2c, 0x58, 0x45, 0x4b, 0x34, 0x3c, 0x03,
	0x57, 0x59, 0x13, 0x1d, 0x56, 0x5a, 0x23, 0x2d, 0x44, 0x4c, 0x55, 0x5b, 0x33, 0x3d, 0x68, 0x02, 0x67, 0x69, 0x12, 0x1e,
	0x66, 0x6a, 0x22, 0x2e, 0x54, 0x5c, 0x43, 0x4d, 0x65, 0x6b, 0x32, 0x3e, 0x78, 0x01, 0x77, 0x79, 0x53, 0x5d, 0x11, 0x1f,
	0x64, 0x6c, 0x42, 0x4e, 0x76, 0x7a, 0x21, 0x2f, 0x75, 0x7b, 0x31, 0x3f, 0x63, 0x6d, 0x52, 0x5e, 0x00, 0x74, 0x7c, 0x41,
	0x4f, 0x10, 0x20, 0x62, 0x6e, 0x30, 0x73, 0x7d, 0x51, 0x5f, 0x40, 0x72, 0x7e, 0x61, 0x6f, 0x50, 0x71, 0x7f, 0x60, 0x70,
);
const PLANE_TO_CODE = new Map(Array.from(CODE_TO_PLANE, (v, i) => [v, i + 1]));

const NUM_LENGTH_CODES = 24;
const ALPHABETS = [256 + NUM_LENGTH_CODES, 256, 256, 256, 40];	// green (with lengths, and the cache after), red, blue, alpha, distance
const enum Code { Green, Red, Blue, Alpha, Distance }

const subSize		= (size: number, bits: number) => (size + (1 << bits) - 1) >> bits;
const cacheIndex	= (argb: number, bits: number) => Math.imul(argb, 0x1e35a7bd) >>> (32 - bits);

// Per-channel arithmetic on argb pixels, each channel modulo 256
function addPixels(a: number, b: number) {
	return ((((a & 0xff00ff00) + (b & 0xff00ff00)) & 0xff00ff00) | (((a & 0x00ff00ff) + (b & 0x00ff00ff)) & 0x00ff00ff)) >>> 0;
}
function subPixels(a: number, b: number) {
	return (((0x00ff00ff + (a & 0xff00ff00) - (b & 0xff00ff00)) & 0xff00ff00) | ((0xff00ff00 + (a & 0x00ff00ff) - (b & 0x00ff00ff)) & 0x00ff00ff)) >>> 0;
}
const average2 = (a: number, b: number) => ((((a ^ b) & 0xfefefefe) >>> 1) + (a & b)) >>> 0;

function perChannel(f: (a: number, b: number, c: number) => number, a: number, b: number, c = 0) {
	let out = 0;
	for (let s = 0; s < 32; s += 8)
		out |= f((a >>> s) & 255, (b >>> s) & 255, (c >>> s) & 255) << s;
	return out >>> 0;
}

// What a predictor `mode` predicts pixel i of an image `width` wide from: those to its left, above, above left and above
// right (for the last in a row, the first of the row it is in)
function predict(mode: number, p: Uint32Array, i: number, width: number) {
	const L = p[i - 1], T = p[i - width], TR = p[i - width + 1], TL = p[i - width - 1];
	switch (mode) {
		case 1:		return L;
		case 2:		return T;
		case 3:		return TR;
		case 4:		return TL;
		case 5:		return average2(average2(L, TR), T);
		case 6:		return average2(L, TL);
		case 7:		return average2(L, T);
		case 8:		return average2(TL, T);
		case 9:		return average2(T, TR);
		case 10:	return average2(average2(L, TL), average2(T, TR));
		case 11: {
			// whichever of L and T is nearer L + T - TL
			const toL = perChannel((t, tl) => Math.abs(t - tl), T, TL), toT = perChannel((l, tl) => Math.abs(l - tl), L, TL);
			const sum = (v: number) => (v & 255) + ((v >> 8) & 255) + ((v >> 16) & 255) + (v >>> 24);
			return sum(toL) < sum(toT) ? L : T;
		}
		case 12:	return perChannel((l, t, tl) => clamp8(l + t - tl), L, T, TL);
		case 13:	return perChannel((a, tl) => clamp8(a + Math.trunc((a - tl) / 2)), average2(L, T), TL);
		default:	return 0xff000000;
	}
}

// The predictor for pixel x, y: black for the first, left along the top row, above down the left column, else the
// block's own
function predictorAt(modes: Uint32Array, bits: number, width: number, x: number, y: number) {
	return y === 0 ? (x === 0 ? 0 : 1) : x === 0 ? 2 : (modes[(y >> bits) * subSize(width, bits) + (x >> bits)] >> 8) & 15;
}

const int8 = (v: number) => (v << 24) >> 24;

// a pixel with red and blue put back from green and red by a cross colour transform's green_to_red, green_to_blue and
// red_to_blue (its blue, green and red)
function uncrossColor(p: number, m: number) {
	const green = int8(p >> 8);
	const r = ((p >> 16) + ((int8(m) * green) >> 5)) & 255;
	const b = (p + ((int8(m >> 8) * green) >> 5) + ((int8(m >> 16) * int8(r)) >> 5)) & 255;
	return ((p & 0xff00ff00) | r << 16 | b) >>> 0;
}

//-----------------------------------------------------------------------------
// decoding
//-----------------------------------------------------------------------------

// a prefix code (of at most 15 bits) with its bits reversed, as they are read: the first in the lowest bit
function reversed(code: number, len: number) {
	let r = 0;
	for (let i = 0; i < len; i++, code >>= 1)
		r = r << 1 | (code & 1);
	return r;
}

// A prefix code's lookup on the next ROOT_BITS bits: an entry is a symbol << 5 | its length, or for longer codes, the
// offset of a second table << 5 | 16 | its bits. A code of one symbol takes no bits.
const ROOT_BITS = 8;

function prefixCode(lengths: ArrayLike<number>): Uint32Array {
	const symbols = Array.from(lengths, (len, s) => len ? s : -1).filter(s => s >= 0);
	if (symbols.length <= 1)
		return new Uint32Array(1 << ROOT_BITS).fill((symbols[0] ?? 0) << 5);

	const count = new Array<number>(16).fill(0);
	symbols.forEach(s => count[lengths[s]]++);
	if (count.reduce((sum, n, len) => sum + n * (1 << (15 - len)), 0) !== 1 << 15)
		throw new Error('WebP: invalid prefix code');

	const next = [0];
	for (let len = 1, code = 0; len <= 15; len++)
		next[len] = code = (code + count[len - 1]) << 1;
	const codes = symbols.map(s => ({s, len: lengths[s], rev: reversed(next[lengths[s]]++, lengths[s])}));

	const subBits = new Uint8Array(1 << ROOT_BITS);
	for (const {len, rev} of codes) {
		if (len > ROOT_BITS)
			subBits[rev & ((1 << ROOT_BITS) - 1)] = Math.max(subBits[rev & ((1 << ROOT_BITS) - 1)], len - ROOT_BITS);
	}
	const offsets	= new Uint32Array(1 << ROOT_BITS);
	let size		= 1 << ROOT_BITS;
	subBits.forEach((bits, i) => {
		if (bits) {
			offsets[i] = size;
			size += 1 << bits;
		}
	});

	const table = new Uint32Array(size);
	subBits.forEach((bits, i) => bits && (table[i] = offsets[i] << 5 | 16 | bits));
	for (const {s, len, rev} of codes) {
		if (len <= ROOT_BITS) {
			for (let i = rev; i < 1 << ROOT_BITS; i += 1 << len)
				table[i] = s << 5 | len;
		} else {
			const root = rev & ((1 << ROOT_BITS) - 1);
			for (let i = rev >>> ROOT_BITS; i < 1 << subBits[root]; i += 1 << (len - ROOT_BITS))
				table[offsets[root] + i] = s << 5 | len;
		}
	}
	return table;
}

class LSBReader {
	private acc		= 0;
	private count	= 0;
	constructor(private data: Uint8Array, private pos = 0) {}

	private fill() {
		for (; this.count <= 24; this.count += 8)
			this.acc |= (this.pos < this.data.length ? this.data[this.pos++] : 0) << this.count;
	}
	private skip(n: number) {
		this.acc >>>= n;
		this.count -= n;
	}
	bits(n: number) {
		this.fill();
		const v = this.acc & ((1 << n) - 1);
		this.skip(n);
		return v;
	}
	symbol(table: Uint32Array) {
		this.fill();
		let e = table[this.acc & ((1 << ROOT_BITS) - 1)];
		if (e & 16)
			e = table[(e >>> 5) + ((this.acc >>> ROOT_BITS) & ((1 << (e & 15)) - 1))];
		this.skip(e & 15);
		return e >>> 5;
	}
}

function readCode(br: LSBReader, size: number): Uint32Array {
	const lengths = new Uint8Array(size);
	if (br.bits(1)) {
		// one or two symbols, the first of 1 or 8 bits
		const two = br.bits(1);
		lengths[br.bits(br.bits(1) ? 8 : 1)] = 1;
		if (two)
			lengths[br.bits(8)] = 1;
		return prefixCode(lengths);
	}

	const lengthLengths = new Uint8Array(19);
	const num = br.bits(4) + 4;
	for (let i = 0; i < num; i++)
		lengthLengths[CODE_LENGTH_ORDER[i]] = br.bits(3);
	const lengthCode = prefixCode(lengthLengths);

	// lengths 0-15, or 16 repeating the last that wasn't 0, 17 and 18 repeating 0, until the symbols or the lengths run out
	let max = br.bits(1) ? 2 + br.bits(2 + 2 * br.bits(3)) : size;
	for (let s = 0, prev = 8; s < size && max-- > 0;) {
		const len = br.symbol(lengthCode);
		if (len < 16) {
			lengths[s++] = len;
			if (len)
				prev = len;
		} else {
			const repeat = br.bits(CODE_LENGTH_EXTRA[len - 16]) + CODE_LENGTH_OFFSET[len - 16];
			lengths.fill(len === 16 ? prev : 0, s, s += repeat);
		}
	}
	return prefixCode(lengths);
}

// a length or distance from its prefix code and the extra bits after it
function copyValue(br: LSBReader, prefix: number) {
	if (prefix < 4)
		return prefix + 1;
	const extra = (prefix - 2) >> 1;
	return ((2 + (prefix & 1)) << extra) + br.bits(extra) + 1;
}

function planeDistance(width: number, code: number) {
	if (code > CODE_TO_PLANE.length)
		return code - CODE_TO_PLANE.length;
	const v = CODE_TO_PLANE[code - 1];
	return Math.max(1, (v >> 4) * width + 8 - (v & 15));
}

// The argb pixels of an entropy coded image, with a code group per block of `meta` where it has them (only the main
// image may)
function decodePixels(br: LSBReader, width: number, height: number, main: boolean): Uint32Array {
	const cacheBits = br.bits(1) ? br.bits(4) : 0;
	if (cacheBits > 11)
		throw new Error(`WebP: colour cache of ${cacheBits} bits`);

	let metaBits = 0, meta: Uint32Array | undefined;
	if (main && br.bits(1)) {
		metaBits	= br.bits(3) + 2;
		meta		= decodePixels(br, subSize(width, metaBits), subSize(height, metaBits), false).map(p => (p >> 8) & 0xffff);
	}
	const metaWidth	= subSize(width, metaBits);
	const cacheSize	= cacheBits ? 1 << cacheBits : 0;
	const groups	= Array.from({length: meta ? meta.reduce((a, b) => Math.max(a, b), 0) + 1 : 1}, () => ALPHABETS.map((n, i) => readCode(br, i === Code.Green ? n + cacheSize : n)));

	const out	= new Uint32Array(width * height);
	const cache	= new Uint32Array(cacheSize);
	for (let pos = 0, cached = 0; pos < out.length;) {
		const group = meta ? groups[meta[((pos / width | 0) >> metaBits) * metaWidth + ((pos % width) >> metaBits)]] : groups[0];
		const g = br.symbol(group[Code.Green]);
		if (g < 256) {
			const r = br.symbol(group[Code.Red]), b = br.symbol(group[Code.Blue]), a = br.symbol(group[Code.Alpha]);
			out[pos++] = (a << 24 | r << 16 | g << 8 | b) >>> 0;
		} else if (g < 256 + NUM_LENGTH_CODES) {
			const length	= copyValue(br, g - 256);
			const dist		= planeDistance(width, copyValue(br, br.symbol(group[Code.Distance])));
			for (const end = Math.min(out.length, pos + length); pos < end; pos++)
				out[pos] = out[pos - dist];
		} else {
			out[pos++] = cache[g - 256 - NUM_LENGTH_CODES];
		}
		if (cacheBits) {
			for (; cached < pos; cached++)
				cache[cacheIndex(out[cached], cacheBits)] = out[cached];
		}
	}
	return out;
}

// A main image: its transforms, each undone in the reverse of the order they came
function decodeImage(br: LSBReader, width: number, height: number): Uint32Array {
	const undo: ((pixels: Uint32Array) => Uint32Array)[] = [];
	let xsize = width;
	while (br.bits(1)) {
		const type = br.bits(2), w = xsize;
		switch (type) {
			case Transform.Predictor: {
				const bits	= br.bits(3) + 2;
				const modes	= decodePixels(br, subSize(w, bits), subSize(height, bits), false);
				undo.push(pixels => {
					for (let y = 0, i = 0; y < height; y++) {
						for (let x = 0; x < w; x++, i++)
							pixels[i] = addPixels(pixels[i], predict(predictorAt(modes, bits, w, x, y), pixels, i, w));
					}
					return pixels;
				});
				break;
			}
			case Transform.CrossColor: {
				const bits	= br.bits(3) + 2;
				const bw	= subSize(w, bits);
				const mults	= decodePixels(br, bw, subSize(height, bits), false);
				undo.push(pixels => pixels.map((p, i) => uncrossColor(p, mults[((i / w | 0) >> bits) * bw + ((i % w) >> bits)])));
				break;
			}
			case Transform.SubtractGreen:
				undo.push(pixels => pixels.map(p => {
					const g = (p >> 8) & 255;
					return ((p & 0xff00ff00) | (((p >> 16) + g) & 255) << 16 | ((p + g) & 255)) >>> 0;
				}));
				break;
			case Transform.ColorIndexing: {
				const n			= br.bits(8) + 1;
				const bits		= n > 16 ? 0 : n > 4 ? 1 : n > 2 ? 2 : 3;
				const palette	= decodePixels(br, n, 1, false);
				for (let i = 1; i < n; i++)
					palette[i] = addPixels(palette[i], palette[i - 1]);
				xsize = subSize(w, bits);
				const packed = xsize, per = 8 >> bits, mask = (1 << per) - 1;
				undo.push(pixels => Uint32Array.from({length: w * height}, (_, i) => {
					const x = i % w;
					return palette[(pixels[(i / w | 0) * packed + (x >> bits)] >> (8 + (x & ((1 << bits) - 1)) * per)) & mask] ?? 0;
				}));
				break;
			}
		}
	}
	return undo.reduceRight((pixels, f) => f(pixels), decodePixels(br, xsize, height, true));
}
/*
interface VP8LHeader {
	width:	number;
	height:	number;
	alpha:	boolean;
}

function vp8lHeader(data: Uint8Array): VP8LHeader {
	if (data[0] !== 0x2f)
		throw new Error('VP8L: bad signature');
	const bits = data[1] | data[2] << 8 | data[3] << 16 | data[4] << 24;
	return {width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, alpha: !!((bits >> 28) & 1)};
}

function decodeVP8L(data: Uint8Array) {
	const header = vp8lHeader(data);
	return {...header, argb: decodeImage(new LSBReader(data, 5), header.width, header.height)};
}
*/
// An ALPH chunk's alpha: raw or a lossless image's green, each row then unfiltered (each sample a difference from the
// one to its left, above it, or the gradient there)
function decodeAlpha(header: {compression: number, filter: number}, data: Uint8Array, width: number, height: number): Uint8Array {
	const alpha = header.compression
		? Uint8Array.from(decodeImage(new LSBReader(data), width, height), p => (p >> 8) & 255)
		: data.slice(0, width * height);
	for (let y = 0, i = 0; y < height; y++) {
		for (let x = 0; x < width; x++, i++) {
			const left = x > 0 ? alpha[i - 1] : y > 0 ? alpha[i - width] : 0;
			const pred = y === 0 || header.filter === 1 ? left
				: header.filter === 2 ? alpha[i - width]
				: header.filter === 3 ? (x > 0 ? clamp8(left + alpha[i - width] - alpha[i - width - 1]) : alpha[i - width])
				: 0;
			if (header.filter)
				alpha[i] = (alpha[i] + pred) & 255;
		}
	}
	return alpha;
}

interface Frame {
	width:	number;
	height:	number;
	rgba:	Uint8Array;
	alpha:	boolean;
}

// A frame from its chunks: VP8L, or VP8 with an ALPH before it or not
function decodeFrame(chunks: WebPChunk[]): Frame {
	const lossless = chunks.find(c => c.type === 'VP8L');
	if (lossless) {
		const {width, height, alpha} = lossless;//decodeVP8L(lossless.data);
		const argb = decodeImage(new LSBReader(lossless.data), width, height);
		const rgba = new Uint8Array(width * height * 4);
		argb.forEach((p, i) => {
			rgba[i * 4 + 0] = p >> 16;
			rgba[i * 4 + 1] = p >> 8;
			rgba[i * 4 + 2] = p;
			rgba[i * 4 + 3] = p >>> 24;
		});
		return {width, height, rgba, alpha};

	} else {
		const lossy = chunks.find(c => c.type === 'VP8 ');
		if (!lossy)
			throw new Error('WebP: no image data');
		const yuv	= vp8.decode(lossy.data);
		const {width, height} = yuv;
		const rgba	= new Uint8Array(width * height * 4).fill(255);
		vp8.toRGB(yuv, rgba, 4);
		const alph	= chunks.find(c => c.type === 'ALPH');
		if (alph)
			decodeAlpha(alph.header, alph.data, width, height).forEach((a, i) => rgba[i * 4 + 3] = a);
		return {width, height, rgba, alpha: !!alph};
	}
}

// libwebp's blend of a pixel that isn't opaque over another, neither premultiplied
function blend(src: Uint8Array, s: number, dst: Uint8Array, d: number) {
	const srcA = src[s + 3];
	if (srcA === 0) {
		src.set(dst.subarray(d, d + 4), s);
		return;
	}
	const dstA	= (dst[d + 3] * (256 - srcA)) >> 8;
	const a		= srcA + dstA;
	const scale	= Math.floor((1 << 24) / a);
	for (let c = 0; c < 3; c++)
		src[s + c] = Math.floor((src[s + c] * srcA + dst[d + c] * dstA) * scale / (1 << 24));
	src[s + 3] = a;
}

//-----------------------------------------------------------------------------
// encoding (lossless)
//-----------------------------------------------------------------------------

class LSBWriter {
	private buf		= new Uint8Array(4096);
	private pos		= 0;
	private acc		= 0;
	private count	= 0;

	private byte(b: number) {
		if (this.pos === this.buf.length) {
			const grown = new Uint8Array(this.buf.length * 2);
			grown.set(this.buf);
			this.buf = grown;
		}
		this.buf[this.pos++] = b;
	}
	// (at most 24 bits)
	put(v: number, n: number) {
		this.acc |= v << this.count;
		for (this.count += n; this.count >= 8; this.count -= 8, this.acc >>>= 8)
			this.byte(this.acc & 255);
	}
	finish() {
		if (this.count)
			this.byte(this.acc & 255);
		return this.buf.slice(0, this.pos);
	}
}

// Code lengths no longer than `limit` for symbols seen `counts` times, by Huffman's method with the rarest counts raised
// until they fit
function codeLengths(counts: ArrayLike<number>, limit: number): Uint8Array {
	const lengths	= new Uint8Array(counts.length);
	const used		= Array.from(counts, (n, s) => n ? s : -1).filter(s => s >= 0);
	if (used.length === 1)
		lengths[used[0]] = 1;
	if (used.length < 2)
		return lengths;

	for (let floor = 1; ; floor *= 2) {
		const leaves	= used.map(s => ({s, w: Math.max(counts[s], floor)})).sort((a, b) => a.w - b.w);
		const weight	= leaves.map(l => l.w);
		const parent: number[] = [];
		// leaves in order of weight, then the nodes they make, which are made in order of weight too
		let leaf = 0, node = leaves.length;
		const smallest = () => leaf < leaves.length && (node >= weight.length || weight[leaf] <= weight[node]) ? leaf++ : node++;
		while (weight.length < 2 * leaves.length - 1) {
			const a = smallest(), b = smallest();
			parent[a] = parent[b] = weight.length;
			weight.push(weight[a] + weight[b]);
		}
		const depth = new Array<number>(weight.length).fill(0);
		for (let i = weight.length - 2; i >= 0; i--)
			depth[i] = depth[parent[i]] + 1;
		if (depth.every(d => d <= limit)) {
			leaves.forEach(({s}, i) => lengths[s] = depth[i]);
			return lengths;
		}
	}
}

// the codes to write for each symbol, bit reversed as they are read: none for a code of one symbol
interface PrefixCodes {
	codes:	Uint16Array;
	bits:	Uint8Array;
}

function canonical(lengths: Uint8Array): PrefixCodes {
	const codes = new Uint16Array(lengths.length), bits = new Uint8Array(lengths.length);
	if (lengths.filter(len => len).length > 1) {
		const count = new Array<number>(16).fill(0);
		lengths.forEach(len => count[len]++);
		count[0] = 0;
		const next = [0];
		for (let len = 1, code = 0; len <= 15; len++)
			next[len] = code = (code + count[len - 1]) << 1;
		lengths.forEach((len, s) => {
			if (len) {
				codes[s]	= reversed(next[len]++, len);
				bits[s]		= len;
			}
		});
	}
	return {codes, bits};
}

function putSymbol(bw: LSBWriter, code: PrefixCodes, s: number) {
	bw.put(code.codes[s], code.bits[s]);
}

// A prefix code for symbols seen `counts` times, as a simple code if it has at most two symbols below 256
function writeCode(bw: LSBWriter, counts: ArrayLike<number>): PrefixCodes {
	const used = Array.from(counts, (n, s) => n ? s : -1).filter(s => s >= 0);
	if (used.length <= 2 && used.every(s => s < 256)) {
		const [first = 0, second] = used;
		bw.put(1, 1);
		bw.put(used.length === 2 ? 1 : 0, 1);
		if (first < 2) {
			bw.put(0, 1);
			bw.put(first, 1);
		} else {
			bw.put(1, 1);
			bw.put(first, 8);
		}
		if (second !== undefined)
			bw.put(second, 8);
		const lengths = new Uint8Array(counts.length);
		used.forEach(s => lengths[s] = 1);
		return canonical(lengths);
	}

	// the lengths as 0-15 themselves, 16 for 3-6 more of the last, 17 for 3-10 zeros, 18 for 11-138
	const lengths	= codeLengths(counts, 15);
	const tokens: [number, number, number][] = [];
	for (let i = 0; i < lengths.length;) {
		const v = lengths[i];
		let run = 1;
		while (i + run < lengths.length && lengths[i + run] === v)
			run++;
		i += run;
		if (v) {
			tokens.push([v, 0, 0]);
			for (run--; run >= 3; run -= Math.min(run, 6))
				tokens.push([16, 2, Math.min(run, 6) - 3]);
		} else {
			for (; run >= 11; run -= Math.min(run, 138))
				tokens.push([18, 7, Math.min(run, 138) - 11]);
			if (run >= 3) {
				tokens.push([17, 3, run - 3]);
				run = 0;
			}
		}
		for (; run > 0; run--)
			tokens.push([v, 0, 0]);
	}

	const tokenCounts	= new Array<number>(19).fill(0);
	tokens.forEach(([t]) => tokenCounts[t]++);
	const tokenLengths	= codeLengths(tokenCounts, 7);
	const num			= Math.max(4, CODE_LENGTH_ORDER.findLastIndex(t => tokenLengths[t]) + 1);
	bw.put(0, 1);
	bw.put(num - 4, 4);
	for (let i = 0; i < num; i++)
		bw.put(tokenLengths[CODE_LENGTH_ORDER[i]], 3);
	bw.put(0, 1);		// lengths for the whole alphabet

	const tokenCode = canonical(tokenLengths);
	for (const [t, bits, extra] of tokens) {
		putSymbol(bw, tokenCode, t);
		bw.put(extra, bits);
	}
	return canonical(lengths);
}

// a length or distance as a prefix code, extra bits and their value
function prefixOf(v: number): [number, number, number] {
	const d = v - 1;
	if (d < 4)
		return [d, 0, 0];
	const high = 31 - Math.clz32(d);
	return [2 * high + ((d >> (high - 1)) & 1), high - 1, d & ((1 << (high - 1)) - 1)];
}

// a distance as one of the codes for the pixels near, where it is one of them
function planeCode(width: number, dist: number) {
	const yoff = Math.floor(dist / width), xoff = dist - yoff * width;
	const near = (y: number, x: number) => y < 8 && x >= -7 && x <= 8 ? PLANE_TO_CODE.get(y << 4 | (8 - x)) : undefined;
	return near(yoff, xoff) ?? near(yoff + 1, xoff - width) ?? dist + CODE_TO_PLANE.length;
}

// Copies of earlier pixels where they are found, by greedy matching along hash chains: `lengths` 0 for a pixel
const MIN_MATCH = 3, MAX_MATCH = 4096, MAX_TRIES = 32, WINDOW = (1 << 20) - 120, HASH_BITS = 18;

function backwardRefs(argb: Uint32Array) {
	const n			= argb.length;
	const lengths	= new Uint32Array(n), dists = new Uint32Array(n);
	const head		= new Int32Array(1 << HASH_BITS).fill(-1);
	const prev		= new Int32Array(n);
	const hash		= (i: number) => (Math.imul(argb[i], 0x1e35a7bd) ^ Math.imul(argb[i + 1], 0x9e3779b1)) >>> (32 - HASH_BITS);
	const insert	= (i: number) => {
		if (i + 1 < n) {
			const h = hash(i);
			prev[i] = head[h];
			head[h] = i;
		}
	};
	let count = 0;
	for (let i = 0; i < n;) {
		let best = 0, bestDist = 0;
		if (i + 1 < n) {
			const max = Math.min(MAX_MATCH, n - i);
			for (let cand = head[hash(i)], tries = MAX_TRIES; cand >= 0 && tries-- > 0 && i - cand <= WINDOW; cand = prev[cand]) {
				if (argb[cand + best] === argb[i + best]) {
					let len = 0;
					while (len < max && argb[cand + len] === argb[i + len])
						len++;
					if (len > best) {
						best		= len;
						bestDist	= i - cand;
						if (len === max)
							break;
					}
				}
			}
		}
		if (best >= MIN_MATCH) {
			lengths[count]	= best;
			dists[count++]	= bestDist;
			for (const end = i + best; i < end; i++)
				insert(i);
		} else {
			lengths[count++] = 0;
			insert(i++);
		}
	}
	return {count, lengths, dists};
}

type Refs = ReturnType<typeof backwardRefs>;

// The symbols of an image as `refs` has it, with a colour cache of `cacheBits` (none if 0), to `emit`
function walk(argb: Uint32Array, width: number, refs: Refs, cacheBits: number, emit: (code: Code, s: number, bits?: number, extra?: number) => void) {
	const cache = new Uint32Array(cacheBits ? 1 << cacheBits : 0);
	const insert = (p: number) => cacheBits && (cache[cacheIndex(p, cacheBits)] = p);
	for (let t = 0, pos = 0; t < refs.count; t++) {
		const length = refs.lengths[t];
		if (length) {
			const [lc, lbits, lextra] = prefixOf(length);
			const [dc, dbits, dextra] = prefixOf(planeCode(width, refs.dists[t]));
			emit(Code.Green, 256 + lc, lbits, lextra);
			emit(Code.Distance, dc, dbits, dextra);
			for (const end = pos + length; pos < end; pos++)
				insert(argb[pos]);
		} else {
			const p = argb[pos++];
			if (cacheBits && cache[cacheIndex(p, cacheBits)] === p) {
				emit(Code.Green, 256 + NUM_LENGTH_CODES + cacheIndex(p, cacheBits));
			} else {
				emit(Code.Green, (p >> 8) & 255);
				emit(Code.Red, (p >> 16) & 255);
				emit(Code.Blue, p & 255);
				emit(Code.Alpha, p >>> 24);
				insert(p);
			}
		}
	}
}

// An entropy coded image, with whichever colour cache makes it smallest
function writePixels(bw: LSBWriter, argb: Uint32Array, width: number, main: boolean) {
	const refs = backwardRefs(argb);
	const histograms = (cacheBits: number) => {
		const counts = ALPHABETS.map((n, i) => new Uint32Array(i === Code.Green ? n + (cacheBits ? 1 << cacheBits : 0) : n));
		walk(argb, width, refs, cacheBits, (code, s) => counts[code][s]++);
		return counts;
	};
	const cost = (counts: Uint32Array[]) => counts.reduce((sum, c) => {
		const lengths = codeLengths(c, 15);
		return sum + c.reduce((n, k, s) => n + k * lengths[s], 0) + (c.length >> 2);
	}, 0);
	const [cacheBits, counts] = [0, 4, 6, 8, 10].map(bits => [bits, histograms(bits)] as const).reduce((a, b) => cost(b[1]) < cost(a[1]) ? b : a);

	bw.put(cacheBits ? 1 : 0, 1);
	if (cacheBits)
		bw.put(cacheBits, 4);
	if (main)
		bw.put(0, 1);		// one code group for the whole image
	const codes = counts.map(c => writeCode(bw, c));
	walk(argb, width, refs, cacheBits, (code, s, bits = 0, extra = 0) => {
		putSymbol(bw, codes[code], s);
		bw.put(extra, bits);
	});
}

const PREDICTOR_BITS = 4;

// The image with a palette of its colours, if it has no more than 256, its indices packed as tightly as their number
// allows; else with green subtracted from red and blue, and each pixel less the best of the predictors for its block
function encodeVP8L(argb: Uint32Array, width: number, height: number): Uint8Array {
	const bw	= new LSBWriter();
	//const alpha	= argb.some(p => p >>> 24 !== 255);
	//bw.put(0x2f, 8);
	//bw.put(width - 1, 14);
	//bw.put(height - 1, 14);
	//bw.put(alpha ? 1 : 0, 1);
	//bw.put(0, 3);

	const colours = new Set<number>();
	for (let i = 0; i < argb.length && colours.size <= 256; i++)
		colours.add(argb[i]);

	let main: Uint32Array, xsize = width;
	if (colours.size <= 256) {
		const palette	= Uint32Array.from([...colours].sort((a, b) => a - b));
		const index		= new Map(Array.from(palette, (c, i) => [c, i]));
		const n			= palette.length;
		const bits		= n > 16 ? 0 : n > 4 ? 1 : n > 2 ? 2 : 3;
		bw.put(1, 1);
		bw.put(Transform.ColorIndexing, 2);
		bw.put(n - 1, 8);
		writePixels(bw, palette.map((c, i) => i ? subPixels(c, palette[i - 1]) : c), n, false);
		xsize	= subSize(width, bits);
		main	= new Uint32Array(xsize * height).fill(0xff000000);
		argb.forEach((p, i) => {
			const x = i % width;
			main[(i / width | 0) * xsize + (x >> bits)] |= index.get(p)! << (8 + (x & ((1 << bits) - 1)) * (8 >> bits));
		});
	} else {
		bw.put(1, 1);
		bw.put(Transform.SubtractGreen, 2);
		const green = argb.map(p => {
			const g = (p >> 8) & 255;
			return ((p & 0xff00ff00) | (((p >> 16) - g) & 255) << 16 | ((p - g) & 255)) >>> 0;
		});

		// each block's predictor: the one whose residuals are smallest, each channel taken as signed
		const bwidth = subSize(width, PREDICTOR_BITS), bheight = subSize(height, PREDICTOR_BITS);
		const modes = new Uint32Array(bwidth * bheight).fill(0xff000000);
		const magnitude = (v: number) => {
			let m = 0;
			for (let s = 0; s < 32; s += 8) {
				const c = (v >>> s) & 255;
				m += c < 128 ? c : 256 - c;
			}
			return m;
		};
		for (let by = 0; by < bheight; by++) {
			for (let bx = 0; bx < bwidth; bx++) {
				let best = Infinity;
				for (let mode = 0; mode < 14; mode++) {
					let cost = 0;
					for (let y = by << PREDICTOR_BITS; y < Math.min(height, (by + 1) << PREDICTOR_BITS); y++) {
						for (let x = bx << PREDICTOR_BITS; x < Math.min(width, (bx + 1) << PREDICTOR_BITS); x++) {
							const i = y * width + x;
							cost += magnitude(subPixels(green[i], predict(x && y ? mode : predictorAt(modes, PREDICTOR_BITS, width, x, y), green, i, width)));
						}
					}
					if (cost < best) {
						best = cost;
						modes[by * bwidth + bx] = (0xff000000 | mode << 8) >>> 0;
					}
				}
			}
		}
		bw.put(1, 1);
		bw.put(Transform.Predictor, 2);
		bw.put(PREDICTOR_BITS - 2, 3);
		writePixels(bw, modes, bwidth, false);
		main = green.map((p, i) => subPixels(p, predict(predictorAt(modes, PREDICTOR_BITS, width, i % width, i / width | 0), green, i, width)));
	}
	bw.put(0, 1);
	writePixels(bw, main, xsize, true);
	return bw.finish();
}

//-----------------------------------------------------------------------------
// WebP
//-----------------------------------------------------------------------------

const DEFAULT_DURATION = 100;	// milliseconds, for layers that aren't WebP frames

// RGBA, or RGB without its alpha
function planeOf(width: number, height: number, rgba: Uint8Array, alpha: boolean) {
	const pixels = alpha ? rgba : rgba.filter((_, i) => (i & 3) !== 3);
	return {[alpha ? 'RGBA' : 'RGB']: {width, height, getPixels: async () => pixels}};
}

export class WebPFrame extends Image {
	constructor(width: number, height: number, rgba: Uint8Array, alpha: boolean, public duration: number) {
		super('2d', width, height, planeOf(width, height, rgba, alpha));
	}
}

export class WebP extends Image {
	frames:	WebPFrame[] = [];
	loops?:	number;		// for an animation: how many times it plays, 0 for forever

	constructor(width: number, height: number, frames: WebPFrame[], loops?: number) {
		super(frames.length > 1 ? '2d-array' : '2d', width, height, frames[0].planes);
		if (frames.length > 1) {
			this.depth	= frames.length;
			this.frames	= frames;
			this.loops	= loops;
		}
	}

	getLayer(layer: string | number): Image | undefined {
		return this.frames[+layer];
	}

	// (with `time` in milliseconds, the frame shown then)
	getPixels(options: Options): Promise<Result> {
		let time = options.time;
		if (time !== undefined) {
			for (const f of this.frames) {
				if (time < f.duration)
					return f.getPixels(options);
				time -= f.duration;
			}
		}
		return super.getPixels(options);
	}

	// whether data starts as a WebP does
	static check(data: Uint8Array): boolean {
		return data.length >= 12 && String.fromCharCode(...data.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...data.subarray(8, 12)) === 'WEBP';
	}

	static load(data: Uint8Array): WebP {
		const {chunks} = bin.read(new bin.stream(data), WebPSpec).body;
		const vp8x = chunks.find(c => c.type === 'VP8X');
		if (vp8x?.flags.animation) {
			const {width, height} = vp8x;

			// Each frame of an animation as it is shown, on the whole canvas: composed as libwebp's animation decoder does
			const full		= (f: {x: number, y: number, width: number, height: number}) => f.x === 0 && f.y === 0 && f.width === width && f.height === height;
			let disposed	= new Uint8Array(width * height * 4);
			let prev: WebPChunk & {type: 'ANMF'} | undefined, prevKey = false;

			return new WebP(width, height, chunks.filter(c => c.type === 'ANMF').map(f => {
				const frame	= decodeFrame(f.data as WebPChunk[]);
				const key	= !prev || ((!frame.alpha || f.flags.noblend) && full(f)) || (!!prev.flags.dispose && (full(prev) || prevKey));
				const canvas = key ? new Uint8Array(width * height * 4) : disposed.slice();
				for (let y = 0; y < frame.height && f.y + y < height; y++) {
					const row = frame.rgba.subarray(y * frame.width * 4, (y * frame.width + Math.min(frame.width, width - f.x)) * 4);
					canvas.set(row, ((f.y + y) * width + f.x) * 4);
				}
				if (prev && !f.flags.noblend && !key) {
					const inPrev = (x: number, y: number) => prev!.flags.dispose && x >= prev!.x && x < prev!.x + prev!.width && y >= prev!.y && y < prev!.y + prev!.height;
					for (let y = f.y; y < Math.min(height, f.y + frame.height); y++) {
						for (let x = f.x; x < Math.min(width, f.x + frame.width); x++) {
							const i = (y * width + x) * 4;
							if (canvas[i + 3] !== 255 && !inPrev(x, y))
								blend(canvas, i, disposed, i);
						}
					}
				}
				disposed = canvas.slice();
				if (f.flags.dispose) {
					for (let y = f.y; y < Math.min(height, f.y + f.height); y++)
						disposed.fill(0, (y * width + f.x) * 4, (y * width + Math.min(width, f.x + f.width)) * 4);
				}
				prev	= f;
				prevKey	= key;
				return new WebPFrame(width, height, canvas, true, f.duration);
			}), chunks.find(c => c.type === 'ANIM')?.loops);

		} else {
			const {width, height, rgba, alpha} = decodeFrame(chunks);
			return new WebP(width, height, [new WebPFrame(width, height, rgba, alpha || !!vp8x?.flags.alpha, DEFAULT_DURATION)]);
		}
	}

	// A lossless WebP: of the image, or an animation of its layers, each on the whole canvas
	static async save(image: Image): Promise<Uint8Array> {
		const layers = await Promise.all(Array.from({length: image.depth ?? 1}, async (_, layer) => {
			const {plane, width, height, pixels} = await saveable(image, ['RGB', 'RGBA'], {layer, canvas: true});
			const channels	= plane === 'RGBA' ? 4 : 3;
			const argb		= Uint32Array.from({length: width * height}, (_, i) => {
				const o = i * channels;
				return ((channels === 4 ? pixels[o + 3] : 255) << 24 | pixels[o] << 16 | pixels[o + 1] << 8 | pixels[o + 2]) >>> 0;
			});
			const source = image.getLayer(layer);
			return {width, height, alpha: channels === 4, duration: source instanceof WebPFrame ? source.duration : DEFAULT_DURATION, data: encodeVP8L(argb, width, height)};
		}));

		const s = new bin.growingStream();
		bin.write(s, WebPSpec, {body: {chunks: layers.length === 1 ? [{type: 'VP8L', data: layers[0].data}] : [
			{type: 'VP8X', flags: {reserved0: 0, animation: 1, xmp: 0, exif: 0, alpha: layers.some(l => l.alpha) ? 1 : 0, icc: 0, reserved: 0}, reserved: 0, width: image.width, height: image.height},
			{type: 'ANIM', background: 0, loops: image instanceof WebP ? image.loops ?? 0 : 0},
			...layers.map(({width, height, alpha, duration, data}) => ({
				type: 'ANMF', x: 0, y: 0, width, height, duration,
				flags: {dispose: 0, noblend: 1, reserved: 0},
				data: [{type: 'VP8L', width, height, alpha, reserved:0, data}],
			})),
		]}});
		return s.terminate();
	}
}
