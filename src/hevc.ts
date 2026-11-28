import * as bin from '@isopodlabs/binary';

// An HEVC (H.265) decoder for still pictures: intra slices of any chroma format and bit depth, with tiles, wavefronts,
// PCM, transform skip, scaling lists and the range extensions' coding tools

//-----------------------------------------------------------------------------
// bitstream syntax
//-----------------------------------------------------------------------------

type Bits = bin.bit.sync_stream;

const flag = (b: Bits) => b.getBits(1) === 1;
const skip = (b: Bits, n: number) => b.seek(b.tell() + n);

function ue(b: Bits) {
	let zeros = 0;
	while (!b.getBits(1))
		zeros++;
	return 2 ** zeros - 1 + (zeros && b.getBits(zeros));
}
function se(b: Bits) {
	const k = ue(b);
	return k & 1 ? (k + 1) / 2 : -k / 2;
}
const ceilLog2	= (n: number) => n > 1 ? 32 - Math.clz32(n - 1) : 0;
const repeat	= <T>(n: number, f: (i: number) => T) => Array.from({length: n}, (_, i) => f(i));
const clip		= (lo: number, hi: number, v: number) => v < lo ? lo : v > hi ? hi : v;

// a NAL unit's bits after its header, without the emulation prevention bytes (the 3 of each 0 0 3)
function rbsp(nal: Uint8Array) {
	const out = new Uint8Array(nal.length);
	let n = 0;
	for (let i = 2, zeros = 0; i < nal.length; i++) {
		if (zeros < 2 || nal[i] !== 3)
			out[n++] = nal[i];
		zeros = nal[i] === 0 ? zeros + 1 : 0;
	}
	return out.subarray(0, n);
}

export const nalType = (nal: Uint8Array) => (nal[0] >> 1) & 63;

const enum Nal { IDR_W_RADL = 19, IDR_N_LP = 20, VPS = 32, SPS = 33, PPS = 34 }

function profileTierLevel(b: Bits, maxSubLayersMinus1: number) {
	skip(b, 96);
	const present = repeat(maxSubLayersMinus1, () => [flag(b), flag(b)]);
	if (maxSubLayersMinus1)
		skip(b, 2 * (8 - maxSubLayersMinus1));
	for (const [profile, level] of present)
		skip(b, (profile ? 88 : 0) + (level ? 8 : 0));
}

//-----------------------------------------------------------------------------
// scaling lists
//-----------------------------------------------------------------------------

function scanOrders(log2: number) {
	const n = 1 << log2, diag: number[] = [];
	for (let s = 0; s < 2 * n - 1; s++) {
		for (let y = Math.min(s, n - 1); y >= 0 && s - y < n; y--)
			diag.push((s - y) | y << 4);
	}
	return [
		Uint8Array.from(diag),
		Uint8Array.from({length: n * n}, (_, i) => (i % n) | (i >> log2) << 4),
		Uint8Array.from({length: n * n}, (_, i) => (i >> log2) | (i % n) << 4),
	];
}
// for each log2 size 0..3, its up-right diagonal, horizontal and vertical scans: x | y << 4
const SCAN = repeat(4, scanOrders);

const DEFAULT_INTRA = [
	16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 17, 16, 17, 16, 17, 18, 17, 18, 18, 17, 18, 21, 19, 20, 21, 20, 19, 21, 24, 22, 22, 24,
	24, 22, 22, 24, 25, 25, 27, 30, 27, 25, 25, 29, 31, 35, 35, 31, 29, 36, 41, 44, 41, 36, 47, 54, 54, 47, 65, 70, 65, 88, 88, 115,
];
const DEFAULT_INTER = [
	16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 17, 17, 17, 17, 17, 18, 18, 18, 18, 18, 18, 20, 20, 20, 20, 20, 20, 20, 24, 24, 24, 24,
	24, 24, 24, 24, 25, 25, 25, 25, 25, 25, 25, 28, 28, 28, 28, 28, 28, 33, 33, 33, 33, 33, 41, 41, 41, 41, 54, 54, 54, 71, 71, 91,
];

// [sizeId][matrixId]: the factor of each coefficient of a 4 << sizeId square block, row by row
type ScalingFactors = Uint8Array[][];

// scaling_list_data, or the default lists without `b`
function scalingLists(b?: Bits): ScalingFactors {
	const lists: number[][][] = [], dcs: number[][] = [];
	for (let sizeId = 0; sizeId < 4; sizeId++) {
		const step = sizeId === 3 ? 3 : 1, count = sizeId ? 64 : 16;
		lists[sizeId]	= [];
		dcs[sizeId]		= [];
		for (let m = 0; m < 6; m += step) {
			const fallback = sizeId === 0 ? Array(16).fill(16) : m < 3 ? DEFAULT_INTRA : DEFAULT_INTER;
			let list = fallback, dc = 16;
			if (b && flag(b)) {
				let next = 8;
				if (sizeId > 1)
					next = dc = se(b) + 8;
				list = repeat(count, () => next = (next + se(b) + 256) & 255);
			} else if (b) {
				const delta = ue(b) * step;
				if (delta) {
					list	= lists[sizeId][m - delta];
					dc		= dcs[sizeId][m - delta];
				}
			}
			lists[sizeId][m]	= list;
			dcs[sizeId][m]		= dc;
		}
	}
	// 32x32 chroma (in 4:4:4) is scaled as 16x16 is
	for (const m of [1, 2, 4, 5]) {
		lists[3][m]	= lists[2][m];
		dcs[3][m]	= dcs[2][m];
	}
	return lists.map((matrices, sizeId) => matrices.map((list, m) => {
		const n = 4 << sizeId, up = sizeId ? n >> 3 : 1, scan = SCAN[sizeId ? 3 : 2][0];
		const out = new Uint8Array(n * n);
		list.forEach((v, i) => {
			const x = (scan[i] & 15) * up, y = (scan[i] >> 4) * up;
			for (let j = 0; j < up; j++)
				out.fill(v, (y + j) * n + x, (y + j) * n + x + up);
		});
		if (sizeId > 1)
			out[0] = dcs[sizeId][m];
		return out;
	}));
}

//-----------------------------------------------------------------------------
// parameter sets
//-----------------------------------------------------------------------------

function stRefPicSet(b: Bits, idx: number, count: number, sizes: number[]) {
	if (idx && flag(b)) {
		const ref = idx - (idx === count ? ue(b) + 1 : 1);
		b.getBits(1);
		ue(b);
		let n = 0;
		for (let j = 0; j <= sizes[ref]; j++) {
			if (flag(b) || flag(b))
				n++;
		}
		return n;
	}
	const n = ue(b) + ue(b);
	for (let i = 0; i < n; i++) {
		ue(b);
		b.getBits(1);
	}
	return n;
}

function hrdParameters(b: Bits, maxSubLayersMinus1: number) {
	const nal = flag(b), vcl = flag(b);
	let subPic = false;
	if (nal || vcl) {
		subPic = flag(b);
		if (subPic)
			skip(b, 19);
		skip(b, subPic ? 27 : 23);
	}
	for (let i = 0; i <= maxSubLayersMinus1; i++) {
		let lowDelay = false;
		if (flag(b) || flag(b))
			ue(b);
		else
			lowDelay = flag(b);
		const cpbs = lowDelay ? 1 : ue(b) + 1;
		for (let j = 0; j < (+nal + +vcl) * cpbs; j++) {
			ue(b);
			ue(b);
			if (subPic) {
				ue(b);
				ue(b);
			}
			b.getBits(1);
		}
	}
}

// the colour description of a VUI (2s, unspecified, if it has none)
export interface ColourInfo {
	fullRange:	boolean;
	primaries:	number;
	transfer:	number;
	matrix:		number;
}

function vuiParameters(b: Bits, maxSubLayersMinus1: number): ColourInfo {
	const colour = {fullRange: false, primaries: 2, transfer: 2, matrix: 2};
	if (flag(b) && b.getBits(8) === 255)
		skip(b, 32);
	if (flag(b))
		skip(b, 1);
	if (flag(b)) {
		skip(b, 3);
		colour.fullRange = flag(b);
		if (flag(b)) {
			colour.primaries	= b.getBits(8);
			colour.transfer		= b.getBits(8);
			colour.matrix		= b.getBits(8);
		}
	}
	if (flag(b)) {
		ue(b);
		ue(b);
	}
	skip(b, 3);
	if (flag(b))
		repeat(4, () => ue(b));
	if (flag(b)) {
		skip(b, 64);
		if (flag(b))
			ue(b);
		if (flag(b))
			hrdParameters(b, maxSubLayersMinus1);
	}
	if (flag(b)) {
		skip(b, 3);
		repeat(5, () => ue(b));
	}
	return colour;
}

function parseSPS(b: Bits) {
	skip(b, 4);
	const maxSubLayersMinus1 = b.getBits(3);
	skip(b, 1);
	profileTierLevel(b, maxSubLayersMinus1);
	const id		= ue(b);
	const chroma	= ue(b);
	if (chroma === 3 && flag(b))
		throw new Error('HEVC: separate colour planes are not supported');
	const width		= ue(b);
	const height	= ue(b);
	const crop		= flag(b) ? repeat(4, () => ue(b)) : [0, 0, 0, 0];
	const bitDepth	= ue(b) + 8;
	const bitDepthC	= ue(b) + 8;
	const log2MaxPocLsb = ue(b) + 4;
	for (let i = flag(b) ? 0 : maxSubLayersMinus1; i <= maxSubLayersMinus1; i++)
		repeat(3, () => ue(b));
	const log2MinCb	= ue(b) + 3;
	const log2Ctb	= log2MinCb + ue(b);
	const log2MinTb	= ue(b) + 2;
	const log2MaxTb	= log2MinTb + ue(b);
	ue(b);
	const maxTrDepthIntra = ue(b);
	const scaling	= flag(b) ? scalingLists(flag(b) ? b : undefined) : undefined;
	skip(b, 1);
	const sao		= flag(b);
	let pcm: {bitDepth: number, bitDepthC: number, log2Min: number, log2Max: number, noFilter: boolean} | undefined;
	if (flag(b)) {
		const bitDepth = b.getBits(4) + 1, bitDepthC = b.getBits(4) + 1, log2Min = ue(b) + 3;
		pcm = {bitDepth, bitDepthC, log2Min, log2Max: log2Min + ue(b), noFilter: flag(b)};
	}
	const numStRps = ue(b), rpsSizes: number[] = [];
	for (let i = 0; i < numStRps; i++)
		rpsSizes.push(stRefPicSet(b, i, numStRps, rpsSizes));
	const longTerm	= flag(b);
	const numLtSps	= longTerm ? ue(b) : 0;
	skip(b, numLtSps * (log2MaxPocLsb + 1));
	const temporalMvp = flag(b);
	const strongIntraSmoothing = flag(b);
	const colour	= flag(b) ? vuiParameters(b, maxSubLayersMinus1) : {fullRange: false, primaries: 2, transfer: 2, matrix: 2};
	const range		= flag(b) && b.getBits(8) & 0x80 ? b.getBits(9) : 0;
	if (range & 1)
		throw new Error('HEVC: CABAC bypass alignment is not supported');
	return {
		id, chroma, width, height, crop, bitDepth, bitDepthC, log2MaxPocLsb, log2MinCb, log2Ctb, log2MinTb, log2MaxTb, maxTrDepthIntra,
		scaling, sao, pcm, numStRps, rpsSizes, longTerm, numLtSps, temporalMvp, strongIntraSmoothing, colour,
		tsRotation:			!!(range & 0x100),
		tsContext:			!!(range & 0x80),
		implicitRdpcm:		!!(range & 0x40),
		extendedPrecision:	!!(range & 0x10),
		noIntraSmoothing:	!!(range & 8),
		persistentRice:		!!(range & 2),
	};
}
type SPS = ReturnType<typeof parseSPS>;

