import * as assert from 'assert';
import {Image, LayerImage, PlaneName, Type, BMP, DDS, EXR, GIF, HDR, JPEG, PFM, PNG, PSD, TGA, TIFF, WebP, linearise} from '../dist/index';

const W = 37, H = 23;

function image(plane: PlaneName, channels: number, sample: (x: number, y: number, c: number) => number, array: new (n: number) => Uint8Array | Uint16Array | Float32Array = Uint8Array, unpalette?: Image['unpalette']) {
	const pixels = new array(W * H * channels);
	for (let y = 0, i = 0; y < H; y++)
		for (let x = 0; x < W; x++)
			for (let c = 0; c < channels; c++)
				pixels[i++] = sample(x, y, c);
	const linear = array === Float32Array || undefined;
	const result = new Image('2d', W, H, {[plane]: {width: W, height: H, array: array === Uint8Array ? undefined : array, linear, getPixels: async () => pixels}});
	result.unpalette = unpalette;
	return result;
}

const noise = (x: number, y: number, c: number) => (x * 7 + y * 13 + c * 101 + ((x * y) % 5) * 17) & 255;
const palette: [number, number, number][] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [10, 20, 30], [200, 100, 50]];

export const images = {
	indexed:	image('I', 1, (x, y) => (x + y * 3) % palette.length, Uint8Array, i => palette[i]),
	grey:		image('Y', 1, noise),
	greyAlpha:	image('YA', 2, (x, y, c) => c ? (x * 9) & 255 : noise(x, y, 0)),
	rgb:		image('RGB', 3, noise),
	rgba:		image('RGBA', 4, (x, y, c) => c === 3 ? (y * 11) & 255 : noise(x, y, c)),
	deep:		image('RGB', 3, (x, y, c) => noise(x, y, c) * 251 + c, Uint16Array),
	gradient:	image('RGB', 3, (x, y, c) => [x * 7, y * 11, (x * y) & 255][c]),
	smooth:		image('RGB', 3, (x, y, c) => [x * 6, y * 10, (x + y) * 4][c]),
};

// an image of several layers, as a multi-page or animated file loads
class Layers extends Image {
	constructor(public layers: Image[], type: Type = '2d-array') {
		super(type, W, H);
		this.depth = layers.length;
	}
	getLayer(layer: string | number) {
		return this.layers[+layer];
	}
}
const layered = new Layers([images.rgb, images.grey, images.indexed]);

export async function same(a: Image, b: Pick<Image, 'getPixels'>, plane: PlaneName, array: Uint8ArrayConstructor | Uint16ArrayConstructor | Float32ArrayConstructor) {
	const [pa, pb] = await Promise.all([a.getPixels({plane, array}), b.getPixels({plane, array})]);
	assert.deepEqual([pb.width, pb.height], [pa.width, pa.height]);
	assert.deepEqual(Array.from(pb.pixels), Array.from(pa.pixels));
}

// The largest and mean colour error of b's opaque pixels against a's, with a's alpha taken as GIF keeps it (under half is
// transparent); alpha must match exactly
async function quantised(a: Image, b: Image) {
	const [pa, pb] = await Promise.all([a.getPixels({plane: 'RGBA', array: Uint8Array}), b.getPixels({plane: 'RGBA'})]);
	let worst = 0, total = 0, opaque = 0;
	for (let i = 0; i < pa.pixels.length; i += 4) {
		assert.equal(pb.pixels[i + 3], pa.pixels[i + 3] < 128 ? 0 : 255);
		if (pb.pixels[i + 3]) {
			opaque++;
			for (let k = 0; k < 3; k++) {
				const d = Math.abs(pa.pixels[i + k] - pb.pixels[i + k]);
				worst = Math.max(worst, d);
				total += d;
			}
		}
	}
	return {worst, mean: total / (opaque * 3)};
}

// the largest difference between a's and b's RGB
async function worstRGB(a: Image, b: Image) {
	const [pa, pb] = await Promise.all([a.getPixels({plane: 'RGB', array: Uint8Array}), b.getPixels({plane: 'RGB'})]);
	return pa.pixels.reduce((worst, v, i) => Math.max(worst, Math.abs(v - pb.pixels[i])), 0);
}

interface Format {
	save(image: Image): Promise<Uint8Array>;
	load(data: Uint8Array): Image | Promise<Image>;
}

