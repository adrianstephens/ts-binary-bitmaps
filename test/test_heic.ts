import * as assert from 'assert';
import {readFileSync, readdirSync, existsSync} from 'fs';
import {PNG, HEIC} from '../dist/index';
import {decodePrimary} from '../dist/heif';

// Each fixture in heic/ (made by heic/make.py) decodes to exactly what libheif decodes it to: the planes libde265 makes
// (name.y.png, name.cb.png, name.cr.png) and the RGB(A) libheif converts those to (name.png)

const only = process.argv[2];

(async () => {
	const dir = `${__dirname}/heic`;
	const png = async (path: string, plane: 'Y' | 'RGB' | 'RGBA') => (await PNG.load(new Uint8Array(readFileSync(path)))).getPixels({plane, array: Uint16Array});
	let failed = 0;
	const check = (ok: boolean, msg: string) => {
		if (!ok) {
			console.log(`FAIL ${msg}`);
			failed++;
		}
	};
	const differ = (a: ArrayLike<number>, b: ArrayLike<number>, scale = 1) => {
		for (let i = 0; i < a.length; i++)
			if (a[i] !== Math.round(b[i] * scale))
				return i;
		return -1;
	};

	for (const name of readdirSync(dir).filter(f => f.endsWith('.heic')).map(f => f.slice(0, -5)).sort()) {
		if (only && name !== only)
			continue;
		const data = new Uint8Array(readFileSync(`${dir}/${name}.heic`));
		const t0 = Date.now();
		const picture = decodePrimary(data);
		const time = Date.now() - t0;
		let ok = true;
		for (const [c, suffix] of ['y', 'cb', 'cr'].entries()) {
			if (!existsSync(`${dir}/${name}.${suffix}.png`))
				continue;
			const expected	= await png(`${dir}/${name}.${suffix}.png`, 'Y');
			const plane		= picture.planes[c];
			const w = c ? expected.width : picture.width;
			// a 16-bit PNG's samples are as they were; an 8-bit one's were scaled up by 257
			const scale = (c ? picture.bitDepthC : picture.bitDepth) > 8 ? 1 : 1 / 257;
			const i = differ(plane, expected.pixels, scale);
			if (i >= 0 || plane.length !== expected.pixels.length) {
				check(false, `${name}.${suffix}: ${plane.length} vs ${expected.pixels.length} samples, first differs at (${i % w}, ${Math.floor(i / w)}): ${plane[i]} not ${Math.round(expected.pixels[i] * scale)}`);
				ok = false;
			}
		}
		const heic		= HEIC.load(data);
		const alpha		= Object.keys(heic.planes).some(p => p.endsWith('A'));
		const expected	= await png(`${dir}/${name}.png`, alpha ? 'RGBA' : 'RGB');
		const actual	= await heic.getPixels({plane: alpha ? 'RGBA' : 'RGB', array: Uint16Array});
		const i = differ(actual.pixels, expected.pixels);
		const nc = alpha ? 4 : 3, px = Math.floor(i / nc);
		if (i >= 0 || actual.width !== expected.width || actual.height !== expected.height) {
			check(false, `${name}.png: ${actual.width}x${actual.height} vs ${expected.width}x${expected.height}, first differs at (${px % actual.width}, ${Math.floor(px / actual.width)}) channel ${i % nc}: ${actual.pixels[i] >> 8} not ${expected.pixels[i] >> 8}`);
			ok = false;
		}
		if (ok)
			console.log(`ok   ${name} (${picture.width}x${picture.height}, ${time}ms)`);
	}
	process.exitCode = failed ? 1 : 0;
})().catch(error => {
	console.error(`FAIL ${error.stack}`);
	process.exitCode = 1;
});