function parsePPS(b: Bits, spss: SPS[]) {
	const id				= ue(b);
	const sps				= spss[ue(b)];
	const dependentSlices	= flag(b);
	const outputFlag		= flag(b);
	const extraBits			= b.getBits(3);
	const signHiding		= flag(b);
	skip(b, 1);
	ue(b);
	ue(b);
	const initQp			= 26 + se(b);
	skip(b, 1);
	const transformSkip		= flag(b);
	const cuQpDeltaDepth	= flag(b) ? ue(b) : -1;
	const cbQpOffset		= se(b);
	const crQpOffset		= se(b);
	const sliceChromaQpOffsets = flag(b);
	skip(b, 2);
	const transquantBypass	= flag(b);
	const tiles				= flag(b);
	const wpp				= flag(b);
	const ctbSize			= 1 << sps.log2Ctb;
	const ctbW = Math.ceil(sps.width / ctbSize), ctbH = Math.ceil(sps.height / ctbSize);
	let columns = [ctbW], rows = [ctbH], acrossTiles = true;
	if (tiles) {
		const numCols = ue(b) + 1, numRows = ue(b) + 1;
		const sizes = (n: number, total: number, explicit: number[]) => explicit.length
			? [...explicit, total - explicit.reduce((a, v) => a + v, 0)]
			: repeat(n, i => Math.floor((i + 1) * total / n) - Math.floor(i * total / n));
		const uniform = flag(b);
		columns		= sizes(numCols, ctbW, uniform ? [] : repeat(numCols - 1, () => ue(b) + 1));
		rows		= sizes(numRows, ctbH, uniform ? [] : repeat(numRows - 1, () => ue(b) + 1));
		acrossTiles	= flag(b);
	}
	const acrossSlices = flag(b);
	let deblockOverride = false, deblockDisabled = false, betaOffset = 0, tcOffset = 0;
	if (flag(b)) {
		deblockOverride = flag(b);
		deblockDisabled = flag(b);
		if (!deblockDisabled) {
			betaOffset	= se(b) * 2;
			tcOffset	= se(b) * 2;
		}
	}
	const scaling = flag(b) ? scalingLists(b) : sps.scaling;
	skip(b, 1);
	ue(b);
	const headerExtension = flag(b);
	let log2MaxTsSize = 2, crossComponent = false, chromaQpOffsets: number[][] | undefined, chromaQpOffsetDepth = 0, saoShift = 0, saoShiftC = 0;
	if (flag(b) && b.getBits(8) & 0x80) {
		if (transformSkip)
			log2MaxTsSize = ue(b) + 2;
		crossComponent = flag(b);
		if (flag(b)) {
			chromaQpOffsetDepth	= ue(b);
			chromaQpOffsets		= repeat(ue(b) + 1, () => [se(b), se(b)]);
		}
		saoShift	= ue(b);
		saoShiftC	= ue(b);
	}
	return {
		id, sps, dependentSlices, outputFlag, extraBits, signHiding, initQp, transformSkip, cuQpDeltaDepth, cbQpOffset, crQpOffset,
		sliceChromaQpOffsets, transquantBypass, tiles, wpp, columns, rows, acrossTiles, acrossSlices, deblockOverride, deblockDisabled,
		betaOffset, tcOffset, scaling, headerExtension, log2MaxTsSize, crossComponent, chromaQpOffsets, chromaQpOffsetDepth, saoShift, saoShiftC,
	};
}
type PPS = ReturnType<typeof parsePPS>;

function parseSliceHeader(b: Bits, type: number, ppss: PPS[], previous?: SliceHeader) {
	const first		= flag(b);
	if (type >= 16 && type <= 23)
		skip(b, 1);
	const pps		= ppss[ue(b)];
	const sps		= pps.sps;
	const ctbSize	= 1 << sps.log2Ctb;
	let dependent = false, address = 0;
	if (!first) {
		dependent	= pps.dependentSlices && flag(b);
		address		= b.getBits(ceilLog2(Math.ceil(sps.width / ctbSize) * Math.ceil(sps.height / ctbSize)));
	}
	let header: SliceHeader;
	if (dependent) {
		if (!previous)
			throw new Error('HEVC: a dependent slice segment comes first');
		header = {...previous, address, dependent};
	} else {
		skip(b, pps.extraBits);
		if (ue(b) !== 2)
			throw new Error('HEVC: only intra pictures are supported');
		if (pps.outputFlag)
			skip(b, 1);
		if (type !== Nal.IDR_W_RADL && type !== Nal.IDR_N_LP) {
			skip(b, sps.log2MaxPocLsb);
			if (!flag(b))
				stRefPicSet(b, sps.numStRps, sps.numStRps, sps.rpsSizes);
			else
				skip(b, ceilLog2(sps.numStRps));
			if (sps.longTerm) {
				const fromSps = sps.numLtSps ? ue(b) : 0, count = fromSps + ue(b);
				for (let i = 0; i < count; i++) {
					skip(b, i < fromSps ? ceilLog2(sps.numLtSps) : sps.log2MaxPocLsb + 1);
					if (flag(b))
						ue(b);
				}
			}
			if (sps.temporalMvp)
				skip(b, 1);
		}
		const saoLuma	= sps.sao && flag(b);
		const saoChroma	= sps.sao && sps.chroma !== 0 && flag(b);
		const qp		= pps.initQp + se(b);
		const [cbQpOffset, crQpOffset] = pps.sliceChromaQpOffsets ? [se(b), se(b)] : [0, 0];
		const chromaQpOffsets = !!pps.chromaQpOffsets && flag(b);
		let {deblockDisabled, betaOffset, tcOffset} = pps;
		if (pps.deblockOverride && flag(b)) {
			deblockDisabled = flag(b);
			if (!deblockDisabled) {
				betaOffset	= se(b) * 2;
				tcOffset	= se(b) * 2;
			}
		}
		const acrossSlices = pps.acrossSlices && (saoLuma || saoChroma || !deblockDisabled) ? flag(b) : pps.acrossSlices;
		header = {pps, address, sliceAddress: address, dependent, saoLuma, saoChroma, qp, cbQpOffset, crQpOffset, chromaQpOffsets, deblockDisabled, betaOffset, tcOffset, acrossSlices};
	}
	if (pps.tiles || pps.wpp) {
		const count = ue(b);
		if (count)
			skip(b, count * (ue(b) + 1));
	}
	if (pps.headerExtension)
		skip(b, ue(b) * 8);
	skip(b, 1);
	return {header, offset: (b.tell() + 7) >> 3};
}

interface SliceHeader {
	pps:			PPS;
	address:		number;		// of its first CTB, in raster order
	sliceAddress:	number;		// (the same, of the independent segment a dependent one is part of)
	dependent:		boolean;
	saoLuma:		boolean;
	saoChroma:		boolean;
	qp:				number;
	cbQpOffset:		number;
	crQpOffset:		number;
	chromaQpOffsets: boolean;
	deblockDisabled: boolean;
	betaOffset:		number;
	tcOffset:		number;
	acrossSlices:	boolean;
}

//-----------------------------------------------------------------------------
// CABAC
//-----------------------------------------------------------------------------

const RANGE_LPS = Uint8Array.of(
	128, 176, 208, 240, 128, 167, 197, 227, 128, 158, 187, 216, 123, 150, 178, 205, 116, 142, 169, 195, 111, 135, 160, 185,
	105, 128, 152, 175, 100, 122, 144, 166,  95, 116, 137, 158,  90, 110, 130, 150,  85, 104, 123, 142,  81,  99, 117, 135,
	 77,  94, 111, 128,  73,  89, 105, 122,  69,  85, 100, 116,  66,  80,  95, 110,  62,  76,  90, 104,  59,  72,  86,  99,
	 56,  69,  81,  94,  53,  65,  77,  89,  51,  62,  73,  85,  48,  59,  69,  80,  46,  56,  66,  76,  43,  53,  63,  72,
	 41,  50,  59,  69,  39,  48,  56,  65,  37,  45,  54,  62,  35,  43,  51,  59,  33,  41,  48,  56,  32,  39,  46,  53,
	 30,  37,  43,  50,  29,  35,  41,  48,  27,  33,  39,  45,  26,  31,  37,  43,  24,  30,  35,  41,  23,  28,  33,  39,
	 22,  27,  32,  37,  21,  26,  30,  35,  20,  24,  29,  33,  19,  23,  27,  31,  18,  22,  26,  30,  17,  21,  25,  28,
	 16,  20,  23,  27,  15,  19,  22,  25,  14,  18,  21,  24,  14,  17,  20,  23,  13,  16,  19,  22,  12,  15,  18,  21,
	 12,  14,  17,  20,  11,  14,  16,  19,  11,  13,  15,  18,  10,  12,  15,  17,  10,  12,  14,  16,   9,  11,  13,  15,
	  9,  11,  12,  14,   8,  10,  12,  14,   8,   9,  11,  13,   7,   9,  11,  12,   7,   9,  10,  12,   7,   8,  10,  11,
	  6,   8,   9,  11,   6,   7,   9,  10,   6,   7,   8,   9,   2,   2,   2,   2,
);
const NEXT_LPS = Uint8Array.of(
	0, 0, 1, 2, 2, 4, 4, 5, 6, 7, 8, 9, 9, 11, 11, 12, 13, 13, 15, 15, 16, 16, 18, 18, 19, 19, 21, 21, 22, 22, 23, 24,
	24, 25, 26, 26, 27, 27, 28, 29, 29, 30, 30, 30, 31, 32, 32, 33, 33, 33, 34, 34, 35, 35, 35, 36, 36, 36, 37, 37, 37, 38, 38, 63,
);

// The arithmetic decoder, its offset kept 7 bits ahead of the range (and a byte read whenever 8 more are needed): a 1 from
// terminate() leaves `pos` at the first byte after the bits it ended
class Cabac {
	pos			= 0;
	range		= 510;
	value		= 0;
	bitsNeeded	= 0;
	constructor(public data: Uint8Array) {}