// the formats that store every test image as it is, and the depth they store it at
const lossless: [string, Format, Uint8ArrayConstructor | Uint16ArrayConstructor][] = [
	['png', PNG, Uint16Array],
	['tga', TGA, Uint8Array],
	['psd', PSD, Uint16Array],
	['tiff', TIFF, Uint16Array],
	['dds', DDS, Uint16Array],
	['webp', WebP, Uint8Array],
];

// linear (HDR) pictures, beyond 0..1 and below 0, and the formats that keep them exactly as floats
const hdr = {
	rgb:	image('RGB', 3, (x, y, c) => (noise(x, y, c) - 30) / 25, Float32Array),
	rgba:	image('RGBA', 4, (x, y, c) => c === 3 ? ((y * 11) & 255) / 255 : (noise(x, y, c) - 30) / 25, Float32Array),
	grey:	image('Y', 1, (x, y) => noise(x, y, 0) / 7, Float32Array),
};
const floats: [string, Format, (keyof typeof hdr)[]][] = [
	['tiff', TIFF, ['rgb', 'rgba', 'grey']],
	['psd', PSD, ['rgb', 'rgba', 'grey']],
	['dds', DDS, ['rgb', 'rgba']],
	['exr', {save: image => EXR.save(image, {float: true}), load: EXR.load}, ['rgb', 'rgba', 'grey']],
	['pfm', PFM, ['rgb', 'grey']],
];

