import {readFileSync} from 'fs';
import {TIFF, PlaneName} from '../dist/index';

// Each fixture in tiff/ (made by tiff/make.py with tifffile) gives exactly the samples it was written from: 16-bit ones
// as kept, 32-bit integers and floats as floats; and in bytes when no array is asked for

const only = process.argv[2];

(async () => {
	const dir = `${__dirname}/tiff`;
	const manifest: Record<string, {width: number, height: number, channels: number, dtype: string}> = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
	let failed = 0;

	for (const [name, {width, height, channels, dtype}] of Object.entries(manifest)) {
		if (only && name !== only)
			continue;
		const ref		= readFileSync(`${dir}/${name}.ref`);
		const buffer	= ref.buffer.slice(ref.byteOffset, ref.byteOffset + ref.byteLength);
		const deep		= dtype === '<u2';
		const expected	= deep ? new Uint16Array(buffer) : dtype === '<u4' ? Float32Array.from(new Uint32Array(buffer), v => v / 4294967295) : new Float32Array(buffer);
		const plane		= (['Y', '', 'RGB', 'RGBA'] as PlaneName[])[channels - 1];
		const errors: string[] = [];
		try {
			const tiff		= TIFF.load(new Uint8Array(readFileSync(`${dir}/${name}.tif`)));
			const kept		= tiff.planes[plane] ?? tiff.planes.R;
			if (kept?.array !== (deep ? Uint16Array : Float32Array))
				errors.push(`plane.array ${kept?.array?.name}`);
			if (!!kept?.linear !== (dtype === '<f4'))
				errors.push(`plane.linear ${kept?.linear}`);
			const got = await tiff.getPixels({plane, array: deep ? Uint16Array : Float32Array});
			if (got.width !== width || got.height !== height)
				errors.push(`size ${got.width}x${got.height}`);
			const at = expected.findIndex((v, i) => got.pixels[i] !== v);
			if (got.pixels.length !== expected.length || at >= 0)
				errors.push(`samples differ at ${at}: ${got.pixels[at]} vs ${expected[at]} (${got.pixels.length} of ${expected.length})`);
			const bytes = await tiff.getPixels({plane});
			if (!(bytes.pixels instanceof Uint8Array))
				errors.push(`default array ${bytes.pixels.constructor.name}`);
		} catch (e) {
			errors.push(String(e));
		}
		console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name}${errors.length ? ': ' + errors.join('; ') : ''}`);
		failed += +!!errors.length;
	}
	process.exitCode = failed ? 1 : 0;
})();
