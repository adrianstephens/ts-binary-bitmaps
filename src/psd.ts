import * as bin from '@isopodlabs/binary';
import {Image, LayerImage, Channel, Options, Result, PlaneName, Samples, getPixels, saveable, sampleMax, readSamples, unpredict, toArray, linearPixels, ownPlane, rleEncode, rleDecode, type Progress} from './common.js';

const u8	= bin.UINT8;
const u16	= bin.UINT16_BE;
const u32	= bin.UINT32_BE;
const i32	= bin.INT32_BE;
const i16	= bin.INT16_BE;
const f64	= bin.Float64_BE;

const bool	= bin.as(u8, v => v !== 0, v => v ? 1 : 0);

const ColorMode = {
	Bitmap: 		0,
	Grayscale: 		1,
	Indexed: 		2,
	RGB: 			3,
	CMYK: 			4,
	Multichannel: 	7,
	Duotone: 		8,
	Lab: 			9,
} as const;

const Planes: Record<keyof typeof ColorMode, PlaneName[]> = {
	Bitmap: 		['Y'],
	Grayscale: 		['Y'],
	Indexed: 		['I'],
	RGB: 			['R', 'G', 'B'],
	CMYK: 			['Cy', 'Ma', 'Ye', 'K'],
	Multichannel: 	['Y'],
	Duotone: 		['Y'],
	Lab: 			['L', 'La', 'Lb'],
};

const Compression = {
	Raw: 			0,
	RLE: 			1,
	Zip: 			2,
	ZipPrediction: 	3,
} as const;

const MaskKinds = {
	userMask:		0,
	vectorMask:		1,
} as const;

const MaskFlags = {
	disabled: 		1 << 0,
	invert: 		1 << 1,
	realUserMask:	1 << 2,
} as const;

// what an extra channel's colour shows over the picture: what is selected (which it keeps dark), what is not (the default), or a spot colour's ink
const DisplayInfoKind = bin.as(u8, bin.EnumString({
	selected: 0,
	masked: 1,
	spot: 2,
} as const));

