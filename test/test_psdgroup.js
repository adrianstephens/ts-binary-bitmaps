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
const index_1 = require("../dist/index");
// A PSD's layer groups (npm run build first, then npx ts-node -P test/tsconfig.json test/test_psdgroup.ts): the section block of a group's
// end and of the group itself is saved and loaded as it was, a group's blend mode with it; one with no blend mode (as older files have
// it) is only its type.
const W = 4, H = 3;
function layer(name, more = {}) {
    const size = more.blocks ? 0 : W * H * 4;
    return Object.assign(new index_1.LayerImage('2d', more.blocks ? 0 : W, more.blocks ? 0 : H, { RGBA: { width: W, height: H, getPixels: async () => new Uint8Array(size).fill(200) } }), { name, left: 0, top: 0 }, more);
}
class Layers extends index_1.Image {
    layers;
    constructor(layers) {
        super('2d', W, H, { RGBA: { width: W, height: H, getPixels: async () => new Uint8Array(W * H * 4).fill(255) } });
        this.layers = layers;
    }
    getLayer(i) {
        return this.layers[+i];
    }
}
(async () => {
    const psd = await index_1.PSD.load(await index_1.PSD.save(new Layers([
        layer('back'),
        layer('</Layer group>', { blocks: { lsct: { key: 'lsct', type: 3 } } }),
        layer('inside'),
        layer('group', { blocks: { lsct: { key: 'lsct', type: 2, blend: { key: 'pass' }, subType: 0 } } }),
    ])));
    const sections = psd.psd.layerAndMaskInfo.layerInfo.layers.map(l => l.extraData.blocks.lsct);
    assert.strictEqual(sections[0], undefined, 'a layer has no section');
    assert.strictEqual(sections[1].type, 3, 'a group\'s end is one');
    assert.strictEqual(sections[1].blend, undefined, 'with no blend mode');
    assert.deepStrictEqual({ type: sections[3].type, blend: sections[3].blend?.key, subType: sections[3].subType }, { type: 2, blend: 'pass', subType: 0 }, 'a group\'s section is kept, with its blend mode');
    console.log('psd groups ok');
})().catch(e => { console.error(e); process.exit(1); });
//# sourceMappingURL=test_psdgroup.js.map