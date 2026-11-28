import * as bin from '@isopodlabs/binary';
import {Image, Samples, HeifConversion, Options, Result, toArray, sampleMax} from './common.js';
import * as hevc from './hevc.js';

const u8	= bin.UINT8;
const u16	= bin.UINT16_BE;
const u32	= bin.UINT32_BE;
const i32	= bin.INT32_BE;
const FourCC = bin.String(4, 'latin1');

//-----------------------------------------------------------------------------
// boxes
//-----------------------------------------------------------------------------

// a box: its type, and what it holds as `bodies` has it for that type (as bytes for any other)
function Box<const T extends Record<string, bin.Type>>(bodies: T) {
	const body = (length: bin.interop.TypeX<number | bigint>) => ({_: bin.Merge(bin.Size(length, bin.Switch('type', {default: {data: bin.Remainder}, ...bodies})))});
	// (a size of 1 has a 64-bit one after the type, and 0 is to the end)
	return bin.Steps({size: u32, type: FourCC}).next(box => body(
		box.size === 1 ? bin.as(bin.UINT64_BE, v => Number(v) - 16) : box.size ? box.size - 8 : (s: bin._stream) => s.remaining()!
	));
}
// the boxes of the types in `bodies`, gathered by type ({iinf: [...], iloc: [...]}), any other skipped
function Boxes<const T extends Record<string, bin.Type>>(bodies: T) {
	// (each type's body read as a list of one, which merging adds to; Object.fromEntries can't keep the keys' types)
	const gathered = Object.fromEntries(Object.entries(bodies).map(([type, body]) => [type, {[type]: bin.Array(1, body)}])) as unknown as {[K in keyof T]: {[P in K]: bin.TypeT<bin.ReadType<T[K]>[]>}};
	return bin.RemainingRepeat(Box({default: {}, ...gathered}));
}
// the first box of a type
const find = <B extends {type: string}, K extends string>(boxes: B[], type: K) => boxes.find((b): b is Extract<B, {type: K}> => b.type === type);

const FullBox = {
	version:	u8,
	flags:		bin.UINT(24, true),
};
// 16 bits in a full box of a version before `from`, 32 in later ones
const byVersion = (box: {version: number}, from: number) => box.version >= from ? u32 : u16;

const NCLX = {
	primaries:	u16,
	transfer:	u16,
	matrix:		u16,
	fullRange:	bin.as(u8, v => !!(v & 0x80)),
};
type NCLX = bin.ReadType<typeof NCLX>;

const PropertyBox = Box({
	hvcC: {
		profile:	bin.Buffer(16),		// version, profile, compatibility, constraints, level, segmentation and parallelism
		chroma:		bin.as(u8, v => v & 3),
		bitDepth:	bin.as(u8, v => (v & 7) + 8),
		bitDepthC:	bin.as(u8, v => (v & 7) + 8),
		frameRate:	u16,
		lengthSize:	bin.as(u8, v => (v & 3) + 1),		// of the length of each NAL unit in the item's data
		arrays:		bin.Array(u8, {
			type:	u8,
			nals:	bin.Array(u16, bin.Buffer(u16)),
		}),
	},
	ispe: {
		...FullBox,
		width:		u32,
		height:		u32,
	},
	clap: {
		widthN:		u32,
		widthD:		u32,
		heightN:	u32,
		heightD:	u32,
		horizOffN:	i32,
		horizOffD:	u32,
		vertOffN:	i32,
		vertOffD:	u32,
	},
	irot: {
		angle:		bin.as(u8, v => v & 3),		// anticlockwise, in quarter turns
	},
	imir: {
		axis:		bin.as(u8, v => v & 1),
	},
	colr: {
		colourType:	FourCC,
		_:			bin.Switch('colourType', {nclx: NCLX, prof: {icc: bin.Remainder}, rICC: {icc: bin.Remainder}}),
	},
	auxC: {
		...FullBox,
		auxType:	bin.NullTerminatedString('utf8'),
	},
});
type Property = bin.ReadType<typeof PropertyBox>;

