import * as bin from '@isopodlabs/binary';
import {Image, putRgb, to255, saveable, runLength} from './common';

const u8  = bin.UINT8;
const u16 = bin.UINT16_LE;

const TGAImageType = {
	NoImage:		0,
	ColorMapped:	1,
	TrueColor:		2,
	Grayscale:		3,
	RLEColorMapped:	9,
	RLETrueColor:	10,
	RLEGrayscale:	11,
} as const;

const TGAColorMapType = {
	None:			0,
	Present:		1,
} as const;

const BGR15Array	= bin.typedArray.BitFields({ b: to255(5), g: to255(5), r: to255(5), x: 1 } as const);
const BGR24Array	= bin.typedArray.BitFields({ b: 8, g: 8, r: 8 } as const);
const BGRA32Array	= bin.typedArray.BitFields({ b: 8, g: 8, r: 8, a: 8 } as const);

function decodeRLE(raw: Uint8Array, bytesPerPixel: number, numPixels: number): Uint8Array {
	const out = new Uint8Array(numPixels * bytesPerPixel);
	let src = 0, dst = 0;
	while (dst < out.length) {
		const rep = raw[src++];
		if (rep & 0x80) {
			const count = (rep & 0x7f) + 1;
			for (let i = 0; i < count; i++, dst += bytesPerPixel)
				out.set(raw.subarray(src, src + bytesPerPixel), dst);
			src += bytesPerPixel;
		} else {
			const count = (rep + 1) * bytesPerPixel;
			out.set(raw.subarray(src, src + count), dst);
			src += count;
			dst += count;
		}
	}
	return out;
}

// the header's fields, from wherever in it a pixel spec sits: grey and colour-mapped pixels are one Switch shallower than true-colour ones
const header = (s: bin.interop._stream, field: 'width' | 'height') => s.lookupObj<number>(field)!;

function RLEPixels<T>(arrayType: bin.typedArray.TypedArrayConstructor<T>) {
	const bpp = arrayType.BYTES_PER_ELEMENT!;
	return {pixels: bin.as(bin.Remainder, {
		to: (raw: Uint8Array, s) => arrayType.from(decodeRLE(raw, bpp, header(s, 'width') * header(s, 'height'))),
		// packets kept within a row, as TGA 2.0 asks
		from: (pixels: bin.typedArray.TypedArray<T>, s) => runLength(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), bpp, header(s, 'width'), n => 0x7f + n),
	})};
}

function rawPixels<T>(arrayType: bin.typedArray.TypedArrayConstructor<T>) {
	return {pixels: bin.Buffer(s => header(s, 'width') * header(s, 'height'), arrayType)};
}

const TGASpec = {
	idLength:			u8,
	colorMapType:		bin.as(u8, bin.EnumV(TGAColorMapType)),
	imageType:			bin.as(u8, bin.EnumV(TGAImageType)),
	colorMapOrigin:		u16,
	colorMapLength:		u16,
	colorMapDepth:		u8,
	xOrigin:			u16,
	yOrigin:			u16,
	width:				u16,
	height:				u16,
	bitsPerPixel:		u8,
	imageDescriptor:	bin.BitFields({
		attributeBits:	4,	// number of attribute bits per pixel (alpha channel depth)
		originRight:	1,
		originTop:		1,
		reserved:		2,
	} as const),
	
	imageId:	bin.Buffer(s => s.obj.idLength),

	colorMap:	bin.Optional(s => s.obj.colorMapType === TGAColorMapType.Present, bin.Switch(s => s.obj.colorMapDepth, {
		15: bin.Buffer(s => s.obj.colorMapLength, BGR15Array),
		16: bin.Buffer(s => s.obj.colorMapLength, BGR15Array),
		24: bin.Buffer(s => s.obj.colorMapLength, BGR24Array),
		32: bin.Buffer(s => s.obj.colorMapLength, BGRA32Array),
	})),
	_:		bin.Switch('imageType', {
		[TGAImageType.Grayscale]:		rawPixels(Uint8Array),
		[TGAImageType.ColorMapped]:		rawPixels(Uint8Array),
		[TGAImageType.TrueColor]:		bin.Switch(s => s.obj.bitsPerPixel, {
			15: rawPixels(BGR15Array),
			16: rawPixels(BGR15Array),
			24: rawPixels(BGR24Array),
			32: rawPixels(BGRA32Array),
		}),
		[TGAImageType.RLEGrayscale]:	RLEPixels(Uint8Array),
		[TGAImageType.RLEColorMapped]:	RLEPixels(Uint8Array),
		[TGAImageType.RLETrueColor]:	bin.Switch(s => s.obj.bitsPerPixel, {
			15: RLEPixels(BGR15Array),
			16: RLEPixels(BGR15Array),
			24: RLEPixels(BGR24Array),
			32: RLEPixels(BGRA32Array),
		})
	}),
};

