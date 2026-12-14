import * as bin from '@isopodlabs/binary';

//-----------------------------------------------------------------------------
// helpers
//-----------------------------------------------------------------------------

/** How long work reports and is cancelled: the same shape as @isopodlabs/utilities/progress's Progress, declared here so this package
 *  needs nothing of utilities. Called now and then, it may hand the thread back, and throws (an AbortError) once the work is cancelled. */
export interface Progress {
	(fraction?: number, stage?: string): Promise<void>;
	readonly signal?: AbortSignal;
}

export function clamp8(x: number) {
	return x < 0 ? 0 : x > 255 ? 255 : x;
}
function gamma(x: number) {
	return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
export function linearise(x: number) {
	return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}
function gamma8(x: number) {
	return clamp8(Math.round(gamma(x) * 255));
}

export function to255(bits: number) : bin.bitfields.BitAdapter<number, number> {
	const max = (1 << bits) - 1;
	return {
		bits,
		to: i => Math.round(i * 255 / max),
		from: i => Math.round(i * max / 255)
	};
}

// The arrays samples can be asked for in (Options.array), and what the conversions write: an integer array's samples
// span its whole range (0..255, 0..65535), a float array's 0..1.
export type Samples = bin.typedArray.TypedArray<number>;//Uint8Array | Uint16Array | Float32Array;
export type SamplesConstructor = bin.typedArray.TypedArrayConstructor<number>;//Uint8ArrayConstructor | Uint16ArrayConstructor | Float32ArrayConstructor;

// the value full brightness is in an array of that type: what an absent alpha is filled with, and what a sample is
// scaled by moving from one type to another
export function sampleMax(like: ArrayLike<number> | SamplesConstructor) {
	return like === Uint16Array || like instanceof Uint16Array ? 65535
		: like === Float32Array || like instanceof Float32Array || like instanceof Float64Array ? 1
		: 255;
}
// an empty array of the same type as `like`, so a conversion keeps whatever depth it was given
export function samplesLike(like: ArrayLike<number>, length: number): Samples {
	return like instanceof Uint16Array ? new Uint16Array(length) : like instanceof Float32Array ? new Float32Array(length) : new Uint8Array(length);
}
// `count` samples of `bits` each from bytes as a file stores them: bytes and 16-bit integers kept as they are, wider
// integers scaled into 0..1 floats, floats (16, 32 or 64 bits) as floats
export function readSamples(bytes: Uint8Array, count: number, bits: number, float: boolean, be: boolean): Uint8Array | Uint16Array | Float32Array {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), le = !be;
	if (!float && bits === 8)
		return bytes.slice(0, count);
	if (!float && bits === 16) {
		const out = new Uint16Array(count);
		for (let i = 0; i < count; i++)
			out[i] = view.getUint16(i * 2, le);
		return out;
	}
	const out = new Float32Array(count);
	if (!float && bits === 32) {
		for (let i = 0; i < count; i++)
			out[i] = view.getUint32(i * 4, le) / 4294967295;
	} else if (float && bits === 16) {
		for (let i = 0; i < count; i++)
			out[i] = view.getFloat16(i * 2, le);
	} else if (float && bits === 32) {
		for (let i = 0; i < count; i++)
			out[i] = view.getFloat32(i * 4, le);
	} else if (float && bits === 64) {
		for (let i = 0; i < count; i++)
			out[i] = view.getFloat64(i * 8, le);
	} else {
		throw new Error(`Unsupported ${bits}-bit ${float ? 'float' : 'integer'} samples`);
	}
	return out;
}

// Samples with a predictor undone (TIFF's numbering), a row of `rowBytes` at a time: 2 adds each sample to the one `samples`
// before it; 3 (floats) adds bytes so, then gathers each sample's bytes from planes of them, most significant first
export function unpredict(predictor: number, buf: Uint8Array, rowBytes: number, samples: number, bits: number, be: boolean) {
	if (predictor === 2) {
		const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), le = !be;
		for (let row = 0; row + rowBytes <= buf.length; row += rowBytes) {
			if (bits === 8) {
				for (let i = row + samples; i < row + rowBytes; i++)
					buf[i] += buf[i - samples];
			} else if (bits === 16) {
				for (let i = row + samples * 2; i < row + rowBytes; i += 2)
					view.setUint16(i, view.getUint16(i, le) + view.getUint16(i - samples * 2, le), le);
			} else if (bits === 32) {
				for (let i = row + samples * 4; i < row + rowBytes; i += 4)
					view.setUint32(i, view.getUint32(i, le) + view.getUint32(i - samples * 4, le), le);
			} else {
				throw new Error(`Unsupported predictor on ${bits}-bit samples`);
			}
		}
	} else if (predictor === 3) {
		const size = bits >> 3, count = rowBytes / size, tmp = new Uint8Array(rowBytes);
		for (let row = 0; row + rowBytes <= buf.length; row += rowBytes) {
			for (let i = row + samples; i < row + rowBytes; i++)
				buf[i] += buf[i - samples];
			tmp.set(buf.subarray(row, row + rowBytes));
			for (let n = 0; n < count; n++)
				for (let b = 0; b < size; b++)
					buf[row + n * size + (be ? b : size - 1 - b)] = tmp[b * count + n];
		}
	} else if (predictor !== 1) {
		throw new Error(`Unsupported predictor: ${predictor}`);
	}
	return buf;
}

