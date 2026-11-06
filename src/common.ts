import * as bin from '@isopodlabs/binary';

//-----------------------------------------------------------------------------
// helpers
//-----------------------------------------------------------------------------

export type Cancel	= () => boolean;
export type Yielder	= () => Promise<void>;

export function Yielder(maxTime = 15, cancel: Cancel = () => false) {
	let last = Date.now();
	const setImmediate = (globalThis as {setImmediate?: (f: () => void) => unknown}).setImmediate ?? (f => setTimeout(f, 0));
	return async () => {
		if (Date.now() - last > maxTime) {
			if (cancel())
				throw new Error('cancelled');
			await new Promise<void>(resolve => setImmediate(resolve));
			last = Date.now();
		}
	};
}

export function clamp8(x: number) {
	return x < 0 ? 0 : x > 255 ? 255 : x;
}
function gamma(x: number) {
	return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}
function gamma8(x: number) {
	return clamp8(Math.round(gamma(x) * 255));
}

export function to255(bits: number) : bin.bitfields.BitAdapter<number, number> {
	const s = 255 / ((1 << bits) - 1) | 0;
	return {
		bits,
		to: i => i * s,
		from: i => (i / s) | 0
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
// asked for floats or 16 bits, whether or not it stores them. Palette indices are never scaled.
export function toArray(result: Result, array?: SamplesConstructor): Result {
	if (!array || result.plane === 'I')//result.pixels instanceof array || 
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

export function ycbcrToRgb(pixels: Samples, i: number, Y: number, Cb: number, Cr: number) {
	pixels[i + 0] = clamp8((Y + 1.402 * Cr + 0.5) | 0);
	pixels[i + 1] = clamp8((Y - 0.344136 * Cb - 0.714136 * Cr + 0.5) | 0);
	pixels[i + 2] = clamp8((Y + 1.772 * Cb + 0.5) | 0);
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
	|'Depth'|'Stencil';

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

export interface Plane {
	width:	number;
	height:	number;
	depth?:	number;
	mips?:	number;
	getPixels?(options: Options): Promise<Samples>;
}

export class Image {
	depth?:		number;
	unpalette?:	(i: number) => [number, number, number];
	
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
	density?:		number;		// 0..255: how much it hides of what it hides (255, all of it, if not given)
	feather?:		number;		// how soft its edges are, in pixels (none if not given)
	getPixels(): Promise<Samples>;	// width x height of them, the first row on top
}

export class LayerImage extends Image {
	mask?:		LayerMask;
	vectorMaskDensity?:	number;		// 0..255, as a mask's: for the vector mask, which (if a PSD's) is in its blocks
	vectorMaskFeather?:	number;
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

function getPlanes<T extends PlaneName[]>(image: Image, names: T) {
	const result: Plane[] = [];
	for (const name of names) {
		const plane = image.planes[name] ?? subPlane(image, name);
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
	const plane = image.planes[options.plane] ?? subPlane(image, options.plane);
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

// What `layer` of an image holds as it is: palette indices (without alpha), grey or colour, each with alpha or not
export function ownPlane(image: Image, layer = 0): SavePlane {
	const source	= layerOf(image, layer);
	const names		= Object.keys(source.planes);
	const alpha		= names.some(n => n.endsWith('A'));
	return source.planes.I && source.unpalette && !alpha ? 'I'
		: names.every(n => n === 'Y' || n === 'A' || n === 'YA') ? (alpha ? 'YA' : 'Y')
		: alpha ? 'RGBA' : 'RGB';
}

// `layer` of an image as the first of `planes` that holds it as it is (indices with its palette, grey, colour, either with
// alpha), else as the nearest a format can store; 16-bit samples when `deep` and the image has more than 8 bits of them
export async function saveable<P extends SavePlane>(image: Image, planes: P[], options: {layer?: number, deep: true, canvas?: boolean}): Promise<Saveable<P, Uint8Array | Uint16Array>>;
export async function saveable<P extends SavePlane>(image: Image, planes: P[], options?: {layer?: number, canvas?: boolean}): Promise<Saveable<P>>;
export async function saveable<P extends SavePlane>(image: Image, planes: P[], {layer = 0, deep = false, canvas = false} = {}): Promise<Saveable<P, Uint8Array | Uint16Array>> {
	const source	= layerOf(image, layer);
	const options	= source === image && image.depth ? {layer} : {};
	const own		= ownPlane(image, layer);
	const plane		= [own, ...FALLBACK[own]].find((p): p is P => planes.some(q => q === p))!;
	let {width, height, pixels} = await source.getPixels({...options, plane, array: deep ? Uint16Array : Uint8Array});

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

	const max = sampleMax(pixels);
	if (pixels instanceof Uint16Array && pixels.some(v => v % 257))
		return {plane, width, height, pixels};
	// (samples that are bytes already, as most are, are only copied)
	return {plane, width, height, pixels: max === 255 && pixels instanceof Uint8Array ? pixels.slice() : Uint8Array.from(pixels, v => Math.round(v * 255 / max))};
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
	const out: number[] = [];
	let size = bits + 1, next = eoi + 1, acc = 0, accBits = 0;

	const emit = (code: number) => {
		if (tiff) {
			acc = (acc << size) | code;
			for (accBits += size; accBits >= 8; accBits -= 8)
				out.push((acc >>> (accBits - 8)) & 255);
			acc &= (1 << accBits) - 1;
		} else {
			acc |= code << accBits;
			for (accBits += size; accBits >= 8; accBits -= 8, acc >>>= 8)
				out.push(acc & 255);
		}
	};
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
	if (accBits)
		out.push(tiff ? (acc << (8 - accBits)) & 255 : acc);
	return Uint8Array.from(out);
}

// The inverse of lzwEncode, `size` being the expected output length (the buffer grows if it is exceeded)
export function lzwDecode(data: Uint8Array, bits: number, tiff = false, size = data.length << 2): Uint8Array {
	const clear	= 1 << bits, eoi = clear + 1, early = tiff ? 1 : 0;
	const prefix	= new Int32Array(4096);
	const suffix	= new Uint8Array(4096);
	const stack		= new Uint8Array(4096);
	let out			= new Uint8Array(size);
	let length = 0, codeSize = bits + 1, next = eoi + 1, prev = -1, first = 0, acc = 0, accBits = 0, pos = 0;

	for (let i = 0; i < clear; i++)
		suffix[i] = i;

	const read = () => {
		for (; accBits < codeSize && pos < data.length; accBits += 8)
			acc = tiff ? (acc << 8) | data[pos++] : acc | data[pos++] << accBits;
		if (accBits < codeSize)
			return -1;
		accBits -= codeSize;
		const code = tiff ? (acc >>> accBits) & ((1 << codeSize) - 1) : acc & ((1 << codeSize) - 1);
		if (tiff)
			acc &= (1 << accBits) - 1;
		else
			acc >>>= codeSize;
		return code;
	};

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