const RESOURCE = {
	PHOTOSHOP2INFO:		0x03E8,	// 1000 (Obsolete--Photoshop 2.0 only) Contains five 2-byte values: number of channels, rows, columns, depth, and mode
	MAC_PRINTINFO:		0x03E9,	// 1001 Macintosh print manager print info record
	INDEXEDCOLORS:		0x03EB,	// 1003 (Obsolete--Photoshop 2.0 only) Indexed color table
	RESOLUTIONINFO:		0x03ED,	// 1005 ResolutionInfo structure. See Appendix A in Photoshop SDK Guide.pdf
	ALPHANAMES:			0x03EE,	// 1006 Names of the alpha channels as a series of Pascal strings.
	DISPLAYINFO:		0x03EF,	// 1007 DisplayInfo structure. See Appendix A in Photoshop SDK Guide.pdf
	CAPTION:			0x03F0,	// 1008 Optional. The caption as a Pascal string.
	BORDER:				0x03F1,	// 1009 Border information. Contains a fixed-number for the border width, and 2 bytes for border units (1=inches, 2=cm, 3=points, 4=picas, 5=columns).
	BACKGROUNDCOLOUR:	0x03F2,	// 1010 Background color. See the Colors additional file information.
	PRINTFLAGS:			0x03F3,	// 1011 Print flags. A series of one byte boolean values (see Page Setup dialog): labels, crop marks, color bars, registration marks, negative, flip, interpolate, caption.
	GRAYSCALEINGO:		0x03F4,	// 1012 Grayscale and multichannel halftoning information.
	HALFTONEINFO:		0x03F5,	// 1013 Color halftoning information.
	DUOHALFTONEINGO:	0x03F6,	// 1014 Duotone halftoning information.
	GRAYSCALETRANSFER:	0x03F7,	// 1015 Grayscale and multichannel transfer function.
	COLOURTRANSFER:		0x03F8,	// 1016 Color transfer functions.
	DUOTONETRANSFER:	0x03F9,	// 1017 Duotone transfer functions.
	DUOTONEIMAGEINFO:	0x03FA,	// 1018 Duotone image information.
	EFFECTIVEBW:		0x03FB,	// 1019 Two bytes for the effective black and white values for the dot range.
	EPSOPTS:			0x03FD,	// 1021 EPS options.
	QUICKMASK:			0x03FE,	// 1022 Quick Mask information. 2 bytes containing Quick Mask channel ID, 1 byte boolean indicating whether the mask was initially empty.
	LAYERSTATE:			0x0400,	// 1024 Layer state information. 2 bytes containing the index of target layer. 0=bottom layer.
	WORKINGPATH:		0x0401,	// 1025 Working path (not saved). See path resource format later in this chapter.
	LAYERSGROUP:		0x0402,	// 1026 Layers group information. 2 bytes per layer containing a group ID for the dragging groups. Layers in a group have the same group ID.
	IPTC_NAA:			0x0404,	// 1028 IPTC-NAA record. This contains the File Info... information. See the IIMV4.pdf document.
	RAWIMAGEMODE:		0x0405,	// 1029 Image mode for raw format files.
	JPEGQUALITY:		0x0406,	// 1030 JPEG quality. Private.
	GRIDGUIDES:			0x0408,	// 1032 Grid and guides information. See grid and guides resource format later in this chapter.
	THUMBNAIL:			0x0409,	// 1033 Thumbnail resource. See thumbnail resource format later in this chapter.
	COPYRIGHT:			0x040A,	// 1034 Copyright flag. Boolean indicating whether image is copyrighted. Can be set via Property suite or by user in File Info...
	URL:				0x040B,	// 1035 URL. Handle of a text string with uniform resource locator. Can be set via Property suite or by user in File Info...
	THUMBNAIL2:			0x040C,	// 1036 Thumbnail resource. See thumbnail resource format later in this chapter.
	GLOBALANGLE:		0x040D,	// 1037 Global Angle. 4 bytes that contain an integer between 0..359 which is the global lighting angle for effects layer. If not present assumes 30.
	COLOURSAMPLERS:		0x040E,	// 1038 Color samplers resource. See color samplers resource format later in this chapter.
	ICCPROFILE:			0x040F,	// 1039 ICC Profile. The raw bytes of an ICC format profile, see the ICC34.pdf and ICC34.h files from the Internation Color Consortium located in the documentation section
	WATERMARK:			0x0410,	// 1040 One byte for Watermark.
	ICC_UNTAGGED:		0x0411,	// 1041 ICC Untagged. 1 byte that disables any assumed profile handling when opening the file. 1 = intentionally untagged.
	EFFECTSVISIBLE:		0x0412,	// 1042 Effects visible. 1 byte global flag to show/hide all the effects layer. Only present when they are hidden.
	SPOTHALFTONE:		0x0413,	// 1043 Spot Halftone. 4 bytes for version, 4 bytes for length, and the variable length data.
	CUSTOMIDS:			0x0414,	// 1044 Document specific IDs, layer IDs will be generated starting at this base value or a greater value if we find existing IDs to already exceed it.
	UNICODEALPHANAMES:	0x0415,	// 1045 Unicode Alpha Names. 4 bytes for length and the string as a unicode string.
	COLOURCOUNT:		0x0416,	// 1046 Indexed Color Table Count. 2 bytes for the number of colors in table that are actually defined
	TRANSPARENTINDEX:	0x0417,	// 1047 Tansparent Index. 2 bytes for the index of transparent color, if any.
	GLOBALALT:			0x0419,	// 1049 Global Altitude. 4 byte entry for altitude
	SLICES:				0x041A,	// 1050 Slices. See description later in this chapter
	WORKFLOWURL:		0x041B,	// 1051 Workflow URL. Unicode string, 4 bytes of length followed by unicode string.
	JUMPTOXPEP:			0x041C,	// 1052 Jump To XPEP. 2 bytes major version, 2 bytes minor version, 4 bytes count. Following is repeated for count: 4 bytes block size, 4 bytes key, if key = 'jtDd' then next is a Boolean for the dirty flag otherwise it�s a 4 byte entry for the mod date.
	ALPHAIDENT:			0x041D,	// 1053 Alpha Identifiers. 4 bytes of length, followed by 4 bytes each for every alpha identifier.
	URLLIST:			0x041E,	// 1054 URL List. 4 byte count of URLs, followed by 4 byte long, 4 byte ID, and unicode string for each count.
	VERSIONINFO:		0x0421,	// 1057 Version Info. 4 byte version, 1 byte HasRealMergedData, unicode string of writer name, unicode string of reader name, 4 bytes of file version.
	EXIF1:				0x0422,	// 1058 EXIF data 1. See http://www.kodak.com/global/plugins/acrobat/en/service/digCam/exifStandard2.pdf
	EXIF3:				0x0423,	// 1059 EXIF data 3. See http://www.kodak.com/global/plugins/acrobat/en/service/digCam/exifStandard2.pdf
	XMPMETADATA:		0x0424,	// 1060 XMP Metadata. File info as XML description. Use XMPToolkitMT.lib from Adobe XMP SDK to parse this resource. See http://Partners.adobe.com/asn/developer/xmp/main.html
	CAPTIONDIGEST:		0x0425,	// 1061 Caption digest. 16 bytes: RSA Data Security, MD5 message-digest algorithm
	PRINTSCALE:			0x0426,	// 1062 Print scale. 2 bytes style (0 = centered, 1 = size to fit, 2 = user defined). 4 bytes x location (floating point). 4 bytes y location (floating point). 4 bytes scale (floating point)
	PIXELASPECT:		0x0428,	// 1064 Pixel Aspect Ratio. 4 bytes (version = 1 or 2), 8 bytes double, x / y of a pixel. Version 2, attempting to correct values for NTSC and PAL, previously off by a factor of approx. 5%.
	LAYERCOMPS:			0x0429,	// 1065 Layer Comps. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure)
	ALTDUOTONE:			0x042A,	// 1066 Alternate Duotone Colors. 2 bytes (version = 1), 2 bytes count, following is repeated for each count: [ Color: 2 bytes for space followed by 4 * 2 byte color component ], following this is another 2 byte count, usually 256, followed by Lab colors one byte each for L, a, b. This resource is not read or used by Photoshop.
	ALTSPOT:			0x042B,	// 1067 Alternate Spot Colors. 2 bytes (version = 1), 2 bytes channel count, following is repeated for each count: 4 bytes channel ID, Color: 2 bytes for space followed by 4 * 2 byte color component. This resource is not read or used by Photoshop.
	LAYERSEL:			0x042D,	// 1069 Layer Selection ID(s). 2 bytes count, following is repeated for each count: 4 bytes layer ID
	HDRTONING:			0x042E,	// 1070 HDR Toning information
	PRINTINFO:			0x042F,	// 1071 Print info
	LAYERGROUPS:		0x0430,	// 1072 Layer Group(s) Enabled ID. 1 byte for each layer in the document, repeated by length of the resource. NOTE: Layer groups have start and end markers
	COLORSAMPLERS:		0x0431,	// 1073 Color samplers resource. Also see ID 1038 for old format. See See Color samplers resource format.
	MEASUREMENTSCALE:	0x0432,	// 1074 Measurement Scale. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure)
	TIMELINE:			0x0433,	// 1075 Timeline Information. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure)
	SHEETDISCLOSURE:	0x0434,	// 1076 Sheet Disclosure. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure)
	DISPLAYINFO2:		0x0435,	// 1077 DisplayInfo structure to support floating point clors. Also see ID 1007. See Appendix A in Photoshop API Guide.pdf .
	ONIONSKINS:			0x0436,	// 1078 Onion Skins. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure)
	COUNTINFO:			0x0438,	// 1080 Count Information. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure) Information about the count in the document. See the Count Tool.
	PRINTINFO2:			0x043A,	// 1082 Print Information. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure) Information about the current print settings in the document. The color management options.
	PRINTSTYLE:			0x043B,	// 1083 Print Style. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure) Information about the current print style in the document. The printing marks, labels, ornaments, etc.
	MAC_NSPRINTINFO:	0x043C,	// 1084 Macintosh NSPrintInfo. Variable OS specific info for Macintosh. NSPrintInfo. It is recommened that you do not interpret or use this data.
	WIN_DEVMODE:		0x043D,	// 1085 Windows DEVMODE. Variable OS specific info for Windows. DEVMODE. It is recommened that you do not interpret or use this data.
	AUTOSAVEPATH:		0x043E,	// 1086 Auto Save File Path. Unicode string. It is recommened that you do not interpret or use this data.
	AUTOSAVEFORMAT:		0x043F,	// 1087 Auto Save Format. Unicode string. It is recommened that you do not interpret or use this data.
	PATHSELECTION:		0x0440,	// 1088 Path Selection State. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure) Information about the current path selection state.
	PATHINFO:			0x07D0,	// 2000-2997 Path Information (saved paths). See See Path resource format.
	CLIPPINGPATH:		0x0BB7,	// 2999 Name of clipping path. See path resource format later in this chapter.
	ORIGINPATHINFO:		0x0BB8,	// 3000 Origin Path Info. 4 bytes (descriptor version = 16), Descriptor (see See Descriptor structure) Information about the origin path data.
	PLUGINRESOURCES:	0x0FA0,	// 4000-4999 Plug-In resource(s). Resources added by a plug-in. See the plug-in API found in the SDK documentation
	IMAGEREADYVARS:		0x1B58,	// 7000 Image Ready variables. XML representation of variables definition
	IMAGEREADYDATA:		0x1B59,	// 7001 Image Ready data sets
	LIGHTROOMWORKFLOW:	0x1F40,	// 8000 Lightroom workflow, if present the document is in the middle of a Lightroom workflow.
	PRINTFLAGSINFO:		0x2710,	// 10000 Print flags information. 2 bytes version (=1), 1 byte center crop marks, 1 byte (=0), 4 bytes bleed width value, 2 bytes bleed width scale.
} as const;

const unicode	= bin.String(u32, 'utf16be', true);		// its length counts the terminator
const ostype	= bin.String(4, 'latin1');
const bytes		= bin.Buffer(u32, Uint8Array);
// a class or key id: four characters, or a length (not 0) and as many
const id		= bin.String(bin.as(u32, v => v || 4, (v: number) => v === 4 ? 0 : v), 'latin1');

const Reference = {
	type:	ostype,
	_:		bin.Switch('type', {
		prop:	{name: unicode, classId: id, keyId: id},
		Clss:	{name: unicode, classId: id},
		Enmr:	{name: unicode, classId: id, typeId: id, enumId: id},
		rele:	{name: unicode, classId: id, offset: u32},
		Idnt:	{value: u32},
		indx:	{value: u32},
		name:	{name: unicode, classId: id, value: unicode},
	}),
};

export interface Descriptor0 {
	name: string;
	classId: string;
	items: Record<string, DescriptorValue>;
}