// a sample of `value` in an array of `max`'s type: rounded into an integer one, kept as it is in a float one
function toSample(value: number, max: number) {
	return max === 1 ? value : Math.min(max, Math.max(0, Math.round(value)));
}

function copyRect(destWidth: number, destHeight: number, pixels: Samples, left: number, top: number, width: number, height: number, nplanes: number) {
	const out	= new (pixels.constructor as new(n: number) => typeof pixels)(destWidth * destHeight * nplanes);
	const x0	= Math.max(0, left), x1 = Math.min(destWidth, left + width);
	const y0	= Math.max(0, top), y1 = Math.min(destHeight, top + height);
	if (x1 > x0) {
		for (let y = y0; y < y1; y++)
			out.set(pixels.subarray(((y - top) * width + x0 - left) * nplanes, ((y - top) * width + x1 - left) * nplanes), (y * destWidth + x0) * nplanes);
	}
	return out;
}

// A result in the array the options asked for, its samples rescaled if it came in another: every format can then be
// asked for floats or 16 bits, whether or not it stores them. Palette indices are never scaled, values only change array.
// Bytes when no array is asked for, except values, which stay in their own
export function toArray(result: Result, array?: SamplesConstructor): Result {
	if (result.plane === 'I' || (result.plane === 'V' && (!array || result.pixels instanceof array)))
		return result;
	if (result.plane === 'V') {
		const out = new array!(result.pixels.length);
		out.set(result.pixels);
		return {...result, pixels: out};
	}
	array ??= Uint8Array;
	if (result.pixels.constructor === array)
		return result;
	const from = sampleMax(result.pixels), to = sampleMax(array), src = result.pixels;
	const out = new array(src.length);
	for (let i = 0; i < src.length; i++)
		out[i] = toSample(src[i] * to / from, to);
	return {...result, pixels: out};
}

export function mipSize(size: number, mip: number) {
	return Math.max(1, (size + (1 << mip) - 1) >> mip);
}

export function ycocgToRgb(pixels: Samples, i: number, Y: number, Co: number, Cg: number) {
	pixels[i + 0] = clamp8(Y + Co - Cg);
	pixels[i + 1] = clamp8(Y + Cg);
	pixels[i + 2] = clamp8(Y - Co - Cg);
}

// (BT.601 as libjpeg makes it RGB: in 16 bits of fraction, rounded)
export function ycbcrToRgb(pixels: Samples, i: number, Y: number, Cb: number, Cr: number) {
	pixels[i + 0] = clamp8(Y + ((91881 * Cr + 32768) >> 16));
	pixels[i + 1] = clamp8(Y + ((-22554 * Cb - 46802 * Cr + 32768) >> 16));
	pixels[i + 2] = clamp8(Y + ((116130 * Cb + 32768) >> 16));
}

export function cmykToRgb(pixels: Samples, i: number, c: number, m: number, y: number, k: number) {
	pixels[i + 0] = 255 - (c + k) / 2;
	pixels[i + 1] = 255 - (m + k) / 2;
	pixels[i + 2] = 255 - (y + k) / 2;
}

export function labToXYZ(l: number, a: number, b: number) {
	const y		= (l + 16) / 116;
	const x		= a / 500 + y;
	const z		= y - b / 200;
	const x3	= x * x * x;
	const y3	= y * y * y;
	const z3	= z * z * z;
	return {
		X:	0.95047 * (x3 > 0.008856 ? x3 : (x - 16 / 116) / 7.787),
		Y:	1.00000 * (y3 > 0.008856 ? y3 : (y - 16 / 116) / 7.787),
		Z:	1.08883 * (z3 > 0.008856 ? z3 : (z - 16 / 116) / 7.787)
	};
}
export function XYZToRgb(pixels: Samples, i: number, X: number, Y: number, Z: number) {
	pixels[i + 0] = gamma8(X * 3.2406 + Y * -1.5372 + Z * -0.4986);
	pixels[i + 1] = gamma8(X * -0.9689 + Y * 1.8758 + Z * 0.0415);
	pixels[i + 2] = gamma8(X * 0.0557 + Y * -0.2040 + Z * 1.0570);
}

export function labToRgb(pixels: Samples, i: number, l: number, a: number, b: number) {
	const {X, Y, Z} = labToXYZ(l, a, b);
	XYZToRgb(pixels, i, X, Y, Z);
}

