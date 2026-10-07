import * as assert from 'assert';
import * as fs from 'fs';
import { BMP } from '../dist/bmp';

(async () => {
	for (const name of ['lenna.bmp']) {
		const file		= new Uint8Array(fs.readFileSync(`${__dirname}/${name}`));
		const image		= BMP.load(file);
		const {pixels}	= await image.getPixels({plane: 'RGBA'});
		console.log(`ok   ${name}`);

		const save	= await BMP.save(image);
		fs.writeFileSync(__dirname + `/out_${name}`, Buffer.from(save));

	}
})().catch(error => {
	console.error(`FAIL ${error.message}`);
	process.exitCode = 1;
});
