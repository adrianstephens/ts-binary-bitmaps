import * as assert from 'assert';
import {Image, LayerImage, PSD} from '../dist/index';

// A PSD's layer groups (npm run build first, then npx ts-node -P test/tsconfig.json test/test_psdgroup.ts): the section block of a group's
// end and of the group itself is saved and loaded as it was, a group's blend mode with it; one with no blend mode (as older files have
// it) is only its type.

const W = 4, H = 3;

function layer(name: string, more: Partial<LayerImage> & {blocks?: object} = {}) {
	const size = more.blocks ? 0 : W * H * 4;
	return Object.assign(new LayerImage('2d', more.blocks ? 0 : W, more.blocks ? 0 : H, {RGBA: {width: W, height: H, getPixels: async () => new Uint8Array(size).fill(200)}}), {name, left: 0, top: 0}, more);
}

class Layers extends Image {
	constructor(public layers: LayerImage[]) {
		super('2d', W, H, {RGBA: {width: W, height: H, getPixels: async () => new Uint8Array(W * H * 4).fill(255)}});
	}
	getLayer(i: string | number) {
		return this.layers[+i];
	}
}

(async () => {
	const psd = await PSD.load(await PSD.save(new Layers([
		layer('back'),
		layer('</Layer group>', {blocks: {lsct: {key: 'lsct', type: 3}}}),
		layer('inside'),
		layer('group', {blocks: {lsct: {key: 'lsct', type: 2, blend: {key: 'pass'}, subType: 0}}}),
	])));
	const sections = psd.psd.layerAndMaskInfo!.layerInfo!.layers.map(l => l.extraData.blocks.lsct);

	assert.strictEqual(sections[0], undefined, 'a layer has no section');
	assert.strictEqual(sections[1]!.type, 3, 'a group\'s end is one');
	assert.strictEqual(sections[1]!.blend, undefined, 'with no blend mode');
	assert.deepStrictEqual({type: sections[3]!.type, blend: sections[3]!.blend?.key, subType: sections[3]!.subType}, {type: 2, blend: 'pass', subType: 0}, 'a group\'s section is kept, with its blend mode');

	console.log('psd groups ok');
})().catch(e => { console.error(e); process.exit(1); });