(async () => {
	for (const [format, {save, load}, array] of lossless) {
		for (const [name, img] of Object.entries(images)) {
			await same(img, await load(await save(img)), 'RGBA', array);
			console.log(`ok   ${format} ${name}`);
		}
	}

	for (const [format, {save, load}, names] of floats) {
		for (const name of names) {
			const loaded = await load(await save(hdr[name]));
			assert.ok(Object.values(loaded.planes).some(p => p?.linear), `${format} ${name} is not linear`);
			await same(hdr[name], loaded, name === 'grey' ? 'Y' : name === 'rgb' ? 'RGB' : 'RGBA', Float32Array);
			console.log(`ok   ${format} float ${name}`);
		}
	}

	// linear colour written by a format of integers is made sRGB (and by an HDR one, sRGB colour is made linear)
	const png16 = await PNG.load(await PNG.save(hdr.rgb));
	const [lin, enc] = await Promise.all([hdr.rgb.getPixels({plane: 'RGB', array: Float32Array}), png16.getPixels({plane: 'RGB', array: Float32Array})]);
	const gamma = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
	lin.pixels.forEach((v, i) => assert.ok(Math.abs(enc.pixels[i] - Math.min(1, Math.max(0, gamma(v)))) <= 0.5 / 65535, `png of linear at ${i}`));
	const fromSrgb = await (await PFM.load(await PFM.save(images.rgb))).getPixels({plane: 'RGB', array: Float32Array});
	(await images.rgb.getPixels({plane: 'RGB', array: Float32Array})).pixels.forEach((v, i) => assert.ok(Math.abs(fromSrgb.pixels[i] - linearise(v)) < 1e-6, `pfm of sRGB at ${i}`));
	console.log(`ok   linear made sRGB, and sRGB made linear`);

	// a picture of layers is written by a format of one picture as itself, not as a layer of it
	class Layered extends LayerImage {
		constructor() {
			super('2d', W, H, images.rgb.planes);
			this.depth = 1;
		}
		getLayer(i: number | string) {
			return i === 0 ? images.gradient : undefined;
		}
	}
	for (const [format, {save, load}] of [['png', PNG], ['tga', TGA], ['psd', PSD]] as [string, Format][]) {
		await same(images.rgb, await load(await save(new Layered())), 'RGB', Uint8Array);
		console.log(`ok   ${format} of layers writes the picture`);
	}

	// a PNG of 16-bit grey says so: its grey is kept in 16 bits, and asked for in them it is as it was
	const deepGrey = image('Y', 1, (x, y) => x * 1700 + y * 13, Uint16Array);
	const png = await PNG.load(await PNG.save(deepGrey));
	assert.equal(png.planes.Y?.array, Uint16Array);
	await same(deepGrey, png, 'Y', Uint16Array);
	console.log(`ok   png 16-bit grey kept in 16 bits`);

	const tiff = await TIFF.load(await TIFF.save(layered));
	for (let layer = 0; layer < layered.depth!; layer++)
		await same(layered.layers[layer], tiff.getLayer(layer)!, 'RGBA', Uint8Array);
	console.log(`ok   tiff pages`);

	// a DDS keeps a cube's faces, a volume's slices and an array's layers
	const faces = [images.rgb, images.rgba, images.grey, images.smooth, images.indexed, images.gradient];
	for (const layers of [new Layers(faces, 'cube'), new Layers(faces.slice(0, 3), '3d'), new Layers(faces.slice(2, 5))]) {
		const dds = DDS.load(await DDS.save(layers));
		assert.equal(dds.type, layers.type);
		for (let layer = 0; layer < layers.depth!; layer++)
			await same(layers.layers[layer], {getPixels: options => dds.getPixels({...options, layer})}, 'RGBA', Uint8Array);
		console.log(`ok   dds ${layers.type}`);
	}

	// GIF keeps up to 256 colours exactly; with more, the median cut must stay near them
	for (const [name, img] of Object.entries(images)) {
		const {pixels} = await img.getPixels({plane: 'RGB', array: Uint8Array});
		const colours = new Set(Array.from({length: pixels.length / 3}, (_, i) => pixels[i * 3] << 16 | pixels[i * 3 + 1] << 8 | pixels[i * 3 + 2])).size;
		const {worst, mean} = await quantised(img, GIF.load(await GIF.save(img)));
		assert.ok(colours > 256 ? worst <= 32 && mean <= 8 : worst === 0, `${name}: ${colours} colours, worst ${worst}, mean ${mean}`);
		console.log(`ok   gif ${name}`);
	}

	const gif = GIF.load(await GIF.save(layered));
	for (let layer = 0; layer < layered.depth!; layer++)
		await same(layered.layers[layer], gif.getLayer(layer)!, 'RGBA', Uint8Array);
	console.log(`ok   gif frames`);

	const webp = WebP.load(await WebP.save(layered));
	for (let layer = 0; layer < layered.depth!; layer++)
		await same(layered.layers[layer], webp.getLayer(layer)!, 'RGBA', Uint8Array);
	console.log(`ok   webp frames`);

	// JPEG at its best (quality 100, chroma not subsampled) comes within rounding of every image; at its default
	// (quality 90, chroma halved) close to one whose colour changes smoothly
	for (const [name, img] of Object.entries(images)) {
		const worst = await worstRGB(img, JPEG.load(await JPEG.save(img, {quality: 100, subsample: false})));
		assert.ok(worst <= 4, `${name}: worst ${worst}`);
		console.log(`ok   jpeg ${name}`);
	}
	const worst = await worstRGB(images.smooth, JPEG.load(await JPEG.save(images.smooth)));
	assert.ok(worst <= 12, `smooth at the default: worst ${worst}`);
	console.log(`ok   jpeg default`);

	// values (a CT slice, in Hounsfield units) are written as they are seen: grey through their window (16 bits where the format
	// keeps them; the other way about when its min is above its max); with no window, through all of them
	const hu = Int16Array.from({length: W * H}, (_, i) => (i % W) * 40 - 600);
	const values = (window?: {min: number, max: number}) => new Image('2d', W, H, {V: {width: W, height: H, array: Int16Array, window, units: 'HU', getPixels: async () => hu}});
	const seen = (black: number, white: number, max: number) => Array.from(hu, v => Math.round(Math.min(1, Math.max(0, (v - black) / (white - black))) * max));
	assert.deepEqual(Array.from((await (await PNG.load(await PNG.save(values({min: -160, max: 240})))).getPixels({plane: 'Y', array: Uint16Array})).pixels), seen(-160, 240, 65535));
	console.log(`ok   values through their window, in 16 bits`);
	assert.deepEqual(Array.from((await (await TIFF.load(await TIFF.save(values({min: 240, max: -160})))).getPixels({plane: 'Y', array: Uint16Array})).pixels), seen(240, -160, 65535));
	console.log(`ok   inverted`);
	assert.deepEqual(Array.from((await BMP.load(await BMP.save(values())).getPixels({plane: 'RGB'})).pixels.filter((_, i) => i % 3 === 0)), seen(-600, 840, 255));
	console.log(`ok   through all of them, in bytes`);
})().catch(error => {
	console.error(`FAIL ${error.stack}`);
	process.exitCode = 1;
});
