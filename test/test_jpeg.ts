import * as assert from 'assert';
import { readFileSync } from 'fs';
import { JPEG } from '../dist/jpeg';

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
	assert.deepEqual([image.width, image.height, sof.maxH, sof.maxV, sof.mcus, sof.marker], [249, 381, 2, 2, 384, 192]);
	const expected: Record<string, [number, number, number]> = { Y: [249, 381, 48730], Cb: [125, 191, 947040], Cr: [125, 191, 554213] };
	for (const [name, [width, height, sum]] of Object.entries(expected)) {
		const plane = image.planes[name as keyof typeof image.planes]!;
		assert.deepEqual([plane.width, plane.height, checksum(await plane.getPixels({}) as Uint8Array)], [width, height, sum], `plane ${name}`);
	}
	console.log('ok   test.jpg');
})().catch(error => {
	console.error(`FAIL ${error.message}`);
	process.exitCode = 1;
});
