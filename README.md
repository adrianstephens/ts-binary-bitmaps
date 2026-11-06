# Binary Bitmaps
[![npm version](https://img.shields.io/npm/v/@isopodlabs/binary_bitmaps.svg)](https://www.npmjs.com/package/@isopodlabs/binary_bitmaps)
[![GitHub stars](https://img.shields.io/github/stars/adrianstephens/ts-binary-bitmaps.svg?style=social)](https://github.com/adrianstephens/ts-binary-bitmaps)
[![License](https://img.shields.io/npm/l/@isopodlabs/binary_bitmaps.svg)](LICENSE.txt)

Readers and writers for bitmap file formats, in TypeScript with no native code, built on the
[@isopodlabs/binary](https://www.npmjs.com/package/@isopodlabs/binary) binary file library.

Every format loads into the same `Image` interface. You can ask any image for its pixels as RGBA (or grey, or one
channel), as bytes, 16-bit integers or floats, whatever the file stores. Every format that can be written takes any
`Image`, so converting between formats is a load followed by a save.

## ☕ Support My Work
If you use this package, consider [buying me a cup of tea](https://coff.ee/adrianstephens) to support future updates!

## Formats

| Format | Class  | Reads | Writes |
|--------|--------|-------|--------|
| BMP    | `BMP`  | 1, 4, 8, 16, 24 and 32 bits a pixel | 8 bits with a palette, 24, or 32 with alpha: the smallest that holds the image |
| PNG    | `PNG`  | every colour type and bit depth, interlaced or not, palette transparency | the image as it is: palette, grey or colour, with alpha if it has any, 16 bits where it has more than 8 |
| JPEG   | `JPEG` | baseline, any chroma subsampling, restart intervals | baseline, grey or YCbCr, with Huffman tables made for the image |
| GIF    | `GIF`  | every frame, with its delay and transparency | a frame per layer; more than 256 colours are reduced by median cut |
| TGA    | `TGA`  | palette, grey and colour, raw or run-length coded | palette, grey or colour, run-length coded |
| TIFF   | `TIFF` | every page; uncompressed, PackBits, LZW, Deflate and JPEG; grey, palette, RGB, CMYK, YCbCr and CIELab | a page per layer, LZW coded |
| DDS    | `DDS`  | mips, cube maps, volumes and arrays; BC1–BC5, DXGI formats and legacy bit masks | uncompressed R8G8B8A8, keeping cubes, volumes and arrays |
| PSD    | `PSD`  | the merged image and its layers, with masks, vector masks, blend modes and layer blocks | the image and its layers, with masks |
| WebP   | `WebP` | lossless, lossy, lossy with alpha, and animations (each frame composed on the canvas) | lossless; a layered image as an animation |

Lossy WebP decodes to exactly the pixels libwebp gives (its chroma upsampling included), and animations are composed as
libwebp's animation decoder composes them.

Not supported: progressive JPEG, BC6H and BC7 DDS, and lossy WebP encoding.

## Usage

```typescript
import {readFileSync, writeFileSync} from 'fs';
import {PNG, WebP} from '@isopodlabs/binary_bitmaps';

const image = await PNG.load(readFileSync('in.png'));
const {width, height, pixels} = await image.getPixels({plane: 'RGBA'});	// a Uint8Array, 4 bytes a pixel, top row first

writeFileSync('out.webp', await WebP.save(image));
```

Each format class has:

```typescript
static check(data: Uint8Array): boolean;		// whether data starts as this format does (PNG, WebP)
static load(data: Uint8Array): Image;			// PNG.load and PSD.load return a Promise
static save(image: Image, options?): Promise<Uint8Array>;
```

`JPEG.save` takes `{quality?: number, subsample?: boolean}`: quality 1 to 100 (90 by default), with the chroma halved
both ways unless `subsample` is false. `PSD.save` takes a `Yielder` (see below) so it can share the thread while it
compresses.

Importing the package registers Node's zlib with `@isopodlabs/binary` for the `deflate`, `deflate-raw` and `gzip`
codecs that PNG, TIFF and PSD use.

## Images

```typescript
class Image {
	type:		'2d' | '3d' | 'cube' | '2d-array';
	width:		number;
	height:		number;
	depth?:		number;			// layers, frames, faces or slices, for those that have them
	planes:		{[name in PlaneName]?: Plane};
	unpalette?:	(index: number) => [number, number, number];

	getPixels(options: Options): Promise<Result>;
	getLayer(layer: number | string): Image | undefined;
}
```

An image's `planes` are what its file stores, each named by its channels: `'RGBA'`, `'RGB'`, `'Y'` (grey), `'I'`
(palette indices, read through `unpalette`), `'YCbCr'`, `'Cy'`, `'Ma'`, `'Ye'`, `'K'`, `'L'`, `'La'`, `'Lb'`, `'A'` and
so on. A JPEG has separate `Y`, `Cb` and `Cr` planes at their own sizes; a PNG has one interleaved plane.

`getPixels` gives any of those, or converts to what you ask for:

```typescript
interface Options {
	plane:		PlaneName;					// 'RGBA', 'RGB', 'Y', or any channel or run of channels
	array?:		Uint8ArrayConstructor | Uint16ArrayConstructor | Float32ArrayConstructor;
	luma?:		'rec601' | 'rec709';		// the weights for 'Y' from colour: rec601 by default
	layer?:		number | string;			// one layer, frame, face or slice; all of them, one above another, if not given
	mip?:		number;						// DDS
	time?:		number;						// GIF (hundredths of a second) and WebP (milliseconds): the frame shown then
}

interface Result {
	plane:	PlaneName;
	width:	number;
	height:	number;
	pixels:	Uint8Array | Uint16Array | Float32Array;	// interleaved, top row first
}
```

Integer arrays span their whole range (0–255, 0–65535) and floats span 0–1, so a 16-bit PNG asked for a `Uint16Array`
gives all 16 bits, and any image can be asked for floats. Colour from grey, palette, YCbCr, CMYK or Lab is converted;
alpha missing from the file is filled in as opaque.

### Layers, frames and pages

A multi-page TIFF, an animated GIF or WebP, and a DDS array are `'2d-array'` images: `depth` is the number of pages or
frames and `getLayer(i)` returns each as an image of its own. `GIF.frames` holds each frame with its `delay`.
`WebP.frames` holds each with its `duration`, and `WebP.loops` gives the loop count (0 for forever). A cube map has 6
layers and a volume `depth` slices.

A PSD's layers are `LayerImage`s, placed and shown as Photoshop shows them:

```typescript
class LayerImage extends Image {
	name?:		string;
	left?:		number;			// of its top left pixel on the canvas
	top?:		number;
	opacity?:	number;			// 0..1
	visible?:	boolean;
	blendMode?:	string;			// a PSD blend mode key: 'norm', 'mul ', 'scrn'...
	clipped?:	boolean;		// clipped to the layer below
	mask?:		LayerMask;		// with its rectangle, default, density, feather, and pixels from getPixels()
}
```

A `PSDLayerImage` also carries its raw `blocks` (effects, adjustments, text, vector masks), and `PSD.psd` is the whole
parsed file. The types of those structures are exported as `psd`.

### Saving any image

The writers take any `Image`, including your own:

```typescript
import {Image, PNG} from '@isopodlabs/binary_bitmaps';

const pixels = new Uint8Array(64 * 64 * 4);	// RGBA
const image  = new Image('2d', 64, 64, {RGBA: {width: 64, height: 64, getPixels: async () => pixels}});
const png    = await PNG.save(image);
```

A writer stores the image as it is when the format can (palette indices with their palette, grey, colour, alpha). When
it can't, it converts to the nearest thing the format holds. A writer that can store several images (GIF, TIFF, PSD,
DDS, WebP) writes one for each of the image's layers. A layer smaller than the canvas, or placed off its corner, is put
on a canvas of the image's size where the format needs that.

`saveable(image, planes, options)` gives an image's pixels in the first of `planes` that holds it as it is. It is the
step every writer starts with, exported for writing formats of your own.

## Helpers

`Yielder(maxTime?, cancel?)` makes a function to await inside long loops: it yields to the event loop every `maxTime`
milliseconds (15 by default), and throws if `cancel()` returns true.

The colour conversions (`ycbcrToRgb`, `cmykToRgb`, `labToRgb`...) and the codecs the formats share (`rleEncode`,
`rleDecode`, `lzwEncode`, `lzwDecode`) are exported too.

## License

This project is licensed under the MIT License. See the LICENSE file for more details.
