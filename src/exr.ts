import * as bin from '@isopodlabs/binary';
import {Image, PlaneName, linearPixels} from './common.js';

// OpenEXR: linear HDR as half, float or uint channels, in scanline blocks or tiles, each block compressed on its own.
// Read: single-part and the first part of multi-part files; NONE, RLE, ZIPS, ZIP, PIZ, PXR24, B44, B44A (not DWA, HTJ2K,
// ZSTD, nor deep data); level 0 of mipmaps. Written: one part of scanlines, ZIP, half (or float) RGBA or grey

const COMPRESSION = ['NONE', 'RLE', 'ZIPS', 'ZIP', 'PIZ', 'PXR24', 'B44', 'B44A', 'DWAA', 'DWAB', 'HTJ256', 'HTJ2K32', 'ZSTD'] as const;
type Compression = typeof COMPRESSION[number];
const LINES: Partial<Record<Compression, number>> = {NONE: 1, RLE: 1, ZIPS: 1, ZIP: 16, PIZ: 32, PXR24: 16, B44: 32, B44A: 32};

const UINT = 0, HALF = 1, FLOAT = 2;

const u8	= bin.UINT8;
const u16	= bin.UINT16_LE;
const u32	= bin.UINT32_LE;
const i32	= bin.INT32_LE;
const f32	= bin.Float32_LE;
const u64	= bin.as(bin.UINT64_LE, v => Number(v), (v: number) => BigInt(v));
const Name	= bin.NullTerminatedString('latin1');

//-----------------------------------------------------------------------------
// the file
//-----------------------------------------------------------------------------

// A list of things that each begin with a name, which ends at an empty name (written after it, too)
function Named<const T extends Record<string, bin.Type>>(fields: T) {
	type E = {name: string} & bin.ReadType<T>;
	const element = bin.as(bin.Steps({name: Name}).next(e => e.name ? fields : {}), e => e.name ? e as E : undefined);
	return bin.as(bin.RemainingArray(element), {to: (v: E[]) => v, from: (v: E[]) => [...v, {name: ''} as E]});
}

const Channel = {
	type:		i32,		// UINT, HALF or FLOAT
	linear:		bin.as(u8, v => !!v, (v: boolean) => +v),	// perceptually linear (which only B44 cares about)
	_:			bin.SkipType(3),
	xs:			i32,		// sampling
	ys:			i32,
};
type Channel = {name: string} & bin.ReadType<typeof Channel>;

const Box2i = {x0: i32, y0: i32, x1: i32, y1: i32};
type Box = bin.ReadType<typeof Box2i>;

// an attribute's value, by its type's name (as bytes for a type not read here)
const VALUES = {
	chlist:			{value: Named(Channel)},
	compression:	{value: bin.as(u8, v => COMPRESSION[v], (c: Compression) => COMPRESSION.indexOf(c))},
	box2i:			{value: Box2i},
	lineOrder:		{value: u8},
	tiledesc:		{value: {x: u32, y: u32, mode: u8}},		// mode: the levels (one, mipmaps, ripmaps), and rounding << 4
	float:			{value: f32},
	v2f:			{value: {x: f32, y: f32}},
	string:			{value: bin.RemainingString('latin1')},
	default:		{value: bin.Remainder},
};
const Attribute = {
	type:	Name,
	_:		bin.Merge(bin.Size(i32, bin.Switch('type', VALUES))),
};

// A part's header: its attributes by name, those read here as values, any other as bytes (and written from the names below)
interface Header {
	channels:			Channel[];
	compression:		Compression;
	dataWindow:			Box;
	displayWindow:		Box;
	lineOrder:			number;		// 0 increasing y, 1 decreasing, 2 any
	pixelAspectRatio?:	number;
	screenWindowCenter?: {x: number, y: number};
	screenWindowWidth?:	number;
	tiles?:				{x: number, y: number, mode: number};
	type?:				string;		// a part's: scanlineimage, tiledimage, deepscanline, deeptile
}
const TYPES: Record<keyof Header, keyof typeof VALUES> = {
	channels: 'chlist', compression: 'compression', dataWindow: 'box2i', displayWindow: 'box2i', lineOrder: 'lineOrder',
	pixelAspectRatio: 'float', screenWindowCenter: 'v2f', screenWindowWidth: 'float', tiles: 'tiledesc', type: 'string',
};
const HeaderSpec = bin.as(Named(Attribute),
	attributes => Object.fromEntries(attributes.map(a => [a.name, a.value])) as Partial<Header>,
	header => Object.entries(header).map(([name, value]) => ({name, type: TYPES[name as keyof Header], value})) as any
);

