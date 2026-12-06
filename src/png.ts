import * as bin from '@isopodlabs/binary';
import {exifOrientation} from './exif.js';
import {Image, Options, PlaneName, Samples, SamplesConstructor, sampleMax, saveable} from './common.js';

const u8 = bin.UINT8;
const u16be = bin.UINT16_BE;
const u32be = bin.UINT32_BE;


//-----------------------------------------------------------------------------
// PNG
//-----------------------------------------------------------------------------

const PNGType = {	//Bit Depths
	gray:	    0,	// 1,2,4,8,16
	rgb:		2,	// 8,16
	indexed:	3,	// 1,2,4,8   
	graya:	    4,	// 8,16      
	rgba:	    6,	// 8,16
	//noalpha:	0,
	//alpha:	    2,
};
const PNGFilter = {
	None:		0,
	Sub:		1,
	Up:			2,
	Average:	3,
	Paeth:		4,
};
const PNGInterlace = {
	NoInterlace:0,
	Adam7:		1,
};
const PNGCompression = {
	zlib:		0
};

const PNGIntent = {
	Perceptual:				0,
	RelativeColorimetric:	1,
	Saturation:				2,
	AbsoluteColorimetric:	3,
};

const PNGChrom = {
	x: u32be, y: u32be
};


const PNGChunk = {
	length: u32be,
	type:	bin.String(4),
	_:		bin.Merge(bin.Size('length', bin.Switch('type', {
		IHDR: {
			width:			u32be,
			height:			u32be,
			bitDepth:		u8,
			colorType:		bin.as(u8, bin.EnumV(PNGType)),
			compression:	bin.as(u8, bin.EnumV(PNGCompression)),
			filter:			bin.as(u8, bin.EnumV(PNGFilter)),
			interlace:		bin.as(u8, bin.EnumV(PNGInterlace)),
		},
		PLTE: { palette: bin.RemainingBuffer(Uint8Array) },		// three bytes an entry: r, g, b
		IDAT: { data:	bin.Remainder },
		IEND: {},
		tEXt: { text:	bin.RemainingString() },
		gAMA: { gamma:	bin.as(u32be, v => v / 100000) },
		eXIf: { data:	bin.Remainder },
		tIME: { year: u16be, month: u8, day: u8, hour: u8, minute: u8, second: u8 },
		// a palette's alpha per entry, or for grey and rgb the one colour that is transparent: which depends on the
		// colour type, so it is kept as bytes and read by load()
		tRNS: { data: bin.RemainingBuffer(Uint8Array) },
		cHRM: { white: PNGChrom, red: PNGChrom, green: PNGChrom, blue: PNGChrom },
		sRGB: {	intent : bin.as(u8, bin.EnumV(PNGIntent)) },
		pHYs: {
			pixelsPerUnitX: u32be,
			pixelsPerUnitY: u32be,
			unit: 	u8,	//0: unknown, 1: meter
		},
		/*
		iCCP: {
			embedded_string	ProfileName;
			//Compression	CompressionMethod;
			//CompressedProfile: n bytes
		},
		zTXt: {
			embedded_string	Keyword;
			//Compression		CompressionMethod;
			//embedded_string	Text;
		};
		iTXt: {
			embedded_string	Keyword;
			//uint8				CompressionFlag;
			//Compression		CompressionMethod;
			//embedded_string	LanguageTag;
			//embedded_string	TranslatedKeyword;
			//embedded_string	Text;
		},
		bKGD: {
			uint8		index;	//3
			uint16be	Gray;	//0, 4
			rgb16		col;	//2, 6
		},
		sBIT: {
			uint8	gray_bits;			//0
			rgb8	col_bits;			//2,3
			ia8		gray_alpha_bits;	//4
			rgba8	col_alpha_bits;		//6
		},
		sPLT: {
			embedded_string	PaletteName;
			uint8			SampleDepth;
			struct Entry8	{ rgb8	col8;	uint16 freq; };
			struct Entry16	{ rgb16	col16;	uint16 freq; };
			union {
				Entry8	entries8[];
				Entry16	entries16[];
			}
		},
		hIST: {},
		CgBI: {
			enum {
				val1	= 0x06200050,
				val2	= 0x02200050,
			};
			//CGBitmapInfo bitmask.
			uint32be	cgbi;	// 0x50 0x00 0x20 0x06 or 0x50 0x00 0x20 0x02 
		},
		*/
		default: bin.Remainder,
	}))),
	crc: u32be,
};

