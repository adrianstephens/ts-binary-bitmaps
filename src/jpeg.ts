import * as bin from '@isopodlabs/binary';
import {Image, PlaneName, clamp8, saveable} from './common';

const u8 = bin.UINT8;
const u16be = bin.UINT16_BE;

//-----------------------------------------------------------------------------
// JPEG
//-----------------------------------------------------------------------------

const JPEGMarker = {
	SOI:	0xD8,
	EOI:	0xD9,
	APP0:	0xE0,
	APP1:	0xE1,
	COM:	0xFE,
	DQT:	0xDB,
	DHT:	0xC4,
	SOF0:	0xC0,
	SOF2:	0xC2,
	SOS:	0xDA,
	DRI:	0xDD,
	RST0:	0xD0,
	RST1:	0xD1,
	RST2:	0xD2,
	RST3:	0xD3,
	RST4:	0xD4,
	RST5:	0xD5,
	RST6:	0xD6,
	RST7:	0xD7,
} as const;

const DQTTable = {
	packed:	bin.Merge(bin.BitFields({id: 4, size: 4} as const)),
	values:	bin.Optional(s => s.obj.size,
		bin.Buffer(64, bin.typedArray.Uint16be),
		bin.Buffer(64, Uint8Array)
	),
};

class HuffTable extends bin.Class({
	packed:	bin.Merge(bin.BitFields({id: 4, cls: 4} as const)),
	counts:	bin.Buffer(16),
	values:	bin.Buffer(s => s.obj.counts.reduce((a: number, b: number) => a + b, 0)),
}) {
	table: number[][] = [];

	constructor(s: bin.stream) {
		super(s);

		for (let len = 0, code = 0, k = 0; len < 16; len++) {
			const table = [];
			for (let i = 0; i < this.counts[len]; i++)
				table[code++] = this.values[k++];
			this.table[len] = table;
			code <<= 1;
		}
	}

	read(readBits: (n: number) => number) {
		let code = 0;
		for (let len = 0; len < 16; len++) {
			code = (code << 1) | readBits(1);
			const v = this.table[len][code];
			if (v !== undefined)
				return v;
		}
		throw new Error('Invalid JPEG Huffman code');
	};

}

//-----------------------------------------------------------------------------
// frame
//-----------------------------------------------------------------------------

class FrameComponent extends bin.Class({
	id: 		u8,
	sampling:	bin.Merge(bin.BitFields({v: 4, h: 4} as const)),
	qtableId:	u8,
}) {
	n:		number;
	blocks = new Uint8Array();

	constructor(s: bin.stream) {
		super(s);
		this.n	= this.h * this.v;
	}
/*
	sampler(mi: number, maxH: number, maxV: number) {
		const blocks = this.blocks.subarray(mi * this.n << 6);
		const h = this.h;
		const v = this.v;

		return (y: number) => {
			const sy = ((y * v) / maxV) | 0;
			const by = sy >> 3;
			const py = sy & 7;
			const blocksx = blocks.subarray(((by * h) << 6) + (py << 3));
			return (x: number) => {
				const sx = ((x * h) / maxH) | 0;
				const bx = sx >> 3;
				const px = sx & 7;
				return blocksx[(bx << 6) + px];
			};
		};
	}
		*/
}

class SOF extends bin.Class(JPGblock({
	precision:	u8,
	height:		u16be,
	width:		u16be,
	components: bin.Array(u8, FrameComponent)
})) {
	get maxH()	{ return this.components.reduce((a, c) => Math.max(a, c.v), 1); }
	get maxV()	{ return this.components.reduce((a, c) => Math.max(a, c.h), 1); }
	get mcus()	{ return Math.ceil(this.width / (this.maxH * 8)) * Math.ceil(this.height / (this.maxV * 8)); }

	constructor(s: bin.stream) {
		super(s);
		const mcus = this.mcus;
		for (const c of this.components)
			c.blocks	= new Uint8Array(mcus * c.n * 64);
	}

};

//-----------------------------------------------------------------------------
// decoding
//-----------------------------------------------------------------------------

