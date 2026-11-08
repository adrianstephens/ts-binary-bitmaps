import * as bin from '@isopodlabs/binary';
import {Image, Options, to255, putRgb, putRgba} from './common.js';

//-----------------------------------------------------------------------------
// BMP
//-----------------------------------------------------------------------------

const u16 = bin.UINT16_LE;
const u32 = bin.UINT32_LE;
const s32 = bin.INT32_LE;

const Pixel16Array	= bin.typedArray.BitFields({ b: to255(5), g: to255(5), r: to255(5), x: 1 } as const);
const Pixel24Array	= bin.typedArray.BitFields({ b: 8, g: 8, r: 8 } as const);
const Pixel32Array	= bin.typedArray.BitFields({ b: 8, g: 8, r: 8, a: 8 } as const);
const Uint1Array	= bin.typedArray.Uint(1);
const Uint4Array	= bin.typedArray.Uint(4);

const BMPcompression = {
	RGB:      		0,
	RLE8:     		1,
	RLE4:     		2,
	BITFIELDS:		3,
	JPEG:     		4,
	PNG:      		5,
};
const BMPheader = {
	width:			s32,
	height:			s32,
	planes:			u16,
	bitsPerPixel:	u16,
	compression:	bin.as(u32, bin.EnumV(BMPcompression)),
	imageSize:		u32,
	xPPM:			s32,
	yPPM:			s32,
	colorsUsed:		u32,
	colorsImportant:u32,
};

const BMPSpec = {
	magic:			bin.Expect(bin.String(2), 'BM'),
	fileSize:		u32,
	reserved:		u32,
	dataOffset:		u32,
	dibSize:		u32,
	header:			BMPheader,

	v4: bin.Optional(s => s.obj.dibSize >= 108, {
		masks:			{r: u32, g: u32, b: u32, a: u32},
		colourSpace:	u32,
		endpointsAndGamma: bin.Buffer(48),
	}),

	palette: bin.Optional(
		s => s.obj.header.bitsPerPixel <= 8,
		bin.Buffer(
			s => s.obj.header.colorsUsed || (1 << s.obj.header.bitsPerPixel),
			Pixel32Array
		)
	),

	pixels: bin.Offset(s => s.obj.dataOffset, bin.Array(s => Math.abs(s.obj.header.height),
		bin.Aligned(4, bin.Switch(s => s.parent().header.bitsPerPixel, {
			1:	bin.Buffer(s => s.parent().header.width, Uint1Array),
			4:	bin.Buffer(s => s.parent().header.width, Uint4Array),
			8:	bin.Buffer(s => s.parent().header.width, Uint8Array),
			16: bin.Buffer(s => s.parent().header.width, Pixel16Array),
			24: bin.Buffer(s => s.parent().header.width, Pixel24Array),
			32: bin.Buffer(s => s.parent().header.width, Pixel32Array),
		}))
	)),
};

export class BMP extends Image {
//	palette?: bin.utils.TypedArray<{r: number, g: number, b: number, a: number }>;

	constructor(bmp: bin.ReadType<typeof BMPSpec>) {
		const width		= bmp.header.width;
		const height	= bmp.header.height;
		super('2d', width, height);
		const grey = !bmp.palette || bmp.header.bitsPerPixel === 8 && Array.from(bmp.palette).every((c, i) => c.r === i && c.g === i && c.b === i);
		if (!grey)
			this.unpalette = i => {
				const col = bmp.palette![i];
				return [col.r, col.g, col.b];
			};

		switch (bmp.header.bitsPerPixel) {
			case 1:
			case 4:
			case 8:
				this.planes[grey ? 'Y' : 'I'] = {
					width, height,
					async getPixels(options: Options) {
						const out = new Uint8Array(width * height);
						for (let row = 0; row < height; row++)
							out.set(bmp.pixels[height - 1 - row] as bin.typedArray.TypedArray<number>, row * width);
						return out;
					}
				};
				break;
					
			case 16: 
			case 24:
				this.planes.RGB = {
					width, height,
					async getPixels(options: Options) {
						const out = new Uint8Array(width * height * 3);
						for (let row = 0, j = 0; row < height; row++) {
							const src = bmp.pixels[height - 1 - row];
							for (let i = 0; i < src.length; i++, j += 3) {
								const p = src[i] as any;
								putRgb(out, j, p.r, p.g, p.b);
							}
						}
						return out;
					}
				};
				break;
			case 32:
				this.planes.RGBA = {
					width, height,
					async getPixels(options: Options) {
						const out = new Uint8Array(width * height * 4);
						for (let row = 0, j = 0; row < height; row++) {
							const src = bmp.pixels[height - 1 - row];
							for (let i = 0; i < src.length; i++, j += 4) {
								const p = src[i] as any;
								putRgba(out, j, p.r, p.g, p.b, p.a);
							}
						}
						return out;
					}
				};
				break;
		}
	}
	static load(data: Uint8Array): BMP {
		return new BMP(bin.read(new bin.stream(data), BMPSpec));
	}