// the version's flags
const Flags = bin.as(u32,
	v => ({version: v & 0xff, tiled: !!(v & 0x200), long: !!(v & 0x400), deep: !!(v & 0x800), multi: !!(v & 0x1000)}),
	f => f.version | (f.tiled ? 0x200 : 0) | (f.long ? 0x400 : 0) | (f.deep ? 0x800 : 0) | (f.multi ? 0x1000 : 0)
);

// What comes before the offsets of the chunks: one header, or (of parts) a header for each part and an empty one to end them
const Head = bin.Steps({
	magic:		bin.Expect(u32, 20000630),
	flags:		Flags,
}).next(f => ({
	headers:	f.flags.multi
		? bin.as(bin.RemainingArray(bin.as(HeaderSpec, h => Object.keys(h).length ? h : undefined)), {to: (v: Partial<Header>[]) => v, from: (v: Partial<Header>[]) => [...v, {}]})
		: bin.Array(1, HeaderSpec),
}));

// a block of scanlines (from y), or a tile (of a level); in a file of parts, after the part it is of
const Lines	= {y: i32, data: bin.Buffer(i32)};
const Tile	= {tile: {x: i32, y: i32, levelX: i32, levelY: i32}, data: bin.Buffer(i32)};
const Chunk = (multi: boolean, tiled: boolean) => ({...multi ? {part: i32} : {}, ...tiled ? Tile : Lines}) as typeof Lines | typeof Tile;

const modp = (a: number, b: number) => ((a % b) + b) % b;
const divp = (a: number, b: number) => Math.floor(a / b);
// how many of a..b (inclusive) a channel sampled every s has samples at
const samples = (s: number, a: number, b: number) => divp(b, s) - divp(a, s) + (divp(a, s) * s < a ? 0 : 1);
const bytesOf = (type: number) => type === HALF ? 2 : 4;

//-----------------------------------------------------------------------------
// decompressors: each gives the block's bytes as uncompressed (scanlines, each channel's samples in turn)
//-----------------------------------------------------------------------------

// ZIP's and RLE's last steps: each byte was the difference from the one before (plus 128), and the bytes were split into
// those at even places then those at odd ones
function unpredict(t: Uint8Array) {
	for (let i = 1; i < t.length; i++)
		t[i] = t[i - 1] + t[i] - 128;
	const out = new Uint8Array(t.length), half = (t.length + 1) >> 1;
	for (let i = 0, j = 0; i < t.length; j++) {
		out[i++] = t[j];
		if (i < t.length)
			out[i++] = t[half + j];
	}
	return out;
}

function rle(data: Uint8Array, size: number) {
	const out = new Uint8Array(size);
	let o = 0;
	for (let i = 0; i < data.length && o < size;) {
		const n = (data[i++] << 24) >> 24;
		if (n < 0) {
			out.set(data.subarray(i, i - n), o);
			o -= n;
			i -= n;
		} else {
			out.fill(data[i++], o, o + n + 1);
			o += n + 1;
		}
	}
	return out;
}

// a block's channels as PIZ, PXR24 and B44 keep them: each channel's samples (in 16-bit words) for the whole block in
// turn, then put back into scanlines
interface Plane {
	channel: Channel; nx: number; ny: number; words: number; start: number;
}
function planesOf(channels: Channel[], x0: number, y0: number, x1: number, y1: number) {
	let start = 0;
	return channels.map(channel => {
		const nx = samples(channel.xs, x0, x1), ny = samples(channel.ys, y0, y1), words = bytesOf(channel.type) >> 1;
		const plane = {channel, nx, ny, words, start};
		start += nx * ny * words;
		return plane;
	});
}
function toScanlines(planes: Plane[], words: Uint16Array, y0: number, y1: number, size: number) {
	const out = new Uint8Array(size), view = new DataView(out.buffer);
	const at = planes.map(p => p.start);
	let o = 0;
	for (let y = y0; y <= y1; y++) {
		planes.forEach((p, k) => {
			if (modp(y, p.channel.ys))
				return;
			for (let i = 0, n = p.nx * p.words; i < n; i++, o += 2)
				view.setUint16(o, words[at[k]++], true);
		});
	}
	return out;
}