const zigzag = new Uint8Array([
	0, 1, 8, 16, 9, 2, 3, 10,
	17, 24, 32, 25, 18, 11, 4, 5,
	12, 19, 26, 33, 40, 48, 41, 34,
	27, 20, 13, 6, 7, 14, 21, 28,
	35, 42, 49, 56, 57, 50, 43, 36,
	29, 22, 15, 23, 30, 37, 44, 51,
	58, 59, 52, 45, 38, 31, 39, 46,
	53, 60, 61, 54, 47, 55, 62, 63,
]);

const cosTable = (() => {
	const t = new Float64Array(64);
	for (let u = 0; u < 8; u++)
		for (let x = 0; x < 8; x++)
			t[(u << 3) + x] = Math.cos(((2 * x + 1) * u * Math.PI) / 16);
	return t;
})();

function idctBlock(coeff: Int32Array, out: Uint8Array) {
	const tmp = new Float64Array(64);
	for (let y = 0; y < 8; y++) {
		for (let x = 0; x < 8; x++) {
			let sum = 0;
			for (let u = 0; u < 8; u++) {
				const cu = u === 0 ? 0.7071067811865476 : 1;
				sum += cu * coeff[(y << 3) + u] * cosTable[(u << 3) + x];
			}
			tmp[(y << 3) + x] = sum * 0.5;
		}
	}

	for (let x = 0; x < 8; x++) {
		for (let y = 0; y < 8; y++) {
			let sum = 0;
			for (let v = 0; v < 8; v++) {
				const cv = v === 0 ? 0.7071067811865476 : 1;
				sum += cv * tmp[(v << 3) + x] * cosTable[(v << 3) + y];
			}
			out[(y << 3) + x] = clamp8((sum * 0.5 + 128 + 0.5) | 0);
		}
	}
}

interface DecodeComponent {
	n:		number;
	q:		ArrayLike<number>;
	dc:		HuffTable;
	ac:		HuffTable;
	pred:	number;
	blocks:	Uint8Array;
}

function decodeScan(components: DecodeComponent[], scan: Uint8Array, mcus: number, restartInterval: number) {
	let p			= 0;
	let bitBuf		= 0;
	let bitLen		= 0;

	const readByte = () => {
		while (p < scan.length) {
			const b = scan[p++];
			if (b !== 0xFF)
				return b;

			if (p >= scan.length)
				return -1;

			const m = scan[p++];
			if (m === 0x00)
				return 0xFF;

			throw new Error(`Unexpected JPEG marker in entropy data 0x${m.toString(16)}`);
		}
		return -1;
	};

	const readBits = (n: number) => {
		while (bitLen < n) {
			const b = readByte();
			if (b < 0)
				throw new Error('Unexpected end of JPEG scan data');
			bitBuf = (bitBuf << 8) | b;
			bitLen += 8;
		}
		bitLen -= n;
		return (bitBuf >> bitLen) & ((1 << n) - 1);
	};

	function receiveExtend(v: number, n: number) {
		if (!n)
			return 0;
		const m = 1 << (n - 1);
		return v < m ? v - ((1 << n) - 1) : v;
	}

	const block = new Int32Array(64);
	for (let mi = 0; mi < mcus; mi++) {
		for (const c of components) {
			for (let i = 0; i < c.n; i++) {
				block.fill(0);
				const dcLen = c.dc.read(readBits);
				c.pred += receiveExtend(readBits(dcLen), dcLen);
				block[0] = c.pred * c.q[0];

				for (let k = 1, rs; k < 64 && (rs = c.ac.read(readBits));) {
					if (rs === 0xF0) {
						k += 16;
					} else {
						k += rs >> 4;
						if (k < 64) {
							const acLen = rs & 0x0F;
							block[zigzag[k]] = receiveExtend(readBits(acLen), acLen) * c.q[k];
							k++;
						}
					}
				}

				idctBlock(block, c.blocks.subarray((mi * c.n + i) << 6));
			}
		}

		if (restartInterval && (mi + 1) < mcus && (mi + 1) % restartInterval === 0) {
			bitBuf = 0;
			bitLen = 0;
			for (const c of components)
				c.pred = 0;

			const p0 = p;
			while (p < scan.length && scan[p] === 0xFF)
				p++;
			if (p0 === p || p >= scan.length)
				throw new Error('Missing JPEG restart marker');

			const marker	= scan[p++];
			const expected	= JPEGMarker.RST0 + ((mi / restartInterval) & 7);
			if (marker !== expected)
				throw new Error(`Expected JPEG restart marker 0x${expected.toString(16)}, got 0x${marker.toString(16)}`);
		}
	}
}

