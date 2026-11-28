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
// Files from another encoder (Pillow's: pillow/make.py makes them), where its bits are laid out as ours might not be
const file = (name) => new Uint8Array((0, fs_1.readFileSync)(`${__dirname}/pillow/${name}`));
const rgba = async (image) => Array.from((await image.getPixels({ plane: 'RGBA' })).pixels);
(async () => {
    // restart markers change nothing in what is decoded: the same coefficients without them give the same pixels
    for (const name of ['restart', 'restart-grey']) {
        assert.deepEqual(await rgba(index_1.JPEG.load(file(`${name}.jpg`))), await rgba(index_1.JPEG.load(file(`no${name}.jpg`))), name);
        console.log(`ok   ${name}.jpg`);
    }
    // LZW codes from the high bit (TIFF) and from the low bit (GIF), as Pillow decodes them
    for (const [name, format] of [['lzw.tif', index_1.TIFF], ['lzw.gif', index_1.GIF]]) {
        assert.deepEqual(await rgba(format.load(file(name))), await rgba(await index_1.PNG.load(file(`${name}.png`))), name);
        console.log(`ok   ${name}`);
    }
})().catch(error => {
    console.error(`FAIL ${error.message}`);
    process.exitCode = 1;
});
//# sourceMappingURL=test_pillow.js.map