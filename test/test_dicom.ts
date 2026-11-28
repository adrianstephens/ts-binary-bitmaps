import * as assert from 'assert';
import {DICOM, DICOMFrame, DICOMVolume} from '../dist/index';

// DICOM files made here (explicit and implicit VR, a series of slices, a DICOMDIR) read back as they were made: grey through the
// file's window, slices in order along their normal and spaced as their positions are, directory records as their offsets link them

const le16	= (...v: number[]) => new Uint8Array(new Uint16Array(v).buffer);
const le32	= (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
const text	= (s: string, pad = ' ') => new TextEncoder().encode(s.length & 1 ? s + pad : s);
const cat	= (...parts: Uint8Array[]) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
	return out;
};
const LONG = new Set(['OB', 'OW', 'SQ', 'UN', 'UT']);
const tagBytes = (tag: number) => le16(tag >>> 16, tag & 0xffff);
const explicit = (tag: number, vr: string, value: Uint8Array) => cat(tagBytes(tag), text(vr), LONG.has(vr) ? cat(le16(0), le32(value.length)) : le16(value.length), value);
const implicit = (tag: number, _vr: string, value: Uint8Array) => cat(tagBytes(tag), le32(value.length), value);
// explicit VR big endian: the tag, lengths and binary values' bytes the other way round (16-bit values, all these have)
const swap		= (bytes: Uint8Array) => bytes.map((_, i) => bytes[i ^ 1]);
const explicitBE = (tag: number, vr: string, value: Uint8Array) => {
	const v = vr === 'US' || vr === 'OW' ? swap(value) : value;
	return cat(swap(tagBytes(tag)), text(vr), LONG.has(vr) ? cat(le16(0), le32(v.length).reverse()) : swap(le16(v.length)), v);
};
const item		= (body: Uint8Array) => cat(tagBytes(0xfffee000), le32(body.length), body);

type Field = [tag: number, vr: string, value: Uint8Array];
const W = 4, H = 3;

function fields(z: number, pixels: number[], {orientation = '1\\0\\0\\0\\1\\0', photometric = 'MONOCHROME2', signed = 0} = {}): Field[] {
	return [
		[0x00080060, 'CS', text('CT')],
		[0x00200032, 'DS', text(`-10\\-20\\${z}`)],
		[0x00200037, 'DS', text(orientation)],
		[0x00280002, 'US', le16(1)],
		[0x00280004, 'CS', text(photometric)],
		[0x00280010, 'US', le16(H)],
		[0x00280011, 'US', le16(W)],
		[0x00280030, 'DS', text('0.5\\0.75')],
		[0x00280100, 'US', le16(16)],
		[0x00280101, 'US', le16(12)],
		[0x00280103, 'US', le16(signed)],
		[0x00281050, 'DS', text('40')],
		[0x00281051, 'DS', text('400')],
		[0x00281052, 'DS', text('-1024')],
		[0x00281053, 'DS', text('1')],
		[0x7fe00010, 'OW', le16(...pixels)],
	];
}
// the preamble, and the meta group (its length first) naming the transfer syntax
const header = (syntax = '1.2.840.10008.1.2.1') => {
	const group = explicit(0x00020010, 'UI', text(syntax, '\0'));
	return cat(new Uint8Array(128), text('DICM'), explicit(0x00020000, 'UL', le32(group.length)), group);
};
const part10 = (body: Field[]) => cat(header(), ...body.map(f => explicit(...f)));

// values stored are HU + 1024: below the window, its bottom, middle and top, and above it
const HU		= [-1000, -160, 40, 240, 1000, 40, 40, 40, 40, 40, 40, 40];
const stored	= HU.map(v => v + 1024);
const windowed	= [0, 0, 128, 255, 255, 128, 128, 128, 128, 128, 128, 128];