	start(pos: number) {
		this.pos		= pos;
		this.range		= 510;
		this.bitsNeeded	= -8;
		this.value		= (this.next() << 8) | this.next();
	}
	private next() {
		return this.pos < this.data.length ? this.data[this.pos++] : 0;
	}

	// a bin of context `i` (its state << 1 | its most probable bin)
	decode(ctx: Uint8Array, i: number) {
		const s = ctx[i], state = s >> 1;
		let bin = s & 1;
		const lps = RANGE_LPS[(state << 2) + ((this.range >> 6) & 3)];
		this.range -= lps;
		const scaled = this.range << 7;
		if (this.value < scaled) {
			ctx[i] = (state < 62 ? state + 1 : state) << 1 | bin;
			if (scaled < 256 << 7) {
				this.range <<= 1;
				this.value <<= 1;
				if (++this.bitsNeeded === 0) {
					this.bitsNeeded = -8;
					this.value |= this.next();
				}
			}
		} else {
			const shift = Math.clz32(lps) - 23;
			this.value	= (this.value - scaled) << shift;
			this.range	= lps << shift;
			bin ^= 1;
			ctx[i] = NEXT_LPS[state] << 1 | (state ? s & 1 : bin);
			this.bitsNeeded += shift;
			if (this.bitsNeeded >= 0) {
				this.value |= this.next() << this.bitsNeeded;
				this.bitsNeeded -= 8;
			}
		}
		return bin;
	}

	bypass() {
		this.value <<= 1;
		if (++this.bitsNeeded >= 0) {
			this.bitsNeeded = -8;
			this.value |= this.next();
		}
		const scaled = this.range << 7;
		if (this.value >= scaled) {
			this.value -= scaled;
			return 1;
		}
		return 0;
	}
	bypassBits(n: number) {
		let v = 0;
		while (n--)
			v = v * 2 + this.bypass();
		return v;
	}

	terminate() {
		this.range -= 2;
		const scaled = this.range << 7;
		if (this.value >= scaled)
			return 1;
		if (scaled < 256 << 7) {
			this.range <<= 1;
			this.value <<= 1;
			if (++this.bitsNeeded === 0) {
				this.bitsNeeded = -8;
				this.value |= this.next();
			}
		}
		return 0;
	}
}

// where each syntax element's contexts start
const enum Ctx {
	SaoMerge		= 0,
	SaoType			= 1,
	SplitCu			= 2,
	Bypass			= 5,
	PartMode		= 6,
	PrevIntraMode	= 7,
	ChromaMode		= 8,
	SplitTransform	= 9,
	CbfLuma			= 12,
	CbfChroma		= 14,
	QpDelta			= 19,
	ChromaQpOffset	= 21,
	ChromaQpOffsetIdx = 22,
	TransformSkip	= 23,
	LastX			= 25,
	LastY			= 43,
	CodedSubBlock	= 61,
	Sig				= 65,
	Greater1		= 109,
	Greater2		= 133,
	ResScale		= 139,
	ResScaleSign	= 147,
	Count			= 149,
}

// the initial values of the contexts in an I slice
const INIT_VALUES = Uint8Array.of(
	153, 200, 139, 141, 157, 154, 184, 184, 63, 153, 138, 138, 111, 141, 94, 138, 182, 154, 154, 154, 154, 154, 154, 139, 139,
	110, 110, 124, 125, 140, 153, 125, 127, 140, 109, 111, 143, 127, 111, 79, 108, 123, 63,
	110, 110, 124, 125, 140, 153, 125, 127, 140, 109, 111, 143, 127, 111, 79, 108, 123, 63,
	91, 171, 134, 141,
	111, 111, 125, 110, 110, 94, 124, 108, 124, 107, 125, 141, 179, 153, 125, 107, 125, 141, 179, 153, 125, 107, 125, 141,
	179, 153, 125, 140, 139, 182, 182, 152, 136, 152, 136, 153, 136, 139, 111, 136, 139, 111, 141, 111,
	140, 92, 137, 138, 140, 152, 138, 139, 153, 74, 149, 92, 139, 107, 122, 152, 140, 179, 166, 182, 140, 227, 122, 197,
	138, 153, 136, 167, 152, 152,
	154, 154, 154, 154, 154, 154, 154, 154, 154, 154,
);

function initContexts(ctx: Uint8Array, qp: number) {
	const q = clip(0, 51, qp);
	INIT_VALUES.forEach((v, i) => {
		const pre = clip(1, 126, ((((v >> 4) * 5 - 45) * q) >> 4) + ((v & 15) << 3) - 16);
		ctx[i] = pre <= 63 ? (63 - pre) << 1 : (pre - 64) << 1 | 1;
	});
}

//-----------------------------------------------------------------------------
// tables
//-----------------------------------------------------------------------------

// the coefficient at angle m * pi / 64 of the inverse transforms, scaled by 64 * sqrt(2) as HEVC rounds them
const COSINES: Record<number, number> = {
	1: 90, 3: 90, 5: 88, 7: 85, 9: 82, 11: 78, 13: 73, 15: 67, 17: 61, 19: 54, 21: 46, 23: 38, 25: 31, 27: 22, 29: 13, 31: 4,
	2: 90, 6: 87, 10: 80, 14: 70, 18: 57, 22: 43, 26: 25, 30: 9, 4: 89, 12: 75, 20: 50, 28: 18, 8: 83, 24: 36, 16: 64, 32: 0,
};
function cosine(m: number) {
	m &= 127;
	if (m > 64)
		m = 128 - m;
	return m > 32 ? -COSINES[64 - m] : COSINES[m];
}
// the 32 point DCT's basis, row k (frequency k) at k * 32; a smaller one's rows are every (32 / n)th of it
const DCT = Int32Array.from({length: 32 * 32}, (_, i) => i < 32 ? 64 : cosine((i >> 5) * (2 * (i & 31) + 1)));
const DST = Int32Array.of(29, 55, 74, 84, 74, 74, 0, -74, 84, -29, -74, 55, 55, -84, 74, -29);

const LEVEL_SCALE	= [40, 45, 51, 57, 64, 72];
const QP_CHROMA		= [29, 30, 31, 32, 33, 33, 34, 34, 35, 35, 36, 36, 37, 37];
const chromaQp		= (qpi: number, chroma: number) => chroma !== 1 ? Math.min(qpi, 51) : qpi < 30 ? qpi : qpi > 43 ? qpi - 6 : QP_CHROMA[qpi - 30];

const SIG_CTX_4x4	= Uint8Array.of(0, 1, 4, 5, 2, 3, 4, 5, 6, 6, 8, 8, 7, 7, 8, 8);
const ANGLE			= Int32Array.of(0, 0, 32, 26, 21, 17, 13, 9, 5, 2, 0, -2, -5, -9, -13, -17, -21, -26, -32, -26, -21, -17, -13, -9, -5, -2, 0, 2, 5, 9, 13, 17, 21, 26, 32);
const INV_ANGLE		= Int32Array.of(-4096, -1638, -910, -630, -482, -390, -315, -256, -315, -390, -482, -630, -910, -1638, -4096);
// a chroma prediction mode as 4:2:2's half width chroma has it
const MODE_422		= Uint8Array.of(0, 1, 2, 2, 2, 2, 3, 5, 7, 8, 10, 12, 13, 15, 17, 18, 19, 20, 21, 22, 23, 23, 24, 24, 25, 25, 26, 27, 27, 28, 28, 29, 29, 30, 31);

const BETA	= Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64);
const TC	= Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 5, 5, 6, 6, 7, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22, 24);

// the sample offsets of the two neighbours each edge offset class compares a sample with
const EO_NEIGHBOURS	= [[-1, 0, 1, 0], [0, -1, 0, 1], [-1, -1, 1, 1], [1, -1, -1, 1]];
const EO_INDEX		= [1, 2, 0, 3, 4];

const enum Flag { PCM = 1, Bypass = 2, EdgeV = 4, EdgeH = 8, NoFilter = 16 }

//-----------------------------------------------------------------------------
// decoding
//-----------------------------------------------------------------------------

export interface Picture {
	width:		number;		// of the luma, cropped to the conformance window
	height:		number;
	chroma:		number;		// 0 for none (monochrome), 1 for 4:2:0, 2 for 4:2:2, 3 for 4:4:4
	bitDepth:	number;
	bitDepthC:	number;
	planes:		Uint16Array[];	// Y, and Cb and Cr at their own size unless monochrome
	colour:		ColourInfo;
}

class Decoder {
	sps:	SPS;
	pps!:	PPS;
	slice!:	SliceHeader;
	chroma:	number;
	sx:		number;		// log2 of the chroma subsampling
	sy:		number;
	widths:	number[];
	heights: number[];
	planes:	Uint16Array[];

	// per 4x4 luma block
	w4:		number;
	h4:		number;
	decoded: Uint8Array;
	qpMap:	Int8Array;
	modeY:	Uint8Array;
	modeC:	Uint8Array;
	dmC:	Uint8Array;		// whether intra_chroma_pred_mode was 4
	depth:	Uint8Array;
	flags:	Uint8Array;
	anyNoFilter = false;

	// per CTB
	log2Ctb:	number;
	ctbW:		number;
	ctbH:		number;
	ctbSlice:	Int32Array;
	slices:		SliceHeader[] = [];
	saoParams:	Int16Array;
	rsToTs!:	Int32Array;
	tsToRs!:	Int32Array;
	tileId!:	Int32Array;		// by raster address
	tileX!:		Int32Array;		// the first column of its tile
	tileY!:		Int32Array;

	// slice state
	cabac!:		Cabac;
	ctx			= new Uint8Array(Ctx.Count);
	wppCtx		= new Uint8Array(Ctx.Count);
	dsCtx		= new Uint8Array(Ctx.Count);
	stat		= new Int32Array(4);
	wppStat		= new Int32Array(4);
	dsStat		= new Int32Array(4);
	sliceIndex	= 0;
	qpY			= 0;
	lastQpY		= 0;
	qpPred		= 0;
	qpDeltaCoded	= false;
	qpDelta			= 0;
	chromaOffsetCoded = false;
	chromaOffsets	= [0, 0];
	bypass		= false;
	resScale	= 0;

	// scratch
	coeff	= new Int32Array(32 * 32);
	res		= new Int32Array(32 * 32);
	resY	= new Int32Array(32 * 32);
	temp	= new Int32Array(32 * 32);
	line	= new Int32Array(4 * 64 + 1);
	filtered = new Int32Array(4 * 64 + 1);
	ref		= new Int32Array(3 * 64 + 1);
	csbf	= new Uint8Array(64);
	sigs	= new Int32Array(16);
	levels	= new Int32Array(16);
	avail	= new Uint8Array(4 * 64 + 1);

