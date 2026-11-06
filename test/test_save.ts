import * as assert from 'assert';
import {Image, PlaneName, Type, DDS, GIF, JPEG, PNG, PSD, TGA, TIFF, WebP} from '../dist/index';

const W = 37, H = 23;

function image(plane: PlaneName, channels: number, sample: (x: number, y: number, c: number) => number, array: new (n: number) => Uint8Array | Uint16Array = Uint8Array, unpalette?: Image['unpalette']) {
	const pixels = new array(W * H * channels);
	for (let y = 0, i = 0; y < H; y++)
		for (let x = 0; x < W; x++)
			for (let c = 0; c < channels; c++)
				pixels[i++] = sample(x, y, c);
	const result = new Image('2d', W, H, {[plane]: {width: W, height: H, getPixels: async () => pixels}});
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

export async function same(a: Image, b: Pick<Image, 'getPixels'>, plane: PlaneName, array: Uint8ArrayConstructor | Uint16ArrayConstructor) {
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
	['psd', PSD, Uint8Array],
	['tiff', TIFF, Uint8Array],
	['dds', DDS, Uint8Array],
	['webp', WebP, Uint8Array],
];

(async () => {
	for (const [format, {save, load}, array] of lossless) {
		for (const [name, img] of Object.entries(images)) {
			await same(img, await load(await save(img)), 'RGBA', array);
			console.log(`ok   ${format} ${name}`);
		}
	}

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
})().catch(error => {
	console.error(`FAIL ${error.stack}`);
	process.exitCode = 1;
});