const DescriptorValue = {
	type:	ostype,
	_:		bin.Switch('type', {
		Objc:	{value:		bin.FuncType((): bin.TypeT<Descriptor0> => Descriptor as any)},
		GlbO:	{value:		bin.FuncType((): bin.TypeT<Descriptor0> => Descriptor as any)},
		VlLs:	{value:		bin.Array(u32, bin.FuncType((): bin.Type => DescriptorValue))},
		doub:	{value:		f64},
		long:	{value:		i32},
		comp:	{value:		bin.as(bin.INT64_BE, Number, (v: number) => BigInt(v))},
		UntF:	{unit:		ostype, value: f64},
		TEXT:	{value:		unicode},
		bool:	{value:		bool},
		enum:	{typeId:	id, value: id},
		type:	{name:		unicode, value: id},
		GlbC:	{name:		unicode, value: id},
		alis:	{value:		bytes},
		tdta:	{value:		bin.as(bin.String(u32, 'latin1'), b => parseEngine(b), d=>writeEngine(d))},
		'Pth ':	{value:		bytes},
		'obj ':	{value:		bin.Array(u32, Reference)},
	}),
};
//export type DescriptorValue	= Omit<bin.ReadType<typeof DescriptorValue>, 'Objc'|'GlbO'> & {Objc: Descriptor, GlbO: Descriptor };
export type DescriptorValue	= bin.ReadType<typeof DescriptorValue>;

const Descriptor = {
	name:		unicode,
	classId:	id,
	items:		bin.as(bin.Array(u32, {
		key:	id,
		value:	DescriptorValue,
	}),
		x => Object.fromEntries(x.map(i => [i.key.trim(), i.value])) as Record<string, DescriptorValue>,
		x => Object.entries(x).map(([key, value]) => ({key: key.padEnd(4, ' '), value}))
	)
};
export type Descriptor	= bin.ReadType<typeof Descriptor>;

const StringResource	= {value: bin.RemainingString('latin1')};

const ImageResource = {
	signature: bin.Expect(bin.Aligned(2, bin.String(4)), '8BIM'),
	id:		bin.as(u16, bin.EnumString(RESOURCE)),
	name:	bin.String(u8, 'latin1'),
	_:	bin.Size(bin.Aligned(2, u32), bin.Switch('id', {
		"RESOLUTIONINFO": {
			hRes:		u32,
			hResUnit:	u16,
			widthUnit:	u16,
			vRes:		u32,
			vResUnit:	u16,
			heightUnit:	u16,
		},
		"ALPHANAMES": {
			names: bin.RemainingArray(bin.String(u8, 'latin1')),
		},
		"UNICODEALPHANAMES": {
			names: bin.RemainingArray(bin.String(u32, 'utf16be', true)),
		},
		"ALPHAIDENT": {
			identifiers: bin.RemainingArray(u32),
		},
		"QUICKMASK": {
			channelId:		i16,
			initiallyEmpty: bool,
		},
		"DISPLAYINFO": {
			records: bin.RemainingArray({
				colorSpace:			u16,
				colorComponents:	bin.Array(4, u16),
				opacity:			u16,
				kind:				DisplayInfoKind,
				_: u8,
			}),
		},
		"DISPLAYINFO2": {
			version:	u32,
			records: bin.RemainingArray({
				colorSpace:			u16,
				colorComponents:	bin.Array(4, u16),
				opacity:			u16,
				kind:				DisplayInfoKind,
			}),
		},
		// the grid's cycle (Photoshop writes 576 for both: a quarter of an inch at 72 dpi, in 1/32 pixels), and the guides: each a
		// location in 1/32 pixels (an x for a vertical one, a y for a horizontal one), and its direction
		"GRIDGUIDES": {
			version:	u32,
			gridH:		u32,
			gridV:		u32,
			guides:		bin.Array(u32, {location: i32, horizontal: bool}),
		},
		"CAPTION":				StringResource,
		"BACKGROUNDCOLOUR":		StringResource,
		"PRINTFLAGS":			StringResource,
		"GRAYSCALEINGO":		StringResource,
		"HALFTONEINFO":			StringResource,
		"DUOHALFTONEINGO":		StringResource,
		"GRAYSCALETRANSFER":	StringResource,
		"COLOURTRANSFER":		StringResource,
		"DUOTONETRANSFER":		StringResource,
		default: {data: bin.Remainder},
	})),
	pad:	bin.Aligned(2, bin.Const(undefined)),	// (the data is padded to an even length, which the size does not count)
};

type ImageResource = bin.ReadType<typeof ImageResource>;

type MaybePromise<T> = T | Promise<T>;

// the bytes a row of a channel takes
const rowBytes = (s: bin.interop._stream) => (s.parent().width * s.parent().depth + 7) >> 3;

// PackBits rows of bytes as the data of a channel: the byte count of every row, then the rows
const RLERows: bin.TypeT<Uint8Array> = {
	get: s => {
		const {height} = s.parent(), width = rowBytes(s);
		const lengths = bin.Buffer(height, bin.typedArray.Uint16be).get(s);
		return bin.typedArray.concatenate(Array.from(lengths, length => {
			const row = rleDecode(bin.Buffer(length).get(s), 1, width, b => b < 128 ? -(b + 1) : b > 128 ? 257 - b : 0);
			if (row.length !== width)
				throw new Error(`PackBits decoded length mismatch: expected ${width}, got ${row.length}`);
			return row;
		}));
	},
	put: (s, v) => {
		const {height} = s.parent(), width = rowBytes(s);
		const rows = Array.from({length: height}, (_, y) => rleEncode(v.subarray(y * width, (y + 1) * width), 1, width, n => 257 - n));
		bin.Buffer(height, bin.typedArray.Uint16be).put(s, new bin.typedArray.Uint16be(rows.map(r => r.length)));
		rows.forEach(r => s.write_view(r));
	},
};

// The bytes of a channel (or of the merged image's channels), rows of them, however they are compressed. Zip with prediction
// differences samples along each row, or for 32 bits each row's bytes after gathering them into planes (TIFF's predictor 3)
const Pixels = bin.Switch(bin.as(u16, bin.EnumString(Compression)), {
	Raw: {
		channelData: bin.Buffer(s => rowBytes(s) * s.parent().height)
	},
	RLE: {
		channelData: RLERows
	},
	Zip: {
		channelData: bin.as(bin.Remainder, {
			to:		(data: Uint8Array) => bin.decompress('deflate')(data),
			from:	(data: Uint8Array) => bin.compress('deflate')(data),
		})
	},
	ZipPrediction: {
		channelData: bin.as(bin.Remainder, {
			to:		(data: Uint8Array, s) => {
				const {depth} = s.parent(), bytes = rowBytes(s);
				return bin.decompress('deflate')(data).then(d => unpredict(depth === 32 ? 3 : 2, d, bytes, 1, depth, true));
			},
			from:	(data: Uint8Array) => bin.compress('deflate')(data),
		})
	},
}, (value: any) => (value.compression ?? "RLE") as keyof typeof Compression);

// a channel's samples from its bytes: bits (1 black) as bytes, bytes, big-endian 16-bit integers, or 32-bit floats
// (the channel is a promise of one once its data has to be decompressed)
async function channelSamples(pixels: MaybePromise<{channelData: MaybePromise<Uint8Array>}>, width: number, height: number, depth: number): Promise<Samples> {
	const bytes = await (await pixels).channelData;
	if (depth === 1) {
		const row = (width + 7) >> 3;
		return Uint8Array.from({length: width * height}, (_, i) => bytes[Math.floor(i / width) * row + ((i % width) >> 3)] & (0x80 >> (i % width & 7)) ? 0 : 255);
	}
	return readSamples(bytes, width * height, depth, depth === 32, true);
}
// the array a depth's samples are kept in, and whether they are linear (Photoshop's 32 bits are)
const depthArray	= (depth: number) => depth === 16 ? Uint16Array : depth === 32 ? Float32Array : undefined;
const depthLinear	= (depth: number) => depth === 32 || undefined;

