import {readFileSync} from 'fs';
import {DDS, PlaneName} from '../dist/index';

// Each fixture in dds/ (made by dds/make.py) reads as its samples: floats as stored (R11G11B10's unpacked), integers over
// 8 bits scaled to 16, one channel as grey; and in bytes when no array is asked for

const only = process.argv[2];

(async () => {
	const dir = `${__dirname}/dds`;
	const manifest: Record<string, {width: number, height: number, channels: number, dtype: string}> = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
	let failed = 0;

	for (const [name, {width, height, channels, dtype}] of Object.entries(manifest)) {
		if (only && name !== only)
			continue;
		const ref		= readFileSync(`${dir}/${name}.ref`);
		const buffer	= ref.buffer.slice(ref.byteOffset, ref.byteOffset + ref.byteLength);
		const array		= dtype === '<f4' ? Float32Array : dtype === '<u2' ? Uint16Array : Uint8Array;
		const expected	= new array(buffer);
		const plane: PlaneName = channels === 1 ? 'Y' : 'RGBA';
		const errors: string[] = [];
		try {
			const dds	= DDS.load(new Uint8Array(readFileSync(`${dir}/${name}.dds`)));
			const kept	= Object.values(dds.planes)[0];
			if (!kept || kept.array !== (array === Uint8Array ? undefined : array) || !!kept.linear !== (array === Float32Array))
				errors.push(`plane ${Object.keys(dds.planes)} ${kept?.array?.name} linear ${kept?.linear}`);
			const got = await dds.getPixels({plane, array});
			let at = -1;
			for (let i = 0; i < expected.length && at < 0; i++)
				if (got.pixels[i] !== expected[i] && !(Number.isNaN(got.pixels[i]) && Number.isNaN(expected[i])))
					at = i;
			if (got.width !== width || got.height !== height || got.pixels.length !== expected.length || at >= 0)
				errors.push(`differs at ${at}: ${got.pixels[at]} vs ${expected[at]} (${got.width}x${got.height}, ${got.pixels.length})`);
			if (!((await dds.getPixels({plane: 'RGBA'})).pixels instanceof Uint8Array))
				errors.push('not bytes by default');
		} catch (e) {
			errors.push(String(e));
		}
		console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name}${errors.length ? ': ' + errors.join('; ') : ''}`);
		failed += +!!errors.length;
	}
	process.exitCode = failed ? 1 : 0;
})();