const ItemInfoEntry = Box({
	// (an item type from version 2 on)
	infe: bin.Steps(FullBox).next(box => ({
		item:		byVersion(box, 3),
		protection:	u16,
		itemType:	box.version >= 2 ? FourCC : bin.Const(''),
	})),
});

// from one item to others
const Reference = (id: bin.TypeT<number>) => ({
	from:	id,
	to:		bin.Array(u16, id),
});

const MetaBoxes = Boxes({
	pitm: bin.Steps(FullBox).next(box => ({
		item:		byVersion(box, 1),
	})),
	iinf: bin.Steps(FullBox).next(box => ({
		entries:	bin.Array(byVersion(box, 1), ItemInfoEntry),
	})),
	iloc: bin.Steps({...FullBox, sizes: u16}).next(box => {
		// a base, offset, length or index: as many bytes (0, 4 or 8) as a nibble of sizes says
		const sized = (bytes: number) => bin.Switch(bytes, {0: bin.Const(0), 4: u32, 8: bin.as(bin.UINT64_BE, Number)});
		return {
			items:	bin.Array(byVersion(box, 2), {
				item:		byVersion(box, 2),
				method:		box.version ? bin.as(u16, v => v & 15) : bin.Const(0),	// 0 in the file, 1 in idat
				dataRef:	u16,
				base:		sized((box.sizes >> 4) & 15),
				extents:	bin.Array(u16, {
					index:	sized(box.version ? box.sizes & 15 : 0),
					offset:	sized(box.sizes >> 12),
					length:	sized((box.sizes >> 8) & 15),		// 0 for to the end
				}),
			}),
		};
	}),
	iref: bin.Steps(FullBox).next(box => {
		const ref = Reference(byVersion(box, 1));
		return {refs: bin.RemainingArray(Box({dimg: ref, auxl: ref, thmb: ref, cdsc: ref, prem: ref, base: ref, default: ref}))};
	}),
	idat: {
		data:		bin.Remainder,
	},
	// the properties, then which of them each item has
	iprp: bin.Steps({
		ipco:		Box({ipco: {properties: bin.RemainingArray(PropertyBox)}}),
	}).next(iprp => {
		const properties = iprp.ipco.type === 'ipco' ? iprp.ipco.properties : [];
		return {_: bin.Merge(Boxes({ipma: bin.Steps(FullBox).next(box => {
			// a property by its 1-based index (0 for none), the top bit saying whether it is essential
			const [index, essential] = box.flags & 1 ? [u16, 0x8000] : [u8, 0x80];
			return {
				entries:	bin.Array(u32, {
					item:		byVersion(box, 1),
					properties:	bin.Array(u8, bin.as(index,
						v => ({essential: !!(v & essential), property: properties[(v & (essential - 1)) - 1] as Property | undefined}),
						a => (a.essential ? essential : 0) | (a.property ? properties.indexOf(a.property) + 1 : 0)
					)),
				}),
			};
		})}))};
	}),
});

const FileType = {
	major:		FourCC,
	minor:		u32,
	compatible:	bin.RemainingArray(FourCC),
};

const HeifFile = Boxes({
	ftyp:	FileType,
	meta: {
		...FullBox,
		boxes:	MetaBoxes,
	},
});

const ImageGrid = bin.Steps({
	version:	u8,
	flags:		u8,
	rows:		bin.as(u8, v => v + 1),
	columns:	bin.as(u8, v => v + 1),
}).next(grid => ({
	width:		grid.flags & 1 ? u32 : u16,
	height:		grid.flags & 1 ? u32 : u16,
}));

//-----------------------------------------------------------------------------
// items
//-----------------------------------------------------------------------------

interface Item {
	id:			number;
	type:		string;
	data:		() => Uint8Array;
	props:		Property[];					// in the order they apply
	refs:		Record<string, number[]>;	// the items it refers to, by reference type
}