// rows of 8-bit samples, a channel after another, as the data of a channel (or of the merged image) with its compression
function codePixels(channelData: Uint8Array, width: number, height: number) {
	const s = new bin.growingStream();
	s.obj = {width, height, depth: 8};
	// no rows (an empty layer) have nothing to code
	bin.write(s, Pixels, {compression: channelData.length ? 'RLE' : 'Raw', channelData});
	return s.terminate();
}

//-----------------------------------------------------------------------------
//	a layer's tagged blocks
//-----------------------------------------------------------------------------

// a coordinate of a path: a fraction of the canvas, 8.24 fixed point
const fixed8_24 = bin.as(i32, v => v / 0x1000000, (v: number) => Math.round(v * 0x1000000));
const KnotPoint = {y: fixed8_24, x: fixed8_24};

// the bytes after a block's contents which make its length a multiple of four, kept as they were (and made when there are none)
const BlockPadding: bin.TypeT<Uint8Array | undefined> = {
	get: s => bin.read(s, bin.Remainder),
	put: (s, v) => v ? bin.write(s, bin.Buffer(v.length), v) : s.align(4),
};

// a block's field that only newer files have: there when the block has this many bytes left
const IfRoom = <T extends bin.Type>(bytes: number, type: T) => bin.Optional((s: bin._stream, v?: unknown) => v !== undefined || (s.remaining() ?? 0) >= bytes, type);
//const IfRoom = <T extends bin.Type>(bytes: number, type: T) => bin.Try(type);

// what a layer is in a group of layers (type 0 a layer, 1 an open group, 2 a closed one, 3 the hidden end of one, which is below its
// layers); then the group's blend mode, which may be 'pass' (through) though the record's says 'norm'; then 1 for a scene group
const SectionDivider = {
	type:		u32,
	blend:		IfRoom(8, {signature: bin.Expect(bin.String(4), '8BIM'), key: bin.String(4)}),
	subType:	IfRoom(4, u32),
	padding:	BlockPadding,
};

// the records of a path, each 26 bytes: a selector and what it says. A subpath is its length record then that many knots.
const PathRecord = bin.Size(26, {
	selector:	u16,
	_:			bin.Switch('selector', {
		0:	{count: u16, operation: i16, shape: u16, reserved: bin.Buffer(18)},		// the length of a closed subpath; operation: 0 exclude, 1 combine, 2 subtract, 3 intersect
		3:	{count: u16, operation: i16, shape: u16, reserved: bin.Buffer(18)},		// and of an open one
		1:	{before: KnotPoint, anchor: KnotPoint, after: KnotPoint},		// a knot of a closed subpath, its controls moving together
		2:	{before: KnotPoint, anchor: KnotPoint, after: KnotPoint},		// and not
		4:	{before: KnotPoint, anchor: KnotPoint, after: KnotPoint},		// the same of an open subpath
		5:	{before: KnotPoint, anchor: KnotPoint, after: KnotPoint},
		6:	{reserved: bin.Buffer(24)},												// path fill rule
		7:	{top: fixed8_24, left: fixed8_24, bottom: fixed8_24, right: fixed8_24, resolution: fixed8_24, reserved: bin.Buffer(4)},	// clipboard
		8:	{initialFill: u16, reserved: bin.Buffer(22)},
		default: {reserved: bin.Buffer(24)},
	}),
});

// as many records as fit (a block's length is made a multiple of four, which leaves a part of a record at the end of some)
const PathRecords = bin.Array((s, n?: number) => n ?? Math.floor((s.remaining() ?? 0) / 26), PathRecord);

// an adjustment layer's records: levels (gamma is stored in hundredths), curves (points are output then input) and hue/saturation
const LevelsRecord = {inputFloor: u16, inputCeiling: u16, outputFloor: u16, outputCeiling: u16, gamma: bin.as(u16, v => v / 100, v => Math.round(v * 100))};
const CurvePoints = bin.Array(u16, {output: u16, input: u16});
const HueSaturation = {hue: i16, saturation: i16, lightness: i16};
const bitCount = (n: number) => n.toString(2).replace(/0/g, '').length;

export type PathRecord		= bin.ReadType<typeof PathRecord>;
export type LevelsRecord	= bin.ReadType<typeof LevelsRecord>;
export type CurvePoints		= bin.ReadType<typeof CurvePoints>;
export type HueSaturation	= bin.ReadType<typeof HueSaturation>;


const LayerBlock = {
	signature:	bin.Expect(bin.String(4), '8BIM'),
	key:		bin.String(4),
	_:			bin.Size(u32, bin.Switch('key', {
		vmsk:	{version: u32, flags: u32, paths: PathRecords, padding: BlockPadding},	// the vector mask: flags 1 invert, 2 not linked, 4 disabled
		vsms:	{version: u32, flags: u32, paths: PathRecords, padding: BlockPadding},
		SoCo:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// a solid colour fill layer
		GdFl:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// a gradient
		PtFl:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// a pattern
		vstk:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// a shape's stroke
		vscg:	{kind: bin.String(4), version: u32, descriptor: Descriptor, padding: BlockPadding},	// a shape's fill (kind is SoCo, GdFl or PtFl)
		nvrt:	{padding: BlockPadding},															// adjustment layers: invert
		thrs:	{level: u16, padding: BlockPadding},												// threshold
		post:	{levels: u16, padding: BlockPadding},												// posterize
		brit:	{brightness: i16, contrast: i16, mean: i16, labOnly: bool, padding: BlockPadding},	// brightness and contrast
		levl:	{version: u16, records: bin.Array(29, LevelsRecord), padding: BlockPadding},		// levels: the composite, then red, green and blue
		curv:	{flags: u8, version: u16, channels: u32, curves: bin.Array(s => bitCount(s.obj.channels), CurvePoints), padding: BlockPadding},	// curves: a bit for each channel there is
		hue2:	{version: u16, colorize: bool, reserved: u8, colorization: HueSaturation, master: HueSaturation, ranges: bin.Array(6, {bounds: bin.Array(4, i16), ...HueSaturation}), padding: BlockPadding},	// hue/saturation
		blwh:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// black and white
		CgEd:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// an adjustment layer's settings, as a descriptor (brightness and contrast have them here)
		blnc:	{cyanRed: bin.Array(3, i16), magentaGreen: bin.Array(3, i16), yellowBlue: bin.Array(3, i16), preserveLuminosity: bool, padding: BlockPadding},	// colour balance: shadows, midtones, highlights
		lfx2:	{effectsVersion: u32, version: u32, descriptor: Descriptor, padding: BlockPadding},			// the layer's effects (a version of them, then the descriptor as the others have it)
		Dpth:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// not Photoshop's: how far a layer stands out of the picture (as the bitmaps extension makes it)
		Prsp:	{version: u32, descriptor: Descriptor, padding: BlockPadding},						// not Photoshop's: the perspective a text layer is carried with (as the bitmaps extension makes it)
		lsct:	SectionDivider,
		lsdk:	SectionDivider,																	// (as some versions write it for a group inside another)
		TySh:	{																					// a text layer: where its text is, what it says (a descriptor, with the styled runs as EngineData in its `EngineData` item) and how it is warped
			version:		u16,
			transform:		bin.Array(6, f64),			// xx, xy, yx, yy, tx, ty
			textVersion:	u16,
			textDescriptorVersion: u32,
			text:			Descriptor,
			warpVersion:	u16,
			warpDescriptorVersion: u32,
			warp:			Descriptor,
			bounds:			bin.Array(4, i32),			// left, top, right, bottom
			padding:		BlockPadding,
		},
		default: {data: bin.Remainder},
	})),
};
export type LayerBlock = bin.ReadType<typeof LayerBlock>;


