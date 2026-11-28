"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const assert = __importStar(require("assert"));
const fs_1 = require("fs");
const index_1 = require("../dist/index");
// test.jpg's frame (SOF0) and its planes' samples, by checksum. The SOF segment must keep its class: `maxH`, `maxV` and `mcus` are its getters.
function checksum(data) {
    let h = 0;
    for (let i = 0; i < data.length; i++)
        h = (h * 31 + data[i]) % 1000003;
    return h;
}
(async () => {
    const image = index_1.JPEG.load(new Uint8Array((0, fs_1.readFileSync)(`${__dirname}/test.jpg`)));
    const sof = image.sof;
    assert.deepEqual([image.width, image.height, sof.maxH, sof.maxV, sof.mcus], [249, 381, 2, 2, 384]);
    const expected = { Y: [249, 381, 48730], Cb: [125, 191, 947040], Cr: [125, 191, 554213] };
    for (const name of ['Y', 'Cb', 'Cr']) {
        const plane = image.planes[name];
        assert.deepEqual([plane.width, plane.height, checksum(await plane.getPixels({ plane: name }))], expected[name], `plane ${name}`);
    }
    console.log('ok   test.jpg');
    // chroma halved across only (4:2:2), against libjpeg's decoding: within what upsampling it by repeating its samples,
    // not interpolating them as libjpeg does, makes
    const [ours, theirs] = await Promise.all([
        index_1.JPEG.load(new Uint8Array((0, fs_1.readFileSync)(`${__dirname}/test422.jpg`))).getPixels({ plane: 'RGB' }),
        index_1.PNG.load(new Uint8Array((0, fs_1.readFileSync)(`${__dirname}/test422.png`))).then(png => png.getPixels({ plane: 'RGB' })),
    ]);
    const worst = theirs.pixels.reduce((w, v, i) => Math.max(w, Math.abs(v - ours.pixels[i])), 0);
    assert.ok(worst <= 16, `test422.jpg: worst ${worst}`);
    console.log('ok   test422.jpg');
})().catch(error => {
    console.error(`FAIL ${error.message}`);
    process.exitCode = 1;
});
//# sourceMappingURL=test_jpeg.js.map