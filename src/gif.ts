import * as bin from '@isopodlabs/binary';
import {Image, Options, Result, saveable, lzwEncode} from './common';

const u8 = bin.UINT8;
const u16 = bin.UINT16_LE;

// a colour table entry: r, g, b in that order
const RGB24Array	= bin.typedArray.BitFields({ r: 8, g: 8, b: 8 } as const);

//-----------------------------------------------------------------------------
// GIF
//-----------------------------------------------------------------------------

function decompressGIFLZW(minCodeSize: number, data: Uint8Array, out: Uint8Array) {
	const clear		= 1 << minCodeSize;
	const end		= clear + 1;
	const prefix	= new Int32Array(4096);
	const suffix	= new Uint8Array(4096);
	const stack		= new Uint8Array(4096);

	const reset = () => {
		for (let i = 0; i < clear; i++) {
			prefix[i] = -1;
			suffix[i] = i;
		}
		return {next: end + 1, codeSize: minCodeSize + 1};
	};

	let {next, codeSize} = reset();
	let bit = 0;
	let length = 0;
	let prev = -1;
	let first = 0;

	const push = (value: number) => {
		if (length >= out.length) {
			const grown = new Uint8Array(out.length << 1);
			grown.set(out);
			out = grown;
		}
		out[length++] = value;
	};

	const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);

	while (bit + codeSize <= data.length * 8) {
		const code = bin.bit.getUint(dv, bit, codeSize, true);
		bit += codeSize;

		if (code === clear) {
			({next, codeSize} = reset());
			prev = -1;
			continue;
		}
		if (code === end)
			break;

		let cur = code;
		let top = 0;

		if (cur >= next) {
			if (prev < 0)
				throw new Error('Invalid GIF LZW stream');
			stack[top++] = first;
			cur = prev;
		}

		while (cur >= clear) {
			stack[top++] = suffix[cur];
			cur = prefix[cur];
		}

		first = suffix[cur];
		stack[top++] = first;
		while (top)
			push(stack[--top]);

		if (prev >= 0 && next < 4096) {
			prefix[next] = prev;
			suffix[next] = first;
			next++;
			if (next === 1 << codeSize && codeSize < 12)
				codeSize++;
		}
		prev = code;
	}

	return length;
}

// Data sub-blocks, each led by its size and ended by an empty one, read as one buffer. Written as full as they go, after
// a first block of `header(s)` bytes: an extension's fixed part, which decoders expect in a block of its own
function GIFSubBlocks(header = (_s: bin._stream) => 255): bin.TypeT<Uint8Array> {
	return {
		get: s => {
			const blocks: Uint8Array[] = [];
			for (let size; (size = u8.get(s));)
				blocks.push(bin.Buffer(size).get(s));
			return bin.typedArray.concatenate(blocks);
		},
		put: (s, v) => {
			for (let i = 0, size = Math.min(header(s), v.length); i < v.length; i += size, size = Math.min(255, v.length - i)) {
				u8.put(s, size);
				s.write_view(v.subarray(i, i + size));
			}
			u8.put(s, 0);
		},
	};
}

// the rows of an interlaced image in the order it stores them
const interlacedRows = (height: number) => [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([start, step]) =>
	Array.from({length: Math.max(0, Math.ceil((height - start) / step))}, (_, i) => start + i * step)
);

const GIFImage = {
	left:			u16,
	top:			u16,
	width:			u16,
	height:			u16,
	packed:			bin.BitFields({
		localColorTableSize:	3, // 2^(n+1) entries
		reserved:				2,
		sortFlag:				1,
		interlaceFlag:			1,
		localColorTableFlag:	1,
	} as const),

	localPalette: 	bin.Optional(s => s.obj.packed.localColorTableFlag, bin.Buffer(s => 1 << (s.obj.packed.localColorTableSize + 1), RGB24Array)),
	lzwMinCodeSize:	u8,
	indices:		bin.as(GIFSubBlocks(), {
		to: (lzwData: Uint8Array, s) => {
			const {width, height, packed, lzwMinCodeSize } = s.obj as any;
			const indices 	= new Uint8Array(width * height);
			const len		= decompressGIFLZW(lzwMinCodeSize, lzwData, indices);
			if (len !== width * height)
				throw new Error(`Invalid GIF LZW output length ${len}, expected ${width * height}`);

			if (packed.interlaceFlag) {
				const out = new Uint8Array(width * height);
				interlacedRows(height).forEach((y, row) => out.set(indices.subarray(row * width, (row + 1) * width), y * width));
				return out;
			}
			return indices;
		},
		from: (indices: Uint8Array, s) => {
			const {width, height, packed, lzwMinCodeSize} = s.obj;
			return lzwEncode(packed.interlaceFlag ? bin.typedArray.concatenate(interlacedRows(height).map(y => indices.subarray(y * width, (y + 1) * width))) : indices, lzwMinCodeSize);
		},
	}),
};