class SOS extends bin.Class(JPGblock({
	components: bin.Array(u8, {
		id:		u8,
		tables: bin.Merge(bin.BitFields({ac: 4, dc: 4} as const)),
	}),
	specStart:	u8,
	specEnd:	u8,
	approx:		u8,
})) {
	constructor(s: bin.stream) {
		super(s);

		let restartInterval = 0;
		let sof;
		const dqtMap	= new Map<number, ArrayLike<number>>();
		const dcMap		= new Map<number, HuffTable>();
		const acMap		= new Map<number, HuffTable>();

		const segments	= s.obj.obj as bin.ReadType<typeof JPEGSegment>[];
		for (const seg of segments) {
			switch (seg.marker) {
				case JPEGMarker.SOF0:
				case JPEGMarker.SOF2:
					sof = seg;
					break;

				case JPEGMarker.DQT:
					for (const t of seg.array)
						dqtMap.set(t.id, t.values);
					break;

				case JPEGMarker.DHT:
					for (const t of seg.array) {
						if (t.cls)
							acMap.set(t.id, t);
						else
							dcMap.set(t.id, t);
					}
					break;

				case JPEGMarker.DRI:
					restartInterval = seg.dri;
					break;
			}
		}
		if (!sof)
			throw new Error('JPEG missing SOF');

		const scanTables = new Map<number, {dc: number, ac: number}>();
		for (const c of this.components)
			scanTables.set(c.id, c);

		const components = sof.components.map(c => {
			const sc = scanTables.get(c.id);
			if (!sc)
				throw new Error(`JPEG missing SOS component ${c.id}`);

			const q		= dqtMap.get(c.qtableId);
			const dc	= dcMap.get(sc.dc);
			const ac	= acMap.get(sc.ac);
			if (!q || !dc || !ac)
				throw new Error('JPEG missing DQT/DHT table');

			return {n: c.n, q, dc, ac, pred: 0, blocks: c.blocks};
		});

		decodeScan(components, s.remainder(), sof.mcus, restartInterval);
	}
};

//-----------------------------------------------------------------------------
// parsing
//-----------------------------------------------------------------------------

function JPGblock<T extends bin.Type>(type: T) {
	return bin.Size(s => u16be.get(s) - 2, type);
}

const JPEGSegment = {
	ff:		bin.Expect(u8, 0xFF),
	marker: bin.as(u8, bin.EnumV(JPEGMarker)),
	_:	bin.Switch('marker', {
		[JPEGMarker.SOI]:	{},
		[JPEGMarker.EOI]:	{},
		[JPEGMarker.RST0]:	{}, [JPEGMarker.RST1]: {}, [JPEGMarker.RST2]: {}, [JPEGMarker.RST3]: {}, [JPEGMarker.RST4]: {}, [JPEGMarker.RST5]: {}, [JPEGMarker.RST6]: {}, [JPEGMarker.RST7]: {},
		[JPEGMarker.DRI]:	JPGblock({dri: u16be}),
		[JPEGMarker.APP0]:	JPGblock(bin.Remainder),
		[JPEGMarker.APP1]:	JPGblock(bin.Remainder),
		[JPEGMarker.COM]:	JPGblock(bin.RemainingString()),
		[JPEGMarker.DQT]:	JPGblock({array: bin.RemainingArray(DQTTable)}),
		[JPEGMarker.DHT]:	JPGblock({array: bin.RemainingArray(HuffTable)}),
		[JPEGMarker.SOF0]:	SOF,
		[JPEGMarker.SOF2]:	SOF,
		[JPEGMarker.SOS]:	SOS,
		default:			JPGblock(bin.Remainder),
	}),
};

export type JPEGSegment = bin.ReadType<typeof JPEGSegment>;

//-----------------------------------------------------------------------------
// encoding
//-----------------------------------------------------------------------------