export function greyToRgb(pixels: Samples, i: number, Y: number) {
	pixels[i + 0] = Y;
	pixels[i + 1] = Y;
	pixels[i + 2] = Y;
}
export function putRgb(pixels: Samples, i: number, r: number, g: number, b: number) {
	pixels[i + 0] = r;
	pixels[i + 1] = g;
	pixels[i + 2] = b;
}
export function putRgba(pixels: Samples, i: number, r: number, g: number, b: number, a: number) {
	pixels[i + 0] = r;
	pixels[i + 1] = g;
	pixels[i + 2] = b;
	pixels[i + 3] = a;
}

//-----------------------------------------------------------------------------
// Image interface
//-----------------------------------------------------------------------------

export type Type		= '2d'|'3d'|'cube'|'2d-array';
export type PlaneName	= '?'|'I'|'IA'
	|'R'|'G'|'B'|'A'|'RG'|'RGB'|'RGBA'
	|'Y'|'Cb'|'Cr'|'CbCr'|'YCbCr'|'YCbCrA'|'YA'
	|'Cy'|'Ma'|'Ye'|'K'|'CyMaYeK'
	|'L'|'La'|'Lb'|'LLaLb'|'LLaLbA'
	|'Depth'|'Stencil'
	|'V';		// values: what was measured, in its units (a CT scan's Hounsfield units), never scaled into an array's range

export type PlaneType<K extends PlaneName> = 
		K extends 'RG'		? {r: number, g: number}
	:	K extends 'RGB'		? {r: number, g: number, b: number}
	:	K extends 'RGBA'	? {r: number, g: number, b: number, a: number}
	:	K extends 'YA'		? {y: number, a: number}
	:	K extends 'YCbCr'	? {y: number, cb: number, cr: number}
	:	number;

export interface Options {
	plane:	PlaneName;
	// the array the samples come in, a Uint8Array by default: a Uint16Array spans 0..65535 and a Float32Array 0..1, so a
	// format that stores more than 8 bits (a 16-bit PNG) can give all of them, and any format can give floats
	array?:	SamplesConstructor;
	// the weights a 'Y' is made from r, g and b with, for an image with no Y of its own: rec601 (0.299, 0.587, 0.114,
	// as JPEG's YCbCr has) by default, or rec709 (0.2126, 0.7152, 0.0722, sRGB's)
	luma?:	'rec601' | 'rec709';
	time?:	number;
	layer?: number | string;
	mip?:	number;
	region?: {x: number, y: number, w: number, h: number;}
};

export interface Result {
	plane:	PlaneName;
	width:	number;
	height: number;
	pixels: Samples;
}

// the values shown black and white (so the lowest are white when min > max, as DICOM's MONOCHROME1 has them)
export interface Window {
	min:	number;
	max:	number;
}

// the least and most of some values
export function range(values: ArrayLike<number>): Window {
	let min = Infinity, max = -Infinity;
	for (let i = 0; i < values.length; i++) {
		min = Math.min(min, values[i]);
		max = Math.max(max, values[i]);
	}
	return {min, max};
}

// values seen through a window (all of them, with none) as grey in `array`
export function windowed(values: ArrayLike<number>, window: Window | undefined, array: SamplesConstructor): Samples {
	const out = new array(values.length), max = sampleMax(array), {min: black, max: white} = window ?? range(values), span = white - black || 1e-6;
	for (let i = 0; i < values.length; i++) {
		const v = Math.min(max, Math.max(0, (values[i] - black) / span * max));	// (a ratio first, so half way is exactly a half)
		out[i] = max === 1 ? v : Math.round(v);
	}
	return out;
}

export interface Plane {
	width:	number;
	height:	number;
	depth?:	number;
	mips?:	number;
	array?:		SamplesConstructor;	// what its samples are kept in, if not bytes (a 16-bit PNG's): asked for in it, they are as kept
	linear?:	boolean;			// its colour is linear light (an HDR image's, which may go beyond 1), not gamma encoded as sRGB is
	window?:	Window;				// (values) those shown from black to white, if its file says
	units?:		string;				// (values) what they are measured in
	getPixels?(options: Options): Promise<Samples>;
}

/** How an image's planes of Y, Cb and Cr (and A) are made RGB, for a reader of them that does that itself (a GPU) */
export type YCbCrColour =
	| {kind: 'jpeg'}	// BT.601 in full range, as ycbcrToRgb makes it; each pixel the chroma sample it falls in
	| {kind: 'vp8'}		// BT.601 in limited range, as libwebp makes it, chroma by its "fancy" upsampling
	| {kind: 'heif'} & HeifConversion;
/** How libheif makes RGB of an HEVC picture (see heif.ts), each pixel the chroma sample it falls in: by matrix 0 (GBR), 8 (YCgCo), 8.8
 *  fixed point (`fixed`), or else single floats; on samples of these depths (which planes of more than 8 bits give scaled to 16) */