// PIZ's block: the bytes min..max of a bitmap of the 16-bit values used, then the Huffman coded words
const PizBlock = bin.Steps({min: u16, max: u16}).next(p => ({
	used:	bin.Buffer(p.min <= p.max ? p.max - p.min + 1 : 0),
	coded:	bin.Buffer(i32),
}));
// the Huffman code's: the least and most symbols with lengths, and the coded words' bits, which follow the lengths' table
const HuffmanHead = {
	least:	u32,
	most:	u32,
	_:		bin.SkipType(4),
	bits:	u32,
	__:		bin.SkipType(4),
	rest:	bin.Remainder,
};

// PIZ: the words of the block (as indices into the values used), Huffman coded, wavelet transformed
function piz(data: Uint8Array, planes: Plane[], y0: number, y1: number, size: number) {
	const {min, max, used, coded} = bin.read(new bin.stream(data), PizBlock);
	if (max >= 8192)
		throw new Error('EXR PIZ bitmap is too large');
	const bitmap = new Uint8Array(8192);
	bitmap.set(used, min);
	const lut = new Uint16Array(65536);
	let k = 0;
	for (let i = 0; i < 65536; i++)
		if (i === 0 || bitmap[i >> 3] & (1 << (i & 7)))
			lut[k++] = i;
	const maxValue = k - 1;
	const total = planes.reduce((n, p) => n + p.nx * p.ny * p.words, 0);
	const words = huffman(coded, total);
	for (const p of planes)
		for (let j = 0; j < p.words; j++)
			wavelet(words, p.start + j, p.nx, p.words, p.ny, p.nx * p.words, maxValue);
	for (let i = 0; i < words.length; i++)
		words[i] = lut[words[i]];
	return toScanlines(planes, words, y0, y1, size);
}

// OpenEXR's Huffman code of 16-bit words: the code lengths (6 bits each, with runs of zeros), codes counting up from the longest,
// and a symbol (the largest) that repeats the last word as many times as the next 8 bits say. (Not bin.bit.PrefixCode's: its
// codes count up from the shortest, and are at most 30 bits; these may be 58.)
function huffman(data: Uint8Array, count: number) {
	const {least, most, bits, rest} = bin.read(new bin.stream(data), HuffmanHead);
	if (least >= 65537 || most >= 65537)
		throw new Error('EXR Huffman table is invalid');
	const r = new bin.bit.stream(rest, true);
	const lengths = new Uint8Array(65537);
	for (let i = least; i <= most; i++) {
		const l = r.getBits(6);
		if (l >= 59) {
			const run = l === 63 ? r.getBits(8) + 6 : l - 59 + 2;
			if (i + run > most + 1)
				throw new Error('EXR Huffman table runs too long');
			i += run - 1;
		} else {
			lengths[i] = l;
		}
	}
	// the longest codes first, each length's from where the one longer left off
	const n = new Array(59).fill(0), codes = new Float64Array(65537);
	for (let i = least; i <= most; i++)
		n[lengths[i]]++;
	for (let i = 58, code = 0; i > 0; i--) {
		const next = Math.floor((code + n[i]) / 2);
		n[i] = code;
		code = next;
	}
	for (let i = least; i <= most; i++)
		if (lengths[i])
			codes[i] = n[lengths[i]]++;

	// a table of the first 14 bits: a short code's symbol and length, or the symbols of long codes starting so
	const DEC = 14;
	const len = new Uint8Array(1 << DEC), lit = new Int32Array(1 << DEC), long: number[][] = [];
	for (let i = least; i <= most; i++) {
		const l = lengths[i], code = codes[i];
		if (l > DEC) {
			(long[Math.floor(code / 2 ** (l - DEC))] ??= []).push(i);
		} else if (l) {
			len.fill(l, code * 2 ** (DEC - l), (code + 1) * 2 ** (DEC - l));
			lit.fill(i, code * 2 ** (DEC - l), (code + 1) * 2 ** (DEC - l));
		}
	}

	// the codes start at the byte after the table's (its last bits unused)
	r.seek(Math.ceil(r.tell() / 8) * 8);
	const end = r.tell() + bits;
	const out = new Uint16Array(count);
	let o = 0;
	while (r.tell() < end) {
		const p = r.peekBits(DEC);
		let symbol: number;
		if (len[p]) {
			symbol = lit[p];
			r.skip(len[p]);
		} else {
			const found = long[p]?.find(s => r.peekBits(lengths[s]) === codes[s]);
			if (found === undefined)
				throw new Error('EXR Huffman code is invalid');
			symbol = found;
			r.skip(lengths[symbol]);
		}
		if (symbol === most) {
			const run = r.getBits(8);
			if (!o || o + run > count)
				throw new Error('EXR Huffman run is invalid');
			out.fill(out[o - 1], o, o + run);
			o += run;
		} else {
			if (o >= count)
				throw new Error('EXR Huffman data is too long');
			out[o++] = symbol;
		}
	}
	if (o !== count)
		throw new Error(`EXR Huffman data is short: ${o} of ${count}`);
	return out;
}