// how dense and how soft the masks are, where a layer's mask data says it has them: which are there (1 the mask's density, 2 its
// feather, 4 the vector mask's density, 8 its feather), then those
const MaskParameters = {
	which:			u8,
	density:		bin.Optional(s => s.obj.which & 1, u8),
	feather:		bin.Optional(s => s.obj.which & 2, f64),
	vectorDensity:	bin.Optional(s => s.obj.which & 4, u8),
	vectorFeather:	bin.Optional(s => s.obj.which & 8, f64),
};

// the bytes the mask data ends with, kept as they were; where there are none, as many as make it 20 bytes long, as Photoshop has it
const MaskPadding: bin.TypeT<Uint8Array | undefined> = {
	get: s => bin.read(s, bin.Remainder),
	put: (s, v) => {
		const padding = v ?? new Uint8Array(Math.max(0, 20 - s.tell()));
		return bin.write(s, bin.Buffer(padding.length), padding);
	},
};

// A layer record's mask data: where the mask is, what it is outside there, and how it is applied; then the masks' parameters, if it
// says it has them; then, if there is room for it, the layer's own ('real') mask, which is there when the first is the vector mask
// drawn (flag 8) and the layer has a mask of its own as well (whose pixels are channel -3)
const LayerMask = {
	top:		i32,
	left:		i32,
	bottom:		i32,
	right:		i32,
	default:	u8,
	flags:		u8,		// 1: not linked to the layer (its position is the canvas's either way), 2: disabled, 4: inverted, 8: drawn from other data (the vector mask), 16: parameters follow
	parameters:	bin.Optional(s => s.obj.flags & 16, MaskParameters),
	real:		IfRoom(18, {
		flags:		u8,
		default:	u8,
		top:		i32,
		left:		i32,
		bottom:		i32,
		right:		i32,
	}),
	padding:	MaskPadding,
};

const LayerRecord = {
	top:			i32,
	left:			i32,
	bottom:			i32,
	right:			i32,
	channelInfo:	bin.Array(u16, {
		id:				i16,
		length:			u32,
	}),
	blendSig:		bin.String(4),
	blendMode:		bin.String(4),
	opacity:		u8,
	clipping:		bool,
	flags:			u8,
	filler:			u8,
	extraData:		bin.Size(u32, {
		layerMaskData:			bin.Size(u32, LayerMask, true),
		layerBlendingRanges:	bin.Buffer(u32, Uint8Array),
		name: 					bin.String(u8, 'latin1'),	// a Pascal string: no terminator, which the padding that follows is not
		blocks:					bin.Aligned(4, bin.objectWithNames(bin.RemainingArray(LayerBlock), 'key')),
	}),
};
type LayerRecord = bin.ReadType<typeof LayerRecord>;
export type LayerBlocks = LayerRecord['extraData']['blocks'];

//-----------------------------------------------------------------------------
//	EngineData
//-----------------------------------------------------------------------------

/** A number or a boolean as the text it was (24.0 is not 24): plain data, so that it survives being posted to a webview and back. */
export interface EngineToken { token: string; }
export type EngineValue = number | boolean | string | EngineToken | Name | EngineValue[] | { [key: string]: EngineValue };
type EngineDict = Record<string, EngineValue>

export interface Name { name: string; }

export function parseEngine(s: string): EngineDict {
	const WHITE = /\s/;
//	let s = '';
//	for (let i = 0; i < bytes.length; i += 8192)
//		s += String.fromCharCode(...bytes.subarray(i, i + 8192));
	let i = 0;

	const skip = () => { while (i < s.length && WHITE.test(s[i])) i++; };
	const word = () => { const start = i; while (i < s.length && !WHITE.test(s[i]) && !'[]<>()/'.includes(s[i])) i++; return s.slice(start, i); };

	function value(): EngineValue {
		skip();
		const c = s[i];
		if (c === '<' && s[i + 1] === '<') {
			i += 2;
			return dict();
		}
		if (c === '[') {
			i++;
			const out: EngineValue[] = [];
			for (skip(); s[i] !== ']'; skip()) {
				if (i >= s.length)
					throw new Error('EngineData: array not closed');
				out.push(value());
			}
			i++;
			return out;
		}
		if (c === '(') {
			let raw = '';
			for (i++; s[i] !== ')'; i++) {
				if (i >= s.length)
					throw new Error('EngineData: string not closed');
				if (s[i] === '\\')
					i++;
				raw += s[i];
			}
			i++;
			if (raw.charCodeAt(0) !== 0xfe || raw.charCodeAt(1) !== 0xff)
				return raw;
			let out = '';
			for (let i = 2; i + 1 < raw.length; i += 2)
				out += String.fromCharCode(raw.charCodeAt(i) << 8 | raw.charCodeAt(i + 1));
			return out;
		}
		if (c === '/') {
			i++;
			return {name: word()};
		}
		// a number or a boolean is kept as the text it was, which is written back as it was (24.0 is not 24), and is read (Number(token.token), or 'true') by whoever asks
		const w = word();
		if (w !== 'true' && w !== 'false' && (!w || Number.isNaN(Number(w))))
			throw new Error(`EngineData: unexpected '${w || c}' at ${i}`);
		return {token: w};
	}

	function dict(): EngineDict {
		const out: EngineDict = {};
		for (skip(); !(s[i] === '>' && s[i + 1] === '>'); skip()) {
			if (s[i] !== '/')
				throw new Error(`EngineData: expected a key at ${i}`);
			i++;
			const key = word();
			out[key] = value();
		}
		i += 2;
		return out;
	}

	skip();
	if (s[i] !== '<' || s[i + 1] !== '<')
		throw new Error('EngineData: not a dictionary');
	i += 2;
	return dict();
}

export const isDict = (v: unknown): v is EngineDict => typeof v === 'object' && v !== null && !Array.isArray(v) && !('token' in v) && !('name' in v);

export function writeEngine(dict: EngineDict) {
	const tabs = (n: number) => '\t'.repeat(n);

	function scalar(v: EngineValue): string {
		switch (typeof v) {
			case 'boolean':
				return String(v);
			case 'number':
				return String(v);
			case 'string': {
				let out = '\xfe\xff';
				for (let i = 0; i < v.length; i++) {
					const c = v.charCodeAt(i), lo = c & 255, hi = c >> 8;
					for (const b of [hi, lo])
						out += b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : String.fromCharCode(b);
				}
				return `(${out})`;
			}
			case 'object':
				if ('token' in v)
					return (v as EngineToken).token;
				if ('name' in v)
					return '/' + v.name;
			//fallthrough
			default:
				throw new Error('EngineData: not a scalar');
		}
	}

	// a value at an indentation: what is after its key's name (a dictionary or array that has lines of its own starts on a new one)
	function write(v: EngineValue, depth: number): string {
		if (isDict(v)) {
			let out = '<<\n';
			for (const [k, x] of Object.entries(v))
				out += `${tabs(depth + 1)}/${k}${isDict(x) ? `\n${tabs(depth + 1)}` : ' '}${write(x, depth + 1)}\n`;
			return out + tabs(depth) + '>>';
		}
		if (Array.isArray(v)) {
			if (v.every(x => !isDict(x) && !Array.isArray(x)))
				return `[ ${v.map(scalar).join(' ')}${v.length ? ' ' : ''}]`;
			return `[\n${v.map(x => `${tabs(depth)}${write(x, depth)}\n`).join('')}${tabs(depth)}]`;
		}
		return scalar(v);
	}

	return '\n\n' + write(dict, 0);
//	const out = new Uint8Array(s.length);
//	for (let i = 0; i < s.length; i++)
//		out[i] = s.charCodeAt(i);
//	return out;
}

//-----------------------------------------------------------------------------
//	
//-----------------------------------------------------------------------------