function readItems(data: Uint8Array) {
	const meta		= bin.read(new bin.stream(data), HeifFile).meta?.[0].boxes;
	if (!meta)
		throw new Error('HEIF: no meta box');
	const items		= new Map<number, Item>();
	const item		= (id: number) => items.get(id) ?? items.set(id, {id, type: '', data: () => new Uint8Array(0), props: [], refs: {}}).get(id)!;

	for (const infe of meta.iinf?.[0].entries ?? []) {
		if (infe.type === 'infe')
			item(infe.item).type = infe.itemType;
	}

	const idat = meta.idat?.[0].data;
	for (const loc of meta.iloc?.[0].items ?? []) {
		if (loc.method && loc.method > 1)
			throw new Error('HEIF: item data in other items is not supported');
		const source = loc.method ? idat! : data, extents = loc.extents.map(e => ({offset: loc.base + e.offset, length: e.length}));
		item(loc.item).data = () => extents.length === 1
			? source.subarray(extents[0].offset, extents[0].length ? extents[0].offset + extents[0].length : source.length)
			: bin.typedArray.concatenate(extents.map(e => source.subarray(e.offset, e.offset + e.length)));
	}

	for (const ref of meta.iref?.[0].refs ?? [])
		(item(ref.from).refs[ref.type] ??= []).push(...ref.to);

	for (const ipma of meta.iprp?.[0].ipma ?? []) {
		for (const entry of ipma.entries)
			item(entry.item).props.push(...entry.properties.flatMap(a => a.property ? [a.property] : []));
	}

	const pitm = meta.pitm?.[0], primary = pitm && items.get(pitm.item);
	if (!primary)
		throw new Error('HEIF: no primary item');
	return {items, primary};
}

const prop = <K extends Property['type']>(item: Item, type: K) => find(item.props, type);

//-----------------------------------------------------------------------------
// decoding
//-----------------------------------------------------------------------------

// an item's coded or derived picture, before its transformations
function decodeItem(items: Map<number, Item>, item: Item): hevc.Picture {
	switch (item.type) {
		case 'hvc1': {
			const config = prop(item, 'hvcC');
			if (!config)
				throw new Error('HEIF: an HEVC item has no configuration');
			const nals = config.arrays.flatMap(a => a.nals), data = item.data(), {lengthSize} = config;
			for (let i = 0; i < data.length;) {
				const length = data.subarray(i, i + lengthSize).reduce((a, b) => a * 256 + b, 0);
				nals.push(data.subarray(i + lengthSize, i + lengthSize + length));
				i += lengthSize + length;
			}
			return hevc.decode(nals);
		}
		case 'grid': {
			const {rows, columns, width, height} = bin.read(new bin.stream(item.data()), ImageGrid);
			const tiles = (item.refs.dimg ?? []).map(id => decodeItem(items, items.get(id)!));
			if (tiles.length !== rows * columns)
				throw new Error('HEIF: a grid has the wrong number of tiles');
			const first = tiles[0], sx = first.chroma === 1 || first.chroma === 2 ? 1 : 0, sy = first.chroma === 1 ? 1 : 0;
			const planes = first.planes.map((_, c) => {
				const w = c ? (width + sx) >> sx : width, h = c ? (height + sy) >> sy : height;
				const out = new Uint16Array(w * h);
				tiles.forEach((tile, i) => {
					const tw = c ? tile.width >> sx : tile.width, th = c ? tile.height >> sy : tile.height;
					const x0 = (i % columns) * tw, y0 = Math.floor(i / columns) * th;
					for (let y = 0; y < th && y0 + y < h; y++)
						out.set(tile.planes[c].subarray(y * tw, y * tw + Math.min(tw, w - x0)), (y0 + y) * w + x0);
				});
				return out;
			});
			return {...first, width, height, planes};
		}
		case 'iden':
			return withTransforms(items, items.get(item.refs.dimg[0])!);
		default:
			throw new Error(`HEIF: ${item.type} items are not supported`);
	}
}

// the picture an item shows, with its transformations applied (crop, rotation and mirroring, in the order they're listed)
function withTransforms(items: Map<number, Item>, item: Item): hevc.Picture {
	let picture = decodeItem(items, item);
	for (const p of item.props)
		picture = transform(picture, p) ?? picture;
	return picture;
}