/*	enum DISPOSAL {
	NONE,			//0: No disposal specified. The decoder is not required to take any action.
	NO_DISPOSE,		//1: Do not dispose. The graphic is to be left in place.
	RESTORE_BG,		//2: Restore to background color. The area used by the graphic must be restored to the background color.
	RESTORE_PREV,	//3: Restore to previous. The decoder is required to restore the area overwritten by the graphic with what was there prior to rendering the graphic.
	//4-7: To be defined.
};*/

const GIFExtensionType = {
	text:		0x01,
	control:	0xf9,
	comment:	0xfe,
	app:		0xff,
} as const;

const GIFExtensionData = bin.Switch('label', {
	[GIFExtensionType.text]: {
		left:			u16,
		top:			u16,
		width:			u16,
		height:			u16,
		cell_width:		u8, cell_height: u8,
		flags:			u8,
		foreground:		u8, background: u8
	},
	[GIFExtensionType.control]: {
		packed:			bin.BitFields({has_transparent:1, userinput:1, disposal:3, unused:3}),
		delay:			u16,
		transparent:	u8,
	},
	[GIFExtensionType.comment]: {
		comment:		bin.RemainingString(),
	},
	[GIFExtensionType.app]: {//app
		app:			bin.String(8),
		authentication: bin.String(3),
		rest:			bin.Remainder,
	}
});

// the size of each extension's fixed part (a comment has none)
const GIFExtensionHeader: Record<number, number> = {
	[GIFExtensionType.text]:	12,
	[GIFExtensionType.control]:	4,
	[GIFExtensionType.comment]:	255,
	[GIFExtensionType.app]:		11,
};

// an extension's data is read into the extension itself; written from either
const GIFExtension = {
	label:	u8,
	data:	bin.as(GIFSubBlocks(s => GIFExtensionHeader[s.obj.label]), {
		to: (data: Uint8Array, s) => new bin.stream(data).read(GIFExtensionData, s.obj),
		from: (data: object, s) => {
			const w = new bin.growingStream();
			w.obj = {...s.obj, ...data};
			bin.write(w, GIFExtensionData, w.obj);
			return w.terminate();
		},
	}),
};


const GIFBlockType = {
	image:		0x2C,
	extension:	0x21,
	eof:		0x3B,
} as const;

const GIFSpec = {
	signature:		bin.Expect(bin.String(3), 'GIF'),
	version:		bin.String(3), // '87a' or '89a'

	width:			u16,
	height:			u16,
	packed:			bin.BitFields({
		globalColorTableSize:	3, // 2^(n+1) entries
		sortFlag:				1,
		colorResolution:		3,
		globalColorTableFlag:	1,
	} as const),
	bgColorIndex:	u8,
	pixelAspect:	u8,
	globalPalette:	bin.Optional(s => s.obj.packed.globalColorTableFlag, bin.Buffer(s => 1 << (s.obj.packed.globalColorTableSize + 1), RGB24Array)),

	blocks:		bin.RemainingArray({
		token: bin.as(u8, bin.EnumV(GIFBlockType)), _: bin.Switch('token', {
		[GIFBlockType.image]:		GIFImage,
		[GIFBlockType.extension]:	GIFExtension,
		[GIFBlockType.eof]:			bin.Const(undefined),
	})}),
};

//-----------------------------------------------------------------------------
// saving
//-----------------------------------------------------------------------------

type Colour = [number, number, number];
const black: Colour = [0, 0, 0];

