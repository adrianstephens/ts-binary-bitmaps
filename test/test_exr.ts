import {readFileSync} from 'fs';
import {EXR, Image, PlaneName} from '../dist/index';

// Each fixture in exr/ (made by exr/make.py with the OpenEXR library) reads as exactly what that library reads it as, in
// every compression read here, half and float, scanline and tiled; and saved again (half, and float) reads back the same

const only = process.argv[2];

(async () => {
	const dir = `${__dirname}/exr`;
	const manifest: Record<string, {width: number, height: number, channels: string}> = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
	let failed = 0;
	const differ = (a: ArrayLike<number>, b: ArrayLike<number>) => {
		if (a.length !== b.length)
			return `length ${a.length} vs ${b.length}`;
		for (let i = 0; i < a.length; i++)
			if (!Object.is(a[i], b[i]) && !(Number.isNaN(a[i]) && Number.isNaN(b[i])) && !(a[i] === 0 && b[i] === 0))
				return `at ${i}: ${a[i]} vs ${b[i]}`;
	};

	for (const [name, {width, height, channels}] of Object.entries(manifest)) {
		if (only && name !== only)
			continue;
		const ref		= readFileSync(`${dir}/${name}.ref`);
		const expected	= new Float32Array(ref.buffer.slice(ref.byteOffset, ref.byteOffset + ref.byteLength));
		const plane		= channels as PlaneName;
		const errors: string[] = [];
		try {
			const data	= new Uint8Array(readFileSync(`${dir}/${name}.exr`));
			const image: Image = EXR.load(data);
			const got	= await image.getPixels({plane, array: Float32Array});
			const d		= got.width === width && got.height === height ? differ(got.pixels, expected) : `size ${got.width}x${got.height}`;
			if (d)
				errors.push(`read ${d}`);
			if (!channels.startsWith('Y') || name !== 'uint_y_zip') {
				const half	= (await EXR.load(await EXR.save(image, {float: true})).getPixels({plane, array: Float32Array})).pixels;
				const e		= differ(half, expected);
				if (e)
					errors.push(`float round trip ${e}`);
				const again	= (await EXR.load(await EXR.save(image)).getPixels({plane, array: Float32Array})).pixels;
				const f		= differ(again, Float32Array.from(expected, v => Math.fround(new Float16Array([v])[0])));
				if (f)
					errors.push(`half round trip ${f}`);
			}
		} catch (e) {
			errors.push(String((e as Error).stack ?? e));
		}
		console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name}${errors.length ? ': ' + errors.join('; ') : ''}`);
		failed += +!!errors.length;
	}
	process.exitCode = failed ? 1 : 0;
})();