// a picture with any of its planes transformed by property p
function transform(picture: hevc.Picture, p: Property): hevc.Picture | undefined {
	const sx = picture.chroma === 1 || picture.chroma === 2 ? 1 : 0, sy = picture.chroma === 1 ? 1 : 0;
	const map = (width: number, height: number, from: (x: number, y: number, sx: number, sy: number) => [number, number]) => ({
		...picture, width, height,
		planes: picture.planes.map((plane, c) => {
			const csx = c ? sx : 0, csy = c ? sy : 0, w = (width + csx) >> csx, h = (height + csy) >> csy;
			const stride = (picture.width + csx) >> csx;
			const out = new Uint16Array(w * h);
			for (let y = 0; y < h; y++) {
				for (let x = 0; x < w; x++) {
					const [fx, fy] = from(x, y, csx, csy);
					out[y * w + x] = plane[fy * stride + fx];
				}
			}
			return out;
		}),
	});
	const {width, height} = picture;
	switch (p.type) {
		case 'clap': {
			const cw = Math.round(p.widthN / p.widthD), ch = Math.round(p.heightN / p.heightD);
			const left = Math.round(p.horizOffN / p.horizOffD + (width - 1) / 2 - (cw - 1) / 2);
			const top = Math.round(p.vertOffN / p.vertOffD + (height - 1) / 2 - (ch - 1) / 2);
			return map(cw, ch, (x, y, sx, sy) => [x + (left >> sx), y + (top >> sy)]);
		}
		case 'irot':
			switch (p.angle) {
				case 1:		return map(height, width, (x, y, sx) => [((width + sx) >> sx) - 1 - y, x]);
				case 2:		return map(width, height, (x, y, sx, sy) => [((width + sx) >> sx) - 1 - x, ((height + sy) >> sy) - 1 - y]);
				case 3:		return map(height, width, (x, y, _sx, sy) => [y, ((height + sy) >> sy) - 1 - x]);
				default:	return undefined;
			}
		case 'imir':
			// (as libheif reads it: 1 for left to right, 0 top to bottom)
			return p.axis
				? map(width, height, (x, y, sx) => [((width + sx) >> sx) - 1 - x, y])
				: map(width, height, (x, y, _sx, sy) => [x, ((height + sy) >> sy) - 1 - y]);
	}
}

// the size an item shows at, without decoding it
function itemSize(items: Map<number, Item>, item: Item): {width: number, height: number} {
	let size = prop(item, 'ispe') ?? (item.type === 'iden' ? itemSize(items, items.get(item.refs.dimg[0])!) : {width: 0, height: 0});
	for (const p of item.props) {
		if (p.type === 'clap')
			size = {width: Math.round(p.widthN / p.widthD), height: Math.round(p.heightN / p.heightD)};
		else if (p.type === 'irot' && p.angle & 1)
			size = {width: size.height, height: size.width};
	}
	return size;
}

// the first coded item an item is made from
function codedItem(items: Map<number, Item>, item: Item): Item {
	return item.type === 'hvc1' ? item : codedItem(items, items.get(item.refs.dimg?.[0])!);
}

//-----------------------------------------------------------------------------
// colour
//-----------------------------------------------------------------------------

const f32 = Math.fround;