export interface HeifConversion {
	matrix:		number;
	fullRange:	boolean;
	bitDepth:	number;
	alphaDepth:	number;
	shift:		[number, number];					// of chroma, across and down
	floats:		[number, number, number, number];	// rCr, gCb, gCr, bCb
	fixed?:		[number, number, number, number];
}

// A channel a picture keeps beside its colour and its transparency: for itself (an alpha channel: a selection saved, a depth map), or as an
// ink it is printed with (a spot colour). One value a pixel, as big as the picture: how selected the pixel is, or how much of the ink it
// has (the array's most for all of it), whichever way round its file keeps it.
export interface Channel {
	name:		string;
	spot?:		boolean;		// an ink, not a selection
	colour?:	[number, number, number];	// 0..1, red, green and blue: what it is shown in over the picture (a spot colour's ink)
	opacity?:	number;			// 0..1: how solidly it is shown (a spot colour's solidity)
	inverted?:	boolean;		// (an alpha channel) its colour shows what is selected, not what is not, as it is seen on its own: dark where selected
	getPixels(array?: SamplesConstructor): Promise<Samples>;	// (bytes by default, as an image's are)
}

export class Image {
	depth?:		number;
	unpalette?:	(i: number) => [number, number, number];
	channels?:	Channel[];		// those it keeps beside its colour and transparency (see Channel)
	colour?:	YCbCrColour;	// how its Y, Cb and Cr planes are made RGB, if not as JPEG's are
	orientation?: number;	// 1 to 8, as EXIF's Orientation has it, if its file says: its pixels are as stored, and are to be shown turned or flipped by it (1 is as they are)
	
	constructor(
		public type: 	Type,
		public width: 	number,
		public height: 	number,
		public planes: 	{[K in PlaneName]?: Plane;} = {}																			
	) {}
	async getPixels(options: Options): Promise<Result> {
		if (this.depth) {
			if (options.layer !== undefined) {
				const layer = this.getLayer(options.layer);
				if (!layer)
					throw new Error(`Layer ${options.layer} not found`);
				return layer.getPixels(options);
			}
			const results = await Promise.all(Array.from({length: this.depth}, (_, i) => this.getLayer(i)?.getPixels(options)));
			return {
				plane: options.plane,
				width: this.width,
				height: this.height * results.length,
				pixels: bin.typedArray.concatenate(results.map(r => r!.pixels)),
			};
		}
		return toArray(await getPixels(this, options, this.unpalette), options.array);
	}
	getLayer(_layer: string | number): LayerImage | undefined {
		return undefined;
	}
};

// A layer's mask: it hides the layer where it is dark. Its pixels (one 8-bit channel, from getPixels) cover the rectangle
// given, which need not be the layer's; outside it the mask has `default`.
export interface LayerMask {
	left:			number;		// of its top left pixel, on the canvas
	top:			number;
	width:			number;
	height:			number;
	default:		number;		// 0..255, outside its rectangle
	disabled:		boolean;	// it is there, but not applied
	inverted:		boolean;
	unlinked?:		boolean;	// it stays where it is when the layer is moved (its position is always the canvas's)
	density?:		number;		// 0..255: how much it hides of what it hides (255, all of it, if not given)
	feather?:		number;		// how soft its edges are, in pixels (none if not given)
	getPixels(): Promise<Samples>;	// width x height of them, the first row on top
}

export class LayerImage extends Image {
	mask?:		LayerMask;
	vectorMaskDensity?:	number;		// 0..255, as a mask's: for the vector mask, which (if a PSD's) is in its blocks
	vectorMaskFeather?:	number;
	// how near each of its pixels looks, one float each, from 0 (the farthest) to 1 (the nearest), over the layer's own rectangle (a PSD keeps it
	// as a channel of the layer, id 3, at the file's depth)
	nearness?:	{getPixels(): Promise<Float32Array>};
	name?:		string;
	left?:		number;		// of its top left pixel, on the canvas (default 0)
	top?:		number;
	opacity?:	number;		// 0..1 (default 1)
	visible?:	boolean;	// (default true)
	blendMode?:	string;		// a four character PSD blend mode key: 'norm' for normal (the default)
	clipped?:	boolean;	// it is clipped to the layer below it (or to the one that layer is clipped to): shown only where that is
}

function upsamplePlane(result: Result, width: number, height: number): ArrayLike<number> {
	if (result.width === width && result.height === height)
		return result.pixels;
	const out = samplesLike(result.pixels, width * height);
	for (let y = 0; y < height; y++) {
		const sy = Math.floor(y * result.height / height);
		for (let x = 0; x < width; x++) {
			const sx = Math.floor(x * result.width / width);
			out[y * width + x] = result.pixels[sy * result.width + sx];
		}
	}
	return out;
}

type Converter = (out: Samples, j: number, ...args: number[]) => void;