// codePixels, in pieces: the rows are coded a few at a time, with `progress` told (and waited for) between them
async function codePixelsAsync(channelData: Uint8Array, width: number, height: number, progress?: Progress) {
	if (!channelData.length)
		return codePixels(channelData, width, height);
	const rows: Uint8Array[] = [];
	for (let y = 0; y < height; y++) {
		rows.push(rleEncode(channelData.subarray(y * width, (y + 1) * width), 1, width, n => 257 - n));
		if ((y & 63) === 63)
			await progress?.();
	}
	const out = new Uint8Array(2 + height * 2 + rows.reduce((n, r) => n + r.length, 0));
	const view = new DataView(out.buffer);
	view.setUint16(0, Compression.RLE);
	let o = 2 + height * 2;
	rows.forEach((r, y) => {
		view.setUint16(2 + y * 2, r.length);
		out.set(r, o);
		o += r.length;
	});
	return out;
}

// samples of 16 bits (integers) or 32 (floats) as a channel's data: big-endian, zipped
async function codeDeep(samples: ArrayLike<number>, depth: 16 | 32) {
	const bytes = new Uint8Array(samples.length * depth / 8), view = new DataView(bytes.buffer);
	for (let i = 0; i < samples.length; i++) {
		if (depth === 16)
			view.setUint16(i * 2, samples[i]);
		else
			view.setFloat32(i * 4, samples[i]);
	}
	const zipped = await bin.compress('deflate')(bytes);
	const out = new Uint8Array(2 + zipped.length);
	new DataView(out.buffer).setUint16(0, Compression.Zip);
	out.set(zipped, 2);
	return out;
}

// interleaved samples as a plane of each channel after another
function planar<T extends Uint8Array | Uint16Array | Float32Array>(pixels: T, channels: number): T {
	const n = pixels.length / channels, out = new (pixels.constructor as new (n: number) => T)(pixels.length);
	for (let c = 0; c < channels; c++)
		for (let i = 0, o = c * n; i < n; i++)
			out[o + i] = pixels[i * channels + c];
	return out;
}

const PSDSpec = {
	sig: 					bin.Expect(bin.String(4), '8BPS'),
	version: 				bin.as(u16, v => {
		if (v !== 1 && v !== 2)
			throw new Error(`Unsupported PSD version: ${v}`);
		return v;
	}),
	reserved: 				bin.Buffer(6, Uint8Array),
	channels: 				u16,
	height: 				u32,
	width: 					u32,
	depth: 					u16,
	colorMode: 				bin.as(u16, bin.EnumString(ColorMode)),
	colorModeData: 			bin.Size(u32, {r: bin.Buffer(256), g: bin.Buffer(256), b: bin.Buffer(256)}, true),
	imageResources: 		bin.Size(u32, bin.RemainingArray(ImageResource)),
	
	layerAndMaskInfo: 		bin.Size(u32, {
		layerInfo:			bin.Size(u32, {
			// the number of layers, negative when the merged picture's first extra channel is its transparency
			count:		i16,
			layers:		bin.Array(s => Math.abs(s.obj.count), LayerRecord),
			// every layer's channels, one after another; the layer information is an even number of bytes, so on writing
			// this is padded to make it so (counting from the layer count, where the layer information starts)
			imageData:	bin.as(bin.Remainder, {
				to:		data => data,
				from:	(data, s) => (s.tell() + data.length) & 1 ? bin.typedArray.concatenate([data, new Uint8Array(1)]) : data,
			}),
		}, true),
		globalLayerMaskInfo:	bin.Size(u32, {
			overlayColorSpace:	u16,
			colorComponents:	bin.Array(4, u16),
			opacity:			u8,
			kind:				u8,
		}, true),
	}, true),
	body: bin.Remainder
};

export type PSDSpec = bin.ReadType<typeof PSDSpec>;

// the id of the channel of a layer that keeps its depth: after the colour channels of an RGB layer (the file's channels with ids below it are
// its transparency and masks)
const DEPTH_CHANNEL = 3;

const MaskNames = [
	'transparencyMask',	//-1,
	'userMask',			//-2,
	'realUserMask',		//-3,
	'vectorMask',		//-4,
	'clippingPath',		//-5,
] as const;

export class PSDLayerImage extends LayerImage {
	blocks?: LayerBlocks;

	constructor(layer: LayerRecord, imageData: Uint8Array, psd: PSD) {
		super('2d', layer.right - layer.left, layer.bottom - layer.top);

		this.name		= layer.extraData.name;
		this.left		= layer.left;
		this.top		= layer.top;
		this.opacity	= layer.opacity / 255;
		this.visible	= !(layer.flags & 2);
		this.blendMode	= layer.blendMode.trimEnd();
		this.clipped	= !!layer.clipping;
		this.blocks		= layer.extraData.blocks;

		// The layer mask: its pixels have the size of its own rectangle, not the layer's. Where the mask data's is the vector mask drawn
		// (which is not kept, as it is made from the vector mask), the layer's own is the 'real' one that follows, if there is one.
		const m			= layer.extraData.layerMaskData;
		const size		= (r: {left: number, top: number, right: number, bottom: number}) => ({width: Math.max(0, r.right - r.left), height: Math.max(0, r.bottom - r.top)});
		const drawn		= m ? size(m) : {width: 0, height: 0};
		const own		= m && (m.flags & 8 ? m.real : m), ownChannel = m && m.flags & 8 ? -3 : -2, ownSize = own ? size(own) : drawn;
		let maskPixels: (() => Promise<Samples>) | undefined;
		let depthPixels: (() => Promise<Float32Array>) | undefined;
		if (own) {
			this.mask = {
				left:			own.left,
				top:			own.top,
				...ownSize,
				default:		own.default,
				disabled:		!!(own.flags & 2),
				inverted:		!!(own.flags & 4),
				unlinked:		!!(own.flags & 1) || undefined,
				density:		m.parameters?.density,
				feather:		m.parameters?.feather,
				getPixels:		async () => maskPixels?.() ?? new Uint8Array(0),
			};
		}
		this.vectorMaskDensity = m?.parameters?.vectorDensity;
		this.vectorMaskFeather = m?.parameters?.vectorFeather;

		const depth		= psd.psd.depth;
		const planeNames = Planes[psd.psd.colorMode];
		let offset = 0;
		for (const channel of layer.channelInfo) {
			const {width, height} = channel.id === -2 ? drawn : channel.id === -3 ? ownSize : this;
			if (channel.id === DEPTH_CHANNEL) {
				// (the layer's depth: its own channel, of floats from 0 to 1 whatever the file's depth is)
				const pixels = new bin.stream(imageData.subarray(offset, offset + channel.length)).read(Pixels, {width, height, depth});
				let floats: Promise<Float32Array> | undefined;
				depthPixels = () => floats ??= channelSamples(pixels, width, height, depth).then(samples => Float32Array.from(samples, v => v / sampleMax(samples)));
			} else if (channel.id === ownChannel || channel.id > -2) {
				const pixels	= new bin.stream(imageData.subarray(offset, offset + channel.length)).read(Pixels, {width, height, depth});
				let samples: Promise<Samples> | undefined;
				const getPixels = async () => samples ??= channelSamples(pixels, width, height, depth);
				if (channel.id === ownChannel)	// (a mask is at the file's depth, given as bytes)
					maskPixels = async () => toArray({plane: 'A', width, height, pixels: await getPixels()}, Uint8Array).pixels;
				else
					this.planes[(channel.id < 0 ? MaskNames[-channel.id - 1] : planeNames[channel.id]) as PlaneName] = {width, height, array: depthArray(depth), linear: depthLinear(depth), getPixels};
			}
			offset += channel.length;
		}
		if (depthPixels)
			this.nearness = {getPixels: depthPixels};
	}
	async getPixels(options: Options): Promise<Result> {
		const result = toArray(await getPixels(this, options), options.array);
		// the colour channels are the layer's own; its transparency is a channel of its own, which RGBA takes alpha from
		const mask = this.planes[MaskNames[0] as PlaneName];
		if (mask && options.plane === 'RGBA') {
			const alpha = await mask.getPixels!(options);
			const scale = sampleMax(result.pixels) / sampleMax(alpha);
			for (let i = 0; i < alpha.length; i++)
				result.pixels[i * 4 + 3] = alpha[i] * scale;
		}
		return result;
	}
};