// Up to `size` colours standing for those in `counts` (each with its number of pixels), by median cut: the box of colours
// widest in any channel is split at its median pixel in that channel until each box is one colour or there are `size`
// boxes. A colour's index is its box's, whose entry is the box's mean.
function medianCut(counts: Map<number, number>, size: number) {
	const channel	= (c: number, k: number) => c >> (16 - 8 * k) & 255;
	const box		= (colours: number[]) => {
		const ranges	= [0, 1, 2].map(k => colours.reduce((hi, c) => Math.max(hi, channel(c, k)), 0) - colours.reduce((lo, c) => Math.min(lo, channel(c, k)), 255));
		const k			= ranges.indexOf(Math.max(...ranges));
		return {colours, k, range: ranges[k]};
	};
	const boxes = counts.size ? [box([...counts.keys()])] : [];
	while (boxes.length < size) {
		const widest = boxes.reduce<ReturnType<typeof box> | undefined>((a, b) => b.range > (a?.range ?? 0) ? b : a, undefined);
		if (!widest)
			break;
		const {colours, k} = widest;
		colours.sort((a, b) => channel(a, k) - channel(b, k));
		const half = colours.reduce((n, c) => n + counts.get(c)!, 0) / 2;
		let m = 1;
		for (let n = counts.get(colours[0])!; m < colours.length - 1 && n < half; m++)
			n += counts.get(colours[m])!;
		boxes.splice(boxes.indexOf(widest), 1, box(colours.slice(0, m)), box(colours.slice(m)));
	}

	const index		= new Map<number, number>();
	const palette	= boxes.map(({colours}, i): Colour => {
		const total	= colours.reduce((n, c) => n + counts.get(c)!, 0);
		const mean	= (k: number) => Math.round(colours.reduce((sum, c) => sum + channel(c, k) * counts.get(c)!, 0) / total);
		colours.forEach(c => index.set(c, i));
		return [mean(0), mean(1), mean(2)];
	});
	return {palette, index};
}

const DEFAULT_DELAY = 10;	// hundredths of a second, for layers that aren't GIF frames

// A layer as a frame: its palette indices as they are, else its colours' by median cut, with pixels under half alpha
// sharing one more entry
async function frameOf(image: Image, layer: number) {
	const source	= image.getLayer(layer);
	const delay		= source instanceof GIFFrame ? source.delay : DEFAULT_DELAY;
	const {plane, width, height, pixels, palette} = await saveable(image, ['I', 'RGB', 'RGBA'], {layer});
	if (palette)
		return {width, height, delay, indices: pixels, palette, transparent: undefined};

	const channels	= plane === 'RGBA' ? 4 : 3;
	const n			= width * height;
	const clear		= (i: number) => channels === 4 && pixels[i * 4 + 3] < 128;
	const rgb		= (i: number) => pixels[i * channels] << 16 | pixels[i * channels + 1] << 8 | pixels[i * channels + 2];
	const counts	= new Map<number, number>();
	for (let i = 0; i < n; i++) {
		if (!clear(i))
			counts.set(rgb(i), (counts.get(rgb(i)) ?? 0) + 1);
	}
	const clears	= n - [...counts.values()].reduce((a, b) => a + b, 0);
	const cut		= medianCut(counts, clears ? 255 : 256);
	const transparent = clears ? cut.palette.length : undefined;
	return {
		width, height, delay,
		indices:	Uint8Array.from({length: n}, (_, i) => clear(i) ? transparent! : cut.index.get(rgb(i))!),
		palette:	transparent === undefined ? cut.palette : [...cut.palette, black],
		transparent,
	};
}

// a palette as a colour table, padded to the power of two its size field gives
function colourTable(palette: Colour[]) {
	const bits = Math.max(1, Math.ceil(Math.log2(palette.length)));
	return {bits, colours: RGB24Array.from(Array.from({length: 1 << bits}, (_, i) => {
		const [r, g, b] = palette[i] ?? black;
		return {r, g, b};
	}))};
}

