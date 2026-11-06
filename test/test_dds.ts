import * as assert from 'assert';
import { readFileSync } from 'fs';
import { DDS } from '../dist/dds';

// The pixels of an uncompressed volume are the bytes of the file after its 128 byte header, in the same order

// A DDS of `body` with a legacy header of bit masks [r, g, b, a], or with a DX10 header of `dxgi`
function makeDDS(width: number, height: number, body: Uint8Array, format: {bits: number, masks?: number[], dxgi?: number}, cube = false) {
	const dx10	= format.dxgi !== undefined;
	const out	= new Uint8Array(128 + (dx10 ? 20 : 0) + body.length);
	const dv	= new DataView(out.buffer);
	const u32	= (offset: number, value: number) => dv.setUint32(offset, value >>> 0, true);
	out.set([0x44, 0x44, 0x53, 0x20]);
	u32(4, 124);
	u32(8, 0x100f);								// CAPS | HEIGHT | WIDTH | PITCH | PIXELFORMAT
	u32(12, height);
	u32(16, width);
	u32(20, width * format.bits / 8);
	u32(76, 32);
	if (dx10) {
		u32(80, 0x4);							// FOURCC
		out.set([0x44, 0x58, 0x31, 0x30], 84);	// 'DX10'
		u32(128, format.dxgi!);
		u32(132, 3);							// TEXTURE2D
		u32(140, 1);							// arraySize
	} else {
		const [r, g, b, a] = format.masks!;
		u32(80, 0x40 | (a ? 0x1 : 0));			// RGB | ALPHAPIXELS
		u32(88, format.bits);
		u32(92, r); u32(96, g); u32(100, b); u32(104, a);
	}
	u32(108, 0x1000);
	u32(112, cube ? 0xfe00 : 0);
	out.set(body, 128 + (dx10 ? 20 : 0));
	return out;
}

// the pixels the slow way, through the pixels' bitfields
async function slowPixels(image: DDS, options: Parameters<DDS['getPixels']>[0]) {
	const bytes = (image as any).bytes;
	(image as any).bytes = undefined;
	try {
		return await image.getPixels(options);
	} finally {
		(image as any).bytes = bytes;
	}
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => Buffer.from(a as Uint8Array).equals(Buffer.from(b as Uint8Array));

(async () => {
	for (const name of ['volume-4x4x4.dds', 'volume-64x64x64.dds']) {
		const file		= new Uint8Array(readFileSync(`${__dirname}/${name}`));
		const image		= DDS.load(file);
		const {pixels}	= await image.getPixels({plane: 'RGBA'});

		assert.equal(image.type, '3d');
		assert.ok(Buffer.from(pixels as Uint8Array).equals(file.subarray(128)), `${name}: the pixels are not the file's data`);
		// each layer on its own is its slice of the whole
		const layerBytes = image.width * image.height * 4;
		for (let layer = 0; layer < image.depth; layer++) {
			const one = await image.getPixels({plane: 'RGBA', layer});
			assert.ok(Buffer.from(one.pixels as Uint8Array).equals(Buffer.from(pixels.subarray(layer * layerBytes, (layer + 1) * layerBytes) as Uint8Array)), `${name}: layer ${layer}`);
		}
		console.log(`ok   ${name}`);
	}

	// Whole-byte channels are copied as bytes, which must give what the bitfields do; the first pixel of each is
	// bytes 10, 20, 30, 40 (as many as there are)
	const W = 5, H = 3;
	const formats: {name: string, bits: number, masks?: number[], dxgi?: number, first: number[], fast: boolean}[] = [
		{name: 'A8B8G8R8',			bits: 32, masks: [0xff, 0xff00, 0xff0000, 0xff000000],	first: [10, 20, 30, 40],	fast: true},
		{name: 'A8R8G8B8',			bits: 32, masks: [0xff0000, 0xff00, 0xff, 0xff000000],	first: [30, 20, 10, 40],	fast: true},
		{name: 'X8R8G8B8',			bits: 32, masks: [0xff0000, 0xff00, 0xff, 0],			first: [30, 20, 10, 255],	fast: true},
		{name: 'R8G8B8',			bits: 24, masks: [0xff0000, 0xff00, 0xff, 0],			first: [30, 20, 10, 255],	fast: true},
		{name: 'R5G6B5',			bits: 16, masks: [0xf800, 0x7e0, 0x1f, 0],				first: [16, 129, 82, 255],	fast: false},
		{name: 'R8G8B8A8_UNORM',	bits: 32, dxgi: 28,										first: [10, 20, 30, 40],	fast: true},
		{name: 'B8G8R8A8_UNORM',	bits: 32, dxgi: 87,										first: [30, 20, 10, 40],	fast: true},
		{name: 'B8G8R8X8_UNORM',	bits: 32, dxgi: 88,										first: [30, 20, 10, 255],	fast: true},
	];
	for (const f of formats) {
		const size	= f.bits / 8;
		const body	= Uint8Array.from({length: W * H * size}, (_, i) => i < size ? (i + 1) * 10 : (i * 37) & 255);
		const image	= DDS.load(makeDDS(W, H, body, f));
		assert.equal(!!(image as any).bytes, f.fast, `${f.name}: ${f.fast ? 'not' : ''} copied as bytes`);
		for (const plane of ['RGBA', 'RGB'] as const) {
			const fast = await image.getPixels({plane});
			const slow = await slowPixels(image, {plane});
			assert.equal(fast.pixels.length, W * H * plane.length, `${f.name} ${plane}: length`);
			assert.ok(same(fast.pixels, slow.pixels), `${f.name} ${plane}: not the same as through the bitfields`);
			assert.deepEqual(Array.from(fast.pixels.subarray(0, plane.length)), f.first.slice(0, plane.length), `${f.name} ${plane}: first pixel`);
		}
		console.log(`ok   ${f.name}`);
	}

	// a cube's faces, whole and each on its own
	{
		const body	= Uint8Array.from({length: W * W * 4 * 6}, (_, i) => (i * 13) & 255);
		const image	= DDS.load(makeDDS(W, W, body, formats[1], true));
		assert.equal(image.type, 'cube');
		const all	= await image.getPixels({plane: 'RGBA'});
		assert.ok(same(all.pixels, (await slowPixels(image, {plane: 'RGBA'})).pixels), 'cube: not the same as through the bitfields');
		const face	= W * W * 4;
		for (let layer = 0; layer < 6; layer++)
			assert.ok(same((await image.getPixels({plane: 'RGBA', layer})).pixels, all.pixels.subarray(layer * face, (layer + 1) * face)), `cube: face ${layer}`);
		console.log('ok   cube');
	}
})().catch(error => {
	console.error(`FAIL ${error.message}`);
	process.exitCode = 1;
});