// PIZ's wavelet, undone: in place over an nx by ny grid of words `ox` apart along a row and `oy` apart down it; 14-bit
// pairs when the values all fit 14 bits, else 16-bit ones
function wavelet(w: Uint16Array, start: number, nx: number, ox: number, ny: number, oy: number, mx: number) {
	const w14 = mx < (1 << 14);
	const dec = (l: number, h: number): [number, number] => {
		if (w14) {
			const ls = (l << 16) >> 16, hs = (h << 16) >> 16, ai = ls + (hs & 1) + (hs >> 1);
			return [ai & 0xffff, (ai - hs) & 0xffff];
		}
		const b = (l - (h >> 1)) & 0xffff;
		return [(h + b - 32768) & 0xffff, b];
	};
	const n = Math.min(nx, ny);
	let p = 1;
	while (p <= n)
		p <<= 1;
	p >>= 1;
	let p2 = p;
	p >>= 1;
	while (p >= 1) {
		let py = start;
		const ey = start + oy * (ny - p2), oy1 = oy * p, oy2 = oy * p2, ox1 = ox * p, ox2 = ox * p2;
		for (; py <= ey; py += oy2) {
			let px = py;
			const ex = py + ox * (nx - p2);
			for (; px <= ex; px += ox2) {
				const p01 = px + ox1, p10 = px + oy1, p11 = p10 + ox1;
				const [i00, i10] = dec(w[px], w[p10]), [i01, i11] = dec(w[p01], w[p11]);
				[w[px], w[p01]] = dec(i00, i01);
				[w[p10], w[p11]] = dec(i10, i11);
			}
			if (nx & p) {
				const p10 = px + oy1;
				[w[px], w[p10]] = dec(w[px], w[p10]);
			}
		}
		if (ny & p) {
			let px = py;
			const ex = py + ox * (nx - p2);
			for (; px <= ex; px += ox2) {
				const p01 = px + ox1;
				[w[px], w[p01]] = dec(w[px], w[p01]);
			}
		}
		p2 = p;
		p >>= 1;
	}
}

// PXR24: each scanline's channels as planes of bytes (most significant first) of differences; floats cut to 24 bits
function pxr24(data: Uint8Array, channels: Channel[], x0: number, x1: number, y0: number, y1: number, size: number) {
	const out = new Uint8Array(size), view = new DataView(out.buffer);
	let i = 0, o = 0;
	for (let y = y0; y <= y1; y++) {
		for (const c of channels) {
			if (modp(y, c.ys))
				continue;
			const n = samples(c.xs, x0, x1);
			let pixel = 0;
			if (c.type === HALF) {
				for (let j = 0; j < n; j++, o += 2)
					view.setUint16(o, pixel = (pixel + ((data[i + j] << 8) | data[i + n + j])) & 0xffff, true);
				i += 2 * n;
			} else {
				const planes = c.type === UINT ? 4 : 3;
				for (let j = 0; j < n; j++, o += 4) {
					const diff = (data[i + j] << 24 | data[i + n + j] << 16 | data[i + 2 * n + j] << 8 | (planes === 4 ? data[i + 3 * n + j] : 0)) >>> 0;
					view.setUint32(o, pixel = (pixel + diff) >>> 0, true);
				}
				i += planes * n;
			}
		}
	}
	return out;
}