export async function convertInterleaved(outName: PlaneName, plane: Plane, outBpp: number, options: Options, converter: Converter) {
	const width		= plane.width, height = plane.height;
	const numPixels	= width * height;
	const inPixels	= await plane.getPixels!(options);
	const inBpp		= inPixels.length / numPixels;
	const outPixels	= samplesLike(inPixels, numPixels * outBpp);
	for (let i = 0; i < numPixels; i++) {
		const s = i * inBpp;
		converter(outPixels, i * outBpp, inPixels[s], inPixels[s+1], inPixels[s+2], inPixels[s+3]);

	}
	return {plane: outName, width, height, pixels: outPixels};
}

export async function convertPlanes(outName: PlaneName, planes: Plane[], width: number, height: number, outBpp: number, options: Options, converter: Converter) {
	const numPixels	= width * height;
	const inPixels	= await Promise.all(planes.map(plane =>
		plane.getPixels!(options).then(pixels => upsamplePlane({plane: '?', width: plane.width, height: plane.height, pixels}, width, height))
	));
	const outPixels		= samplesLike(inPixels[0], numPixels * outBpp);
	for (let i = 0; i < numPixels; i++)
		converter(outPixels, i * outBpp, inPixels[0][i], inPixels[1]?.[i], inPixels[2]?.[i], inPixels[3]?.[i]);		// one plane (grey) up to four
	return {plane: outName, width, height, pixels: outPixels};
}

export async function fillChannel(result: Result, bpp: number, alpha: Samples | number, chan: number) {
	if (typeof alpha === 'number') {
		const max = sampleMax(result.pixels);
		for (let j = chan; j < result.pixels.length; j += bpp)
			result.pixels[j] = max;
	} else {
		for (let i = 0, j = chan; i < alpha.length; i++, j += bpp)
			result.pixels[j] = alpha[i];
	}
}


function subPlane(image: Image, name: PlaneName): Plane | undefined {
	for (const p of Object.keys(image.planes) as PlaneName[]) {
		const chans = [...p.matchAll(/[A-Z][a-z]*/g)];
		const index = chans.findIndex(m => m[0] === name);
		if (index >= 0) {
			const plane = image.planes[p]!;
			return {width: plane.width, height: plane.height, getPixels: async (options) => {
				const src = await plane.getPixels!(options);
				const numpixels = plane.width * plane.height;
				const out = samplesLike(src, numpixels);
				for (let i = 0, j = index; i < numpixels; i++, j += chans.length)
					out[i] = src[j];
				return out;
			}};
		}
	}
}

// A plane of an image: its own, one within another of its planes, or (a Y of values with none) the values seen through their window
function planeOf(image: Image, name: PlaneName): Plane | undefined {
	const V = image.planes.V;
	return image.planes[name] ?? subPlane(image, name) ?? (name === 'Y' && V?.getPixels ? {
		width: V.width, height: V.height,
		getPixels: async options => windowed(await V.getPixels!(options), V.window, options.array ?? Uint8Array),
	} : undefined);
}

function getPlanes<T extends PlaneName[]>(image: Image, names: T) {
	const result: Plane[] = [];
	for (const name of names) {
		const plane = planeOf(image, name);
		if (!plane)
			return;
		result.push(plane);
	}
	return result;
}

const LUMA = {
	rec601:	[0.299, 0.587, 0.114],
	rec709:	[0.2126, 0.7152, 0.0722],
};