	constructor(sps: SPS) {
		this.sps		= sps;
		this.chroma		= sps.chroma;
		this.sx			= sps.chroma === 1 || sps.chroma === 2 ? 1 : 0;
		this.sy			= sps.chroma === 1 ? 1 : 0;
		const ncomps	= sps.chroma ? 3 : 1;
		this.widths		= repeat(ncomps, c => c ? sps.width >> this.sx : sps.width);
		this.heights	= repeat(ncomps, c => c ? sps.height >> this.sy : sps.height);
		this.planes		= repeat(ncomps, c => new Uint16Array(this.widths[c] * this.heights[c]));
		this.w4			= (sps.width + 3) >> 2;
		this.h4			= (sps.height + 3) >> 2;
		const n4		= this.w4 * this.h4;
		this.decoded	= new Uint8Array(n4);
		this.qpMap		= new Int8Array(n4);
		this.modeY		= new Uint8Array(n4);
		this.modeC		= new Uint8Array(n4);
		this.dmC		= new Uint8Array(n4);
		this.depth		= new Uint8Array(n4);
		this.flags		= new Uint8Array(n4);
		this.log2Ctb	= sps.log2Ctb;
		this.ctbW		= Math.ceil(sps.width / (1 << sps.log2Ctb));
		this.ctbH		= Math.ceil(sps.height / (1 << sps.log2Ctb));
		this.ctbSlice	= new Int32Array(this.ctbW * this.ctbH).fill(-1);
		this.saoParams	= new Int16Array(this.ctbW * this.ctbH * 18);
	}

	// the tile scan of the picture parameter set, made on the first slice
	tileScan(pps: PPS) {
		const {ctbW, ctbH} = this, count = ctbW * ctbH;
		const colBd = [0], rowBd = [0];
		pps.columns.forEach(w => colBd.push(colBd.at(-1)! + w));
		pps.rows.forEach(h => rowBd.push(rowBd.at(-1)! + h));
		this.rsToTs	= new Int32Array(count);
		this.tsToRs	= new Int32Array(count);
		this.tileId	= new Int32Array(count);
		this.tileX	= new Int32Array(count);
		this.tileY	= new Int32Array(count);
		for (let rs = 0; rs < count; rs++) {
			const x = rs % ctbW, y = (rs / ctbW) | 0;
			const tx = colBd.findIndex(b => b > x) - 1, ty = rowBd.findIndex(b => b > y) - 1;
			let ts = 0;
			for (let i = 0; i < tx; i++)
				ts += pps.rows[ty] * pps.columns[i];
			for (let j = 0; j < ty; j++)
				ts += ctbW * pps.rows[j];
			ts += (y - rowBd[ty]) * pps.columns[tx] + x - colBd[tx];
			this.rsToTs[rs]	= ts;
			this.tsToRs[ts]	= rs;
			this.tileId[rs]	= ty * pps.columns.length + tx;
			this.tileX[rs]	= colBd[tx];
			this.tileY[rs]	= rowBd[ty];
		}
	}

	ctbAt(x: number, y: number) {
		return (y >> this.log2Ctb) * this.ctbW + (x >> this.log2Ctb);
	}
	// whether the luma sample at x, y has been decoded, and is in the slice and tile of the current CTB `rs`
	available(rs: number, x: number, y: number) {
		if (x < 0 || y < 0 || x >= this.sps.width || y >= this.sps.height || !this.decoded[(y >> 2) * this.w4 + (x >> 2)])
			return false;
		const n = this.ctbAt(x, y);
		return n === rs || (this.slices[this.ctbSlice[n]].sliceAddress === this.slice.sliceAddress && this.tileId[n] === this.tileId[rs]);
	}

	fill4(map: Uint8Array | Int8Array, x0: number, y0: number, size: number, value: number) {
		const x4 = x0 >> 2, n = Math.max(1, size >> 2), w = Math.min(n, this.w4 - x4);
		for (let y = y0 >> 2, y1 = Math.min(this.h4, y + n); y < y1; y++)
			map.fill(value, y * this.w4 + x4, y * this.w4 + x4 + w);
	}
	setFlags(x0: number, y0: number, size: number, f: number) {
		const x4 = x0 >> 2, n = Math.max(1, size >> 2), w = Math.min(n, this.w4 - x4);
		for (let y = y0 >> 2, y1 = Math.min(this.h4, y + n); y < y1; y++) {
			for (let x = x4; x < x4 + w; x++)
				this.flags[y * this.w4 + x] |= f;
		}
	}

	//-------------------------------------------------------------------------
	// slice data
	//-------------------------------------------------------------------------

	decodeSlice(data: Uint8Array, offset: number, slice: SliceHeader) {
		const {ctbW} = this, pps = slice.pps;
		this.slice		= slice;
		this.pps		= pps;
		this.sliceIndex	= this.slices.push(slice) - 1;
		this.cabac		= new Cabac(data);
		this.cabac.start(offset);
		if (!slice.dependent) {
			this.lastQpY = slice.qp;
			this.chromaOffsets = [0, 0];
		}

		for (let ts = this.rsToTs[slice.address], first = true;; first = false) {
			const rs = this.tsToRs[ts], x = rs % ctbW, y = (rs / ctbW) | 0;
			const tileStart	= x === this.tileX[rs] && y === this.tileY[rs];
			const rowStart	= pps.wpp && x === this.tileX[rs];
			if (tileStart) {
				this.init(slice);
			} else if (rowStart) {
				this.lastQpY = slice.qp;
				const above = rs - ctbW + 1;
				if (x + 1 < ctbW && y > 0 && this.ctbSlice[above] >= 0 && this.slices[this.ctbSlice[above]].sliceAddress === slice.sliceAddress && this.tileId[above] === this.tileId[rs]) {
					this.ctx.set(this.wppCtx);
					this.stat.set(this.wppStat);
				} else {
					this.init(slice);
				}
			} else if (first) {
				if (slice.dependent) {
					this.ctx.set(this.dsCtx);
					this.stat.set(this.dsStat);
				} else {
					this.init(slice);
				}
			}
			this.ctbSlice[rs] = this.sliceIndex;
			if (slice.saoLuma || slice.saoChroma)
				this.sao(rs, x, y);
			this.quadtree(rs, x << this.log2Ctb, y << this.log2Ctb, this.log2Ctb, 0);
			const end = this.cabac.terminate();
			if (pps.wpp && (x === 1 || (rs > 1 && this.tileId[rs] !== this.tileId[rs - 2]))) {
				this.wppCtx.set(this.ctx);
				this.wppStat.set(this.stat);
			}
			if (end)
				break;
			if (++ts === this.tsToRs.length)
				throw new Error('HEVC: a slice runs past the end of the picture');
			const next = this.tsToRs[ts];
			if ((pps.tiles && this.tileId[next] !== this.tileId[rs]) || (pps.wpp && (next % ctbW === 0 || this.tileId[next] !== this.tileId[next - 1]))) {
				this.cabac.terminate();
				this.cabac.start(this.cabac.pos);
			}
		}
		if (pps.dependentSlices) {
			this.dsCtx.set(this.ctx);
			this.dsStat.set(this.stat);
		}
	}

	init(slice: SliceHeader) {
		initContexts(this.ctx, slice.qp);
		this.stat.fill(0);
		this.lastQpY = slice.qp;
	}

	sao(rs: number, x: number, y: number) {
		const {cabac, ctx, slice, ctbW} = this, params = this.saoParams, base = rs * 18;
		const merge = x > 0 && rs > slice.sliceAddress && this.tileId[rs] === this.tileId[rs - 1] && cabac.decode(ctx, Ctx.SaoMerge) ? rs - 1
			: y > 0 && rs - ctbW >= slice.sliceAddress && this.tileId[rs] === this.tileId[rs - ctbW] && cabac.decode(ctx, Ctx.SaoMerge) ? rs - ctbW
			: -1;
		if (merge >= 0) {
			params.copyWithin(base, merge * 18, merge * 18 + 18);
			return;
		}
		for (let c = 0; c < (this.chroma ? 3 : 1); c++) {
			const p = base + c * 6;
			if (c === 0 ? slice.saoLuma : slice.saoChroma) {
				const type = c === 2 ? params[p - 6] : !cabac.decode(ctx, Ctx.SaoType) ? 0 : cabac.bypass() ? 2 : 1;
				params[p] = type;
				if (type) {
					const max = (1 << (Math.min(c ? this.sps.bitDepthC : this.sps.bitDepth, 10) - 5)) - 1;
					const shift = c ? this.pps.saoShiftC : this.pps.saoShift;
					const offsets = repeat(4, () => {
						let v = 0;
						while (v < max && cabac.bypass())
							v++;
						return v;
					});
					if (type === 1) {
						offsets.forEach((v, i) => params[p + 2 + i] = (v && cabac.bypass() ? -v : v) << shift);
						params[p + 1] = cabac.bypassBits(5);
					} else {
						offsets.forEach((v, i) => params[p + 2 + i] = (i < 2 ? v : -v) << shift);
						params[p + 1] = c === 2 ? params[p - 5] : cabac.bypassBits(2);
					}
				}
			}
		}
	}

	quadtree(rs: number, x0: number, y0: number, log2: number, depth: number) {
		const {sps, pps} = this, size = 1 << log2;
		let split = log2 > sps.log2MinCb;
		if (split && x0 + size <= sps.width && y0 + size <= sps.height) {
			const inc = +(this.available(rs, x0 - 1, y0) && this.depth[(y0 >> 2) * this.w4 + ((x0 - 1) >> 2)] > depth)
				+ +(this.available(rs, x0, y0 - 1) && this.depth[((y0 - 1) >> 2) * this.w4 + (x0 >> 2)] > depth);
			split = !!this.cabac.decode(this.ctx, Ctx.SplitCu + inc);
		}
		if (log2 >= this.log2Ctb - Math.max(pps.cuQpDeltaDepth, 0))
			this.startQuantGroup(x0, y0);
		if (this.slice.chromaQpOffsets && log2 >= this.log2Ctb - pps.chromaQpOffsetDepth)
			this.chromaOffsetCoded = false;
		if (split) {
			const half = size >> 1;
			for (let i = 0; i < 4; i++) {
				const x = x0 + (i & 1) * half, y = y0 + (i >> 1) * half;
				if (x < sps.width && y < sps.height)
					this.quadtree(rs, x, y, log2 - 1, depth + 1);
			}
		} else {
			this.codingUnit(rs, x0, y0, log2, depth);
		}
	}