class GIFFrame extends Image {
	constructor(img: bin.ReadType<typeof GIFImage>, public delay: number, transparent: number | undefined, globalPalette: bin.typedArray.TypedArray<bin.typedArray.TypedElement<typeof RGB24Array>>) {
		const {width, height} = img;
		super('2d', width, height, {
			I: {
				width, height,
				getPixels: async (options) => img.indices
			}
		});
		if (transparent !== undefined)
			this.planes.A = {width, height, getPixels: async () => img.indices.map(i => i === transparent ? 0 : 255)};

		const palette = img.localPalette ?? globalPalette;
		this.unpalette = i => {
			const col = palette[i];
			return [col.r, col.g, col.b];
		};
	}
}

export class GIF extends Image {
	frames:	GIFFrame[] = [];
	constructor(gif: bin.ReadType<typeof GIFSpec>) {
		const {width, height}		= gif;
		const frames: GIFFrame[]	= [];

		// a control extension's transparent index is for the image after it; its delay is kept for later ones too
		let delay = 0;
		let transparent: number | undefined;
		for (const b of gif.blocks) {
			if (b.token === GIFBlockType.extension) {
				if (b.label === GIFExtensionType.control) {
					delay		= b.data.delay;
					transparent	= b.data.packed.has_transparent ? b.data.transparent : undefined;
				}

			} else if (b.token === GIFBlockType.image) {
				frames.push(new GIFFrame(b, delay, transparent, gif.globalPalette!));
				transparent = undefined;
			}
		}

		if (frames.length === 1) {
			super('2d', width, height, frames[0].planes);
		} else {
			super('2d-array', width, height, frames[0].planes);
			this.depth = frames.length;
			this.frames = frames;
		}

		this.unpalette = frames[0].unpalette;
	}

	getLayer(layer: string | number): Image | undefined {
		return this.frames[+layer];
	}

	getPixels(options: Options): Promise<Result> {
		let time = options.time;
		if (time !== undefined) {
			for (const f of this.frames) {
				if (time < f.delay)
					return f.getPixels(options);
				time -= f.delay;
			}
		}
		return super.getPixels(options);
	}

	static load(data: Uint8Array): GIF {
		return new GIF(bin.read(new bin.stream(data), GIFSpec));
	}

	// A GIF with a frame for each of the image's layers: palette indices as they are, colours cut to 256, and pixels under
	// half alpha transparent
	static async save(image: Image): Promise<Uint8Array> {
		const frames	= await Promise.all(Array.from({length: image.depth ?? 1}, (_, layer) => frameOf(image, layer)));
		const global	= colourTable(frames[0].palette);
		const s = new bin.growingStream();
		bin.write(s, GIFSpec, {
			version:		'89a',
			width:			image.width,
			height:			image.height,
			packed:			{globalColorTableSize: global.bits - 1, sortFlag: 0, colorResolution: 7, globalColorTableFlag: 1},
			bgColorIndex:	0,
			pixelAspect:	0,
			globalPalette:	global.colours,
			blocks: [
				// loop forever
				...frames.length > 1 ? [{token: GIFBlockType.extension, label: GIFExtensionType.app, data: {app: 'NETSCAPE', authentication: '2.0', rest: Uint8Array.of(1, 0, 0)}}] : [],
				...frames.flatMap(({width, height, indices, palette, transparent, delay}, i) => {
					const local = i > 0 && JSON.stringify(palette) !== JSON.stringify(frames[0].palette) ? colourTable(palette) : undefined;
					return [
						...transparent !== undefined || frames.length > 1 ? [{token: GIFBlockType.extension, label: GIFExtensionType.control, data: {
							packed:			{has_transparent: transparent !== undefined ? 1 : 0, userinput: 0, disposal: 2, unused: 0},
							delay,
							transparent:	transparent ?? 0,
						}}] : [],
						{
							token:			GIFBlockType.image,
							left:			0,
							top:			0,
							width, height,
							packed:			{localColorTableSize: local ? local.bits - 1 : 0, reserved: 0, sortFlag: 0, interlaceFlag: 0, localColorTableFlag: local ? 1 : 0},
							localPalette:	local?.colours,
							lzwMinCodeSize:	Math.max(2, (local ?? global).bits),
							indices,
						},
					];
				}),
				{token: GIFBlockType.eof},
			],
		});
		return s.terminate();
	}
};