(async () => {
	// explicit VR little endian, through the file's window
	const frame = DICOM.load(part10(fields(0, stored))) as DICOMFrame;
	assert.ok(frame instanceof DICOMFrame);
	assert.deepEqual([frame.width, frame.height, frame.type], [W, H, '2d']);
	assert.deepEqual(Array.from(frame.values()), HU);
	assert.deepEqual(Array.from((await frame.getPixels({plane: 'Y'})).pixels), windowed);
	const rgba = (await frame.getPixels({plane: 'RGBA'})).pixels;
	assert.deepEqual(Array.from(rgba.subarray(8, 16)), [128, 128, 128, 255, 255, 255, 255, 255]);
	const floats = (await frame.getPixels({plane: 'Y', array: Float32Array})).pixels;
	assert.ok(Math.abs(floats[2] - 0.5) < 1e-6, `a float sample is not scaled to 255 (${floats[2]})`);
	console.log('ok   explicit VR, windowed');

	// its values as they are: Hounsfield units, in the 16-bit integers they fit, with the file's window
	const V = frame.planes.V!;
	assert.deepEqual([V.array, V.units, V.window], [Int16Array, 'HU', {min: -160, max: 240}]);
	const values = (await frame.getPixels({plane: 'V', array: V.array})).pixels;
	assert.ok(values instanceof Int16Array);
	assert.deepEqual(Array.from(values), HU);
	console.log('ok   values');

	// implicit VR, with no preamble (as older files are): the same
	const old = DICOM.load(cat(...fields(0, stored).map(f => implicit(...f)))) as DICOMFrame;
	assert.deepEqual(Array.from((await old.getPixels({plane: 'Y'})).pixels), windowed);
	console.log('ok   implicit VR, no preamble');

	// explicit VR big endian (after a little endian meta group): the same
	const big = DICOM.load(cat(header('1.2.840.10008.1.2.2'), ...fields(0, stored).map(f => explicitBE(...f)))) as DICOMFrame;
	assert.deepEqual(Array.from(big.values()), HU);
	assert.deepEqual(Array.from((await big.getPixels({plane: 'Y'})).pixels), windowed);
	console.log('ok   explicit VR, big endian');

	// signed 12 bits in 16 are sign extended; MONOCHROME1 is white at its lowest
	const signed = DICOM.load(part10(fields(0, Array(W * H).fill(0xfff), {signed: 1}))) as DICOMFrame;
	assert.equal(signed.values()[0], -1 - 1024);
	const inverted = DICOM.load(part10(fields(0, stored, {photometric: 'MONOCHROME1'}))) as DICOMFrame;
	// (the middle, half way from either end, is 128 both ways)
	assert.deepEqual(Array.from((await inverted.getPixels({plane: 'Y'})).pixels), windowed.map(v => v === 128 ? v : 255 - v));
	assert.deepEqual([inverted.planes.V?.window, frame.planes.V?.window], [{min: 240, max: -160}, {min: -160, max: 240}]);
	console.log('ok   signed and inverted');

	// a series: out of order, with a scout across it; in order along the normal, 5 apart, all through one window
	const slice = (z: number) => part10(fields(z, stored.map(v => v + z)));
	const volume = DICOM.volume([slice(10), slice(0), part10(fields(0, stored, {orientation: '1\\0\\0\\0\\0\\-1'})), slice(5)]);
	assert.ok(volume instanceof DICOMVolume);
	assert.deepEqual([volume.width, volume.height, volume.depth, volume.type], [W, H, 3, '3d']);
	assert.deepEqual(volume.spacing, [0.75, 0.5, 5]);
	assert.deepEqual(volume.slices.map(s => s.values()[2]), [40, 45, 50]);
	assert.ok(volume.slices.every(s => s.window === volume.slices[0].window));
	const all = await volume.getPixels({plane: 'Y'});
	assert.deepEqual([all.width, all.height], [W, H * 3]);
	assert.deepEqual([volume.planes.V?.array, volume.planes.V?.units, volume.planes.V?.window], [Int16Array, 'HU', {min: -160, max: 240}]);
	const voxels = (await volume.getPixels({plane: 'V', array: Int16Array})).pixels;
	assert.deepEqual([voxels.length, voxels[2], voxels[W * H + 2], voxels[2 * W * H + 2]], [W * H * 3, 40, 45, 50]);
	console.log('ok   series as a volume');

	// a DICOMDIR: patient > study > series > two images, linked by offsets, in a sequence of undefined length
	const records = [
		{type: 'PATIENT', next: -1, lower: 1},
		{type: 'STUDY', next: -1, lower: 2},
		{type: 'SERIES', next: -1, lower: 3, more: [explicit(0x0020000e, 'UI', text('1.2.3', '\0')), explicit(0x00200011, 'IS', text('2')), explicit(0x0008103e, 'LO', text('AXIAL'))]},
		{type: 'IMAGE', next: 4, lower: -1, file: 'DICOM\\A\\1'},
		{type: 'IMAGE', next: -1, lower: -1, file: 'DICOM\\A\\2'},
	];
	const items		= (offsets: number[]) => records.map(r => item(cat(
		explicit(0x00041400, 'UL', le32(r.next < 0 ? 0 : offsets[r.next])),
		explicit(0x00041420, 'UL', le32(r.lower < 0 ? 0 : offsets[r.lower])),
		explicit(0x00041430, 'CS', text(r.type)),
		...r.file ? [explicit(0x00041500, 'CS', text(r.file))] : [],
		...r.more ?? [],
	)));
	const first		= explicit(0x00041200, 'UL', le32(0));
	const start		= header().length + first.length + 12;		// (the sequence's tag, VR and length)
	const sizes		= items(records.map(() => 0)).map(i => i.length);
	const offsets	= sizes.map((_, i) => start + sizes.slice(0, i).reduce((a, b) => a + b, 0));
	const dicomdir	= cat(header(), explicit(0x00041200, 'UL', le32(offsets[0])), tagBytes(0x00041220), text('SQ'), le16(0), le32(0xffffffff), ...items(offsets), tagBytes(0xfffee0dd), le32(0));
	const tree		= DICOM.directory(dicomdir);
	assert.deepEqual(tree.map(r => r.type), ['PATIENT']);
	const series	= tree[0].children[0].children[0];
	assert.deepEqual([series.type, series.data.string('SeriesNumber'), series.data.string('SeriesDescription'), series.data.string('SeriesInstanceUID')], ['SERIES', '2', 'AXIAL', '1.2.3']);
	assert.deepEqual(series.children.map(r => r.file), [['DICOM', 'A', '1'], ['DICOM', 'A', '2']]);
	console.log('ok   DICOMDIR');
})().catch(e => {
	console.error(e);
	process.exit(1);
});