	startQuantGroup(x: number, y: number) {
		const mask = (1 << this.log2Ctb) - 1, prev = this.lastQpY;
		const a = x & mask ? this.qpMap[(y >> 2) * this.w4 + ((x - 1) >> 2)] : prev;
		const b = y & mask ? this.qpMap[((y - 1) >> 2) * this.w4 + (x >> 2)] : prev;
		this.qpPred			= (a + b + 1) >> 1;
		this.qpDeltaCoded	= false;
		this.qpDelta		= 0;
		this.setQp();
	}
	setQp() {
		const offset = 6 * (this.sps.bitDepth - 8);
		this.qpY = ((this.qpPred + this.qpDelta + 52 + 2 * offset) % (52 + offset)) - offset;
	}

	codingUnit(rs: number, x0: number, y0: number, log2: number, depth: number) {
		const {sps, pps, cabac, ctx} = this, size = 1 << log2;
		this.bypass = pps.transquantBypass && !!cabac.decode(ctx, Ctx.Bypass);
		const nxn	= log2 === sps.log2MinCb && !cabac.decode(ctx, Ctx.PartMode);
		const pcm	= !nxn && !!sps.pcm && log2 >= sps.pcm.log2Min && log2 <= sps.pcm.log2Max && !!cabac.terminate();
		this.fill4(this.depth, x0, y0, size, depth);
		const noFilter = (this.bypass ? Flag.Bypass | Flag.NoFilter : 0) | (pcm ? Flag.PCM | (sps.pcm!.noFilter ? Flag.NoFilter : 0) : 0);
		if (noFilter) {
			this.setFlags(x0, y0, size, noFilter);
			this.anyNoFilter ||= !!(noFilter & Flag.NoFilter);
		}

		if (pcm) {
			this.fill4(this.modeY, x0, y0, size, 1);
			this.pcmSamples(x0, y0, size);
			this.fill4(this.decoded, x0, y0, size, 1);
			this.markEdges(rs, x0, y0, size);
		} else {
			const parts = nxn ? 4 : 1, pb = nxn ? size >> 1 : size;
			const prev	= repeat(parts, () => cabac.decode(ctx, Ctx.PrevIntraMode));
			const modes	= prev.map((p, i) => {
				const x = x0 + (i & 1) * pb, y = y0 + (i >> 1) * pb;
				const mode = this.lumaMode(rs, x, y, x0, y0, p ? (cabac.bypass() ? 1 + cabac.bypass() : 0) : -1 - cabac.bypassBits(5));
				this.fill4(this.modeY, x, y, pb, mode);
				return mode;
			});
			if (this.chroma) {
				const chromaParts = this.chroma === 3 ? parts : 1, cb = this.chroma === 3 ? pb : size;
				for (let i = 0; i < chromaParts; i++) {
					const x = x0 + (i & 1) * cb, y = y0 + (i >> 1) * cb;
					const syntax	= cabac.decode(ctx, Ctx.ChromaMode) ? cabac.bypassBits(2) : 4;
					const luma		= modes[i];
					let mode		= syntax === 4 ? luma : [0, 26, 10, 1][syntax];
					if (syntax !== 4 && mode === luma)
						mode = 34;
					this.fill4(this.modeC, x, y, cb, this.chroma === 2 ? MODE_422[mode] : mode);
					this.fill4(this.dmC, x, y, cb, +(syntax === 4));
				}
			}
			this.transformTree(rs, x0, y0, x0, y0, log2, 0, 0, sps.maxTrDepthIntra + +nxn, nxn, 1, 1);
		}
		this.fill4(this.qpMap, x0, y0, size, this.qpY);
		this.lastQpY = this.qpY;
	}

	// the luma mode of a prediction block from its most probable modes: the `index`th of them, or the -1 - index th of the rest
	// (a block of the same coding unit at x0, y0 is there to the left or above, though not yet decoded)
	lumaMode(rs: number, x: number, y: number, x0: number, y0: number, index: number) {
		const a = x > x0 || this.available(rs, x - 1, y) ? this.modeY[(y >> 2) * this.w4 + ((x - 1) >> 2)] : 1;
		const b = y > y0 || ((y & ((1 << this.log2Ctb) - 1)) && this.available(rs, x, y - 1)) ? this.modeY[((y - 1) >> 2) * this.w4 + (x >> 2)] : 1;
		const cand = a === b
			? a < 2 ? [0, 1, 26] : [a, 2 + ((a + 29) % 32), 2 + ((a - 1) % 32)]
			: [a, b, a && b ? 0 : a !== 1 && b !== 1 ? 1 : 26];
		if (index >= 0)
			return cand[index];
		let mode = -1 - index;
		for (const c of cand.sort((p, q) => p - q)) {
			if (mode >= c)
				mode++;
		}
		return mode;
	}