export type PNGChunk = bin.ReadType<typeof PNGChunk>;

const CRC32 = bin.crc(0xedb88320, 0xffffffff, 0xffffffff);

// A chunk's bytes, with the length and CRC of what it holds
function chunkBytes(chunk: {type: string, [field: string]: unknown}): Uint8Array {
	const s = new bin.growingStream();
	bin.write(s, PNGChunk, {...chunk, length: 0, crc: 0});
	const out	= s.terminate();
	const view	= new DataView(out.buffer, out.byteOffset, out.byteLength);
	view.setUint32(0, out.length - 12);
	view.setUint32(out.length - 4, CRC32.buffer(out.subarray(4, -4)));
	return out;
}

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const PNGSpec = {
	sig:	bin.Expect(bin.String(8, 'latin1'), "\x89PNG\r\n\x1A\n"),
	chunks: bin.RemainingArray(PNGChunk),
};

export type PNGSpec = bin.ReadType<typeof PNGSpec>;


function paethPredictor(a: number, b: number, c: number) {
	const p = a + b - c;
	const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

const channelCount = [1, 0, 3, 1, 2, 0, 4];

const PNGPlanes: (PlaneName|undefined)[] = [
	'Y',	// 1,2,4,8,16
	undefined,
	'RGB',	// 8,16
	'I',	// 1,2,4,8   
	'YA',	// 8,16   
	undefined, 
	'RGBA',	// 8,16
];

// One sample per element from rows packed at `bitDepth`, scaled so full brightness at that depth is full brightness in
// the array asked for (see sampleMax); palette indices stay indices, in bytes.
function unpackSamples(packed: Uint8Array, width: number, height: number, channels: number, bitDepth: number, indexed: boolean, array: SamplesConstructor): Samples {
	const stride	= (width * channels * bitDepth + 7) >> 3;
	const count		= width * channels;
	if (indexed)
		array = Uint8Array;
	if (bitDepth === 8 && array === Uint8Array)
		return packed.length === stride * height ? packed : packed.subarray(0, stride * height);

	const out	= new array(count * height);
	const to	= indexed ? 1 : sampleMax(array) / ((1 << bitDepth) - 1);
	const round	= array !== Float32Array;
	for (let y = 0; y < height; y++) {
		const row = y * stride, o = y * count;
		for (let i = 0; i < count; i++) {
			let v: number;
			if (bitDepth === 16) {
				v = packed[row + i * 2] << 8 | packed[row + i * 2 + 1];
			} else if (bitDepth === 8) {
				v = packed[row + i];
			} else {
				const bit = i * bitDepth;
				v = (packed[row + (bit >> 3)] >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
			}
			out[o + i] = round ? Math.round(v * to) : v * to;
		}
	}
	return out;
}

// What `filter` predicts byte x of a row from: the byte `bpp` to its left in `cur`, the one above it in `prev`, and the one
// above that
function predict(filter: number, cur: Uint8Array, prev: Uint8Array | undefined, x: number, bpp: number) {
	const a = x >= bpp ? cur[x - bpp] : 0, b = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
	return filter === PNGFilter.Sub ? a
		: filter === PNGFilter.Up ? b
		: filter === PNGFilter.Average ? (a + b) >> 1
		: filter === PNGFilter.Paeth ? paethPredictor(a, b, c)
		: 0;
}

// Undoes the filters on `height` rows of `stride` bytes starting at raw[at], each row led by its filter type byte.
function unfilter(raw: Uint8Array, at: number, height: number, stride: number, bpp: number): Uint8Array {
	const pixels = new Uint8Array(stride * height);
	for (let y = 0, src = at, dst = 0; y < height; y++, dst += stride) {
		const filter = raw[src++];
		if (filter > PNGFilter.Paeth)
			throw new Error(`PNG row ${y} has an unknown filter ${filter}`);
		const row	= raw.subarray(src, src += stride);
		const prev	= y > 0 ? pixels.subarray(dst - stride, dst) : undefined;
		const cur	= pixels.subarray(dst, dst + stride);
		for (let x = 0; x < stride; x++)
			cur[x] = row[x] + predict(filter, cur, prev, x, bpp);
	}
	return pixels;
}

// The rows of `pixels`, each led by the filter that leaves it smallest by the usual measure: the least sum of its bytes
// taken as signed
function filter(pixels: Uint8Array, height: number, stride: number, bpp: number): Uint8Array {
	const out	= new Uint8Array((stride + 1) * height);
	const trial	= new Uint8Array(stride);
	for (let y = 0; y < height; y++) {
		const cur	= pixels.subarray(y * stride, (y + 1) * stride);
		const prev	= y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : undefined;
		let best	= Infinity;
		for (let f = PNGFilter.None; f <= PNGFilter.Paeth; f++) {
			let cost = 0;
			for (let x = 0; x < stride; x++) {
				trial[x] = cur[x] - predict(f, cur, prev, x, bpp);
				cost += trial[x] < 128 ? trial[x] : 256 - trial[x];
			}
			if (cost < best) {
				best = cost;
				out[y * (stride + 1)] = f;
				out.set(trial, y * (stride + 1) + 1);
			}
		}
	}
	return out;
}

// Adam7's seven passes, each a sub-image of every dx-th pixel from x0 in every dy-th row from y0
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

// An interlaced image's passes, each filtered as an image of its own, put back together as the rows of a plain one.
function deinterlace(raw: Uint8Array, width: number, height: number, bitsPerPixel: number, bpp: number): Uint8Array {
	const stride = (width * bitsPerPixel + 7) >> 3;
	const pixels = new Uint8Array(stride * height);
	let at = 0;
	for (const [x0, y0, dx, dy] of ADAM7) {
		const pw = Math.ceil((width - x0) / dx), ph = Math.ceil((height - y0) / dy);
		if (pw <= 0 || ph <= 0)
			continue;		// an image too small to have any pixels in this pass has no rows for it either
		const passStride = (pw * bitsPerPixel + 7) >> 3;
		const pass = unfilter(raw, at, ph, passStride, bpp);
		at += ph * (passStride + 1);
		for (let py = 0; py < ph; py++) {
			const y = y0 + py * dy;
			for (let px = 0; px < pw; px++) {
				const x = x0 + px * dx;
				if (bitsPerPixel >= 8) {
					const n = bitsPerPixel >> 3;
					pixels.set(pass.subarray(py * passStride + px * n, py * passStride + px * n + n), y * stride + x * n);
				} else {
					const from = px * bitsPerPixel, to = x * bitsPerPixel;
					pixels[y * stride + (to >> 3)] |= ((pass[py * passStride + (from >> 3)] >> (8 - bitsPerPixel - (from & 7))) & ((1 << bitsPerPixel) - 1)) << (8 - bitsPerPixel - (to & 7));
				}
			}
		}
	}
	return pixels;
}

export interface PaletteEntry { r: number, g: number, b: number, a: number }

// PLTE's r, g, b triples, with each entry's alpha from tRNS (opaque where it gives none)
function paletteOf(plte: Uint8Array, alpha?: Uint8Array): PaletteEntry[] {
	return Array.from({length: Math.floor(plte.length / 3)}, (_, i) => ({r: plte[i * 3], g: plte[i * 3 + 1], b: plte[i * 3 + 2], a: alpha?.[i] ?? 255}));
}

export class PNG extends Image {
	palette?: PaletteEntry[];
	colorType: number;
	bitDepth: number;

	constructor(ihdr: Extract<PNGChunk, {type: "IHDR"}>, pixels: Uint8Array, palette?: PaletteEntry[]) {
		const {width, height, colorType, bitDepth} = ihdr;
		super('2d', width, height);
		// the rows as they come out of the filters are packed at the image's own depth; a plane is one sample per
		// element, as everything that converts planes expects (see unpackSamples)
		const channels	= channelCount[colorType];
		const unpacked = new Map<SamplesConstructor, Samples>();
		this.planes[PNGPlanes[colorType]!] = {
			width,
			height,
			array: bitDepth === 16 ? Uint16Array : undefined,
			getPixels: async (options: Options) => {
				const array = options.array ?? Uint8Array;
				let out = unpacked.get(array);
				if (!out)
					unpacked.set(array, out = unpackSamples(pixels, width, height, channels, bitDepth, colorType === 3, array));
				return out;
			}
		};
		if (palette) {
			this.unpalette = i => {
				const col = palette[i];
				return [col.r, col.g, col.b];
			};
		}
		this.palette	= palette;
		this.colorType	= colorType;
		this.bitDepth	= bitDepth;
	}

	// whether data starts with a PNG's signature
	static check(data: Uint8Array): boolean {
		return data.length >= 8 && SIGNATURE.every((b, i) => data[i] === b);
	}

	static async load(data: Uint8Array): Promise<PNG> {
		const png = bin.read(new bin.stream(data), PNGSpec);
		const ihdr 		= png.chunks.find(c => c.type === 'IHDR');

		if (!ihdr)
			throw new Error('PNG missing IHDR chunk');

		// Concatenate all IDAT chunks, then decompress and unfilter
		const compressed	= bin.typedArray.concatenate(png.chunks.filter(c => c.type === 'IDAT').map(c => c.data));
		const raw			= await bin.decompress('deflate')(compressed);
		const bitsPerPixel	= channelCount[ihdr.colorType] * ihdr.bitDepth;
		const bpp			= (bitsPerPixel + 7) >> 3;
		const stride		= (ihdr.width * bitsPerPixel + 7) >> 3;
		const pixels		= ihdr.interlace
			? deinterlace(raw, ihdr.width, ihdr.height, bitsPerPixel, bpp)
			: unfilter(raw, 0, Math.min(ihdr.height, (raw.length / (stride + 1)) | 0), stride, bpp);

		const plte = png.chunks.find(c => c.type === 'PLTE')?.palette;
		const trns = png.chunks.find(c => c.type === 'tRNS');
		const image = new PNG(ihdr, pixels, plte && paletteOf(plte, ihdr.colorType === 3 ? trns?.data : undefined));
		const exif = png.chunks.find(c => c.type === 'eXIf');
		image.orientation = exif?.data && exifOrientation(exif.data);
		return image;
	}

	// A PNG of the image as it is: its palette indices, grey or colour, with alpha if it has any, and 16 bits a sample
	// where it has more than 8
	static async save(image: Image): Promise<Uint8Array> {
		const {plane, width, height, pixels, palette} = await saveable(image, ['I', 'Y', 'YA', 'RGB', 'RGBA'], {deep: true});
		const colorType	= PNGPlanes.indexOf(plane);
		const bpp		= channelCount[colorType] * pixels.BYTES_PER_ELEMENT;
		const bytes		= pixels instanceof Uint16Array ? new Uint8Array(pixels.length * 2).map((_, i) => i & 1 ? pixels[i >> 1] & 255 : pixels[i >> 1] >> 8) : pixels;
		return bin.typedArray.concatenate([
			SIGNATURE,
			chunkBytes({type: 'IHDR', width, height, bitDepth: pixels.BYTES_PER_ELEMENT * 8, colorType, compression: PNGCompression.zlib, filter: 0, interlace: PNGInterlace.NoInterlace}),
			...palette ? [chunkBytes({type: 'PLTE', palette: Uint8Array.from(palette.flat())})] : [],
			chunkBytes({type: 'IDAT', data: await bin.compress('deflate')(filter(bytes, height, width * bpp, bpp))}),
			chunkBytes({type: 'IEND'}),
		]);
	}
};
