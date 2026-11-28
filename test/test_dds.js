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
const dds_1 = require("../dist/dds");
// The pixels of an uncompressed volume are the bytes of the file after its 128 byte header, in the same order
// A DDS of `body` with a legacy header of bit masks [r, g, b, a], or with a DX10 header of `dxgi`
function makeDDS(width, height, body, format, cube = false) {
    const dx10 = format.dxgi !== undefined;
    const out = new Uint8Array(128 + (dx10 ? 20 : 0) + body.length);
    const dv = new DataView(out.buffer);
    const u32 = (offset, value) => dv.setUint32(offset, value >>> 0, true);
    out.set([0x44, 0x44, 0x53, 0x20]);
    u32(4, 124);
    u32(8, 0x100f); // CAPS | HEIGHT | WIDTH | PITCH | PIXELFORMAT
    u32(12, height);
    u32(16, width);
    u32(20, width * format.bits / 8);
    u32(76, 32);
    if (dx10) {
        u32(80, 0x4); // FOURCC
        out.set([0x44, 0x58, 0x31, 0x30], 84); // 'DX10'
        u32(128, format.dxgi);
        u32(132, 3); // TEXTURE2D
        u32(140, 1); // arraySize
    }
    else {
        const [r, g, b, a] = format.masks;
        u32(80, 0x40 | (a ? 0x1 : 0)); // RGB | ALPHAPIXELS
        u32(88, format.bits);
        u32(92, r);
        u32(96, g);
        u32(100, b);
        u32(104, a);
    }
    u32(108, 0x1000);
    u32(112, cube ? 0xfe00 : 0);
    out.set(body, 128 + (dx10 ? 20 : 0));
    return out;
}
// the pixels the slow way, through the pixels' bitfields
async function slowPixels(image, options) {
    const bytes = image.bytes;
    image.bytes = undefined;
    try {
        return await image.getPixels(options);
    }
    finally {
        image.bytes = bytes;
    }
}
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
(async () => {
    for (const name of ['volume-4x4x4.dds', 'volume-64x64x64.dds']) {
        const file = new Uint8Array((0, fs_1.readFileSync)(`${__dirname}/${name}`));
        const image = dds_1.DDS.load(file);
        const { pixels } = await image.getPixels({ plane: 'RGBA' });
        assert.equal(image.type, '3d');
        assert.ok(Buffer.from(pixels).equals(file.subarray(128)), `${name}: the pixels are not the file's data`);
        // each layer on its own is its slice of the whole
        const layerBytes = image.width * image.height * 4;
        for (let layer = 0; layer < image.depth; layer++) {
            const one = await image.getPixels({ plane: 'RGBA', layer });
            assert.ok(Buffer.from(one.pixels).equals(Buffer.from(pixels.subarray(layer * layerBytes, (layer + 1) * layerBytes))), `${name}: layer ${layer}`);
        }
        console.log(`ok   ${name}`);
    }
    // Whole-byte channels are copied as bytes, which must give what the bitfields do; the first pixel of each is
    // bytes 10, 20, 30, 40 (as many as there are)
    const W = 5, H = 3;
    const formats = [
        { name: 'A8B8G8R8', bits: 32, masks: [0xff, 0xff00, 0xff0000, 0xff000000], first: [10, 20, 30, 40], fast: true },
        { name: 'A8R8G8B8', bits: 32, masks: [0xff0000, 0xff00, 0xff, 0xff000000], first: [30, 20, 10, 40], fast: true },
        { name: 'X8R8G8B8', bits: 32, masks: [0xff0000, 0xff00, 0xff, 0], first: [30, 20, 10, 255], fast: true },
        { name: 'R8G8B8', bits: 24, masks: [0xff0000, 0xff00, 0xff, 0], first: [30, 20, 10, 255], fast: true },
        { name: 'R5G6B5', bits: 16, masks: [0xf800, 0x7e0, 0x1f, 0], first: [16, 129, 82, 255], fast: false },
        { name: 'R8G8B8A8_UNORM', bits: 32, dxgi: 28, first: [10, 20, 30, 40], fast: true },
        { name: 'B8G8R8A8_UNORM', bits: 32, dxgi: 87, first: [30, 20, 10, 40], fast: true },
        { name: 'B8G8R8X8_UNORM', bits: 32, dxgi: 88, first: [30, 20, 10, 255], fast: true },
    ];
    for (const f of formats) {
        const size = f.bits / 8;
        const body = Uint8Array.from({ length: W * H * size }, (_, i) => i < size ? (i + 1) * 10 : (i * 37) & 255);
        const image = dds_1.DDS.load(makeDDS(W, H, body, f));
        assert.equal(!!image.bytes, f.fast, `${f.name}: ${f.fast ? 'not' : ''} copied as bytes`);
        for (const plane of ['RGBA', 'RGB']) {
            const fast = await image.getPixels({ plane });
            const slow = await slowPixels(image, { plane });
            assert.equal(fast.pixels.length, W * H * plane.length, `${f.name} ${plane}: length`);
            assert.ok(same(fast.pixels, slow.pixels), `${f.name} ${plane}: not the same as through the bitfields`);
            assert.deepEqual(Array.from(fast.pixels.subarray(0, plane.length)), f.first.slice(0, plane.length), `${f.name} ${plane}: first pixel`);
        }
        console.log(`ok   ${f.name}`);
    }
    // a cube's faces, whole and each on its own
    {
        const body = Uint8Array.from({ length: W * W * 4 * 6 }, (_, i) => (i * 13) & 255);
        const image = dds_1.DDS.load(makeDDS(W, W, body, formats[1], true));
        assert.equal(image.type, 'cube');
        const all = await image.getPixels({ plane: 'RGBA' });
        assert.ok(same(all.pixels, (await slowPixels(image, { plane: 'RGBA' })).pixels), 'cube: not the same as through the bitfields');
        const face = W * W * 4;
        for (let layer = 0; layer < 6; layer++)
            assert.ok(same((await image.getPixels({ plane: 'RGBA', layer })).pixels, all.pixels.subarray(layer * face, (layer + 1) * face)), `cube: face ${layer}`);
        console.log('ok   cube');
    }
})().catch(error => {
    console.error(`FAIL ${error.message}`);
    process.exitCode = 1;
});
//# sourceMappingURL=test_dds.js.map