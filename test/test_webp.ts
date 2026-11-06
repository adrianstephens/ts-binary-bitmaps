import * as assert from 'assert';
import {readFileSync, readdirSync} from 'fs';
import {PNG, WebP} from '../dist/index';

// Each fixture in webp/ (made by webp/make.py) decodes to exactly what libwebp decodes it to: the PNG beside it, an
// animation's frames one above another

(async () => {
	const dir = `${__dirname}/webp`;
	for (const name of readdirSync(dir).filter(f => f.endsWith('.webp')).map(f => f.slice(0, -5)).sort()) {
		const webp		= WebP.load(new Uint8Array(readFileSync(`${dir}/${name}.webp`)));
		const expected	= await (await PNG.load(new Uint8Array(readFileSync(`${dir}/${name}.png`)))).getPixels({plane: 'RGBA'});
		const actual	= await webp.getPixels({plane: 'RGBA'});
		assert.deepEqual([actual.width, actual.height], [expected.width, expected.height], name);
		const differ = actual.pixels.findIndex((v, i) => v !== expected.pixels[i]);
		assert.ok(differ < 0, `${name}: pixel ${differ >> 2} (${(differ >> 2) % actual.width}, ${Math.floor((differ >> 2) / actual.width)}) channel ${differ & 3} is ${actual.pixels[differ]}, not ${expected.pixels[differ]}`);
		console.log(`ok   ${name}${webp.depth ? ` (${webp.depth} frames)` : ''}`);
	}

	const anim = WebP.load(new Uint8Array(readFileSync(`${dir}/anim-lossless.webp`)));
	assert.deepEqual(anim.frames.map(f => f.duration), [100, 50, 70, 120]);
	assert.equal(anim.loops, 0);
	console.log('ok   durations');
})().catch(error => {
	console.error(`FAIL ${error.stack}`);
	process.exitCode = 1;
});
