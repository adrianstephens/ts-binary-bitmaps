import {readFileSync} from 'fs';
import {HDR, PFM, Image, PlaneName} from '../dist/index';

// Each fixture in hdr/ (made by hdr/make.py: OpenCV's files and what OpenCV reads them as, plus orientations, old run
// lengths and XYZE) reads as its linear floats; and each saved again reads back the same (PFM exactly, HDR to RGBE's precision)

const only = process.argv[2];

(async () => {
	const dir = `${__dirname}/hdr`;
	const manifest: Record<string, {file: string, width: number, height: number, channels: number, xyz?: boolean}> = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
	let failed = 0;
	// (to `tolerance` of the largest of a pixel's `n` channels, as RGBE's shared exponent keeps them)
	const differ = (a: ArrayLike<number>, b: ArrayLike<number>, tolerance: number, n = 1) => {
		if (a.length !== b.length)
			return `length ${a.length} vs ${b.length}`;
		for (let i = 0; i < a.length; i++) {
			const p = i - i % n, most = Math.max(1, ...Array.from({length: n}, (_, k) => Math.abs(b[p + k])));
			if (!(Math.abs(a[i] - b[i]) <= tolerance * most))
				return `at ${i}: ${a[i]} vs ${b[i]}`;
		}
	};

	for (const [name, {file, width, height, channels, xyz}] of Object.entries(manifest)) {
		if (only && name !== only)
			continue;
		const ref		= readFileSync(`${dir}/${name}.ref`);
		const expected	= new Float32Array(ref.buffer.slice(ref.byteOffset, ref.byteOffset + ref.byteLength));
		const plane: PlaneName = channels === 1 ? 'Y' : 'RGB';
		const format	= file.endsWith('.pfm') ? PFM : HDR;
		const errors: string[] = [];
		try {
			const data	= new Uint8Array(readFileSync(`${dir}/${file}`));
			if (!format.check(data))
				errors.push('check');
			const image: Image = format.load(data);
			const kept	= image.planes[plane];
			if (kept?.array !== Float32Array || !kept.linear)
				errors.push(`plane ${Object.keys(image.planes)}`);
			const got = await image.getPixels({plane, array: Float32Array});
			const d = got.width === width && got.height === height ? differ(got.pixels, expected, xyz ? 1e-5 : 0) : `size ${got.width}x${got.height}`;
			if (d)
				errors.push(`read ${d}`);
			const again = await format.load(await format.save(image)).getPixels({plane, array: Float32Array});
			// (RGBE has no negative values, which XYZ can give)
			const e = differ(again.pixels, xyz ? expected.map(v => Math.max(0, v)) : expected, format === PFM ? 0 : 1 / 128, channels);
			if (e)
				errors.push(`round trip ${e}`);
		} catch (e) {
			errors.push(String(e));
		}
		console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name}${errors.length ? ': ' + errors.join('; ') : ''}`);
		failed += +!!errors.length;
	}
	process.exitCode = failed ? 1 : 0;
})();