export async function getPixels(image: Image, options: Options, unpalette?: (color: number) => [number, number, number]): Promise<Result> {
	const plane = planeOf(image, options.plane);
	if (plane)
		return {plane: options.plane, width: plane.width, height: plane.height, pixels: await plane.getPixels!(options)};

	const numpixels = image.width * image.height;

	if (options.plane === 'RGBA' || options.plane === 'RGB') {
		const bpp = options.plane === 'RGBA' ? 4 : 3;
		if (image.planes.RGB)
			return convertInterleaved(options.plane, image.planes.RGB, bpp, options, (out, j, r, g, b) => putRgba(out, j, r, g, b, sampleMax(out)));

		if (image.planes.RGBA)
			return convertInterleaved(options.plane, image.planes.RGBA, bpp, options, putRgb);

		if (image.planes.YCbCr)
			return convertInterleaved(options.plane, image.planes.YCbCr, bpp, options, ycbcrToRgb);

		if (image.planes.CyMaYeK)
			return convertInterleaved(options.plane, image.planes.CyMaYeK, bpp, options, cmykToRgb);

		if (image.planes.YA)
			return convertInterleaved(options.plane, image.planes.YA, bpp, options, (out, j, y, a) => {greyToRgb(out, j, y); out[j + 3] = a;});

		let		planes: Plane[] | undefined;
		let		result: Result;

		if (image.planes['I'] && unpalette) {
			// a palette's colours are bytes, scaled into whatever array was asked for
			const array = options.array ?? Uint8Array, max = sampleMax(array);
			const out = new array(numpixels * bpp);
			const planeI = await image.planes['I'].getPixels!(options);
			for (let i = 0, j = 0; i < numpixels; i++, j += bpp) {
				const color = unpalette(planeI[i]);
				putRgb(out, j, color[0] * max / 255, color[1] * max / 255, color[2] * max / 255);
			}
			result = {plane: options.plane, width: image.width, height: image.height, pixels: out};

		} else if ((planes = getPlanes(image, ['R', 'G', 'B']))) {
			result = await convertPlanes(options.plane, planes, image.width, image.height, bpp, options, putRgb);

		} else if ((planes = getPlanes(image, ['Y', 'Cb', 'Cr']))) {
			result = await convertPlanes(options.plane, planes, image.width, image.height, bpp, options, (out, j, y, cb, cr) => ycbcrToRgb(out, j, y, cb - 128, cr - 128));

		} else if ((planes = getPlanes(image, ['Cy', 'Ma', 'Ye', 'K']))) {
			result = await convertPlanes(options.plane, planes, image.width, image.height, bpp, options, cmykToRgb);

		} else if ((planes = getPlanes(image, ['L', 'La', 'Lb']))) {
			result = await convertPlanes(options.plane, planes, image.width, image.height, bpp, options, (out, j, l, a, b) => labToRgb(out, j, l, a - 128, b - 128));

		} else if ((planes = getPlanes(image, ['Y']))) {
			result = await convertPlanes(options.plane, planes, image.width, image.height, bpp, options, greyToRgb);

		} else {
			throw new Error(`Image does not contain RGB, CMYK or Lab channels`);
		}

		if (options.plane === 'RGBA')
			fillChannel(result, bpp, await image.planes.A?.getPixels?.(options) ?? 255, 3);

		return result;
	}

	// a Y of an image with none is its luma, weighted from its colour at whatever depth that comes at
	if (options.plane === 'Y') {
		const rgb = await getPixels(image, {...options, plane: 'RGB'}, unpalette);
		const [kr, kg, kb] = LUMA[options.luma ?? 'rec601'];
		const src = rgb.pixels, out = samplesLike(src, rgb.width * rgb.height), max = sampleMax(out);
		for (let i = 0, j = 0; i < out.length; i++, j += 3)
			out[i] = toSample(kr * src[j] + kg * src[j + 1] + kb * src[j + 2], max);
		return {plane: 'Y', width: rgb.width, height: rgb.height, pixels: out};
	}

	const planes = getPlanes(image, [...options.plane.matchAll(/[A-Z][a-z]*/g)].map(c => c[0] as PlaneName));
	if (planes)
		return convertPlanes(options.plane, planes, image.width, image.height, planes.length, options, (out, j, ...args: number[]) => {
			for (let k = 0; k < planes.length; k++)
				out[j + k] = args[k];
		});

	throw new Error(`Image does not support requested plane format: ${options.plane}`);
}

//-----------------------------------------------------------------------------
// saving
//-----------------------------------------------------------------------------

export type SavePlane = 'I' | 'Y' | 'YA' | 'RGB' | 'RGBA';

// An image as a format stores it: palette indices with their palette, or interleaved grey or colour samples
export interface Saveable<P extends SavePlane = SavePlane, A = Uint8Array> {
	plane:		P;
	width:		number;
	height:		number;
	pixels:		A;
	palette?:	[number, number, number][];
}

// what to store an image as when a format can't store it as it is: an earlier choice loses less
const FALLBACK: Record<SavePlane, SavePlane[]> = {
	I:		['RGB', 'RGBA'],
	Y:		['RGB', 'RGBA'],
	YA:		['RGBA', 'Y', 'RGB'],
	RGB:	['RGBA'],
	RGBA:	['RGB'],
};

// the image `layer` of an image is (itself if it has no layers of their own)
const layerOf = (image: Image, layer: number) => image.depth && image.getLayer(layer) || image;
// what a format of one picture writes of an image, or a format of pages its `layer`: a picture of layers is itself (its own
// planes, which the layers make), one of pages or frames only its first
const sourceOf = (image: Image, layer?: number) => layer !== undefined ? layerOf(image, layer) : Object.keys(image.planes).length ? image : layerOf(image, 0);

// The pixels of a picture of layers (not its layers one above another, which its getPixels gives) or of anything else
async function picturePixels(image: Image, options: Options) {
	return image.depth && options.layer === undefined && Object.keys(image.planes).length
		? toArray(await getPixels(image, options, image.unpalette), options.array)
		: image.getPixels(options);
}

// What an image (or `layer` of it) holds as it is: palette indices (without alpha), grey (or values) or colour, each with
// alpha or not
export function ownPlane(image: Image, layer?: number): SavePlane {
	const source	= sourceOf(image, layer);
	const names		= Object.keys(source.planes);
	const alpha		= names.some(n => n.endsWith('A'));
	return source.planes.I && source.unpalette && !alpha ? 'I'
		: names.every(n => n === 'Y' || n === 'V' || n === 'A' || n === 'YA') ? (alpha ? 'YA' : 'Y')
		: alpha ? 'RGBA' : 'RGB';
}

