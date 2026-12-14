import * as assert from 'assert';
import {existsSync, readFileSync} from 'fs';
import {Image, LayerImage, Channel, PSD, SamplesConstructor} from '../dist/index';

// A PSD's channels beyond its colour (npm run build first, then npx ts-node -P test/tsconfig.json test/test_psdchannels.ts): the merged
// picture's transparency is only the extra channel that is said to be (a negative layer count, or no channel names at all); the others are
// the picture's channels, each with its name, how it is shown, and its pixels as amounts (dark-where-selected and spot ones flipped); they
// are written back, at 8, 16 and 32 bits, as Photoshop writes them, with a picture of layers' transparency said to be by the count.

const W = 24, H = 16;
const ramp	= (i: number) => (i * 7) % 256;
const blob	= (i: number) => (i % W) < W / 2 ? 255 : 30;
const alpha	= (i: number) => (i % 3) * 120;

const plane = (n: number, fn: (i: number) => number, array: SamplesConstructor = Uint8Array) => {
	const out = new array(W * H * n), max = array === Float32Array ? 1 : array === Uint16Array ? 65535 : 255;
	for (let i = 0; i < W * H; i++)
		for (let c = 0; c < n; c++)
			out[i * n + c] = (n === 4 && c === 3 ? alpha(i) : fn(i + c)) * max / 255 - (max === 65535 && fn(i + c) ? (i + c) % 7 : 0);	// (16-bit ones that are not bytes)
	return out;
};
const channel = (name: string, fn: (i: number) => number, more: Partial<Channel> = {}): Channel =>
	({name, ...more, getPixels: async (array = Uint8Array) => plane(1, fn, array)});

class Picture extends Image {
	constructor(rgba: boolean, channels: Channel[], public layers: LayerImage[] = [], array: SamplesConstructor = Uint8Array) {
		super('2d', W, H, {[rgba ? 'RGBA' : 'RGB']: {width: W, height: H, array: array === Uint8Array ? undefined : array, linear: array === Float32Array, getPixels: async () => plane(rgba ? 4 : 3, ramp, array)}});
		this.channels = channels;
	}
	getLayer(i: string | number) {
		return this.layers[+i];
	}
}
const layer = (array: SamplesConstructor = Uint8Array) => Object.assign(new LayerImage('2d', W, H, {RGBA: {width: W, height: H, array: array === Uint8Array ? undefined : array, linear: array === Float32Array, getPixels: async () => plane(4, ramp, array)}}), {name: 'one', left: 0, top: 0});

const same = async (got: Channel, want: Channel, what: string, array: SamplesConstructor = Uint8Array) => {
	assert.strictEqual(got.name, want.name, `${what}: name`);
	assert.strictEqual(!!got.spot, !!want.spot, `${what}: spot`);
	assert.strictEqual(!!got.inverted, !!want.inverted, `${what}: inverted`);
	if (want.colour)
		assert.deepStrictEqual(got.colour!.map(v => +v.toFixed(3)), want.colour.map(v => +v.toFixed(3)), `${what}: colour`);
	if (want.opacity !== undefined)
		assert.strictEqual(got.opacity, want.opacity, `${what}: opacity`);
	const a = Array.from(await got.getPixels(array)), b = Array.from(await want.getPixels(array));
	assert.deepStrictEqual(a.map(v => +v.toFixed(4)), b.map(v => +v.toFixed(4)), `${what}: pixels`);
};
const resources = (psd: PSD) => new Map(psd.psd.imageResources.map(r => [r.id, r as any]));

