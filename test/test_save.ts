import * as assert from 'assert';
import {Image, PlaneName, PNG, PSD, TGA, TIFF} from '../dist/index';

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
};

// an image of several layers, as a multi-page or animated file loads
class Layers extends Image {
	constructor(public layers: Image[]) {
		super('2d-array', W, H);
		this.depth = layers.length;
	}
	getLayer(layer: string | number) {
		return this.layers[+layer];
	}
}
const layered = new Layers([images.rgb, images.grey, images.indexed]);

export async function same(a: Image, b: Image, plane: PlaneName, array: Uint8ArrayConstructor | Uint16ArrayConstructor) {
	const [pa, pb] = await Promise.all([a.getPixels({plane, array}), b.getPixels({plane, array})]);
	assert.deepEqual([pb.width, pb.height], [pa.width, pa.height]);
	assert.deepEqual(Array.from(pb.pixels), Array.from(pa.pixels));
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
})().catch(error => {
	console.error(`FAIL ${error.stack}`);
	process.exitCode = 1;
});