// whether an image's colour is linear light (HDR), not sRGB
export const isLinear = (image: Image) => Object.values(image.planes).some(p => p?.linear);

// An image (or `layer` of it, for a format of pages or frames) as the first of `planes` that holds it as it is (indices
// with its palette, grey, colour, either with alpha), else as the nearest a format can store: 16-bit samples when `deep`
// and the image has more than 8 bits of them; linear colour as it is when `float`, else made sRGB
export async function saveable<P extends SavePlane>(image: Image, planes: P[], options: {layer?: number, deep: true, float: true, canvas?: boolean}): Promise<Saveable<P, Uint8Array | Uint16Array | Float32Array>>;
export async function saveable<P extends SavePlane>(image: Image, planes: P[], options: {layer?: number, deep: true, canvas?: boolean}): Promise<Saveable<P, Uint8Array | Uint16Array>>;
export async function saveable<P extends SavePlane>(image: Image, planes: P[], options?: {layer?: number, canvas?: boolean}): Promise<Saveable<P>>;
export async function saveable<P extends SavePlane>(image: Image, planes: P[], {layer, deep = false, float = false, canvas = false}: {layer?: number, deep?: boolean, float?: boolean, canvas?: boolean} = {}): Promise<Saveable<P, Uint8Array | Uint16Array | Float32Array>> {
	const source	= sourceOf(image, layer);
	const options	= layer !== undefined && source === image && image.depth ? {layer} : {};
	const own		= ownPlane(image, layer);
	const plane		= [own, ...FALLBACK[own]].find((p): p is P => planes.some(q => q === p))!;
	const linear	= isLinear(source);
	let {width, height, pixels} = await picturePixels(source, {...options, plane, array: linear ? Float32Array : deep ? Uint16Array : Uint8Array});

	// with `canvas`, a layer smaller than, offset on, or overhanging the image is placed on a canvas of the image's size:
	// padded with zeros (transparent where there is alpha) and cropped
	const {left = 0, top = 0} = source as LayerImage;
	if (canvas && source !== image && (width !== image.width || height !== image.height || left || top)) {
		pixels	= copyRect(image.width, image.height, pixels, left, top, width, height, plane === 'RGBA' ? 4 : plane === 'RGB' ? 3 : plane === 'YA' ? 2 : 1);
		width	= image.width;
		height	= image.height;
	}

	if (plane === 'I')
		return {plane, width, height, pixels: Uint8Array.from(pixels), palette: Array.from({length: pixels.reduce((a, b) => Math.max(a, b), 0) + 1}, (_, i) => source.unpalette!(i))};

	if (linear) {
		if (float)
			return {plane, width, height, pixels: pixels as Float32Array};
		const out = deep ? new Uint16Array(pixels.length) : new Uint8Array(pixels.length), max = sampleMax(out), alpha = plane.endsWith('A') ? (plane === 'YA' ? 2 : 4) : 0;
		for (let i = 0; i < pixels.length; i++)
			out[i] = toSample((alpha && i % alpha === alpha - 1 ? pixels[i] : gamma(pixels[i])) * max, max);
		pixels = out;
	}

	const max = sampleMax(pixels);
	if (pixels instanceof Uint16Array && pixels.some(v => v % 257))
		return {plane, width, height, pixels};
	// (samples that are bytes already, as most are, are only copied)
	return {plane, width, height, pixels: max === 255 && pixels instanceof Uint8Array ? pixels.slice() : Uint8Array.from(pixels, v => Math.round(v * 255 / max))};
}

// An image's colour (or grey) as floats in linear light, alpha as it is, for a format that stores HDR: as they are if its
// samples are linear already, else taken from sRGB
export async function linearPixels(image: Image, plane: 'RGB' | 'RGBA' | 'Y', layer?: number): Promise<Result & {pixels: Float32Array}> {
	const source = sourceOf(image, layer);
	const result = await picturePixels(source, {plane, array: Float32Array, ...layer !== undefined && source === image && image.depth ? {layer} : {}});
	const pixels = result.pixels as Float32Array;
	if (!Object.values(source.planes).some(p => p?.linear)) {
		const alpha = plane === 'RGBA';
		for (let i = 0; i < pixels.length; i++)
			if (!alpha || (i & 3) !== 3)
				pixels[i] = linearise(pixels[i]);
	}
	return {...result, pixels};
}

// The inverse of runLength: `count(b)` is the n of a run of n repeats of one `size`-byte element, minus the n of a
// stretch of n elements, or 0 for no element; `length` is the elements expected. Stops at the end of `src`
export function rleDecode(src: Uint8Array, size: number, length: number, count: (b: number) => number): Uint8Array {
	const out = new Uint8Array(length * size);
	let i = 0, j = 0;
	while (i < src.length && j < out.length) {
		const n = count(src[i++]);
		if (n > 0 && size === 1) {
			out.fill(src[i++], j, Math.min(out.length, j + n));
			j += n;
		} else if (n > 0) {
			for (let k = 0; k < n; k++, j += size)
				out.set(src.subarray(i, i + size), j);
			i += size;
		} else {
			out.set(src.subarray(i, i - n * size), j);
			i -= n * size;
			j -= n * size;
		}
	}
	return out.subarray(0, j);
}