	// A BMP of `rows` (the bottom row first, as the format has it) of `bitsPerPixel` bits: 8 with a `palette`, 24, or 32 with
	// alpha (a BITMAPV4HEADER).
	private static write(width: number, height: number, bitsPerPixel: 8 | 24 | 32, rows: bin.ReadType<typeof BMPSpec>['pixels'], palette?: {r: number, g: number, b: number, a: number}[]): Uint8Array {
		const dibSize		= bitsPerPixel === 32 ? 108 : 40;
		const imageSize		= ((width * bitsPerPixel / 8 + 3) & ~3) * height;
		const dataOffset	= 14 + dibSize + (palette?.length ?? 0) * 4;
		const fileSize		= dataOffset + imageSize;
		const stream = new bin.growingStream();
		stream.write(BMPSpec, {
			fileSize,
			reserved:		0,
			dataOffset,
			dibSize,
			header: {
				width, height,
				planes:			1,
				bitsPerPixel,
				compression:	bitsPerPixel === 32 ? BMPcompression.BITFIELDS : BMPcompression.RGB,
				imageSize,
				xPPM:			2835,	// 72 dpi
				yPPM:			2835,
				colorsUsed:		palette?.length ?? 0,
				colorsImportant:0,
			},
			v4: bitsPerPixel === 32 ? {
				masks:			{r: 0x00ff0000, g: 0x0000ff00, b: 0x000000ff, a: 0xff000000},
				colourSpace:	0x73524742,	// LCS_sRGB
				endpointsAndGamma: new Uint8Array(48),	// which sRGB does without
			} : undefined,
			palette:		palette && Pixel32Array.from(palette),
			pixels:			rows,
		});
		// Aligned pads before a row, so the last row's padding is not written
		const out = new Uint8Array(fileSize);
		out.set(stream.terminate());
		return out;
	}

	// The rows, bottom first, of the pixels `make` builds from their index
	private static rows<R, A>(width: number, height: number, ctor: {from(a: R[]): A}, make: (i: number) => R): A[] {
		return Array.from({length: height}, (_, row) => {
			const y = height - 1 - row;
			return ctor.from(Array.from({length: width}, (_, x) => make(y * width + x)));
		});
	}

	// A BMP file of 8-bit rgba pixels (not premultiplied, the first row on top): 32 bits a pixel with an alpha channel.
	//static encode({width, height, pixels}: {width: number, height: number, pixels: ArrayLike<number>}): Uint8Array {
	//	return BMP.write(width, height, 32, BMP.rows(width, height, Pixel32Array, i => ({r: pixels[i * 4], g: pixels[i * 4 + 1], b: pixels[i * 4 + 2], a: pixels[i * 4 + 3]})));
	//}

	// A BMP in the smallest of its formats that holds the image as it is: 32 bits with alpha if it has any, else 8 bits
	// with its palette (or a grey ramp for a grey image), else 24 bits.
	static async save(image: Image): Promise<Uint8Array> {
		const {width, height, planes, unpalette} = image;
		const names = Object.keys(planes);

		const indexed = async (plane: 'I' | 'Y', palette: (n: number) => {r: number, g: number, b: number, a: number}) => {
			const {pixels} = await image.getPixels({plane});
			let max = 0;
			for (const p of pixels)
				max = Math.max(max, p);
			return BMP.write(width, height, 8, BMP.rows(width, height, Uint8Array, i => pixels[i]), Array.from({length: max + 1}, (_, n) => palette(n)));
		};

		if (names.some(n => n.endsWith('A'))) {
			const {pixels} = await image.getPixels({plane: 'RGBA'});
			return BMP.write(width, height, 32, BMP.rows(width, height, Pixel32Array, i => ({r: pixels[i * 4], g: pixels[i * 4 + 1], b: pixels[i * 4 + 2], a: pixels[i * 4 + 3]})));
			//return BMP.encode(await image.getPixels({plane: 'RGBA'}));

		} else if (planes.I && unpalette) {
			return indexed('I', n => {
				const [r, g, b] = unpalette(n);
				return {r, g, b, a: 0};
			});

		} else if (names.length === 1 && planes.Y) {
			return indexed('Y', n => ({r: n, g: n, b: n, a: 0}));

		} else {
			const {pixels} = await image.getPixels({plane: 'RGB'});
			return BMP.write(width, height, 24, BMP.rows(width, height, Pixel24Array, i => ({r: pixels[i * 3], g: pixels[i * 3 + 1], b: pixels[i * 3 + 2]})));
		}
	}
};