export interface PSDCompositeChannelInfo {
	kind:				string;
	name?:				string;
	alphaIdentifier?:	number;
	displayInfo?: {
		colorSpace:			number;
		colorComponents:	number[];
		opacity:			number;
	};
	quickMask?: {
		channelId:		number;
		initiallyEmpty:	boolean;
	};
};

// a guide: a line across the picture at a place along one of its edges (a horizontal one at a y, a vertical one at an x), in pixels
export interface Guide {
	at:			number;
	horizontal:	boolean;
}

export class PSD extends Image {
	// which of its channels is the transparency of the merged picture (its plane A), if one is
	transparency?: number;

	constructor(public psd: PSDSpec) {
		const width = psd.width, height = psd.height;
		super('2d', width, height);

		const {depth}	= psd, pixels = new bin.stream(psd.body).read(Pixels, {width, height: height * psd.channels, depth});
		const planeNames = Planes[psd.colorMode];
		let samples: Promise<Samples> | undefined;
		const channel = (i: number) => async () => (await (samples ??= channelSamples(pixels, width, height * psd.channels, depth))).subarray(width * height * i, width * height * (i + 1));

		for (let i = 0; i < planeNames.length && i < psd.channels; i++)
			this.planes[planeNames[i]] = {width, height, array: depthArray(depth), linear: depthLinear(depth), getPixels: channel(i)};

		// The channels after the colour ones: the first is the picture's transparency when the layer count says so (it is negative, as
		// Photoshop writes it), or when the file names none of them (as writers that keep no channels of their own write transparency);
		// the rest are channels it keeps (see Channel), whose colour shows how selected a pixel is, or how much ink it has
		const named		= this.resource('UNICODEALPHANAMES') ?? this.resource('ALPHANAMES');
		const display	= (this.resource('DISPLAYINFO2') ?? this.resource('DISPLAYINFO'))?.records;
		const first		= planeNames.length;
		this.transparency = first < psd.channels && ((psd.layerAndMaskInfo?.layerInfo?.count ?? 0) < 0 || !named) ? first : undefined;
		if (this.transparency !== undefined)
			this.planes.A = {width, height, array: depthArray(depth), linear: depthLinear(depth), getPixels: channel(first)};

		const kept: Channel[] = [];
		for (let i = first + (this.transparency !== undefined ? 1 : 0); i < psd.channels; i++) {
			const k = i - first, shown = display?.[k];
			// (Photoshop keeps a channel as it shows it alone, grey: so dark where selected when its colour shows what is, and dark where there is ink)
			const flipped = shown?.kind === 'selected' || shown?.kind === 'spot';
			kept.push({
				name:		named?.names?.[k] ?? `Alpha ${kept.length + 1}`,
				spot:		shown?.kind === 'spot' || undefined,
				colour:		shown && shown.colorSpace === 0 ? [shown.colorComponents[0] / 65535, shown.colorComponents[1] / 65535, shown.colorComponents[2] / 65535] : undefined,
				opacity:	shown && shown.opacity / 100,
				inverted:	shown?.kind === 'selected' || undefined,
				getPixels:	async (array = Uint8Array) => {
					const values = await channel(i)(), max = sampleMax(values);
					const amounts = flipped ? values.map(v => max - v) : values;
					return toArray({plane: 'A', width, height, pixels: amounts}, array).pixels;
				},
			});
		}
		if (kept.length)
			this.channels = kept;

		if (this.psd.colorModeData)
			this.unpalette = i => [this.psd.colorModeData!.r[i], this.psd.colorModeData!.g[i], this.psd.colorModeData!.b[i]];
	}

	private resource<K extends ImageResource['id']>(id: K) {
		return this.psd.imageResources.find((r): r is Extract<ImageResource, {id: K}> => r.id === id);
	}

	// the guides the file has (from its grid and guides resource)
	guides(): Guide[] {
		return this.resource('GRIDGUIDES')?.guides.map(g => ({at: g.location / 32, horizontal: g.horizontal})) ?? [];
	}

	getCompositeChannelInfo(channel: number): PSDCompositeChannelInfo | undefined {
		if (channel < 0 || channel >= this.psd.channels)
			return;

		const planeNames	= Planes[this.psd.colorMode];
		if (channel < planeNames.length)
			return {kind: 'color', name: planeNames[channel]};

		const extraIndex	= channel - planeNames.length;
		const quickMask		= this.resource('QUICKMASK');
		const isQuickMask	= quickMask?.channelId === extraIndex || quickMask?.channelId === channel;
		const display		= (this.resource('DISPLAYINFO2') ?? this.resource('DISPLAYINFO'))?.records?.[extraIndex];

		return {
			kind:				channel === this.transparency ? 'transparency' : isQuickMask ? 'quickMask' : display?.kind ?? 'extra',
			name:				(this.resource('UNICODEALPHANAMES') ??  this.resource('ALPHANAMES'))?.names?.[extraIndex],
			alphaIdentifier:	this.resource('ALPHAIDENT')?.identifiers?.[extraIndex],
			displayInfo:		display,
			quickMask:			isQuickMask ? quickMask : undefined,
		};
	}

	getLayer(layer: number|string) {
		const layerInfo = this.psd.layerAndMaskInfo?.layerInfo;
		if (!layerInfo)
			return undefined;

		const layers = layerInfo.layers;
		let offset = 0;

		if (typeof layer === 'string') {
			for (const i of layers) {
				for (const channel of i.channelInfo)
					offset += channel.length;
				if (i.extraData.name === layer)
					return new PSDLayerImage(i, layerInfo.imageData.subarray(offset), this);
			}
		} else if (layer >= 0 && layer < layers.length) {
			for (let i = 0; i < layer; i++) {
				for (const channel of layers[i].channelInfo)
					offset += channel.length;
			}

			return new PSDLayerImage(layers[layer], layerInfo.imageData.subarray(offset), this);
		}
		return undefined;
	}

	async getPixels(options: Options): Promise<Result> {
		if (options.layer !== undefined) {
			const layer = this.getLayer(options.layer);
			if (!layer)
				throw new Error(`Layer ${options.layer} not found`);
			return layer.getPixels(options);
		}
		return toArray(await getPixels(this, options, this.unpalette), options.array);
	}

	static async load(data: Uint8Array): Promise<PSD> {
		return new PSD(bin.read(new bin.stream(data), PSDSpec));
	}

