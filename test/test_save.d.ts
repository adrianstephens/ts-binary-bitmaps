import { Image, PlaneName } from '../dist/index';
export declare const images: {
    indexed: Image;
    grey: Image;
    greyAlpha: Image;
    rgb: Image;
    rgba: Image;
    deep: Image;
    gradient: Image;
    smooth: Image;
};
export declare function same(a: Image, b: Pick<Image, 'getPixels'>, plane: PlaneName, array: Uint8ArrayConstructor | Uint16ArrayConstructor): Promise<void>;