// Kr and Kb of a matrix (the ones derived from colour primaries for 12 and 13), as libheif has them
function lumaWeights(matrix: number, primaries: number): [number, number] {
	if (matrix === 12 || matrix === 13) {
		const p = PRIMARIES[primaries];
		if (p) {
			const [rx, ry, gx, gy, bx, by, wx, wy] = p.map(f32);
			const zr = f32(1 - f32(rx + ry)), zg = f32(1 - f32(gx + gy)), zb = f32(1 - f32(bx + by)), zw = f32(1 - f32(wx + wy));
			const mul = (a: number, b: number) => f32(a * b), sub = (a: number, b: number) => f32(a - b), add = (a: number, b: number) => f32(a + b);
			const denom = mul(wy, add(add(mul(rx, sub(mul(gy, zb), mul(by, zg))), mul(gx, sub(mul(by, zr), mul(ry, zb)))), mul(bx, sub(mul(ry, zg), mul(gy, zr)))));
			if (denom) {
				const kr = f32(mul(ry, add(add(mul(wx, sub(mul(gy, zb), mul(by, zg))), mul(wy, sub(mul(bx, zg), mul(gx, zb)))), mul(zw, sub(mul(gx, by), mul(bx, gy))))) / denom);
				const kb = f32(mul(by, add(add(mul(wx, sub(mul(ry, zg), mul(gy, zr))), mul(wy, sub(mul(gx, zr), mul(rx, zg)))), mul(zw, sub(mul(rx, gy), mul(gx, ry))))) / denom);
				return [kr, kb];
			}
		}
	}
	return (KR_KB[matrix] ?? [0.299, 0.114]).map(f32) as [number, number];
}
const KR_KB: Record<number, [number, number]> = {1: [0.2126, 0.0722], 4: [0.30, 0.11], 5: [0.299, 0.114], 6: [0.299, 0.114], 7: [0.212, 0.087], 9: [0.2627, 0.0593], 10: [0.2627, 0.0593]};
const PRIMARIES: Record<number, number[]> = {
	1:	[0.640, 0.330, 0.300, 0.600, 0.150, 0.060, 0.3127, 0.3290],
	4:	[0.67, 0.33, 0.21, 0.71, 0.14, 0.08, 0.310, 0.316],
	5:	[0.64, 0.33, 0.29, 0.60, 0.15, 0.06, 0.3127, 0.3290],
	6:	[0.630, 0.340, 0.310, 0.595, 0.155, 0.070, 0.3127, 0.3290],
	7:	[0.630, 0.340, 0.310, 0.595, 0.155, 0.070, 0.3127, 0.3290],
	8:	[0.681, 0.319, 0.243, 0.692, 0.145, 0.049, 0.310, 0.316],
	9:	[0.708, 0.292, 0.170, 0.797, 0.131, 0.046, 0.3127, 0.3290],
	10:	[1, 0, 0, 1, 0, 0, 1 / 3, 1 / 3],
	11:	[0.680, 0.320, 0.265, 0.690, 0.150, 0.060, 0.314, 0.351],
	12:	[0.680, 0.320, 0.265, 0.690, 0.150, 0.060, 0.3127, 0.3290],
	22:	[0.630, 0.340, 0.295, 0.605, 0.155, 0.077, 0.3127, 0.3290],
};

const clamp = (lo: number, hi: number, v: number) => v < lo ? lo : v > hi ? hi : v;

// how libheif makes RGB of a colour picture of this chroma format and depth (with alpha of its depth)
function conversion(chroma: number, bitDepth: number, {matrix, primaries, fullRange}: {matrix: number, primaries: number, fullRange: boolean}, alphaDepth: number): HeifConversion {
	const [kr, kb] = lumaWeights(matrix, primaries);
	const rCr = f32(2 * f32(1 - kr)), bCb = f32(2 * f32(1 - kb));
	const gCb = f32(f32(f32(2 * kb) * f32(1 - kb)) / f32(f32(kb + kr) - 1));
	const gCr = f32(f32(f32(2 * kr) * f32(1 - kr)) / f32(f32(kb + kr) - 1));
	const lround = (v: number) => Math.sign(v) * Math.round(Math.abs(f32(256 * v)));
	// (8-bit 4:2:0 in full range has a conversion of its own, in 8.8 fixed point)
	const fixed = bitDepth === 8 && chroma === 1 && fullRange && ![0, 8, 11, 14].includes(matrix);
	return {
		matrix, fullRange, bitDepth, alphaDepth,
		shift:	[chroma === 1 || chroma === 2 ? 1 : 0, chroma === 1 ? 1 : 0],
		floats:	[rCr, gCb, gCr, bCb],
		...fixed ? {fixed: [lround(rCr), lround(gCb), lround(gCr), lround(bCb)]} : {},
	};
}

