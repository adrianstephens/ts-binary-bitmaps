import * as assert from 'assert';
import { readFileSync } from 'fs';
import { JPEG, PNG } from '../dist/index';

// test.jpg's frame (SOF0) and its planes' samples, by checksum. The SOF segment must keep its class: `maxH`, `maxV` and `mcus` are its getters.

function checksum(data: ArrayLike<number>) {
	let h = 0;
	for (let i = 0; i < data.length; i++)
		h = (h * 31 + data[i]) % 1000003;
	return h;
}

(async () => {
	const image	= JPEG.load(new Uint8Array(readFileSync(`${__dirname}/test.jpg`)));
	const sof	= image.sof;
	assert.deepEqual([image.width, image.height, sof.maxH, sof.maxV, sof.mcus], [249, 381, 2, 2, 384]);
	const expected = {Y: [249, 381, 48730], Cb: [125, 191, 947040], Cr: [125, 191, 554213]};
	for (const name of ['Y', 'Cb', 'Cr'] as const) {
		const plane = image.planes[name]!;
		assert.deepEqual([plane.width, plane.height, checksum(await plane.getPixels!({plane: name}))], expected[name], `plane ${name}`);
	}
	console.log('ok   test.jpg');

	// chroma halved across only (4:2:2), against libjpeg's decoding: within what upsampling it by repeating its samples,
	// not interpolating them as libjpeg does, makes
	const [ours, theirs] = await Promise.all([
		JPEG.load(new Uint8Array(readFileSync(`${__dirname}/test422.jpg`))).getPixels({plane: 'RGB'}),
		PNG.load(new Uint8Array(readFileSync(`${__dirname}/test422.png`))).then(png => png.getPixels({plane: 'RGB'})),
	]);
	const worst = theirs.pixels.reduce((w, v, i) => Math.max(w, Math.abs(v - ours.pixels[i])), 0);
	assert.ok(worst <= 16, `test422.jpg: worst ${worst}`);
	console.log('ok   test422.jpg');
})().catch(error => {
	console.error(`FAIL ${error.message}`);
	process.exitCode = 1;
});