(async () => {
	let checks = 0;
	const ok = (what: string) => { checks++; console.log(`ok   ${what}`); };

	// Photoshop's own: a picture of layers whose merged transparency is its first extra channel (named Transparency), and two kept channels
	const bevel = '/System/Library/PrivateFrameworks/Backup.framework/Versions/A/Resources/BevelButtonRound.psd';
	if (existsSync(bevel)) {
		const psd = await PSD.load(new Uint8Array(readFileSync(bevel)));
		assert.strictEqual(psd.psd.layerAndMaskInfo?.layerInfo?.count, -28);
		assert.strictEqual(psd.transparency, 3, 'the transparency is the fourth channel');
		assert.ok(psd.planes.A, 'which is the merged picture\'s alpha');
		assert.deepStrictEqual(psd.channels?.map(c => c.name), ['Edges', 'ContentBounds'], 'the others are its channels');
		assert.deepStrictEqual(psd.channels?.map(c => [c.opacity, c.colour, !!c.inverted, !!c.spot]), [[0.5, [1, 0, 0], false, false], [0.5, [1, 0, 0], false, false]]);
		const rgba = (await psd.getPixels({plane: 'RGBA'})).pixels, own = await psd.planes.A!.getPixels!({plane: 'A'});
		assert.ok(Array.from(own).every((v, i) => rgba[i * 4 + 3] === v), 'the merged RGBA\'s alpha is the transparency channel');
		assert.strictEqual(psd.getCompositeChannelInfo(3)?.kind, 'transparency');
		ok('Photoshop: transparency said by a negative count, two channels kept');
	}

	// one of the user's: an alpha channel ('Alpha 1') on a picture of layers, whose merged picture has no transparency
	const passport = `${process.env.HOME}/Pictures/DianaWarhol/diana passport.psd`;
	if (existsSync(passport)) {
		const psd = await PSD.load(new Uint8Array(readFileSync(passport)));
		assert.strictEqual(psd.transparency, undefined, 'no transparency');
		assert.strictEqual(psd.planes.A, undefined);
		assert.deepStrictEqual(psd.channels?.map(c => c.name), ['Alpha 1']);
		assert.strictEqual((await psd.channels![0].getPixels()).length, psd.width * psd.height);
		ok('Photoshop: an alpha channel is not transparency');
	}

	// a picture of layers with transparency and two channels (one shown dark where selected, one a spot colour), at each depth
	for (const array of [Uint8Array, Uint16Array, Float32Array] as SamplesConstructor[]) {
		const kept = [
			channel('Alpha 1', blob, {colour: [0, 0.5, 1], opacity: 0.4}),
			channel('Dark selected', ramp, {inverted: true}),
			channel('Spot ink', blob, {spot: true, colour: [1, 0.8, 0], opacity: 1}),
		];
		const saved	= await PSD.save(new Picture(true, kept, [layer(array)], array));
		const psd	= await PSD.load(saved);
		assert.strictEqual(psd.psd.depth, array === Float32Array ? 32 : array === Uint16Array ? 16 : 8);
		assert.strictEqual(psd.psd.channels, 7, 'RGB, transparency and the three');
		assert.strictEqual(psd.psd.layerAndMaskInfo?.layerInfo?.count, -1, 'the transparency said to be by the count');
		assert.deepStrictEqual(resources(psd).get('UNICODEALPHANAMES')?.names, ['Transparency', 'Alpha 1', 'Dark selected', 'Spot ink']);
		assert.deepStrictEqual(resources(psd).get('DISPLAYINFO2')?.records.map((r: any) => r.kind), ['masked', 'masked', 'selected', 'spot']);
		assert.strictEqual(psd.transparency, 3);
		const merged = (await psd.getPixels({plane: 'RGBA', array})).pixels;
		const want = plane(4, ramp, array);
		assert.ok(Array.from(merged).every((v, i) => Math.abs(v - want[i]) < 1e-6), 'the merged picture with its transparency');
		assert.strictEqual(psd.channels?.length, 3);
		for (const [i, c] of kept.entries())
			await same(psd.channels![i], c, `${array.name} ${c.name}`, array);
		// (kept as Photoshop shows them alone: the dark-where-selected and the spot ones flipped)
		const raw = new PSD(psd.psd);
		raw.psd.imageResources = raw.psd.imageResources.filter(r => r.id !== 'DISPLAYINFO2');
		const stored = await new PSD(raw.psd).channels![2].getPixels();
		assert.ok(Array.from(stored).every((v, i) => Math.abs(v - (255 - blob(i))) <= 1), 'a spot channel is kept dark where there is ink');
		ok(`picture of layers, transparency and three channels, ${array.name}`);
	}

	// a picture with no layers: without transparency it stays so, with the channel after its colour
	{
		const kept	= [channel('Alpha 1', blob), channel('Alpha 2', ramp)];
		const psd	= await PSD.load(await PSD.save(new Picture(false, kept)));
		assert.strictEqual(psd.psd.layerAndMaskInfo?.layerInfo, undefined, 'no layers');
		assert.strictEqual(psd.psd.channels, 5);
		assert.strictEqual(psd.planes.A, undefined, 'no transparency (the last channel was taken for it)');
		for (const [i, c] of kept.entries())
			await same(psd.channels![i], c, c.name);
		ok('flat picture, two channels: neither is its transparency');
	}
	// ... and with transparency, it is written as one layer (as Photoshop keeps transparency only in layers)
	{
		const kept	= [channel('Alpha 1', blob)];
		const psd	= await PSD.load(await PSD.save(new Picture(true, kept)));
		assert.strictEqual(psd.psd.layerAndMaskInfo?.layerInfo?.count, -1, 'one layer, the transparency said to be');
		const rgba	= (await psd.getPixels({plane: 'RGBA', layer: 0})).pixels, want = plane(4, ramp);
		assert.ok(Array.from(rgba).every((v, i) => v === want[i]), 'the layer is the picture');
		await same(psd.channels![0], kept[0], 'Alpha 1');
		ok('flat picture with transparency and a channel: one layer');
	}
	// ... and with transparency and no channels, as before: an unnamed extra channel is the transparency
	{
		const psd = await PSD.load(await PSD.save(new Picture(true, [])));
		assert.strictEqual(psd.psd.layerAndMaskInfo?.layerInfo, undefined);
		assert.strictEqual(psd.channels, undefined);
		const rgba = (await psd.getPixels({plane: 'RGBA'})).pixels, want = plane(4, ramp);
		assert.ok(Array.from(rgba).every((v, i) => v === want[i]), 'its transparency');
		ok('flat picture with transparency: unnamed, it is the transparency');
	}

	// a file of layers written before the count said so (positive, nothing named): its extra channel is still its transparency
	{
		const psd = await PSD.load(await PSD.save(new Picture(true, [], [layer()])));
		const spec = psd.psd;
		spec.layerAndMaskInfo!.layerInfo!.count = 1;
		spec.imageResources = [];
		const old = new PSD(spec);
		assert.strictEqual(old.transparency, 3);
		assert.strictEqual(old.channels, undefined);
		ok('old file of layers: unnamed extra channel is transparency');
	}
	// ... but named ones (Photoshop's alpha channels) are not, and two of them do not take each other's place
	{
		const psd = await PSD.load(await PSD.save(new Picture(false, [channel('A', blob), channel('B', ramp)], [layer()])));
		assert.ok(psd.psd.layerAndMaskInfo!.layerInfo!.count > 0, 'no transparency said');
		assert.strictEqual(psd.planes.A, undefined);
		assert.deepStrictEqual(psd.channels?.map(c => c.name), ['A', 'B']);
		assert.notDeepStrictEqual(Array.from(await psd.channels![0].getPixels()), Array.from(await psd.channels![1].getPixels()));
		ok('two named channels on a picture of layers with no transparency');
	}

	console.log(`psd channels ok (${checks} checks)`);
})().catch(e => { console.error(e); process.exitCode = 1; });