// the RGB of a colour picture, `channels` to a pixel (the fourth its alpha, or opaque): in bytes, or (deeper than 8 bits) 16 bits;
// as libheif converts by default, each pixel taking the chroma sample it is in
function toRgb(picture: hevc.Picture, {matrix, fullRange, bitDepth, shift: [sx, sy], floats: [rCr, gCb, gCr, bCb], fixed}: HeifConversion, channels: number, alpha?: hevc.Picture): Samples {
	const {width, height} = picture, n = width * height, cw = (width + sx) >> sx;
	const [Y, Cb, Cr] = picture.planes;
	const max = (1 << bitDepth) - 1, half = 1 << (bitDepth - 1), offset = 16 << (bitDepth - 8);
	const out = bitDepth > 8 ? new Uint16Array(n * channels) : new Uint8Array(n * channels);
	const scale = bitDepth > 8 ? 65535 / max : 1, alphaScale = alpha ? (bitDepth > 8 ? 65535 : 255) / ((1 << alpha.bitDepth) - 1) : 0;
	const put = (i: number, v: number) => out[i] = scale === 1 ? v : Math.round(v * scale);
	const toInt = (v: number) => clamp(0, max, Math.trunc(f32(v + 0.5)));
	const fma = (a: number, b: number, c: number) => f32(a * b + c);
	const yScale = f32(1.1689), cScale = f32(1.1429);
	const [rCrI, gCbI, gCrI, bCbI] = fixed ?? [0, 0, 0, 0];

	for (let y = 0, i = 0; y < height; y++) {
		const row = (y >> sy) * cw;
		for (let x = 0; x < width; x++, i++) {
			const j = i * channels, c = row + (x >> sx);
			if (matrix === 0) {
				const expand = (v: number, k: number) => fullRange ? v : toInt(f32(f32(v - offset) * k));
				put(j, expand(Cr[c], cScale));
				put(j + 1, expand(Y[i], yScale));
				put(j + 2, expand(Cb[c], cScale));
			} else if (matrix === 8) {
				const yv = Y[i], cb = Cb[c] - half, cr = Cr[c] - half;
				put(j, clamp(0, max, yv - cb + cr));
				put(j + 1, clamp(0, max, yv + cb));
				put(j + 2, clamp(0, max, yv - cb - cr));
			} else if (fixed) {
				const yv = Y[i], cb = Cb[c] - 128, cr = Cr[c] - 128;
				put(j, clamp(0, 255, yv + ((rCrI * cr + 128) >> 8)));
				put(j + 1, clamp(0, 255, yv + ((gCbI * cb + gCrI * cr + 128) >> 8)));
				put(j + 2, clamp(0, 255, yv + ((bCbI * cb + 128) >> 8)));
			} else {
				let yv = Y[i], cb = Cb[c] - half, cr = Cr[c] - half;
				if (!fullRange) {
					yv	= f32(f32(yv - offset) * yScale);
					cb	= f32(cb * cScale);
					cr	= f32(cr * cScale);
				}
				put(j, toInt(fma(rCr, cr, yv)));
				put(j + 1, toInt(fma(gCr, cr, fma(gCb, cb, yv))));
				put(j + 2, toInt(fma(bCb, cb, yv)));
			}
			if (channels === 4)
				out[j + 3] = alpha ? Math.round(alpha.planes[0][i] * alphaScale) : sampleMax(out);
		}
	}
	return out;
}

//-----------------------------------------------------------------------------
// HEIC
//-----------------------------------------------------------------------------

const BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);
const ALPHA = new Set(['urn:mpeg:hevc:2015:auxid:1', 'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha']);

export class HEIC extends Image {
	icc?:	Uint8Array;		// the colour profile, if it has one
	private decoded?:	{picture: hevc.Picture, alpha?: hevc.Picture};
	private pictures!:	() => {picture: hevc.Picture, alpha?: hevc.Picture};

	// whether data starts as an HEIF file of HEVC pictures does
	static check(data: Uint8Array): boolean {
		if (data.length < 16 || String.fromCharCode(...data.subarray(4, 8)) !== 'ftyp')
			return false;
		const ftyp = bin.read(new bin.stream(data), Box({ftyp: FileType}));
		return ftyp.type === 'ftyp' && [ftyp.major, ...ftyp.compatible].some(b => BRANDS.has(b));
	}