// B44(A): half channels in 4x4 blocks of 14 bytes (a word and 6-bit differences, shifted) or 3 (all one word); other
// channels as they are
function b44(data: Uint8Array, planes: Plane[], y0: number, y1: number, size: number) {
	const total = planes.reduce((n, p) => n + p.nx * p.ny * p.words, 0), words = new Uint16Array(total);
	const s = new Uint16Array(16), dataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
	let at = 0;
	for (const p of planes) {
		if (p.channel.type !== HALF) {
			for (let i = 0; i < p.nx * p.ny * p.words; i++, at += 2)
				words[p.start + i] = dataView.getUint16(at, true);
			continue;
		}
		if (p.channel.linear)
			throw new Error('EXR B44 of perceptually linear channels is not supported');
		for (let y = 0; y < p.ny; y += 4) {
			for (let x = 0; x < p.nx; x += 4) {
				const b = data.subarray(at);
				if (b[2] >= (13 << 2)) {
					s.fill((b[0] << 8) | b[1]);
					at += 3;
				} else {
					const shift = b[2] >> 2, bias = 0x20 << shift;
					const d = (v: number) => (v & 0x3f) << shift;
					s[0]	= (b[0] << 8) | b[1];
					s[4]	= s[0]	+ d((b[2] << 4) | (b[3] >> 4)) - bias;
					s[8]	= s[4]	+ d((b[3] << 2) | (b[4] >> 6)) - bias;
					s[12]	= s[8]	+ d(b[4]) - bias;
					s[1]	= s[0]	+ d(b[5] >> 2) - bias;
					s[5]	= s[4]	+ d((b[5] << 4) | (b[6] >> 4)) - bias;
					s[9]	= s[8]	+ d((b[6] << 2) | (b[7] >> 6)) - bias;
					s[13]	= s[12]	+ d(b[7]) - bias;
					s[2]	= s[1]	+ d(b[8] >> 2) - bias;
					s[6]	= s[5]	+ d((b[8] << 4) | (b[9] >> 4)) - bias;
					s[10]	= s[9]	+ d((b[9] << 2) | (b[10] >> 6)) - bias;
					s[14]	= s[13]	+ d(b[10]) - bias;
					s[3]	= s[2]	+ d(b[11] >> 2) - bias;
					s[7]	= s[6]	+ d((b[11] << 4) | (b[12] >> 4)) - bias;
					s[11]	= s[10]	+ d((b[12] << 2) | (b[13] >> 6)) - bias;
					s[15]	= s[14]	+ d(b[13]) - bias;
					at += 14;
				}
				// (the words were stored with the sign flipped so that they order as their values do)
				for (let i = 0; i < 16; i++)
					s[i] = s[i] & 0x8000 ? s[i] & 0x7fff : ~s[i];
				for (let j = 0; j < 4 && y + j < p.ny; j++)
					for (let i = 0; i < 4 && x + i < p.nx; i++)
						words[p.start + (y + j) * p.nx + x + i] = s[j * 4 + i];
			}
		}
	}
	return toScanlines(planes, words, y0, y1, size);
}

//-----------------------------------------------------------------------------
// EXR
//-----------------------------------------------------------------------------

export class EXR extends Image {
	static check(data: Uint8Array): boolean {
		return data[0] === 0x76 && data[1] === 0x2f && data[2] === 0x31 && data[3] === 0x01;
	}