export type TGAData = bin.ReadType<typeof TGASpec>;

export class TGA extends Image {
	constructor(tga: TGAData) {
		const {width, height, bitsPerPixel, imageType} = tga;
		super('2d', width, height);

		const flipRow: (i: number)=>number = tga.imageDescriptor.originTop ? i => i : i => height - 1 - i;
		switch (imageType) {
			case TGAImageType.Grayscale:
			case TGAImageType.RLEGrayscale:
				this.planes.Y = { width, height, getPixels: async () =>
					bin.typedArray.concatenate(Array.from({length: height}, (_, row) => tga.pixels.subarray(flipRow(row) * width, (flipRow(row) + 1) * width)))
				};
				break;

			case TGAImageType.TrueColor:
			case TGAImageType.RLETrueColor: {
				const hasAlpha = bitsPerPixel === 32;
				const channels = hasAlpha ? 4 : 3;
				this.planes[hasAlpha ? 'RGBA' : 'RGB'] = {
					width, height,
					getPixels: async() => bin.typedArray.concatenate(Array.from({length: height}, (_, row) => {
						const src = tga.pixels.subarray(flipRow(row) * width, (flipRow(row) + 1) * width);
						const out = new Uint8Array(width * channels);
						for (let i = 0, j = 0; i < src.length; i++, j += channels) {
							const p = src[i];
							putRgb(out, j, p.r, p.g, p.b);
							if (hasAlpha)
								out[j + 3] = (p as any).a;
						}
						return out;
					}))
				};
				break;
			}

			case TGAImageType.ColorMapped:
			case TGAImageType.RLEColorMapped: {
				const colorMap	= tga.colorMap;
				const origin	= tga.colorMapOrigin;
				this.unpalette	= i => {
					const p = colorMap![i - origin];
					return [p.r, p.g, p.b];
				};
				this.planes.I = {
					width, height,
					getPixels: async() => bin.typedArray.concatenate(Array.from({length: height}, (_, row) => tga.pixels.subarray(flipRow(row) * width, (flipRow(row) + 1) * width)))
				};
				break;
			}
		}
	}

	static load(data: Uint8Array): TGA {
		return new TGA(bin.read(new bin.stream(data), TGASpec));
	}

	// A run-length coded TGA of the image as it is: its palette indices, grey, or colour with alpha if it has any
	static async save(image: Image): Promise<Uint8Array> {
		const {plane, width, height, pixels, palette} = await saveable(image, ['I', 'Y', 'RGB', 'RGBA']);
		const colour = (i: number) => ({r: pixels[i], g: pixels[i + 1], b: pixels[i + 2], a: pixels[i + 3]});
		const s = new bin.growingStream();
		bin.write(s, TGASpec, {
			idLength:			0,
			colorMapType:		palette ? TGAColorMapType.Present : TGAColorMapType.None,
			imageType:			plane === 'I' ? TGAImageType.RLEColorMapped : plane === 'Y' ? TGAImageType.RLEGrayscale : TGAImageType.RLETrueColor,
			colorMapOrigin:		0,
			colorMapLength:		palette?.length ?? 0,
			colorMapDepth:		palette ? 24 : 0,
			xOrigin:			0,
			yOrigin:			0,
			width, height,
			bitsPerPixel:		{I: 8, Y: 8, RGB: 24, RGBA: 32}[plane],
			imageDescriptor:	{attributeBits: plane === 'RGBA' ? 8 : 0, originRight: 0, originTop: 1, reserved: 0},
			imageId:			new Uint8Array(0),
			colorMap:			palette && BGR24Array.from(palette.map(([r, g, b]) => ({r, g, b}))),
			pixels:				plane === 'RGB' ? BGR24Array.from(Array.from({length: width * height}, (_, i) => colour(i * 3)))
							:	plane === 'RGBA' ? BGRA32Array.from(Array.from({length: width * height}, (_, i) => colour(i * 4)))
							:	pixels,
		});
		return s.terminate();
	}
}
