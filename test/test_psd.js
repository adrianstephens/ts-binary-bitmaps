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
const psd_1 = require("../dist/psd");
const common_1 = require("../dist/common");
function writeUint16(out, offset, value) {
    out[offset] = (value >> 8) & 0xFF;
    out[offset + 1] = value & 0xFF;
}
function writeUint32(out, offset, value) {
    out[offset] = (value >> 24) & 0xFF;
    out[offset + 1] = (value >> 16) & 0xFF;
    out[offset + 2] = (value >> 8) & 0xFF;
    out[offset + 3] = value & 0xFF;
}
function createPSD(width, height, channels, depth, colorMode, imageData, colorModeData = new Uint8Array(0), compression = 0) {
    const headerSize = 4 + 2 + 6 + 2 + 4 + 4 + 2 + 2 + 4 + colorModeData.length + 4 + 0 + 4 + 0 + 2;
    const buffer = new Uint8Array(headerSize + imageData.length);
    buffer.set([0x38, 0x42, 0x50, 0x53], 0); // '8BPS'
    writeUint16(buffer, 4, 1);
    // reserved 6 bytes remain zero
    writeUint16(buffer, 12, channels);
    writeUint32(buffer, 14, height);
    writeUint32(buffer, 18, width);
    writeUint16(buffer, 22, depth);
    writeUint16(buffer, 24, colorMode);
    writeUint32(buffer, 26, colorModeData.length);
    buffer.set(colorModeData, 30);
    const imageResourcesOffset = 30 + colorModeData.length;
    writeUint32(buffer, imageResourcesOffset, 0);
    const layerInfoOffset = imageResourcesOffset + 4;
    writeUint32(buffer, layerInfoOffset, 0);
    const compressionOffset = layerInfoOffset + 4;
    writeUint16(buffer, compressionOffset, compression);
    buffer.set(imageData, compressionOffset + 2);
    return buffer;
}
async function testRawRgb() {
    const width = 2;
    const height = 1;
    const channels = 3;
    const imageData = new Uint8Array([
        255, 0, // R channel
        0, 255, // G channel
        0, 0 // B channel
    ]);
    const psd = await psd_1.PSD.load(createPSD(width, height, channels, 8, 3, imageData));
    assert.equal(psd.width, width);
    assert.equal(psd.height, height);
    const result = await psd.getPixels({ plane: 'RGB' });
    assert.deepEqual(Array.from(result.pixels), [255, 0, 0, 0, 255, 0]);
    console.log('Raw RGB PSD decode ok');
}
async function testRleGrayscale() {
    const width = 2;
    const height = 1;
    const channels = 1;
    const scanline = new Uint8Array([1, 123, 45]);
    const lengths = new Uint8Array([0, 3]);
    const imageData = new Uint8Array(lengths.length + scanline.length);
    imageData.set(lengths, 0);
    imageData.set(scanline, lengths.length);
    const psd = await psd_1.PSD.load(createPSD(width, height, channels, 8, 1, imageData, new Uint8Array(0), 1));
    assert.equal(psd.width, width);
    assert.equal(psd.height, height);
    const result = await psd.getPixels({ plane: 'RGB' });
    assert.deepEqual(Array.from(result.pixels), [123, 123, 123, 45, 45, 45]);
    console.log('RLE grayscale PSD decode ok');
}
// Guides written with the picture come back as they were (an odd count of them leaves the resource an odd length, which the
// sections after it must not be thrown by), and Photoshop's 1/32 pixel locations keep a half pixel
async function testGuides() {
    for (const guides of [
        [{ at: 10, horizontal: false }, { at: 20.5, horizontal: true }, { at: -3, horizontal: true }],
        [{ at: 1, horizontal: false }, { at: 2, horizontal: true }],
    ]) {
        const data = new Uint8Array(3 * 2 * 4).fill(200);
        const image = Object.assign(new common_1.Image('2d', 3, 2, { RGBA: { width: 3, height: 2, getPixels: async () => data } }), { guides });
        const psd = await psd_1.PSD.load(await psd_1.PSD.save(image));
        assert.deepEqual(psd.guides(), guides);
        const result = await psd.getPixels({ plane: 'RGBA' });
        assert.deepEqual(Array.from(result.pixels), Array.from(data));
    }
    console.log('PSD guides round trip ok');
}
(async () => {
    await testRawRgb();
    await testRleGrayscale();
    await testGuides();
})();
//# sourceMappingURL=test_psd.js.map