// Annex K's example tables, in natural order, which a quality scales
const LUMINANCE_Q = [
	16, 11, 10, 16, 24, 40, 51, 61,		12, 12, 14, 19, 26, 58, 60, 55,		14, 13, 16, 24, 40, 57, 69, 56,		14, 17, 22, 29, 51, 87, 80, 62,
	18, 22, 37, 56, 68, 109, 103, 77,	24, 35, 55, 64, 81, 104, 113, 92,	49, 64, 78, 87, 103, 121, 120, 101,	72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMINANCE_Q = [
	17, 18, 24, 47, 99, 99, 99, 99,		18, 21, 26, 66, 99, 99, 99, 99,		24, 26, 56, 99, 99, 99, 99, 99,		47, 66, 99, 99, 99, 99, 99, 99,
	...Array(32).fill(99),
];

// a table scaled for `quality` (1 to 100) as libjpeg scales it, in the zigzag order DQT stores
function quantTable(base: number[], quality: number) {
	const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
	return Uint8Array.from(zigzag, i => Math.min(255, Math.max(1, Math.floor((base[i] * scale + 50) / 100))));
}

// The forward DCT of a block of level-shifted samples, the inverse of idctBlock: coefficients in natural order
function fdctBlock(samples: Float64Array, out: Float64Array) {
	const tmp = new Float64Array(64);
	for (let y = 0; y < 8; y++) {
		for (let u = 0; u < 8; u++) {
			let sum = 0;
			for (let x = 0; x < 8; x++)
				sum += samples[(y << 3) + x] * cosTable[(u << 3) + x];
			tmp[(y << 3) + u] = sum * 0.5 * (u ? 1 : Math.SQRT1_2);
		}
	}
	for (let u = 0; u < 8; u++) {
		for (let v = 0; v < 8; v++) {
			let sum = 0;
			for (let y = 0; y < 8; y++)
				sum += tmp[(y << 3) + u] * cosTable[(v << 3) + y];
			out[(v << 3) + u] = sum * 0.5 * (v ? 1 : Math.SQRT1_2);
		}
	}
}

interface EncodeComponent {
	samples:	Float64Array;
	width:		number;
	height:		number;
	h:			number;
	v:			number;
	q:			Uint8Array;
}

// Each component's quantised blocks, coefficients in zigzag order, in the order a scan codes them: an MCU at a time, a
// component's h x v blocks in each; samples past an edge repeat it
function quantisedBlocks(components: EncodeComponent[], mcusX: number, mcusY: number) {
	const blocks: {component: number, coef: Int16Array}[] = [];
	const samples	= new Float64Array(64);
	const dct		= new Float64Array(64);
	for (let my = 0; my < mcusY; my++) {
		for (let mx = 0; mx < mcusX; mx++) {
			components.forEach(({samples: plane, width, height, h, v, q}, component) => {
				for (let by = 0; by < v; by++) {
					for (let bx = 0; bx < h; bx++) {
						const x0 = (mx * h + bx) * 8, y0 = (my * v + by) * 8;
						for (let i = 0; i < 64; i++)
							samples[i] = plane[Math.min(y0 + (i >> 3), height - 1) * width + Math.min(x0 + (i & 7), width - 1)] - 128;
						fdctBlock(samples, dct);
						blocks.push({component, coef: Int16Array.from(zigzag, (n, k) => Math.round(dct[n] / q[k]))});
					}
				}
			});
		}
	}
	return blocks;
}

const magnitude	= (v: number) => v ? 32 - Math.clz32(Math.abs(v)) : 0;
const extraBits	= (v: number) => v < 0 ? v + (1 << magnitude(v)) - 1 : v;

// Walks the symbols a scan codes `blocks` as, giving each with its table (DC then AC, luminance then chrominance) and
// the extra bits that follow it
function codeBlocks(blocks: {component: number, coef: Int16Array}[], emit: (table: number, symbol: number, size: number, bits: number) => void) {
	const pred = [0, 0, 0];
	for (const {component, coef} of blocks) {
		const dc	= component ? 2 : 0;
		const diff	= coef[0] - pred[component];
		pred[component] = coef[0];
		emit(dc, magnitude(diff), magnitude(diff), extraBits(diff));
		let run = 0;
		for (let k = 1; k < 64; k++) {
			if (coef[k]) {
				for (; run > 15; run -= 16)
					emit(dc + 1, 0xF0, 0, 0);
				emit(dc + 1, run << 4 | magnitude(coef[k]), magnitude(coef[k]), extraBits(coef[k]));
				run = 0;
			} else {
				run++;
			}
		}
		if (run)
			emit(dc + 1, 0, 0, 0);
	}
}

// The Huffman table for symbols with these frequencies, as Annex K.2 builds it: Huffman's code lengths with one more
// symbol reserved so no code is all ones, lengths over 16 folded back, then the reserved one dropped
function huffmanTable(freq: number[]) {
	const f		= [...freq, 1];
	const size	= Array<number>(257).fill(0);
	const next	= Array<number>(257).fill(-1);
	for (;;) {
		let c1 = -1, c2 = -1;
		for (let i = 0; i < 257; i++) {
			if (f[i] && (c1 < 0 || f[i] <= f[c1]))
				c1 = i;
		}
		for (let i = 0; i < 257; i++) {
			if (f[i] && i !== c1 && (c2 < 0 || f[i] <= f[c2]))
				c2 = i;
		}
		if (c2 < 0)
			break;
		f[c1] += f[c2];
		f[c2] = 0;
		for (size[c1]++; next[c1] >= 0; size[c1]++)
			c1 = next[c1];
		next[c1] = c2;
		for (size[c2]++; next[c2] >= 0; size[c2]++)
			c2 = next[c2];
	}

	const counts = Array<number>(33).fill(0);
	size.forEach(n => n && counts[n]++);
	for (let i = 32; i > 16; i--) {
		while (counts[i]) {
			let j = i - 2;
			while (!counts[j])
				j--;
			counts[i] -= 2;
			counts[i - 1]++;
			counts[j + 1] += 2;
			counts[j]--;
		}
	}
	let longest = 16;
	while (!counts[longest])
		longest--;
	counts[longest]--;

	const values	= Array.from({length: 32}, (_, n) => size.flatMap((s, sym) => s === n + 1 && sym < 256 ? [sym] : [])).flat();
	const codes		= new Map<number, {code: number, length: number}>();
	for (let length = 1, code = 0, k = 0; length <= 16; length++, code <<= 1) {
		for (let i = 0; i < counts[length]; i++)
			codes.set(values[k++], {code: code++, length});
	}
	return {counts: counts.slice(1, 17), values, codes};
}

// a marker segment's bytes: its length counts itself
const segment = (marker: number, body: ArrayLike<number>) => [0xFF, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...Array.from(body)];
const be16 = (v: number) => [v >> 8, v & 255];

export class JPEG extends Image {

	constructor(public sof: bin.ReadType<typeof SOF>) {
		super('2d', sof.width, sof.height, {});

		const mcusStride = Math.ceil(sof.width / (sof.maxH * 8));
		const minId = sof.components.reduce((a, c) => Math.min(a, c.id), Infinity);

		for (const c of sof.components) {
			const width		= Math.ceil(sof.width * c.h / sof.maxH);
			const height	= Math.ceil(sof.height * c.v / sof.maxV);
			this.planes[['Y','Cb','Cr'][c.id - minId] as PlaneName] = {
				width, height,
				getPixels: async (options) => {
					const out = new Uint8Array(width * height);
					const blockX1 = Math.ceil(width / 8);
					const blockY1 = Math.ceil(height / 8);

					for (let by = 0; by < blockY1; by++) {
						const mcuY = Math.floor(by / c.v) * mcusStride * c.n + (by % c.v) * c.h;
						for (let bx = 0; bx < blockX1; bx++) {
							const block = c.blocks.subarray((mcuY + (Math.floor(bx / c.h) * c.n + bx % c.h) << 6));
							const blockX = bx << 3;
							const blockY = by << 3;
							const py1 = Math.min(height - blockY, 8);
							const px1 = Math.min(width - blockX, 8);
							for (let py = 0; py < py1; py++)
								out.set(block.subarray(py << 3, (py << 3) + px1), (blockY + py) * width + blockX);
						}
					}
					return out;
				}
			};
		}
	}

	static load(data: Uint8Array): JPEG {
		const segments = bin.read(new bin.stream(data), bin.RemainingArray(JPEGSegment));
		const sof = segments.find(s => s.marker === JPEGMarker.SOF0);
		if (!sof)
			throw new Error('JPEG missing SOF0');

		return new JPEG(sof);
	}

	// A baseline JPEG of the image's grey or colour (alpha is dropped) at `quality` (1 to 100), with Huffman tables made
	// for the image: colour as YCbCr, its chroma halved both ways when `subsample`
	static async save(image: Image, {quality = 90, subsample = true} = {}): Promise<Uint8Array> {
		const {plane, width, height, pixels} = await saveable(image, ['Y', 'RGB']);
		const n		= width * height;
		const lum	= quantTable(LUMINANCE_Q, quality);
		const chrom	= quantTable(CHROMINANCE_Q, quality);
		const chroma	= (k: number): EncodeComponent => {
			if (!subsample)
				return {width, height, h: 1, v: 1, q: chrom, samples: Float64Array.from({length: n}, (_, i) => planeOf(k, i))};
			const w = Math.ceil(width / 2), h = Math.ceil(height / 2), at = (x: number, y: number) => Math.min(y, height - 1) * width + Math.min(x, width - 1);
			return {width: w, height: h, h: 1, v: 1, q: chrom, samples: Float64Array.from({length: w * h}, (_, i) => {
				const x = (i % w) * 2, y = Math.floor(i / w) * 2;
				return (planeOf(k, at(x, y)) + planeOf(k, at(x + 1, y)) + planeOf(k, at(x, y + 1)) + planeOf(k, at(x + 1, y + 1))) / 4;
			})};
		};
		// JPEG's YCbCr (JFIF), from 0 to 255
		const planeOf = (k: number, i: number) => {
			const r = pixels[i * 3], g = pixels[i * 3 + 1], b = pixels[i * 3 + 2];
			return k === 0 ? 0.299 * r + 0.587 * g + 0.114 * b
				: k === 1 ? -0.168736 * r - 0.331264 * g + 0.5 * b + 128
				: 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
		};
		const components: EncodeComponent[] = plane === 'Y'
			? [{width, height, h: 1, v: 1, q: lum, samples: Float64Array.from(pixels)}]
			: [{width, height, h: subsample ? 2 : 1, v: subsample ? 2 : 1, q: lum, samples: Float64Array.from({length: n}, (_, i) => planeOf(0, i))}, chroma(1), chroma(2)];

		const mcu		= components[0].h * 8;
		const blocks	= quantisedBlocks(components, Math.ceil(width / mcu), Math.ceil(height / mcu));
		const freq		= Array.from({length: components.length > 1 ? 4 : 2}, () => Array<number>(256).fill(0));
		codeBlocks(blocks, (table, symbol) => freq[table][symbol]++);
		const tables	= freq.map(huffmanTable);

		const data: number[] = [];
		let acc = 0, accBits = 0;
		const put = (bits: number, size: number) => {
			acc = (acc << size) | bits;
			for (accBits += size; accBits >= 8; accBits -= 8) {
				const byte = (acc >>> (accBits - 8)) & 255;
				data.push(byte);
				if (byte === 0xFF)
					data.push(0);
			}
			acc &= (1 << accBits) - 1;
		};
		codeBlocks(blocks, (table, symbol, size, bits) => {
			const {code, length} = tables[table].codes.get(symbol)!;
			put(code, length);
			put(bits, size);
		});
		if (accBits)
			put((1 << (8 - accBits)) - 1, 8 - accBits);

		const ids = components.map((_, i) => i + 1);
		return Uint8Array.from([
			0xFF, JPEGMarker.SOI,
			...segment(JPEGMarker.APP0, [0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),	// JFIF 1.1, no density units
			...segment(JPEGMarker.DQT, [0, ...lum, ...components.length > 1 ? [1, ...chrom] : []]),
			...segment(JPEGMarker.SOF0, [8, ...be16(height), ...be16(width), components.length, ...components.flatMap(({h, v}, i) => [ids[i], h << 4 | v, i ? 1 : 0])]),
			...segment(JPEGMarker.DHT, tables.flatMap(({counts, values}, t) => [(t & 1) << 4 | t >> 1, ...counts, ...values])),
			...segment(JPEGMarker.SOS, [components.length, ...ids.flatMap((id, i) => [id, i ? 0x11 : 0]), 0, 63, 0]),
			...data,
			0xFF, JPEGMarker.EOI,
		]);
	}
};
