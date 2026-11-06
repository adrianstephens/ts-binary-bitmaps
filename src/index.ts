/// <reference types="node" />

import * as zlib from 'zlib';
export * from './browser.js';

import {configureDecompression, configureCompression} from '@isopodlabs/binary';

configureDecompression('deflate', buffer => new Promise((resolve, reject) => {
	zlib.inflate(buffer, (err, result) => err ? reject(err) : resolve(result));
}));

configureDecompression('deflate-raw', buffer => new Promise((resolve, reject) => {
	zlib.inflateRaw(buffer, (err, result) => err ? reject(err) : resolve(result));
}));

configureDecompression('gzip', buffer => new Promise((resolve, reject) => {
	zlib.gunzip(buffer, (err, result) => err ? reject(err) : resolve(result));
}));

configureCompression('deflate', buffer => new Promise((resolve, reject) => {
	zlib.deflate(buffer, (err, result) => err ? reject(err) : resolve(result));
}));

configureCompression('deflate-raw', buffer => new Promise((resolve, reject) => {
	zlib.deflateRaw(buffer, (err, result) => err ? reject(err) : resolve(result));
}));

configureCompression('gzip', buffer => new Promise((resolve, reject) => {
	zlib.gzip(buffer, (err, result) => err ? reject(err) : resolve(result));
}));