	static load(data: Uint8Array): HEIC {
		const {items, primary} = readItems(data);
		const {width, height} = itemSize(items, primary);
		const coded	= codedItem(items, primary);
		const config = prop(coded, 'hvcC')!;
		const colr	= primary.props.filter(p => p.type === 'colr');
		const nclx	= colr.find((c): c is Extract<typeof c, {colourType: 'nclx'}> => c.colourType === 'nclx');
		const icc	= colr.find(c => c.colourType === 'prof' || c.colourType === 'rICC')?.icc;
		const alphaItem = [...items.values()].find(i => i.refs.auxl?.includes(primary.id) && ALPHA.has(prop(i, 'auxC')?.auxType ?? ''));
		const mono	= config.chroma === 0, deep = config.bitDepth > 8;

		const alphaDepth = alphaItem && prop(codedItem(items, alphaItem), 'hvcC')!.bitDepth;

		// Grey (and alpha) as one plane, each scaled to the depth of the array. Colour as its planes of Y, Cb and Cr (and A), each
		// scaled to the depth of its array, which libheif's arithmetic makes RGB (getPixels)
		const image = new HEIC('2d', width, height, {});
		image.icc		= icc;
		image.pictures	= () => image.decoded ??= {picture: withTransforms(items, primary), alpha: alphaItem && withTransforms(items, alphaItem)};
		const scaled	= (plane: Uint16Array, bits: number) => {
			if (bits <= 8)
				return Uint8Array.from(plane);
			const out = new Uint16Array(plane.length), scale = 65535 / ((1 << bits) - 1);
			for (let i = 0; i < plane.length; i++)
				out[i] = Math.round(plane[i] * scale);
			return out;
		};
		if (mono) {
			const grey = async () => {
				const {picture, alpha} = image.pictures();
				const sources = alpha ? [picture, alpha] : [picture], n = picture.width * picture.height;
				const out = deep ? new Uint16Array(n * sources.length) : new Uint8Array(n * sources.length);
				sources.forEach((p, k) => {
					const scale = (deep ? 65535 : 255) / ((1 << p.bitDepth) - 1);
					for (let i = 0; i < n; i++)
						out[i * sources.length + k] = Math.round(p.planes[0][i] * scale);
				});
				return out;
			};
			image.planes[alphaItem ? 'YA' : 'Y'] = {width, height, array: deep ? Uint16Array : undefined, getPixels: grey};
		} else {
			const colour	= conversion(config.chroma, config.bitDepth, nclx ?? hevc.colourInfo(config.arrays.flatMap(a => a.nals))!, alphaDepth ?? config.bitDepth);
			const [sx, sy]	= colour.shift;
			const plane		= (w: number, h: number, bits: number, samples: () => Uint16Array) => ({width: w, height: h, array: bits > 8 ? Uint16Array : undefined, getPixels: async () => scaled(samples(), bits)});
			image.colour	= {kind: 'heif', ...colour};
			image.planes.Y	= plane(width, height, config.bitDepth, () => image.pictures().picture.planes[0]);
			image.planes.Cb	= plane((width + sx) >> sx, (height + sy) >> sy, config.bitDepth, () => image.pictures().picture.planes[1]);
			image.planes.Cr	= plane((width + sx) >> sx, (height + sy) >> sy, config.bitDepth, () => image.pictures().picture.planes[2]);
			if (alphaItem)
				image.planes.A = plane(width, height, alphaDepth!, () => image.pictures().alpha!.planes[0]);
		}
		return image;
	}

	// (RGB of colour as libheif makes it)
	async getPixels(options: Options): Promise<Result> {
		if (this.colour?.kind !== 'heif' || (options.plane !== 'RGB' && options.plane !== 'RGBA'))
			return super.getPixels(options);
		const {picture, alpha} = this.pictures();
		return toArray({plane: options.plane, width: this.width, height: this.height, pixels: toRgb(picture, this.colour, options.plane === 'RGBA' ? 4 : 3, alpha)}, options.array);
	}
}

// the planes of the primary picture of an HEIF file as the decoder makes them, before any colour conversion
export function decodePrimary(data: Uint8Array): hevc.Picture {
	const {items, primary} = readItems(data);
	return withTransforms(items, primary);
}
