import * as assert from 'assert';
import { readFileSync } from 'fs';
import { DDS } from '../dist/dds';

// The pixels of an uncompressed volume are the bytes of the file after its 128 byte header, in the same order

(async () => {
	for (const name of ['volume-4x4x4.dds', 'volume-64x64x64.dds']) {
		const file		= new Uint8Array(readFileSync(`${__dirname}/${name}`));
		const image		= DDS.load(file);
		const {pixels}	= await image.getPixels({plane: 'RGBA'});

		assert.equal(image.type, '3d');
		assert.ok(Buffer.from(pixels as Uint8Array).equals(file.subarray(128)), `${name}: the pixels are not the file's data`);
		console.log(`ok   ${name}`);
	}
})().catch(error => {
	console.error(`FAIL ${error.message}`);
	process.exitCode = 1;
});