	pcmSamples(x0: number, y0: number, size: number) {
		const {sps, cabac} = this, pcm = sps.pcm!;
		const b = new bin.bit.stream(cabac.data.subarray(cabac.pos), true);
		for (let c = 0; c < this.planes.length; c++) {
			const bits = c ? pcm.bitDepthC : pcm.bitDepth, shift = (c ? sps.bitDepthC : sps.bitDepth) - bits;
			const w = c ? size >> this.sx : size, h = c ? size >> this.sy : size, stride = this.widths[c];
			const xc = c ? x0 >> this.sx : x0, yc = c ? y0 >> this.sy : y0, plane = this.planes[c];
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++)
					plane[(yc + y) * stride + xc + x] = b.getBits(bits) << shift;
			}
		}
		cabac.start(cabac.pos + ((b.tell() + 7) >> 3));
	}

	transformTree(rs: number, x0: number, y0: number, xBase: number, yBase: number, log2: number, depth: number, blk: number, maxDepth: number, intraSplit: boolean, parentCb: number, parentCr: number) {
		const {sps, cabac, ctx, chroma} = this;
		const split = log2 <= sps.log2MaxTb && log2 > sps.log2MinTb && depth < maxDepth && !(intraSplit && depth === 0)
			? !!cabac.decode(ctx, Ctx.SplitTransform + 5 - log2)
			: log2 > sps.log2MaxTb || (intraSplit && depth === 0);
		let cb = parentCb, cr = parentCr;
		if ((log2 > 2 && chroma) || chroma === 3) {
			const two = chroma === 2 && (!split || log2 === 3);
			const cbf = (parent: number) => depth && !parent ? 0
				: cabac.decode(ctx, Ctx.CbfChroma + depth) | (two ? cabac.decode(ctx, Ctx.CbfChroma + depth) << 1 : 0);
			cb = cbf(parentCb);
			cr = cbf(parentCr);
		}
		if (split) {
			const half = 1 << (log2 - 1);
			for (let i = 0; i < 4; i++)
				this.transformTree(rs, x0 + (i & 1) * half, y0 + (i >> 1) * half, x0, y0, log2 - 1, depth + 1, i, maxDepth, intraSplit, cb, cr);
		} else {
			this.transformUnit(rs, x0, y0, xBase, yBase, log2, blk, cabac.decode(ctx, Ctx.CbfLuma + +!depth), cb, cr);
		}
	}

	transformUnit(rs: number, x0: number, y0: number, xBase: number, yBase: number, log2: number, blk: number, cbfLuma: number, cb: number, cr: number) {
		const {pps, cabac, ctx, chroma} = this, size = 1 << log2;
		const cbfChroma = chroma ? cb | cr : 0;
		this.resScale = 0;
		if (cbfLuma || cbfChroma) {
			if (pps.cuQpDeltaDepth >= 0 && !this.qpDeltaCoded) {
				let v = 0;
				while (v < 5 && cabac.decode(ctx, Ctx.QpDelta + +!!v))
					v++;
				if (v === 5) {
					let k = 0;
					while (cabac.bypass())
						k++;
					v += 2 ** k - 1 + cabac.bypassBits(k);
				}
				this.qpDelta		= v && cabac.bypass() ? -v : v;
				this.qpDeltaCoded	= true;
				this.setQp();
			}
			if (this.slice.chromaQpOffsets && cbfChroma && !this.bypass && !this.chromaOffsetCoded) {
				const lists = pps.chromaQpOffsets!;
				let idx = 0;
				if (cabac.decode(ctx, Ctx.ChromaQpOffset)) {
					while (idx < lists.length - 1 && cabac.decode(ctx, Ctx.ChromaQpOffsetIdx))
						idx++;
					this.chromaOffsets = lists[idx];
				} else {
					this.chromaOffsets = [0, 0];
				}
				this.chromaOffsetCoded = true;
			}
		}

		const i4 = (y0 >> 2) * this.w4 + (x0 >> 2);
		this.predict(rs, 0, x0, y0, log2, this.modeY[i4]);
		if (cbfLuma) {
			this.residual(x0, y0, log2, 0, this.modeY[i4]);
			this.addResidual(0, x0, y0, size, this.res);
		}
		this.fill4(this.decoded, x0, y0, size, 1);
		this.markEdges(rs, x0, y0, size);

		if (chroma && (log2 > 2 || chroma === 3 || blk === 3)) {
			const here = log2 > 2 || chroma === 3;
			const log2C	= here ? (chroma === 3 ? log2 : log2 - 1) : 2;
			const xc = (here ? x0 : xBase) >> this.sx, yc = (here ? y0 : yBase) >> this.sy;
			const mode	= this.modeC[i4];
			const cross	= pps.crossComponent && cbfLuma && this.dmC[i4];
			if (cross)
				this.resY.set(this.res.subarray(0, size * size));
			for (const [c, cbf] of [[1, cb], [2, cr]]) {
				this.resScale = 0;
				if (cross) {
					let v = 0;
					while (v < 4 && cabac.decode(ctx, Ctx.ResScale + 4 * (c - 1) + v))
						v++;
					if (v)
						this.resScale = (1 << (v - 1)) * (cabac.decode(ctx, Ctx.ResScaleSign + c - 1) ? -1 : 1);
				}
				for (let t = 0; t < (chroma === 2 ? 2 : 1); t++) {
					const y = yc + (t << log2C);
					this.predict(rs, c, xc, y, log2C, mode);
					if (cbf & (1 << t)) {
						this.residual(xc, y, log2C, c, mode);
						this.addResidual(c, xc, y, 1 << log2C, this.res);
					} else if (this.resScale) {
						this.res.fill(0);
						this.crossComponent(1 << log2C);
						this.addResidual(c, xc, y, 1 << log2C, this.res);
					}
				}
			}
		}
	}

	// the deblocking edges of the luma block at x0, y0: on the 8x8 grid, and not where its slice or the picture says not
	markEdges(rs: number, x0: number, y0: number, size: number) {
		const slice = this.slice;
		if (slice.deblockDisabled)
			return;
		const allowed = (x: number, y: number) => {
			const n = this.ctbAt(x, y);
			return n === rs || ((this.pps.acrossTiles || this.tileId[n] === this.tileId[rs])
				&& (slice.acrossSlices || this.slices[this.ctbSlice[n]].sliceAddress === slice.sliceAddress));
		};
		if (!(x0 & 7) && x0 > 0 && allowed(x0 - 1, y0)) {
			for (let y = y0 >> 2, y1 = Math.min(this.h4, (y0 + size) >> 2); y < y1; y++)
				this.flags[y * this.w4 + (x0 >> 2)] |= Flag.EdgeV;
		}
		if (!(y0 & 7) && y0 > 0 && allowed(x0, y0 - 1)) {
			const row = (y0 >> 2) * this.w4;
			for (let x = x0 >> 2, x1 = Math.min(this.w4, (x0 + size) >> 2); x < x1; x++)
				this.flags[row + x] |= Flag.EdgeH;
		}
	}

	//-------------------------------------------------------------------------
	// residuals
	//-------------------------------------------------------------------------

	// the residual of a transform block of component c at x0, y0 (in its own samples) into this.res
	residual(x0: number, y0: number, log2: number, c: number, mode: number) {
		const {sps, pps, cabac, ctx, bypass} = this, n = 1 << log2, coeff = this.coeff;
		coeff.fill(0, 0, n * n);
		const tskip = pps.transformSkip && !bypass && log2 <= pps.log2MaxTsSize && !!cabac.decode(ctx, Ctx.TransformSkip + +!!c);

		const px = this.lastPrefix(Ctx.LastX, log2, c), py = this.lastPrefix(Ctx.LastY, log2, c);
		let lastX = this.lastSuffix(px), lastY = this.lastSuffix(py);
		const scanIdx = log2 === 2 || (log2 === 3 && (c === 0 || this.chroma === 3))
			? (mode >= 6 && mode <= 14 ? 2 : mode >= 22 && mode <= 30 ? 1 : 0) : 0;
		if (scanIdx === 2)
			[lastX, lastY] = [lastY, lastX];

		// dequantisation
		const bitDepth		= c ? sps.bitDepthC : sps.bitDepth;
		const range			= sps.extendedPrecision ? Math.max(15, bitDepth + 6) : 15;
		const coeffMax		= 2 ** range - 1, coeffMin = -(2 ** range);
		const bdShift		= bitDepth + log2 + 10 - range;
		const qp			= this.qp(c);
		const scale			= LEVEL_SCALE[qp % 6] * 2 ** Math.floor(qp / 6) / 2 ** bdShift;
		const factors		= pps.scaling && !(tskip && n > 4) ? pps.scaling[log2 - 2][c] : undefined;

		const log2Sb = log2 - 2, sbW = 1 << log2Sb, scanSb = SCAN[log2Sb][scanIdx], scanPos = SCAN[2][scanIdx];
		const lastSb	= scanSb.indexOf((lastX >> 2) | (lastY >> 2) << 4);
		const lastPos	= scanPos.indexOf((lastX & 3) | (lastY & 3) << 4);
		const csbf		= this.csbf.fill(0, 0, sbW * sbW);
		const tsCtx		= sps.tsContext && (tskip || bypass);
		const rdpcm		= sps.implicitRdpcm && (tskip || bypass) && (mode === 10 || mode === 26);
		const hiding	= pps.signHiding && !bypass && !rdpcm;
		const sbType	= (c ? 0 : 2) + +(tskip || bypass);
		const {sigs, levels} = this;
		let c1 = 1, maxX = 0, maxY = 0;

		for (let i = lastSb; i >= 0; i--) {
			const xS = scanSb[i] & 15, yS = scanSb[i] >> 4;
			let inferDc = false, coded = 1;
			if (i < lastSb && i > 0) {
				const right = xS < sbW - 1 && csbf[yS * sbW + xS + 1], below = yS < sbW - 1 && csbf[(yS + 1) * sbW + xS];
				coded = cabac.decode(ctx, Ctx.CodedSubBlock + (right || below ? 1 : 0) + (c ? 2 : 0));
				inferDc = true;
			}
			csbf[yS * sbW + xS] = coded;

			let nSig = 0;
			if (i === lastSb)
				sigs[nSig++] = lastPos;
			if (coded) {
				const prevCsbf = (xS < sbW - 1 ? csbf[yS * sbW + xS + 1] : 0) | (yS < sbW - 1 ? csbf[(yS + 1) * sbW + xS] : 0) << 1;
				for (let p = i === lastSb ? lastPos - 1 : 15; p >= 0; p--) {
					const xC = (xS << 2) + (scanPos[p] & 15), yC = (yS << 2) + (scanPos[p] >> 4);
					if (p === 0 && inferDc) {
						sigs[nSig++] = p;
					} else if (cabac.decode(ctx, Ctx.Sig + this.sigCtx(log2, c, xC, yC, prevCsbf, scanIdx, tsCtx))) {
						sigs[nSig++] = p;
						inferDc = false;
					}
				}
			}
			if (nSig) {
				// greater than 1 for the first 8, greater than 2 for the first of those
				const ctxSet = (i === 0 || c ? 0 : 2) + +(c1 === 0);
				let firstGt1 = -1;
				c1 = 1;
				for (let k = 0; k < Math.min(8, nSig); k++) {
					const gt1 = cabac.decode(ctx, Ctx.Greater1 + ctxSet * 4 + c1 + (c ? 16 : 0));
					levels[k] = 1 + gt1;
					if (gt1) {
						c1 = 0;
						if (firstGt1 < 0)
							firstGt1 = k;
					} else if (c1 && c1 < 3) {
						c1++;
					}
				}
				levels.fill(1, Math.min(8, nSig), nSig);
				if (firstGt1 >= 0)
					levels[firstGt1] += cabac.decode(ctx, Ctx.Greater2 + ctxSet + (c ? 4 : 0));

				const hidden	= hiding && sigs[0] - sigs[nSig - 1] > 3;
				const signs		= cabac.bypassBits(nSig - +hidden) * (hidden ? 2 : 1);
				let rice		= sps.persistentRice ? this.stat[sbType] >> 2 : 0, firstRemaining = true, sum = 0;
				for (let k = 0; k < nSig; k++) {
					let level = levels[k];
					if (level === (k < 8 ? (k === firstGt1 ? 3 : 2) : 1)) {
						const rem = this.remaining(rice);
						if (sps.persistentRice && firstRemaining) {
							const s = this.stat[sbType];
							if (rem >= (3 << (s >> 2)))
								this.stat[sbType]++;
							else if (2 * rem < (1 << (s >> 2)) && s > 0)
								this.stat[sbType]--;
							firstRemaining = false;
						}
						if (level + rem > 3 * (1 << rice))
							rice = sps.extendedPrecision ? rice + 1 : Math.min(rice + 1, 4);
						level += rem;
					}
					sum += level;
					const negative = hidden && k === nSig - 1 ? sum & 1 : Math.floor(signs / 2 ** (nSig - 1 - k)) & 1;
					const xC = (xS << 2) + (scanPos[sigs[k]] & 15), yC = (yS << 2) + (scanPos[sigs[k]] >> 4), j = yC * n + xC;
					const v = negative ? -level : level;
					coeff[j] = bypass ? v : clip(coeffMin, coeffMax, Math.floor(v * (factors ? factors[j] : 16) * scale + 0.5));
					maxX = Math.max(maxX, xC);
					maxY = Math.max(maxY, yC);
				}
			}
		}
		this.reconstruct(n, log2, c, bitDepth, tskip, rdpcm ? (mode === 10 ? 1 : 2) : 0, maxX, maxY);
	}

	lastPrefix(base: number, log2: number, c: number) {
		const offset = base + (c ? 15 : 3 * (log2 - 2) + ((log2 - 1) >> 2)), shift = c ? log2 - 2 : (log2 + 1) >> 2;
		let i = 0;
		while (i < 2 * log2 - 1 && this.cabac.decode(this.ctx, offset + (i >> shift)))
			i++;
		return i;
	}
	lastSuffix(prefix: number) {
		return prefix > 3 ? (1 << ((prefix >> 1) - 1)) * (2 + (prefix & 1)) + this.cabac.bypassBits((prefix >> 1) - 1) : prefix;
	}

	qp(c: number) {
		const {sps, pps, slice} = this;
		if (!c)
			return this.qpY + 6 * (sps.bitDepth - 8);
		const offsetC	= 6 * (sps.bitDepthC - 8);
		const qpi		= clip(-offsetC, 57, this.qpY + (c === 1 ? pps.cbQpOffset + slice.cbQpOffset : pps.crQpOffset + slice.crQpOffset) + this.chromaOffsets[c - 1]);
		return chromaQp(qpi, this.chroma) + offsetC;
	}

	sigCtx(log2: number, c: number, xC: number, yC: number, prevCsbf: number, scanIdx: number, tsCtx: boolean) {
		let s: number;
		if (tsCtx) {
			s = c ? 16 : 42;
		} else if (log2 === 2) {
			s = SIG_CTX_4x4[(yC << 2) + xC];
		} else if (xC + yC === 0) {
			s = 0;
		} else {
			const xP = xC & 3, yP = yC & 3;
			s = prevCsbf === 0 ? (xP + yP === 0 ? 2 : xP + yP < 3 ? 1 : 0)
				: prevCsbf === 1 ? (yP === 0 ? 2 : yP === 1 ? 1 : 0)
				: prevCsbf === 2 ? (xP === 0 ? 2 : xP === 1 ? 1 : 0)
				: 2;
			if (c === 0)
				s += ((xC >> 2) + (yC >> 2) > 0 ? 3 : 0) + (log2 === 3 ? (scanIdx === 0 ? 9 : 15) : 21);
			else
				s += log2 === 3 ? 9 : 12;
		}
		return c ? 27 + s : s;
	}

	remaining(rice: number) {
		const cabac = this.cabac;
		let prefix = 0;
		while (prefix < 32 && cabac.bypass())
			prefix++;
		return prefix <= 3
			? prefix * 2 ** rice + cabac.bypassBits(rice)
			: (2 ** (prefix - 3) + 2) * 2 ** rice + cabac.bypassBits(prefix - 3 + rice);
	}

	// this.coeff (dequantised) to this.res: transformed, or skipped, or bypassed, each maybe rotated and accumulated (rdpcm 1
	// along rows, 2 down columns)
	reconstruct(n: number, log2: number, c: number, bitDepth: number, tskip: boolean, rdpcm: number, maxX: number, maxY: number) {
		const {sps, coeff, res} = this, nn = n * n;
		const rotate = sps.tsRotation && n === 4 && (tskip || this.bypass);
		if (this.bypass || tskip) {
			const bdShift	= Math.max(20 - bitDepth, sps.extendedPrecision ? 11 : 0);
			const tsShift	= (sps.extendedPrecision ? Math.min(5, bdShift - 2) : 5) + log2;
			for (let i = 0; i < nn; i++) {
				const v = coeff[rotate ? nn - 1 - i : i];
				res[i] = this.bypass ? v : ((v << tsShift) + (1 << (bdShift - 1))) >> bdShift;
			}
			if (rdpcm === 1) {
				for (let y = 0; y < n; y++) {
					for (let x = 1; x < n; x++)
						res[y * n + x] += res[y * n + x - 1];
				}
			} else if (rdpcm === 2) {
				for (let i = n; i < nn; i++)
					res[i] += res[i - n];
			}
		} else {
			this.transform(n, log2, c === 0 && n === 4, bitDepth, maxX, maxY);
		}
		if (this.resScale)
			this.crossComponent(n);
	}

	crossComponent(n: number) {
		const {sps, res, resY} = this, shift = sps.bitDepth - sps.bitDepthC;
		for (let i = 0; i < n * n; i++)
			res[i] += (this.resScale * (shift >= 0 ? resY[i] >> shift : resY[i] << -shift)) >> 3;
	}

	// the inverse DCT (or 4x4 DST) of this.coeff, nothing past column maxX or row maxY, into this.res
	transform(n: number, log2: number, dst: boolean, bitDepth: number, maxX: number, maxY: number) {
		const {coeff, res, temp, sps} = this;
		const matrix	= dst ? DST : DCT, stride = dst ? 4 : 32 << (5 - log2);
		const range		= sps.extendedPrecision ? Math.max(15, bitDepth + 6) : 15;
		const lo = -(2 ** range), hi = 2 ** range - 1;
		const bdShift	= Math.max(20 - bitDepth, sps.extendedPrecision ? 11 : 0), round = 1 << (bdShift - 1);
		// columns, to temp (transposed: temp[x * n + y])
		for (let x = 0; x <= maxX; x++) {
			for (let y = 0; y < n; y++) {
				let sum = 0;
				for (let j = 0, m = y; j <= maxY; j++, m += stride)
					sum += matrix[m] * coeff[j * n + x];
				temp[x * n + y] = clip(lo, hi, (sum + 64) >> 7);
			}
		}
		// rows
		for (let y = 0; y < n; y++) {
			for (let x = 0; x < n; x++) {
				let sum = 0;
				for (let j = 0, m = x; j <= maxX; j++, m += stride)
					sum += matrix[m] * temp[j * n + y];
				res[y * n + x] = (sum + round) >> bdShift;
			}
		}
	}

	addResidual(c: number, x0: number, y0: number, n: number, res: Int32Array) {
		const plane = this.planes[c], stride = this.widths[c], max = (1 << (c ? this.sps.bitDepthC : this.sps.bitDepth)) - 1;
		for (let y = 0; y < n; y++) {
			for (let x = 0, i = (y0 + y) * stride + x0; x < n; x++, i++)
				plane[i] = clip(0, max, plane[i] + res[y * n + x]);
		}
	}

	//-------------------------------------------------------------------------
	// intra prediction
	//-------------------------------------------------------------------------

	// the block of component c at x0, y0 (in its own samples) predicted by `mode`
	predict(rs: number, c: number, x0: number, y0: number, log2: number, mode: number) {
		const {sps, line} = this, n = 1 << log2, n2 = 2 * n;
		const plane = this.planes[c], stride = this.widths[c];
		const sx = c ? this.sx : 0, sy = c ? this.sy : 0;
		const bitDepth = c ? sps.bitDepthC : sps.bitDepth;

		// the samples around: line[2n - 1 - y] left of row y, line[2n] the corner, line[2n + 1 + x] above column x
		const avail = this.avail;
		let any = false, block = -1, inBlock = 0;
		for (let k = 0; k <= 4 * n; k++) {
			const x = k <= n2 ? x0 - 1 : x0 + k - n2 - 1, y = k < n2 ? y0 + n2 - 1 - k : y0 - 1;
			// (samples in one 4x4 luma block are all there or all not)
			const xl = x << sx, yl = y << sy, b = xl < 0 || yl < 0 ? -1 : (yl >> 2) * this.w4 + (xl >> 2);
			if (b !== block || b < 0) {
				block	= b;
				inBlock	= +this.available(rs, xl, yl);
			}
			if ((avail[k] = inBlock)) {
				line[k] = plane[y * stride + x];
				any = true;
			}
		}
		if (!any) {
			line.fill(1 << (bitDepth - 1), 0, 4 * n + 1);
		} else {
			if (!avail[0])
				line[0] = line[avail.subarray(0, 4 * n + 1).indexOf(1)];
			for (let k = 1; k <= 4 * n; k++) {
				if (!avail[k])
					line[k] = line[k - 1];
			}
		}

		let p = line;
		if ((c === 0 || this.chroma === 3) && mode !== 1 && n > 4 && !sps.noIntraSmoothing
			&& Math.min(Math.abs(mode - 26), Math.abs(mode - 10)) > (n === 8 ? 7 : n === 16 ? 1 : 0)) {
			p = this.filtered;
			const last = 4 * n, corner = line[n2], left = line[0], top = line[last];
			if (sps.strongIntraSmoothing && c === 0 && n === 32
				&& Math.abs(corner + top - 2 * line[n2 + n]) < (1 << (bitDepth - 5))
				&& Math.abs(corner + left - 2 * line[n2 - n]) < (1 << (bitDepth - 5))) {
				for (let i = 0; i < 64; i++) {
					p[n2 - 1 - i]	= ((63 - i) * corner + (i + 1) * left + 32) >> 6;
					p[n2 + 1 + i]	= ((63 - i) * corner + (i + 1) * top + 32) >> 6;
				}
				p[n2] = corner;
			} else {
				p[0]	= line[0];
				p[last]	= line[last];
				for (let k = 1; k < last; k++)
					p[k] = (line[k - 1] + 2 * line[k] + line[k + 1] + 2) >> 2;
			}
		}

		const left = (y: number) => p[n2 - 1 - y], top = (x: number) => p[n2 + 1 + x], corner = p[n2];
		const edges = c === 0 && n < 32 && !(sps.implicitRdpcm && this.bypass);
		const max = (1 << bitDepth) - 1;
		const at = (x: number, y: number) => (y0 + y) * stride + x0 + x;

		if (mode === 0) {
			const topRight = top(n), bottomLeft = left(n);
			for (let y = 0, i = at(0, 0); y < n; y++, i += stride - n) {
				const l = left(y);
				for (let x = 0; x < n; x++)
					plane[i++] = ((n - 1 - x) * l + (x + 1) * topRight + (n - 1 - y) * p[n2 + 1 + x] + (y + 1) * bottomLeft + n) >> (log2 + 1);
			}
		} else if (mode === 1) {
			let sum = n;
			for (let i = 0; i < n; i++)
				sum += left(i) + top(i);
			const dc = sum >> (log2 + 1);
			for (let y = 0; y < n; y++)
				plane.fill(dc, at(0, y), at(n, y));
			if (edges) {
				plane[at(0, 0)] = (left(0) + 2 * dc + top(0) + 2) >> 2;
				for (let i = 1; i < n; i++) {
					plane[at(i, 0)] = (top(i) + 3 * dc + 2) >> 2;
					plane[at(0, i)] = (left(i) + 3 * dc + 2) >> 2;
				}
			}
		} else {
			const vertical = mode >= 18, angle = ANGLE[mode];
			const main = vertical ? top : left, side = vertical ? left : top;
			const ref = this.ref, o = n;	// ref[o + k] is the reference sample k
			ref[o] = corner;
			for (let k = 1; k <= n; k++)
				ref[o + k] = main(k - 1);
			if (angle < 0) {
				const inv = INV_ANGLE[mode - 11];
				for (let k = (n * angle) >> 5; k < 0; k++)
					ref[o + k] = side(-1 + ((k * inv + 128) >> 8));
			} else {
				for (let k = n + 1; k <= 2 * n; k++)
					ref[o + k] = main(k - 1);
			}
			// along each row (vertical) or column of the block
			const step = vertical ? 1 : stride, next = vertical ? stride : 1;
			for (let j = 0, start = at(0, 0); j < n; j++, start += next) {
				const pos = (j + 1) * angle, fact = pos & 31, r = o + (pos >> 5) + 1;
				if (fact) {
					for (let i = 0, d = start; i < n; i++, d += step)
						plane[d] = ((32 - fact) * ref[r + i] + fact * ref[r + i + 1] + 16) >> 5;
				} else {
					for (let i = 0, d = start; i < n; i++, d += step)
						plane[d] = ref[r + i];
				}
			}
			if (edges && angle === 0) {
				for (let i = 0; i < n; i++)
					plane[vertical ? at(0, i) : at(i, 0)] = clip(0, max, main(0) + ((side(i) - corner) >> 1));
			}
		}
	}

	//-------------------------------------------------------------------------
	// in-loop filters
	//-------------------------------------------------------------------------

	deblock() {
		const {w4, h4, flags} = this;
		for (const vertical of [true, false]) {
			const edge = vertical ? Flag.EdgeV : Flag.EdgeH;
			for (let y4 = 0; y4 < h4; y4++) {
				for (let x4 = 0; x4 < w4; x4++) {
					if (flags[y4 * w4 + x4] & edge)
						this.deblockLuma(x4 << 2, y4 << 2, vertical);
				}
			}
			for (let c = 1; c < this.planes.length; c++) {
				const sx = this.sx, sy = this.sy;
				for (let y4 = 0; y4 < h4; y4++) {
					for (let x4 = 0; x4 < w4; x4++) {
						const x = x4 << 2, y = y4 << 2;
						if (flags[y4 * w4 + x4] & edge && !(((vertical ? x >> sx : y >> sy)) & 7))
							this.deblockChroma(c, x, y, vertical);
					}
				}
			}
		}
	}

	// the qps, slice and filter flags either side of the edge at luma x, y
	edgeSides(x: number, y: number, vertical: boolean) {
		const i = (y >> 2) * this.w4 + (x >> 2), j = vertical ? i - 1 : i - this.w4;
		return {
			qp:		(this.qpMap[i] + this.qpMap[j] + 1) >> 1,
			slice:	this.slices[this.ctbSlice[this.ctbAt(x, y)]],
			noP:	!!(this.flags[j] & Flag.NoFilter),
			noQ:	!!(this.flags[i] & Flag.NoFilter),
		};
	}

	deblockLuma(x: number, y: number, vertical: boolean) {
		const {sps} = this, plane = this.planes[0], stride = this.widths[0];
		const {qp, slice, noP, noQ} = this.edgeSides(x, y, vertical);
		const scale = 1 << (sps.bitDepth - 8), max = (1 << sps.bitDepth) - 1;
		const beta	= BETA[clip(0, 51, qp + slice.betaOffset)] * scale;
		const tc	= TC[clip(0, 53, qp + 2 + slice.tcOffset)] * scale;
		const across = vertical ? 1 : stride, along = vertical ? stride : 1;
		const q0 = y * stride + x;
		const P = (line: number, i: number) => plane[q0 + line * along - (i + 1) * across];
		const Q = (line: number, i: number) => plane[q0 + line * along + i * across];

		const dp0 = Math.abs(P(0, 2) - 2 * P(0, 1) + P(0, 0)), dp3 = Math.abs(P(3, 2) - 2 * P(3, 1) + P(3, 0));
		const dq0 = Math.abs(Q(0, 2) - 2 * Q(0, 1) + Q(0, 0)), dq3 = Math.abs(Q(3, 2) - 2 * Q(3, 1) + Q(3, 0));
		const dpq0 = dp0 + dq0, dpq3 = dp3 + dq3, dp = dp0 + dp3, dq = dq0 + dq3;
		if (dpq0 + dpq3 >= beta)
			return;
		const strong = (line: number, dpq: number) => 2 * dpq < (beta >> 2)
			&& Math.abs(P(line, 3) - P(line, 0)) + Math.abs(Q(line, 0) - Q(line, 3)) < (beta >> 3)
			&& Math.abs(P(line, 0) - Q(line, 0)) < ((5 * tc + 1) >> 1);
		const dE	= strong(0, dpq0) && strong(3, dpq3) ? 2 : 1;
		const dEp	= dp < ((beta + (beta >> 1)) >> 3), dEq = dq < ((beta + (beta >> 1)) >> 3);

		for (let k = 0; k < 4; k++) {
			const pos = q0 + k * along;
			const p0 = P(k, 0), p1 = P(k, 1), p2 = P(k, 2), p3 = P(k, 3);
			const q0v = Q(k, 0), q1 = Q(k, 1), q2 = Q(k, 2), q3 = Q(k, 3);
			if (dE === 2) {
				const tc2 = 2 * tc;
				if (!noP) {
					plane[pos - across]		= clip(p0 - tc2, p0 + tc2, (p2 + 2 * p1 + 2 * p0 + 2 * q0v + q1 + 4) >> 3);
					plane[pos - 2 * across]	= clip(p1 - tc2, p1 + tc2, (p2 + p1 + p0 + q0v + 2) >> 2);
					plane[pos - 3 * across]	= clip(p2 - tc2, p2 + tc2, (2 * p3 + 3 * p2 + p1 + p0 + q0v + 4) >> 3);
				}
				if (!noQ) {
					plane[pos]				= clip(q0v - tc2, q0v + tc2, (p1 + 2 * p0 + 2 * q0v + 2 * q1 + q2 + 4) >> 3);
					plane[pos + across]		= clip(q1 - tc2, q1 + tc2, (p0 + q0v + q1 + q2 + 2) >> 2);
					plane[pos + 2 * across]	= clip(q2 - tc2, q2 + tc2, (p0 + q0v + q1 + 3 * q2 + 2 * q3 + 4) >> 3);
				}
			} else {
				let delta = (9 * (q0v - p0) - 3 * (q1 - p1) + 8) >> 4;
				if (Math.abs(delta) < tc * 10) {
					delta = clip(-tc, tc, delta);
					if (!noP) {
						plane[pos - across] = clip(0, max, p0 + delta);
						if (dEp)
							plane[pos - 2 * across] = clip(0, max, p1 + clip(-(tc >> 1), tc >> 1, (((p2 + p0 + 1) >> 1) - p1 + delta) >> 1));
					}
					if (!noQ) {
						plane[pos] = clip(0, max, q0v - delta);
						if (dEq)
							plane[pos + across] = clip(0, max, q1 + clip(-(tc >> 1), tc >> 1, (((q2 + q0v + 1) >> 1) - q1 - delta) >> 1));
					}
				}
			}
		}
	}

	// the chroma samples of the edge at luma x, y (the 4 luma samples along it)
	deblockChroma(c: number, x: number, y: number, vertical: boolean) {
		const {sps, pps} = this, plane = this.planes[c], stride = this.widths[c];
		const {qp, slice, noP, noQ} = this.edgeSides(x, y, vertical);
		const qpc	= chromaQp(qp + (c === 1 ? pps.cbQpOffset : pps.crQpOffset), this.chroma);
		const tc	= TC[clip(0, 53, qpc + 2 + slice.tcOffset)] * (1 << (sps.bitDepthC - 8));
		const max	= (1 << sps.bitDepthC) - 1;
		const across = vertical ? 1 : stride, along = vertical ? stride : 1;
		const xc = x >> this.sx, yc = y >> this.sy, lines = vertical ? 4 >> this.sy : 4 >> this.sx;
		for (let k = 0; k < lines; k++) {
			const pos = yc * stride + xc + k * along;
			const p0 = plane[pos - across], p1 = plane[pos - 2 * across], q0 = plane[pos], q1 = plane[pos + across];
			const delta = clip(-tc, tc, ((((q0 - p0) << 2) + p1 - q1 + 4) >> 3));
			if (!noP)
				plane[pos - across] = clip(0, max, p0 + delta);
			if (!noQ)
				plane[pos] = clip(0, max, q0 - delta);
		}
	}

	applySao() {
		const {ctbW, ctbH, log2Ctb, sps, pps} = this;
		for (let c = 0; c < this.planes.length; c++) {
			const plane = this.planes[c], source = plane.slice(), stride = this.widths[c], height = this.heights[c];
			const sx = c ? this.sx : 0, sy = c ? this.sy : 0, max = (1 << (c ? sps.bitDepthC : sps.bitDepth)) - 1;
			const bandShift = (c ? sps.bitDepthC : sps.bitDepth) - 5;
			const ctbWc = 1 << (log2Ctb - sx), ctbHc = 1 << (log2Ctb - sy);
			const noFilter = (x: number, y: number) => this.anyNoFilter && !!(this.flags[((y << sy) >> 2) * this.w4 + ((x << sx) >> 2)] & Flag.NoFilter);

			for (let rs = 0; rs < ctbW * ctbH; rs++) {
				const p = rs * 18 + c * 6, type = this.saoParams[p];
				if (this.ctbSlice[rs] < 0 || !type)
					continue;
				const slice = this.slices[this.ctbSlice[rs]];
				const cx = rs % ctbW, cy = (rs / ctbW) | 0;
				const x0 = cx * ctbWc, y0 = cy * ctbHc, x1 = Math.min(stride, x0 + ctbWc), y1 = Math.min(height, y0 + ctbHc);
				const offsets = [0, ...this.saoParams.subarray(p + 2, p + 6)];

				if (type === 1) {
					const bands = new Int32Array(32);
					for (let k = 0; k < 4; k++)
						bands[(k + this.saoParams[p + 1]) & 31] = offsets[k + 1];
					for (let y = y0; y < y1; y++) {
						for (let x = x0; x < x1; x++) {
							if (!noFilter(x, y))
								plane[y * stride + x] = clip(0, max, source[y * stride + x] + bands[source[y * stride + x] >> bandShift]);
						}
					}
				} else {
					// whether each of the CTBs around (dx, dy in -1..1) may be read
					const usable = repeat(9, i => {
						const nx = cx + (i % 3) - 1, ny = cy + ((i / 3) | 0) - 1;
						if (nx < 0 || ny < 0 || nx >= ctbW || ny >= ctbH)
							return false;
						const n = ny * ctbW + nx;
						if (n === rs)
							return true;
						if (this.ctbSlice[n] < 0 || (!pps.acrossTiles && this.tileId[n] !== this.tileId[rs]))
							return false;
						const other = this.slices[this.ctbSlice[n]];
						return other.sliceAddress === slice.sliceAddress
							|| (this.rsToTs[n] < this.rsToTs[rs] ? slice.acrossSlices : other.acrossSlices);
					});
					const [ax, ay, bx, by] = EO_NEIGHBOURS[this.saoParams[p + 1]];
					const ok = (x: number, y: number) => x >= 0 && y >= 0 && x < stride && y < height
						&& usable[(x < x0 ? 0 : x >= x0 + ctbWc ? 2 : 1) + (y < y0 ? 0 : y >= y0 + ctbHc ? 6 : 3)];
					for (let y = y0; y < y1; y++) {
						for (let x = x0; x < x1; x++) {
							if (ok(x + ax, y + ay) && ok(x + bx, y + by) && !noFilter(x, y)) {
								const v = source[y * stride + x];
								const a = source[(y + ay) * stride + x + ax], b = source[(y + by) * stride + x + bx];
								const edge = EO_INDEX[2 + Math.sign(v - a) + Math.sign(v - b)];
								if (edge)
									plane[y * stride + x] = clip(0, max, v + offsets[edge]);
							}
						}
					}
				}
			}
		}
	}

	picture(): Picture {
		const {sps} = this, [left, right, top, bottom] = sps.crop;
		const subW = sps.chroma === 1 || sps.chroma === 2 ? 2 : 1, subH = sps.chroma === 1 ? 2 : 1;
		const width = sps.width - (left + right) * subW, height = sps.height - (top + bottom) * subH;
		const planes = this.planes.map((plane, c) => {
			const sx = c ? this.sx : 0, sy = c ? this.sy : 0;
			const w = width >> sx, h = height >> sy, x0 = (left * subW) >> sx, y0 = (top * subH) >> sy, stride = this.widths[c];
			if (w === stride && h === this.heights[c])
				return plane;
			const out = new Uint16Array(w * h);
			for (let y = 0; y < h; y++)
				out.set(plane.subarray((y0 + y) * stride + x0, (y0 + y) * stride + x0 + w), y * w);
			return out;
		});
		return {width, height, chroma: sps.chroma, bitDepth: sps.bitDepth, bitDepthC: sps.bitDepthC, planes, colour: sps.colour};
	}
}