// Run-length coding of `src`'s `size`-byte elements a row of `width` at a time, each run of a repeated element and each
// stretch of others led by a byte: `repeat(n)` for a run of n, n - 1 for a stretch of n (both at most 128)
export function rleEncode(src: Uint8Array, size: number, width: number, repeat: (n: number) => number): Uint8Array {
	const count = src.length / size;
	// (worst case: every pixel a run of its own, or a literal run of its own)
	const out = new Uint8Array(src.length + count + 8);
	let o = 0;
	// whether pixel j is the same as pixel i
	const same = size === 1
		? (i: number, j: number) => src[i] === src[j]
		: (i: number, j: number) => {
			for (let k = 0, a = i * size, b = j * size; k < size; k++)
				if (src[a + k] !== src[b + k])
					return false;
			return true;
		};
	for (let row = 0; row < count; row += width) {
		const end = row + width;
		for (let i = row; i < end;) {
			let run = 1;
			while (run < 128 && i + run < end && same(i, i + run))
				run++;
			const start = i;
			if (run > 1) {
				out[o++] = repeat(run);
				out.set(src.subarray(i * size, (i + 1) * size), o);
				o += size;
				i += run;
			} else {
				while (i < end && i - start < 128 && !(i + 1 < end && same(i, i + 1)))
					i++;
				out[o++] = i - start - 1;
				out.set(src.subarray(start * size, i * size), o);
				o += (i - start) * size;
			}
		}
	}
	return out.slice(0, o);
}

// LZW of `bits`-bit symbols with a clear code first and whenever the table fills, as GIF has it (codes packed from the
// low bit) or as TIFF does (from the high bit, each code width starting one code early)
export function lzwEncode(data: ArrayLike<number>, bits: number, tiff = false): Uint8Array {
	const clear	= 1 << bits, eoi = clear + 1, early = tiff ? 1 : 0;
	const table	= new Map<number, number>();
	const out	= new bin.bit.growingStream(tiff);
	let size = bits + 1, next = eoi + 1;

	const emit = (code: number) => out.putBits(code, size);
	// a decoder widens its codes on the entry it would add next, so the encoder does too
	const widen = () => {
		if (next + early < 4096 && next + early >= 1 << size)
			size++;
	};

	emit(clear);
	let prefix = data[0];
	for (let i = 1; i < data.length; i++) {
		const key	= prefix << 8 | data[i];
		const code	= table.get(key);
		if (code !== undefined) {
			prefix = code;
		} else {
			emit(prefix);
			if (next + early === 4096) {
				emit(clear);
				table.clear();
				size = bits + 1;
				next = eoi + 1;
			} else {
				widen();
				table.set(key, next++);
			}
			prefix = data[i];
		}
	}
	emit(prefix);
	widen();
	emit(eoi);
	return out.terminate();
}

// The inverse of lzwEncode, `size` being the expected output length (the buffer grows if it is exceeded)
export function lzwDecode(data: Uint8Array, bits: number, tiff = false, size = data.length << 2): Uint8Array {
	const clear	= 1 << bits, eoi = clear + 1, early = tiff ? 1 : 0;
	const prefix	= new Int32Array(4096);
	const suffix	= new Uint8Array(4096);
	const stack		= new Uint8Array(4096);
	let out			= new Uint8Array(size);
	const s			= new bin.bit.stream(data, tiff);
	let length = 0, codeSize = bits + 1, next = eoi + 1, prev = -1, first = 0;

	for (let i = 0; i < clear; i++)
		suffix[i] = i;

	const read = () => s.remaining() < codeSize ? -1 : s.getBits(codeSize);

	for (let code; (code = read()) !== eoi && code >= 0;) {
		if (code === clear) {
			codeSize = bits + 1;
			next = eoi + 1;
			prev = -1;
			continue;
		}
		let cur = code, top = 0;
		if (cur >= next) {
			if (prev < 0)
				throw new Error('Invalid LZW stream');
			stack[top++] = first;
			cur = prev;
		}
		while (cur >= clear) {
			stack[top++] = suffix[cur];
			cur = prefix[cur];
		}
		stack[top++] = first = suffix[cur];

		if (length + top > out.length) {
			const grown = new Uint8Array(Math.max(out.length << 1, length + top));
			grown.set(out);
			out = grown;
		}
		while (top)
			out[length++] = stack[--top];

		if (prev >= 0 && next < 4096) {
			prefix[next]	= prev;
			suffix[next++]	= first;
			if (next + early >= 1 << codeSize && codeSize < 12)
				codeSize++;
		}
		prev = code;
	}
	return out.subarray(0, length);
}
