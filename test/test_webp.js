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
// Each fixture in webp/ (made by webp/make.py) decodes to exactly what libwebp decodes it to: the PNG beside it, an
// animation's frames one above another
(async () => {
    const dir = `${__dirname}/webp`;
    for (const name of (0, fs_1.readdirSync)(dir).filter(f => f.endsWith('.webp')).map(f => f.slice(0, -5)).sort()) {
        const webp = index_1.WebP.load(new Uint8Array((0, fs_1.readFileSync)(`${dir}/${name}.webp`)));
        const expected = await (await index_1.PNG.load(new Uint8Array((0, fs_1.readFileSync)(`${dir}/${name}.png`)))).getPixels({ plane: 'RGBA' });
        const actual = await webp.getPixels({ plane: 'RGBA' });
        assert.deepEqual([actual.width, actual.height], [expected.width, expected.height], name);
        const differ = actual.pixels.findIndex((v, i) => v !== expected.pixels[i]);
        assert.ok(differ < 0, `${name}: pixel ${differ >> 2} (${(differ >> 2) % actual.width}, ${Math.floor((differ >> 2) / actual.width)}) channel ${differ & 3} is ${actual.pixels[differ]}, not ${expected.pixels[differ]}`);
        console.log(`ok   ${name}${webp.depth ? ` (${webp.depth} frames)` : ''}`);
    }
    const anim = index_1.WebP.load(new Uint8Array((0, fs_1.readFileSync)(`${dir}/anim-lossless.webp`)));
    assert.deepEqual(anim.frames.map(f => f.duration), [100, 50, 70, 120]);
    assert.equal(anim.loops, 0);
    console.log('ok   durations');
})().catch(error => {
    console.error(`FAIL ${error.stack}`);
    process.exitCode = 1;
});
//# sourceMappingURL=test_webp.js.map