	static load(data: Uint8Array): EXR {
		if (!EXR.check(data))
			throw new Error('Not an OpenEXR file');
		const stream = new bin.stream(data);
		const {flags, headers: [header]} = bin.read(stream, Head);
		if (flags.deep || header.type?.startsWith('deep'))
			throw new Error('OpenEXR deep data is not supported');
		if (!header.channels || !header.compression || !header.dataWindow)
			throw new Error('OpenEXR header lacks channels, compression or dataWindow');
		const lines = LINES[header.compression];
		if (!lines)
			throw new Error(`Unsupported OpenEXR compression ${header.compression}`);

		const {x0, y0, x1, y1} = header.dataWindow, width = x1 - x0 + 1, height = y1 - y0 + 1;
		const tiles = flags.tiled || header.type === 'tiledimage' ? header.tiles : undefined;
		const chunks = tiles ? Math.ceil(width / tiles.x) * Math.ceil(height / tiles.y) : Math.ceil(height / lines);
		// (the first part's; of a part with levels, level 0's tiles come first)
		const offsets = bin.read(stream, bin.Array(chunks, u64));
		const Block = Chunk(flags.multi, !!tiles), compression = header.compression;

		const channels = header.channels as Channel[];
		const pick = choose(channels.map(c => c.name));
		let decoded: Promise<Map<string, Float32Array>> | undefined;
		const decode = async () => {
			const decoded = new Map<string, Float32Array>();
			for (const c of channels)
				decoded.set(c.name, new Float32Array(width * height));
			for (const offset of offsets) {
				const chunk = bin.read(new bin.stream(data.subarray(offset)), Block);
				let bx0 = x0, bx1 = x1, by0: number, by1: number;
				if ('tile' in chunk) {
					bx0 = x0 + chunk.tile.x * tiles!.x;
					bx1 = Math.min(x1, bx0 + tiles!.x - 1);
					by0 = y0 + chunk.tile.y * tiles!.y;
					by1 = Math.min(y1, by0 + tiles!.y - 1);
				} else {
					by0 = chunk.y;
					by1 = Math.min(y1, by0 + lines - 1);
				}
				const packed = chunk.data;
				const full = channels.reduce((n, ch) => n + samples(ch.xs, bx0, bx1) * samples(ch.ys, by0, by1) * bytesOf(ch.type), 0);
				const raw = packed.length >= full ? packed : await uncompress(compression, packed, channels, bx0, bx1, by0, by1, full);
				scatter(raw, channels, bx0, bx1, by0, by1, x0, y0, width, decoded);
			}
			return decoded;
		};

		const plane = (name: string) => ({width, height, array: Float32Array, linear: true, getPixels: async () => (await (decoded ??= decode())).get(name)!});
		const planes: Partial<Record<PlaneName, ReturnType<typeof plane>>> = {};
		for (const [as, name] of Object.entries(pick))
			planes[as as PlaneName] = plane(name);
		const image = new EXR('2d', width, height, planes);
		image.channelNames	= channels.map(c => c.name);
		image.float		= channels.some(c => c.type === FLOAT && Object.values(pick).includes(c.name));
		return image;
	}

	channelNames: string[] = [];	// all it has, of which the planes are some
	float = false;				// some of those are 32-bit floats (not halves), which saving can keep

	// The image as linear floats (taken from sRGB unless linear already) in scanlines of 16, ZIP compressed: half channels,
	// or float with `float`; RGBA, RGB, or grey (Y, with alpha if it has any) if it is all grey
	static async save(image: Image, {float = false} = {}): Promise<Uint8Array> {
		const names = Object.keys(image.planes);
		const grey = names.every(n => n === 'Y' || n === 'V' || n === 'A' || n === 'YA');
		const alpha = names.some(n => n.endsWith('A') && n !== 'V');
		const layout = grey ? (alpha ? ['A', 'Y'] : ['Y']) : alpha ? ['A', 'B', 'G', 'R'] : ['B', 'G', 'R'];
		const plane = grey ? (alpha ? 'RGBA' : 'Y') : alpha ? 'RGBA' : 'RGB';
		const {width, height, pixels} = await linearPixels(image, plane);
		const n = plane === 'RGBA' ? 4 : plane === 'RGB' ? 3 : 1;
		// where each channel's sample is in a pixel (grey with alpha comes as RGBA: its R is the grey)
		const index = (name: string) => name === 'A' ? 3 : name === 'Y' ? 0 : 'RGB'.indexOf(name);
		const size = float ? 4 : 2;

		const blocks: Uint8Array[] = [];
		for (let y = 0; y < height; y += 16) {
			const rows = Math.min(16, height - y), raw = new Uint8Array(rows * width * layout.length * size), view = new DataView(raw.buffer);
			let o = 0;
			for (let j = y; j < y + rows; j++)
				for (const c of layout)
					for (let x = 0, k = index(c); x < width; x++, o += size) {
						const v = pixels[(j * width + x) * n + k];
						if (float)
							view.setFloat32(o, v, true);
						else
							view.setFloat16(o, v, true);
					}
			const packed = await bin.compress('deflate')(predict(raw));
			blocks.push(packed.length < raw.length ? packed : raw);
		}
		const window = {x0: 0, y0: 0, x1: width - 1, y1: height - 1};
		const header: Header = {
			channels:			layout.map(name => ({name, type: float ? FLOAT : HALF, linear: false, _: undefined, xs: 1, ys: 1})),
			compression:		'ZIP',
			dataWindow:			window,
			displayWindow:		window,
			lineOrder:			0,
			pixelAspectRatio:	1,
			screenWindowCenter:	{x: 0, y: 0},
			screenWindowWidth:	1,
		};
		const s = new bin.growingStream();
		bin.write(s, Head, {magic: undefined, flags: {version: 2, tiled: false, long: false, deep: false, multi: false}, headers: [header]});
		// (each chunk's offset: after the table of them, and the chunks before it, each its y and size as well as its data)
		const offsets = blocks.reduce((at, b) => [...at, at.at(-1)! + 8 + b.length], [s.tell() + blocks.length * 8]).slice(0, -1);
		bin.write(s, bin.Array(blocks.length, u64), offsets);
		const Block = Chunk(false, false);
		blocks.forEach((data, i) => bin.write(s, Block, {y: i * 16, data}));
		return s.terminate();
	}
}

