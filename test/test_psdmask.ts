import * as assert from 'assert';
import {Image, LayerImage, PSD} from '../dist/index';

// A PSD's layer masks (npm run build first, then npx ts-node test/test_psdmask.ts): a mask, its density and feather and the vector
// mask's are saved and loaded as they were; a layer whose mask data has the vector mask drawn first (flag 8) has the 'real' mask that
// follows as its own, from channel -3, and is saved with that as its mask; and a mask with no pixels is all its default.

const W = 40, H = 30;

function layer(name: string, fill: number[], more: Partial<LayerImage> = {}) {
	const pixels = new Uint8Array(W * H * 4);
	for (let i = 0; i < W * H; i++)
		pixels.set(fill, i * 4);
	return Object.assign(new LayerImage('2d', W, H, {RGBA: {width: W, height: H, getPixels: async () => pixels}}), {name, left: 0, top: 0}, more);
}

class Layers extends Image {
	constructor(public layers: LayerImage[]) {
		super('2d', W, H, {RGBA: {width: W, height: H, getPixels: async () => new Uint8Array(W * H * 4).fill(255)}});
	}
	getLayer(i: string | number) {
		return this.layers[+i];
	}
}

const maskPixels = Uint8Array.from({length: 10 * 8}, (_, i) => (i * 37) & 255);
const mask = {left: 5, top: 4, width: 10, height: 8, default: 0, disabled: false, inverted: true, density: 128, feather: 2.5, getPixels: async () => maskPixels};

(async () => {
	const saved = await PSD.save(new Layers([
		layer('back', [255, 255, 255, 255]),
		layer('masked', [255, 0, 0, 255], {mask, vectorMaskDensity: 200, vectorMaskFeather: 4}),
		layer('vector only', [0, 0, 255, 255], {vectorMaskFeather: 1.5}),
		layer('plain', [0, 255, 0, 255]),
	]));
	const psd = await PSD.load(saved);

	const m = psd.getLayer(1)!.mask!;
	assert.deepStrictEqual({...m, getPixels: undefined}, {...mask, unlinked: undefined, getPixels: undefined}, 'a mask is loaded as it was saved');
	assert.deepStrictEqual(Array.from(await m.getPixels()), Array.from(maskPixels), 'with its pixels');
	assert.strictEqual(psd.getLayer(1)!.vectorMaskDensity, 200, 'the vector mask\'s density is kept');
	assert.strictEqual(psd.getLayer(1)!.vectorMaskFeather, 4, 'and its feather');

	const v = psd.getLayer(2)!;
	assert.strictEqual(v.mask, undefined, 'parameters of a vector mask alone make no mask');
	assert.strictEqual(v.vectorMaskFeather, 1.5, 'and are kept');
	assert.strictEqual(psd.getLayer(3)!.mask, undefined, 'a layer without a mask has none');
	assert.strictEqual(psd.psd.layerAndMaskInfo!.layerInfo!.layers[3].extraData.layerMaskData, undefined, 'or mask data');

	// the masked layer's mask data made as Photoshop's is with a vector mask as well: the vector mask drawn first (here, none of it),
	// then the real mask, whose pixels are channel -3
	const record = psd.psd.layerAndMaskInfo!.layerInfo!.layers[1], data = record.extraData.layerMaskData!;
	record.extraData.layerMaskData = {...data, top: 0, left: 0, bottom: 0, right: 0, default: 255, flags: data.flags & 16 | 8, real: {flags: data.flags & 7, default: data.default, top: data.top, left: data.left, bottom: data.bottom, right: data.right}};
	for (const c of record.channelInfo)
		if (c.id === -2)
			c.id = -3;
	const real = new PSD(psd.psd).getLayer(1)!.mask!;
	assert.deepStrictEqual({...real, getPixels: undefined}, {...mask, unlinked: undefined, getPixels: undefined}, 'with the vector mask drawn first, the real mask is the layer\'s');
	assert.deepStrictEqual(Array.from(await real.getPixels()), Array.from(maskPixels), 'with its pixels, from channel -3');

	const again = await PSD.load(await PSD.save(new Layers([0, 1, 2, 3].map(i => new PSD(psd.psd).getLayer(i)!))));
	assert.deepStrictEqual({...again.getLayer(1)!.mask!, getPixels: undefined}, {...mask, unlinked: undefined, getPixels: undefined}, 'saved again, the real mask is the mask');
	assert.strictEqual(again.psd.layerAndMaskInfo!.layerInfo!.layers[1].extraData.layerMaskData!.flags & 8, 0, 'written as the first mask');

	// a mask with no pixels, as Photoshop's 'reveal all' is
	const all = await PSD.load(await PSD.save(new Layers([layer('back', [255, 255, 255, 255]), layer('shown', [9, 9, 9, 255], {mask: {left: 0, top: 0, width: 0, height: 0, default: 255, disabled: false, inverted: false, getPixels: async () => new Uint8Array(0)}})])));
	const a = all.getLayer(1)!.mask!;
	assert.ok(a.width === 0 && a.default === 255, 'a mask with no pixels is kept, with its default');
	assert.strictEqual(all.psd.layerAndMaskInfo!.layerInfo!.layers[1].extraData.layerMaskData!.padding!.length, 2, 'its data padded to 20 bytes');

	console.log('psd masks ok');
})().catch(e => { console.error(e); process.exit(1); });