// The first picture of a stream of NAL units (each without a start code or length)
/** What the first sequence parameter set among `nals` says of its pictures' colour (as their Picture would) */
export function colourInfo(nals: Iterable<Uint8Array>): ColourInfo | undefined {
	for (const nal of nals) {
		if (nalType(nal) === Nal.SPS)
			return parseSPS(new bin.bit.stream(rbsp(nal), true)).colour;
	}
}

export function decode(nals: Iterable<Uint8Array>): Picture {
	const spss: SPS[] = [], ppss: PPS[] = [];
	let decoder: Decoder | undefined, previous: SliceHeader | undefined;
	for (const nal of nals) {
		const type = nalType(nal);
		if (type === Nal.SPS) {
			const sps = parseSPS(new bin.bit.stream(rbsp(nal), true));
			spss[sps.id] = sps;
		} else if (type === Nal.PPS) {
			const pps = parsePPS(new bin.bit.stream(rbsp(nal), true), spss);
			ppss[pps.id] = pps;
		} else if (type <= 21) {
			const data = rbsp(nal);
			const {header, offset} = parseSliceHeader(new bin.bit.stream(data, true), type, ppss, previous);
			if (decoder && header.address === 0)
				break;
			if (!decoder) {
				decoder = new Decoder(header.pps.sps);
				decoder.tileScan(header.pps);
			}
			decoder.decodeSlice(data, offset, header);
			previous = header;
		}
	}
	if (!decoder)
		throw new Error('HEVC: no picture');
	decoder.deblock();
	decoder.applySao();
	return decoder.picture();
}