// ZIP's and RLE's first steps, as unpredict undoes them
function predict(raw: Uint8Array) {
	const half = (raw.length + 1) >> 1, t = new Uint8Array(raw.length);
	for (let i = 0, j = 0; i < raw.length; j++) {
		t[j] = raw[i++];
		if (i < raw.length)
			t[half + j] = raw[i++];
	}
	for (let i = t.length - 1; i > 0; i--)
		t[i] = t[i] - t[i - 1] + 128;
	return t;
}

const inflate = (data: Uint8Array) => bin.decompress('deflate')(data);

async function uncompress(compression: Compression, packed: Uint8Array, channels: Channel[], x0: number, x1: number, y0: number, y1: number, size: number): Promise<Uint8Array> {
	switch (compression) {
		case 'RLE':		return unpredict(rle(packed, size));
		case 'ZIPS':
		case 'ZIP':		return unpredict(await inflate(packed));
		case 'PIZ':		return piz(packed, planesOf(channels, x0, y0, x1, y1), y0, y1, size);
		case 'PXR24':	return pxr24(await inflate(packed), channels, x0, x1, y0, y1, size);
		case 'B44':
		case 'B44A':	return b44(packed, planesOf(channels, x0, y0, x1, y1), y0, y1, size);
		default:		return packed;
	}
}

// a block's scanlines into the channels' pictures (a sampled channel's samples spread over the pixels they stand for)
function scatter(raw: Uint8Array, channels: Channel[], x0: number, x1: number, y0: number, y1: number, ox: number, oy: number, width: number, out: Map<string, Float32Array>) {
	const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	let o = 0;
	for (let y = y0; y <= y1; y++) {
		for (const c of channels) {
			if (modp(y, c.ys))
				continue;
			const pixels = out.get(c.name)!, n = samples(c.xs, x0, x1), first = divp(x0 + c.xs - 1, c.xs) * c.xs;
			for (let i = 0; i < n; i++) {
				const v = c.type === HALF ? view.getFloat16(o, true) : c.type === FLOAT ? view.getFloat32(o, true) : view.getUint32(o, true);
				o += bytesOf(c.type);
				for (let dy = 0; dy < c.ys && y + dy <= y1; dy++)
					for (let dx = 0, x = first + i * c.xs; dx < c.xs && x + dx <= x1; dx++)
						pixels[(y + dy - oy) * width + x + dx - ox] = v;
			}
		}
	}
}

// which channels stand for which planes: R, G, B and A, or Y (and A); else those of the first layer ('name.R' ...) that
// has them; else the first channel as grey
function choose(names: string[]): Partial<Record<PlaneName, string>> {
	const prefixes = ['', ...new Set(names.filter(n => n.includes('.')).map(n => n.slice(0, n.lastIndexOf('.') + 1)))];
	for (const prefix of prefixes) {
		const has = (c: string) => names.includes(prefix + c);
		if (has('R') && has('G') && has('B'))
			return {R: prefix + 'R', G: prefix + 'G', B: prefix + 'B', ...has('A') ? {A: prefix + 'A'} : {}};
		if (has('Y'))
			return {Y: prefix + 'Y', ...has('A') ? {A: prefix + 'A'} : {}};
	}
	return {Y: names[0]};
}