	// A PSD of the image as it is: its palette indices, grey or colour, with alpha if it has any. If it has layers (see
	// Image.getLayer, and LayerInfo for how each is placed and shown) they are written too, and the image is then the
	// merged picture of them. Guides the image has (a `guides` field of Guide[]) are written as well.
	// The image and its layers at 8 bits, 16 where the image has more than 8, or 32 (floats) where it is linear
	static async save(image: Image, progress?: Progress): Promise<Uint8Array> {
		let layers = 0;
		while (image.getLayer(layers))
			layers++;
		// (a picture with transparency and channels of its own is written as one layer, as Photoshop has it: in a file of no layers it takes the
		// transparency for one of the channels)
		const kept		= image.channels ?? [];
		const alone		= !layers && kept.length > 0 && ownPlane(image).endsWith('A');
		const list		= alone ? [image as LayerImage] : Array.from({length: layers}, (_, i) => image.getLayer(i)!);
		const layered	= list.length > 0;
		const {plane, width, height, pixels, palette} = await saveable(image, layered ? ['RGB', 'RGBA'] : ['I', 'Y', 'YA', 'RGB', 'RGBA'], {deep: true, float: true});
		const depth = pixels instanceof Float32Array ? 32 : pixels instanceof Uint16Array ? 16 : 8;
		const array = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8Array;
		// a channel's samples at that depth, coded: bytes in run lengths, deeper ones big-endian and zipped
		const code = (samples: ArrayLike<number>, width: number, height: number) => depth === 8
			? codePixelsAsync(Uint8Array.from(samples), width, height, progress)
			: codeDeep(samples, depth);

		// The layer information of an image's layers (its getLayer(0), getLayer(1)... until there are none), bottom first
		const records: LayerRecord[] = [];
		const data: Uint8Array[] = [];
		for (const [index, layer] of list.entries()) {
			await progress?.(index / (list.length + 1));
			const rgba = depth === 32 ? (await linearPixels(layer, 'RGBA')).pixels : (await layer.getPixels({plane: 'RGBA', array})).pixels;

			const {width, height} = layer;
			const channels: {id: number, data: Uint8Array}[] = [];
			for (const id of [-1, 0, 1, 2]) {
				const plane = new array(width * height);
				for (let i = 0, c = id < 0 ? 3 : id; i < plane.length; i++)
					plane[i] = rgba[i * 4 + c];
				await progress?.();
				channels.push({id, data: await code(plane, width, height)});
			}

			// its depth, a channel of its own, as deep as the file is
			if (layer.nearness) {
				const floats = await layer.nearness.getPixels(), plane = new array(width * height), scale = sampleMax(array);
				for (let i = 0; i < plane.length; i++)
					plane[i] = Math.max(0, Math.min(1, floats[i])) * scale;
				await progress?.();
				channels.push({id: DEPTH_CHANNEL, data: await code(plane, width, height)});
			}

			// Its mask, which is a channel of its own, the size of the mask's rectangle; and the parameters of it and the vector mask. With
			// parameters and no mask, the mask data is as Photoshop has it for a vector mask alone: one drawn from it (flag 8), with no pixels.
			const mask = layer.mask;
			const which = (mask?.density !== undefined ? 1 : 0) | (mask?.feather !== undefined ? 2 : 0) | (layer.vectorMaskDensity !== undefined ? 4 : 0) | (layer.vectorMaskFeather !== undefined ? 8 : 0);
			const parameters = which ? {which, density: mask?.density, feather: mask?.feather, vectorDensity: layer.vectorMaskDensity, vectorFeather: layer.vectorMaskFeather} : undefined;
			let layerMaskData;
			if (mask || parameters) {
				const pixels = mask && mask.width && mask.height ? await mask.getPixels() : undefined;
				const scale = sampleMax(array) / 255;
				channels.push({id: -2, data: pixels
					? await code(Array.from(pixels, v => v * scale), mask!.width, mask!.height)
					: codePixels(new Uint8Array(0), 0, 0)});

				layerMaskData = {
					top:		mask?.top ?? 0,
					left:		mask?.left ?? 0,
					bottom:		(mask?.top ?? 0) + (pixels ? mask!.height : 0),
					right:		(mask?.left ?? 0) + (pixels ? mask!.width : 0),
					default:	mask?.default ?? 255,
					flags:		(mask ? (mask.unlinked ? 1 : 0) | (mask.disabled ? 2 : 0) | (mask.inverted ? 4 : 0) : 8) | (parameters ? 16 : 0),
					parameters,
					real:		undefined,
					padding:	undefined,
				};
			}

			const top = layer.top ?? 0, left = layer.left ?? 0;
			records.push({
				top, left,
				bottom:			top + height,
				right:			left + width,
				channelInfo:	channels.map(c => ({id: c.id, length: c.data.length})),
				blendSig:		'8BIM',
				blendMode:		(layer.blendMode ?? 'norm').padEnd(4).slice(0, 4),
				opacity:		Math.round(Math.max(0, Math.min(1, layer.opacity ?? 1)) * 255),
				clipping:		layer.clipped ?? false,
				flags:			8 | (layer.visible === false ? 2 : 0),	// bit 3: pixel data irrelevant to appearance (as Photoshop writes it); bit 1: hidden
				filler:			0,
				extraData: {
					layerMaskData,
					layerBlendingRanges:	new Uint8Array(0),
					name:					layer.name ?? `Layer ${index + 1}`,
					blocks:					(layer as LayerImage & {blocks: LayerBlocks}).blocks ?? {},
				},
			});
			data.push(...channels.map(c => c.data));
		}

		// (the merged picture's transparency, in a file of layers, is said to be by a negative count)
		const transparent	= layered && plane === 'RGBA';
		const layerInfo		= records.length ? {count: transparent ? -records.length : records.length, layers: records, imageData: bin.typedArray.concatenate(data)} : undefined;

		await progress?.(list.length / (list.length + 1));
		// the merged picture's channels, and after them those it keeps, as deep (each as Photoshop keeps it: as it shows it alone, grey)
		const own		= pixels.length / (width * height), max = sampleMax(array);
		const planes	= planar(pixels, own);
		const extra		= await Promise.all(kept.map(async c => {
			const values = await c.getPixels(array), flipped = c.spot || c.inverted;
			return flipped ? values.map(v => max - v) : values;
		}));
		const channels	= own + extra.length;
		const all		= new array(width * height * channels);
		all.set(planes);
		extra.forEach((values, i) => all.set(values, (own + i) * width * height));
		const merged	= await code(all, width, height * channels);

		// What the channels after the colour ones are called and how each is shown: the transparency first (if it is said to be), and those kept
		const named = [
			...transparent ? [{name: 'Transparency', id: 0, kind: 'masked' as const, colour: [1, 0, 0], opacity: 1}] : [],
			...kept.map((c, i) => ({name: c.name, id: 10 + i, kind: c.spot ? 'spot' as const : c.inverted ? 'selected' as const : 'masked' as const, colour: c.colour ?? [1, 0, 0], opacity: c.opacity ?? 0.5})),
		];
		const resource = <T>(id: string, value: T) => ({signature: '8BIM', id, name: '', ...value});
		const table		= (k: number) => Uint8Array.from({length: 256}, (_, i) => palette?.[i]?.[k] ?? 0);
		const guides	= (image as Image & {guides?: Guide[]}).guides;
		const s = new bin.growingStream();
		bin.write(s, PSDSpec, {
			version:			1,
			reserved:			new Uint8Array(6),
			channels, height, width,
			depth,
			colorMode:			plane === 'I' ? 'Indexed' : plane === 'Y' || plane === 'YA' ? 'Grayscale' : 'RGB',
			colorModeData:		palette && {r: table(0), g: table(1), b: table(2)},
			imageResources:		[
				...guides?.length ? [resource('GRIDGUIDES', {version: 1, gridH: 576, gridV: 576,
					guides: guides.map(g => ({location: Math.round(g.at * 32), horizontal: g.horizontal})),
				})] : [],
				...named.length ? [
					resource('ALPHANAMES', {names: named.map(n => n.name)}),
					resource('UNICODEALPHANAMES', {names: named.map(n => n.name)}),
					resource('ALPHAIDENT', {identifiers: named.map(n => n.id)}),
					resource('DISPLAYINFO2', {version: 1, records: named.map(n => ({
						colorSpace: 0, colorComponents: [...n.colour.map(v => Math.round(Math.max(0, Math.min(1, v)) * 65535)), 0], opacity: Math.round(n.opacity * 100), kind: n.kind,
					}))}),
				] : [],
			] as ImageResource[],
			layerAndMaskInfo:	layerInfo && {layerInfo, globalLayerMaskInfo: undefined},
			body:				merged,
		});
		return s.terminate();
	}
}
