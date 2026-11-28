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
exports.images = void 0;
exports.same = same;
const assert = __importStar(require("assert"));
const index_1 = require("../dist/index");
const W = 37, H = 23;
function image(plane, channels, sample, array = Uint8Array, unpalette) {
    const pixels = new array(W * H * channels);
    for (let y = 0, i = 0; y < H; y++)
        for (let x = 0; x < W; x++)
            for (let c = 0; c < channels; c++)
                pixels[i++] = sample(x, y, c);
    const result = new index_1.Image('2d', W, H, { [plane]: { width: W, height: H, getPixels: async () => pixels } });
    result.unpalette = unpalette;
    return result;
}
const noise = (x, y, c) => (x * 7 + y * 13 + c * 101 + ((x * y) % 5) * 17) & 255;
const palette = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [10, 20, 30], [200, 100, 50]];
exports.images = {
    indexed: image('I', 1, (x, y) => (x + y * 3) % palette.length, Uint8Array, i => palette[i]),
    grey: image('Y', 1, noise),
    greyAlpha: image('YA', 2, (x, y, c) => c ? (x * 9) & 255 : noise(x, y, 0)),
    rgb: image('RGB', 3, noise),
    rgba: image('RGBA', 4, (x, y, c) => c === 3 ? (y * 11) & 255 : noise(x, y, c)),
    deep: image('RGB', 3, (x, y, c) => noise(x, y, c) * 251 + c, Uint16Array),
    gradient: image('RGB', 3, (x, y, c) => [x * 7, y * 11, (x * y) & 255][c]),
    smooth: image('RGB', 3, (x, y, c) => [x * 6, y * 10, (x + y) * 4][c]),
};
// an image of several layers, as a multi-page or animated file loads
class Layers extends index_1.Image {
    layers;
    constructor(layers, type = '2d-array') {
        super(type, W, H);
        this.layers = layers;
        this.depth = layers.length;
    }
    getLayer(layer) {
        return this.layers[+layer];
    }
}
const layered = new Layers([exports.images.rgb, exports.images.grey, exports.images.indexed]);
async function same(a, b, plane, array) {
    const [pa, pb] = await Promise.all([a.getPixels({ plane, array }), b.getPixels({ plane, array })]);
    assert.deepEqual([pb.width, pb.height], [pa.width, pa.height]);
    assert.deepEqual(Array.from(pb.pixels), Array.from(pa.pixels));
}
// The largest and mean colour error of b's opaque pixels against a's, with a's alpha taken as GIF keeps it (under half is
// transparent); alpha must match exactly
async function quantised(a, b) {
    const [pa, pb] = await Promise.all([a.getPixels({ plane: 'RGBA', array: Uint8Array }), b.getPixels({ plane: 'RGBA' })]);
    let worst = 0, total = 0, opaque = 0;
    for (let i = 0; i < pa.pixels.length; i += 4) {
        assert.equal(pb.pixels[i + 3], pa.pixels[i + 3] < 128 ? 0 : 255);
        if (pb.pixels[i + 3]) {
            opaque++;
            for (let k = 0; k < 3; k++) {
                const d = Math.abs(pa.pixels[i + k] - pb.pixels[i + k]);
                worst = Math.max(worst, d);
                total += d;
            }
        }
    }
    return { worst, mean: total / (opaque * 3) };
}
// the largest difference between a's and b's RGB
async function worstRGB(a, b) {
    const [pa, pb] = await Promise.all([a.getPixels({ plane: 'RGB', array: Uint8Array }), b.getPixels({ plane: 'RGB' })]);
    return pa.pixels.reduce((worst, v, i) => Math.max(worst, Math.abs(v - pb.pixels[i])), 0);
}
// the formats that store every test image as it is, and the depth they store it at
const lossless = [
    ['png', index_1.PNG, Uint16Array],
    ['tga', index_1.TGA, Uint8Array],
    ['psd', index_1.PSD, Uint8Array],
    ['tiff', index_1.TIFF, Uint8Array],
    ['dds', index_1.DDS, Uint8Array],
    ['webp', index_1.WebP, Uint8Array],
];
(async () => {
    for (const [format, { save, load }, array] of lossless) {
        for (const [name, img] of Object.entries(exports.images)) {
            await same(img, await load(await save(img)), 'RGBA', array);
            console.log(`ok   ${format} ${name}`);
        }
    }
    const tiff = await index_1.TIFF.load(await index_1.TIFF.save(layered));
    for (let layer = 0; layer < layered.depth; layer++)
        await same(layered.layers[layer], tiff.getLayer(layer), 'RGBA', Uint8Array);
    console.log(`ok   tiff pages`);
    // a DDS keeps a cube's faces, a volume's slices and an array's layers
    const faces = [exports.images.rgb, exports.images.rgba, exports.images.grey, exports.images.smooth, exports.images.indexed, exports.images.gradient];
    for (const layers of [new Layers(faces, 'cube'), new Layers(faces.slice(0, 3), '3d'), new Layers(faces.slice(2, 5))]) {
        const dds = index_1.DDS.load(await index_1.DDS.save(layers));
        assert.equal(dds.type, layers.type);
        for (let layer = 0; layer < layers.depth; layer++)
            await same(layers.layers[layer], { getPixels: options => dds.getPixels({ ...options, layer }) }, 'RGBA', Uint8Array);
        console.log(`ok   dds ${layers.type}`);
    }
    // GIF keeps up to 256 colours exactly; with more, the median cut must stay near them
    for (const [name, img] of Object.entries(exports.images)) {
        const { pixels } = await img.getPixels({ plane: 'RGB', array: Uint8Array });
        const colours = new Set(Array.from({ length: pixels.length / 3 }, (_, i) => pixels[i * 3] << 16 | pixels[i * 3 + 1] << 8 | pixels[i * 3 + 2])).size;
        const { worst, mean } = await quantised(img, index_1.GIF.load(await index_1.GIF.save(img)));
        assert.ok(colours > 256 ? worst <= 32 && mean <= 8 : worst === 0, `${name}: ${colours} colours, worst ${worst}, mean ${mean}`);
        console.log(`ok   gif ${name}`);
    }
    const gif = index_1.GIF.load(await index_1.GIF.save(layered));
    for (let layer = 0; layer < layered.depth; layer++)
        await same(layered.layers[layer], gif.getLayer(layer), 'RGBA', Uint8Array);
    console.log(`ok   gif frames`);
    const webp = index_1.WebP.load(await index_1.WebP.save(layered));
    for (let layer = 0; layer < layered.depth; layer++)
        await same(layered.layers[layer], webp.getLayer(layer), 'RGBA', Uint8Array);
    console.log(`ok   webp frames`);
    // JPEG at its best (quality 100, chroma not subsampled) comes within rounding of every image; at its default
    // (quality 90, chroma halved) close to one whose colour changes smoothly
    for (const [name, img] of Object.entries(exports.images)) {
        const worst = await worstRGB(img, index_1.JPEG.load(await index_1.JPEG.save(img, { quality: 100, subsample: false })));
        assert.ok(worst <= 4, `${name}: worst ${worst}`);
        console.log(`ok   jpeg ${name}`);
    }
    const worst = await worstRGB(exports.images.smooth, index_1.JPEG.load(await index_1.JPEG.save(exports.images.smooth)));
    assert.ok(worst <= 12, `smooth at the default: worst ${worst}`);
    console.log(`ok   jpeg default`);
})().catch(error => {
    console.error(`FAIL ${error.stack}`);
    process.exitCode = 1;
});
//# sourceMappingURL=test_save.js.map