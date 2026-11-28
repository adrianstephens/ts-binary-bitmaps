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
| TIFF   | `TIFF` | every page; uncompressed, PackBits, LZW, Deflate and JPEG, with or without a predictor; grey, palette, RGB, CMYK, YCbCr and CIELab; 1–16 bit, 32-bit and float samples | a page per layer, LZW coded |
| DDS    | `DDS`  | mips, cube maps, volumes and arrays; BC1–BC5, DXGI formats (16-bit, 10-bit and float ones too) and legacy bit masks; the blocks of BC1–BC7 as they are | uncompressed R8G8B8A8, keeping cubes, volumes and arrays; blocks of BC1–BC7 with their mips |
| PSD    | `PSD`  | the merged image and its layers, at 8, 16 or 32 bits, with masks, vector masks, blend modes and layer blocks | the image and its layers, with masks |
| WebP   | `WebP` | lossless, lossy, lossy with alpha, and animations (each frame composed on the canvas) | lossless; a layered image as an animation |
| HEIC   | `HEIC` | HEIF files of HEVC pictures: any chroma format and bit depth, grids of tiles (as cameras write), alpha, crop, rotation and mirroring | no |
| OpenEXR | `EXR` | scanlines or tiles, half, float and uint channels; uncompressed, RLE, ZIPS, ZIP, PIZ, PXR24, B44 and B44A; the first part of a multi-part file | scanlines of half (or float) channels, ZIP compressed |
| Radiance | `HDR` | RGBE and XYZE, flat or run-length coded, any orientation | RGBE, run-length coded |
| PFM    | `PFM`  | colour and grey floats, either byte order | little-endian floats, colour or grey |
| DICOM  | `DICOM` | uncompressed scans (explicit or implicit VR, either byte order): grey through the file's window, or RGB; a series of files as a volume; DICOMDIR records | no |

Lossy WebP decodes to exactly the pixels libwebp gives (its chroma upsampling included), and animations are composed as
libwebp's animation decoder composes them.

HEIC pictures decode to exactly the samples libde265 gives, and convert to RGB exactly as libheif does by default (each
pixel taking the chroma sample it falls in). Deeper than 8 bits, the RGB comes as 16-bit samples. A colour profile
(`colr` of type `prof`) is kept, unapplied, as `HEIC.icc`. The decoder takes intra pictures only, which is all a still
image holds: HEIF image sequences, and overlay (`iovl`) items, are not read.

A JPEG, a lossy WebP and a colour HEIC have the planes their files hold: `Y`, `Cb` and `Cr`, each its own size (chroma smaller
where it is subsampled), and `A` if there is alpha; deeper than 8 bits, scaled to 16. Asked for RGB, each makes it in its own
arithmetic: libjpeg's (BT.601, full range), libwebp's (with its "fancy" chroma upsampling) or libheif's. `image.colour` says
which, with what libheif needs (matrix, range, depth, coefficients), for a reader of the planes that makes RGB itself (a GPU);
without one, they are made RGB as JPEG's are.

OpenEXR, Radiance and PFM images, 32-bit PSDs and float TIFFs and DDSs are linear light (their planes say `linear`), and
may go beyond 1; asked for floats, they are given as they are. Their writers take any image, making it linear from sRGB
unless it says it is linear already. EXR files decode to exactly what the OpenEXR library reads them as.

Not supported: progressive JPEG, decoding BC6H and BC7 DDS (their blocks are read: see below), DWAA, DWAB, HTJ2K and ZSTD EXR, deep EXR, lossy WebP encoding, HEIC encoding, and compressed DICOM (JPEG, JPEG
2000, RLE or deflated transfer syntaxes).

A DDS of a block-compressed format (BC1–BC7) gives its blocks as they are, as `dds.blocks`: a `BlockTexture` of the
`format` (a DXGI name such as `'BC7_UNORM'`), `type`, `width`, `height` (a layer's) and `depth`, and `mips`, each level's
blocks with its faces, slices or layers one after another (a volume's levels halve its slices too). `DDS.saveBlocks(texture)`
writes one back, under the legacy header's FourCC where it has one for the format (DXT1, DXT3, DXT5, ATI1, ATI2), else
DX10's. Levels are D3D's: each half the last, rounded down, in whole 4 x 4 blocks.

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
static check(data: Uint8Array): boolean;		// whether data starts as this format does (PNG, DDS, WebP, HEIC, DICOM)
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
so on. A JPEG has separate `Y`, `Cb` and `Cr` planes at their own sizes; a PNG has one interleaved plane. `'V'` is a plane
of values: what was measured, in its `units` (a CT scan's Hounsfield units), never scaled into an array's range.

```typescript
interface Plane {
	width:		number;
	height:		number;
	array?:		Uint16ArrayConstructor | Int16ArrayConstructor | Float32ArrayConstructor;	// what it keeps its samples in, if not bytes
	window?:	{min: number, max: number};		// (values) those shown black and white, if the file says (min > max: the lowest are white)
	units?:		string;								// (values) what they are measured in
	linear?:	boolean;							// its colour is linear light (HDR), not sRGB
}
```

A plane's `array` says what to ask for to have all it has: a 16-bit PNG's is a `Uint16Array`, a scan's values an
`Int16Array` when they are whole numbers that fit one.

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
gives all 16 bits, and any image can be asked for floats (an HDR image's go beyond 1). Without an `array`, samples come
as bytes, whatever the file keeps. Values (`'V'`) only change array. Colour from grey, palette, YCbCr, CMYK or Lab is converted;
alpha missing from the file is filled in as opaque.

### Layers, frames and pages

A multi-page TIFF, an animated GIF or WebP, and a DDS array are `'2d-array'` images: `depth` is the number of pages or
frames and `getLayer(i)` returns each as an image of its own. `GIF.frames` holds each frame with its `delay`.
`WebP.frames` holds each with its `duration`, and `WebP.loops` gives the loop count (0 for forever). A cube map has 6
layers and a volume `depth` slices.

### Scans (DICOM)

A DICOM file holds one picture (or several frames) and the tags that describe it; a scan is usually a series of files, one
slice each, which a disc lists in its `DICOMDIR`:

```typescript
const records	= DICOM.directory(readFileSync('DICOMDIR'));		// PATIENT > STUDY > SERIES > IMAGE, as the offsets link them
const series	= records[0].children[0].children[1];
const volume	= DICOM.volume(series.children.map(r => readFileSync(path.join(folder, ...r.file!))));
volume.spacing;		// [x, y, z] in mm: between columns, rows and slices
volume.slices[0].data.string('SeriesDescription');
```

`DICOM.load(data)` reads one file: a `DICOMFrame`, or a `DICOMVolume` of its frames. `DICOM.volume(files)` takes the
slices of the plane most of the files are in (leaving out scouts across them), orders them along its normal, and spaces
them as their positions are. Grey comes through the window a viewer would show (the file's `WindowCenter`/`WindowWidth`,
else the range of the values, one window for all of a volume's slices), and MONOCHROME1 is inverted (its window's min above its max); `frame.values()`
gives the samples after the modality rescale (Hounsfield units for CT), which the `'V'` plane gives too, in the array
they fit (`plane.array`), with the window and their units (`RescaleType`, or `'HU'` for CT). `frame.data` is the `DataSet`: each element's value is
decoded by its VR as the file is read (`text`, `numbers`, `items` of a sequence, or `bytes`), and `string`, `strings`,
`number`, `numbers` and `sequence` read them by name (those in `Tag`) or number (`0x00100010`). An implicit VR file does
not say its VRs: tags `Tag` does not name are kept as `bytes`.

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
