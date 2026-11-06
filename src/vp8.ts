//-----------------------------------------------------------------------------
// VP8 key frames, as lossy WebP holds them (RFC 6386), decoded to the planes libwebp decodes them to and converted to
// RGB as it converts them, so a file looks here exactly as it does anywhere libwebp shows it
//-----------------------------------------------------------------------------

// probabilities: of each coefficient token by block type, band, context and node; of the updates to those; and of each
// 4x4 intra mode by the modes above and to the left of it
const COEFFS_PROBA0 = Uint8Array.of(
	128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128,
	253, 136, 254, 255, 228, 219, 128, 128, 128, 128, 128, 189, 129, 242, 255, 227, 213, 255, 219, 128, 128, 128, 106, 126, 227, 252, 214, 209, 255, 255, 128, 128, 128,
	1, 98, 248, 255, 236, 226, 255, 255, 128, 128, 128, 181, 133, 238, 254, 221, 234, 255, 154, 128, 128, 128, 78, 134, 202, 247, 198, 180, 255, 219, 128, 128, 128,
	1, 185, 249, 255, 243, 255, 128, 128, 128, 128, 128, 184, 150, 247, 255, 236, 224, 128, 128, 128, 128, 128, 77, 110, 216, 255, 236, 230, 128, 128, 128, 128, 128,
	1, 101, 251, 255, 241, 255, 128, 128, 128, 128, 128, 170, 139, 241, 252, 236, 209, 255, 255, 128, 128, 128, 37, 116, 196, 243, 228, 255, 255, 255, 128, 128, 128,
	1, 204, 254, 255, 245, 255, 128, 128, 128, 128, 128, 207, 160, 250, 255, 238, 128, 128, 128, 128, 128, 128, 102, 103, 231, 255, 211, 171, 128, 128, 128, 128, 128,
	1, 152, 252, 255, 240, 255, 128, 128, 128, 128, 128, 177, 135, 243, 255, 234, 225, 128, 128, 128, 128, 128, 80, 129, 211, 255, 194, 224, 128, 128, 128, 128, 128,
	1, 1, 255, 128, 128, 128, 128, 128, 128, 128, 128, 246, 1, 255, 128, 128, 128, 128, 128, 128, 128, 128, 255, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128,
	198, 35, 237, 223, 193, 187, 162, 160, 145, 155, 62, 131, 45, 198, 221, 172, 176, 220, 157, 252, 221, 1, 68, 47, 146, 208, 149, 167, 221, 162, 255, 223, 128,
	1, 149, 241, 255, 221, 224, 255, 255, 128, 128, 128, 184, 141, 234, 253, 222, 220, 255, 199, 128, 128, 128, 81, 99, 181, 242, 176, 190, 249, 202, 255, 255, 128,
	1, 129, 232, 253, 214, 197, 242, 196, 255, 255, 128, 99, 121, 210, 250, 201, 198, 255, 202, 128, 128, 128, 23, 91, 163, 242, 170, 187, 247, 210, 255, 255, 128,
	1, 200, 246, 255, 234, 255, 128, 128, 128, 128, 128, 109, 178, 241, 255, 231, 245, 255, 255, 128, 128, 128, 44, 130, 201, 253, 205, 192, 255, 255, 128, 128, 128,
	1, 132, 239, 251, 219, 209, 255, 165, 128, 128, 128, 94, 136, 225, 251, 218, 190, 255, 255, 128, 128, 128, 22, 100, 174, 245, 186, 161, 255, 199, 128, 128, 128,
	1, 182, 249, 255, 232, 235, 128, 128, 128, 128, 128, 124, 143, 241, 255, 227, 234, 128, 128, 128, 128, 128, 35, 77, 181, 251, 193, 211, 255, 205, 128, 128, 128,
	1, 157, 247, 255, 236, 231, 255, 255, 128, 128, 128, 121, 141, 235, 255, 225, 227, 255, 255, 128, 128, 128, 45, 99, 188, 251, 195, 217, 255, 224, 128, 128, 128,
	1, 1, 251, 255, 213, 255, 128, 128, 128, 128, 128, 203, 1, 248, 255, 255, 128, 128, 128, 128, 128, 128, 137, 1, 177, 255, 224, 255, 128, 128, 128, 128, 128,
	253, 9, 248, 251, 207, 208, 255, 192, 128, 128, 128, 175, 13, 224, 243, 193, 185, 249, 198, 255, 255, 128, 73, 17, 171, 221, 161, 179, 236, 167, 255, 234, 128,
	1, 95, 247, 253, 212, 183, 255, 255, 128, 128, 128, 239, 90, 244, 250, 211, 209, 255, 255, 128, 128, 128, 155, 77, 195, 248, 188, 195, 255, 255, 128, 128, 128,
	1, 24, 239, 251, 218, 219, 255, 205, 128, 128, 128, 201, 51, 219, 255, 196, 186, 128, 128, 128, 128, 128, 69, 46, 190, 239, 201, 218, 255, 228, 128, 128, 128,
	1, 191, 251, 255, 255, 128, 128, 128, 128, 128, 128, 223, 165, 249, 255, 213, 255, 128, 128, 128, 128, 128, 141, 124, 248, 255, 255, 128, 128, 128, 128, 128, 128,
	1, 16, 248, 255, 255, 128, 128, 128, 128, 128, 128, 190, 36, 230, 255, 236, 255, 128, 128, 128, 128, 128, 149, 1, 255, 128, 128, 128, 128, 128, 128, 128, 128,
	1, 226, 255, 128, 128, 128, 128, 128, 128, 128, 128, 247, 192, 255, 128, 128, 128, 128, 128, 128, 128, 128, 240, 128, 255, 128, 128, 128, 128, 128, 128, 128, 128,
	1, 134, 252, 255, 255, 128, 128, 128, 128, 128, 128, 213, 62, 250, 255, 255, 128, 128, 128, 128, 128, 128, 55, 93, 255, 128, 128, 128, 128, 128, 128, 128, 128,
	128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128, 128,
	202, 24, 213, 235, 186, 191, 220, 160, 240, 175, 255, 126, 38, 182, 232, 169, 184, 228, 174, 255, 187, 128, 61, 46, 138, 219, 151, 178, 240, 170, 255, 216, 128,
	1, 112, 230, 250, 199, 191, 247, 159, 255, 255, 128, 166, 109, 228, 252, 211, 215, 255, 174, 128, 128, 128, 39, 77, 162, 232, 172, 180, 245, 178, 255, 255, 128,
	1, 52, 220, 246, 198, 199, 249, 220, 255, 255, 128, 124, 74, 191, 243, 183, 193, 250, 221, 255, 255, 128, 24, 71, 130, 219, 154, 170, 243, 182, 255, 255, 128,
	1, 182, 225, 249, 219, 240, 255, 224, 128, 128, 128, 149, 150, 226, 252, 216, 205, 255, 171, 128, 128, 128, 28, 108, 170, 242, 183, 194, 254, 223, 255, 255, 128,
	1, 81, 230, 252, 204, 203, 255, 192, 128, 128, 128, 123, 102, 209, 247, 188, 196, 255, 233, 128, 128, 128, 20, 95, 153, 243, 164, 173, 255, 203, 128, 128, 128,
	1, 222, 248, 255, 216, 213, 128, 128, 128, 128, 128, 168, 175, 246, 252, 235, 205, 255, 255, 128, 128, 128, 47, 116, 215, 255, 211, 212, 255, 255, 128, 128, 128,
	1, 121, 236, 253, 212, 214, 255, 255, 128, 128, 128, 141, 84, 213, 252, 201, 202, 255, 219, 128, 128, 128, 42, 80, 160, 240, 162, 185, 255, 205, 128, 128, 128,
	1, 1, 255, 128, 128, 128, 128, 128, 128, 128, 128, 244, 1, 255, 128, 128, 128, 128, 128, 128, 128, 128, 238, 1, 255, 128, 128, 128, 128, 128, 128, 128, 128,
);
const COEFFS_UPDATE_PROBA = Uint8Array.of(
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	176, 246, 255, 255, 255, 255, 255, 255, 255, 255, 255, 223, 241, 252, 255, 255, 255, 255, 255, 255, 255, 255, 249, 253, 253, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 244, 252, 255, 255, 255, 255, 255, 255, 255, 255, 234, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 253, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 246, 254, 255, 255, 255, 255, 255, 255, 255, 255, 239, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 248, 254, 255, 255, 255, 255, 255, 255, 255, 255, 251, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255, 251, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 254, 253, 255, 254, 255, 255, 255, 255, 255, 255, 250, 255, 254, 255, 254, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	217, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 225, 252, 241, 253, 255, 255, 254, 255, 255, 255, 255, 234, 250, 241, 250, 253, 255, 253, 254, 255, 255, 255,
	255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 223, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 238, 253, 254, 254, 255, 255, 255, 255, 255, 255, 255,
	255, 248, 254, 255, 255, 255, 255, 255, 255, 255, 255, 249, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 253, 255, 255, 255, 255, 255, 255, 255, 255, 255, 247, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255, 252, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 253, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 254, 253, 255, 255, 255, 255, 255, 255, 255, 255, 250, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	186, 251, 250, 255, 255, 255, 255, 255, 255, 255, 255, 234, 251, 244, 254, 255, 255, 255, 255, 255, 255, 255, 251, 251, 243, 253, 254, 255, 254, 255, 255, 255, 255,
	255, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255, 236, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255, 251, 253, 253, 254, 254, 255, 255, 255, 255, 255, 255,
	255, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 254, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	248, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 250, 254, 252, 254, 255, 255, 255, 255, 255, 255, 255, 248, 254, 249, 253, 255, 255, 255, 255, 255, 255, 255,
	255, 253, 253, 255, 255, 255, 255, 255, 255, 255, 255, 246, 253, 253, 255, 255, 255, 255, 255, 255, 255, 255, 252, 254, 251, 254, 254, 255, 255, 255, 255, 255, 255,
	255, 254, 252, 255, 255, 255, 255, 255, 255, 255, 255, 248, 254, 253, 255, 255, 255, 255, 255, 255, 255, 255, 253, 255, 254, 254, 255, 255, 255, 255, 255, 255, 255,
	255, 251, 254, 255, 255, 255, 255, 255, 255, 255, 255, 245, 251, 254, 255, 255, 255, 255, 255, 255, 255, 255, 253, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 251, 253, 255, 255, 255, 255, 255, 255, 255, 255, 252, 253, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 252, 255, 255, 255, 255, 255, 255, 255, 255, 255, 249, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 253, 255, 255, 255, 255, 255, 255, 255, 255, 250, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
	255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 254, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255,
);
const BMODES_PROBA = Uint8Array.of(
	231, 120, 48, 89, 115, 113, 120, 152, 112, 152, 179, 64, 126, 170, 118, 46, 70, 95, 175, 69, 143, 80, 85, 82, 72, 155, 103,
	56, 58, 10, 171, 218, 189, 17, 13, 152, 114, 26, 17, 163, 44, 195, 21, 10, 173, 121, 24, 80, 195, 26, 62, 44, 64, 85,
	144, 71, 10, 38, 171, 213, 144, 34, 26, 170, 46, 55, 19, 136, 160, 33, 206, 71, 63, 20, 8, 114, 114, 208, 12, 9, 226,
	81, 40, 11, 96, 182, 84, 29, 16, 36, 134, 183, 89, 137, 98, 101, 106, 165, 148, 72, 187, 100, 130, 157, 111, 32, 75, 80,
	66, 102, 167, 99, 74, 62, 40, 234, 128, 41, 53, 9, 178, 241, 141, 26, 8, 107, 74, 43, 26, 146, 73, 166, 49, 23, 157,
	65, 38, 105, 160, 51, 52, 31, 115, 128, 104, 79, 12, 27, 217, 255, 87, 17, 7, 87, 68, 71, 44, 114, 51, 15, 186, 23,
	47, 41, 14, 110, 182, 183, 21, 17, 194, 66, 45, 25, 102, 197, 189, 23, 18, 22, 88, 88, 147, 150, 42, 46, 45, 196, 205,
	43, 97, 183, 117, 85, 38, 35, 179, 61, 39, 53, 200, 87, 26, 21, 43, 232, 171, 56, 34, 51, 104, 114, 102, 29, 93, 77,
	39, 28, 85, 171, 58, 165, 90, 98, 64, 34, 22, 116, 206, 23, 34, 43, 166, 73, 107, 54, 32, 26, 51, 1, 81, 43, 31,
	68, 25, 106, 22, 64, 171, 36, 225, 114, 34, 19, 21, 102, 132, 188, 16, 76, 124, 62, 18, 78, 95, 85, 57, 50, 48, 51,
	193, 101, 35, 159, 215, 111, 89, 46, 111, 60, 148, 31, 172, 219, 228, 21, 18, 111, 112, 113, 77, 85, 179, 255, 38, 120, 114,
	40, 42, 1, 196, 245, 209, 10, 25, 109, 88, 43, 29, 140, 166, 213, 37, 43, 154, 61, 63, 30, 155, 67, 45, 68, 1, 209,
	100, 80, 8, 43, 154, 1, 51, 26, 71, 142, 78, 78, 16, 255, 128, 34, 197, 171, 41, 40, 5, 102, 211, 183, 4, 1, 221,
	51, 50, 17, 168, 209, 192, 23, 25, 82, 138, 31, 36, 171, 27, 166, 38, 44, 229, 67, 87, 58, 169, 82, 115, 26, 59, 179,
	63, 59, 90, 180, 59, 166, 93, 73, 154, 40, 40, 21, 116, 143, 209, 34, 39, 175, 47, 15, 16, 183, 34, 223, 49, 45, 183,
	46, 17, 33, 183, 6, 98, 15, 32, 183, 57, 46, 22, 24, 128, 1, 54, 17, 37, 65, 32, 73, 115, 28, 128, 23, 128, 205,
	40, 3, 9, 115, 51, 192, 18, 6, 223, 87, 37, 9, 115, 59, 77, 64, 21, 47, 104, 55, 44, 218, 9, 54, 53, 130, 226,
	64, 90, 70, 205, 40, 41, 23, 26, 57, 54, 57, 112, 184, 5, 41, 38, 166, 213, 30, 34, 26, 133, 152, 116, 10, 32, 134,
	39, 19, 53, 221, 26, 114, 32, 73, 255, 31, 9, 65, 234, 2, 15, 1, 118, 73, 75, 32, 12, 51, 192, 255, 160, 43, 51,
	88, 31, 35, 67, 102, 85, 55, 186, 85, 56, 21, 23, 111, 59, 205, 45, 37, 192, 55, 38, 70, 124, 73, 102, 1, 34, 98,
	125, 98, 42, 88, 104, 85, 117, 175, 82, 95, 84, 53, 89, 128, 100, 113, 101, 45, 75, 79, 123, 47, 51, 128, 81, 171, 1,
	57, 17, 5, 71, 102, 57, 53, 41, 49, 38, 33, 13, 121, 57, 73, 26, 1, 85, 41, 10, 67, 138, 77, 110, 90, 47, 114,
	115, 21, 2, 10, 102, 255, 166, 23, 6, 101, 29, 16, 10, 85, 128, 101, 196, 26, 57, 18, 10, 102, 102, 213, 34, 20, 43,
	117, 20, 15, 36, 163, 128, 68, 1, 26, 102, 61, 71, 37, 34, 53, 31, 243, 192, 69, 60, 71, 38, 73, 119, 28, 222, 37,
	68, 45, 128, 34, 1, 47, 11, 245, 171, 62, 17, 19, 70, 146, 85, 55, 62, 70, 37, 43, 37, 154, 100, 163, 85, 160, 1,
	63, 9, 92, 136, 28, 64, 32, 201, 85, 75, 15, 9, 9, 64, 255, 184, 119, 16, 86, 6, 28, 5, 64, 255, 25, 248, 1,
	56, 8, 17, 132, 137, 255, 55, 116, 128, 58, 15, 20, 82, 135, 57, 26, 121, 40, 164, 50, 31, 137, 154, 133, 25, 35, 218,
	51, 103, 44, 131, 131, 123, 31, 6, 158, 86, 40, 64, 135, 148, 224, 45, 183, 128, 22, 26, 17, 131, 240, 154, 14, 1, 209,
	45, 16, 21, 91, 64, 222, 7, 1, 197, 56, 21, 39, 155, 60, 138, 23, 102, 213, 83, 12, 13, 54, 192, 255, 68, 47, 28,
	85, 26, 85, 85, 128, 128, 32, 146, 171, 18, 11, 7, 63, 144, 171, 4, 4, 246, 35, 27, 10, 146, 174, 171, 12, 26, 128,
	190, 80, 35, 99, 180, 80, 126, 54, 45, 85, 126, 47, 87, 176, 51, 41, 20, 32, 101, 75, 128, 139, 118, 146, 116, 128, 85,
	56, 41, 15, 176, 236, 85, 37, 9, 62, 71, 30, 17, 119, 118, 255, 17, 18, 138, 101, 38, 60, 138, 55, 70, 43, 26, 142,
	146, 36, 19, 30, 171, 255, 97, 27, 20, 138, 45, 61, 62, 219, 1, 81, 188, 64, 32, 41, 20, 117, 151, 142, 20, 21, 163,
	112, 19, 12, 61, 195, 128, 48, 4, 24,
);

const DC_TABLE = Uint8Array.of(
	4, 5, 6, 7, 8, 9, 10, 10, 11, 12, 13, 14, 15, 16, 17, 17, 18, 19, 20, 20, 21, 21, 22, 22, 23, 23, 24, 25, 25, 26, 27, 28,
	29, 30, 31, 32, 33, 34, 35, 36, 37, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58,
	59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
	91, 93, 95, 96, 98, 100, 101, 102, 104, 106, 108, 110, 112, 114, 116, 118, 122, 124, 126, 128, 130, 132, 134, 136, 138, 140, 143, 145, 148, 151, 154, 157,
);
const AC_TABLE = Uint16Array.of(
	4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,
	36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 60, 62, 64, 66, 68, 70, 72, 74, 76,
	78, 80, 82, 84, 86, 88, 90, 92, 94, 96, 98, 100, 102, 104, 106, 108, 110, 112, 114, 116, 119, 122, 125, 128, 131, 134, 137, 140, 143, 146, 149, 152,
	155, 158, 161, 164, 167, 170, 173, 177, 181, 185, 189, 193, 197, 201, 205, 209, 213, 217, 221, 225, 229, 234, 239, 245, 249, 254, 259, 264, 269, 274, 279, 284,
);

const BANDS		= Uint8Array.of(0, 1, 2, 3, 6, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 7, 0);	// (with a sentinel)
const ZIGZAG	= Uint8Array.of(0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15);
const CAT3456	= [[173, 148, 140], [176, 155, 140, 135], [180, 157, 141, 134, 130], [254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129]];

// prediction modes, in libwebp's order (which its tables follow): the 4x4 ones, of which the first four are the 16x16 and
// chroma ones too, then DC without the samples an edge of the frame lacks
const enum Mode { DC, TM, VE, HE, RD, VR, LD, VL, HD, HU, DCNoTop = 4, DCNoLeft, DCNoTopLeft }

// block types, which pick the coefficient probabilities
const enum Type { I16AC, I16DC, Chroma, I4 }

const clip8		= (v: number) => v < 0 ? 0 : v > 255 ? 255 : v;
const sclip1	= (v: number) => v < -128 ? -128 : v > 127 ? 127 : v;
const sclip2	= (v: number) => v < -16 ? -16 : v > 15 ? 15 : v;

class BoolDecoder {
	private value: number;
	private range	= 255;
	private count	= 0;
	private pos: number;

	constructor(private data: Uint8Array, start: number, private end: number) {
		this.value	= this.byte(start) << 8 | this.byte(start + 1);
		this.pos	= start + 2;
	}
	private byte(i: number) {
		return i < this.end ? this.data[i] : 0;
	}
	bit(prob: number) {
		const split = 1 + (((this.range - 1) * prob) >> 8);
		let bit = 0;
		if (this.value >= split << 8) {
			bit = 1;
			this.range -= split;
			this.value -= split << 8;
		} else {
			this.range = split;
		}
		if (this.range < 128) {
			const shift = Math.clz32(this.range) - 24;
			this.range <<= shift;
			this.value <<= shift;
			if ((this.count += shift) >= 8) {
				this.count -= 8;
				this.value |= this.byte(this.pos++) << this.count;
			}
		}
		return bit;
	}
	literal(n: number) {
		let v = 0;
		while (n--)
			v = v << 1 | this.bit(128);
		return v;
	}
	signed(n: number) {
		const v = this.literal(n);
		return this.bit(128) ? -v : v;
	}
	// a literal of `n` bits if a flag says one is there, else 0
	optional(n: number) {
		return this.bit(128) ? this.signed(n) : 0;
	}
}

//-----------------------------------------------------------------------------
// coefficients
//-----------------------------------------------------------------------------

function largeValue(br: BoolDecoder, proba: Uint8Array, p: number) {
	if (!br.bit(proba[p + 3]))
		return br.bit(proba[p + 4]) ? 3 + br.bit(proba[p + 5]) : 2;
	if (!br.bit(proba[p + 6]))
		return br.bit(proba[p + 7]) ? 7 + 2 * br.bit(165) + br.bit(145) : 5 + br.bit(159);
	const bit1	= br.bit(proba[p + 8]);
	const cat	= 2 * bit1 + br.bit(proba[p + 9 + bit1]);
	let v = 0;
	for (const prob of CAT3456[cat])
		v += v + br.bit(prob);
	return v + 3 + (8 << cat);
}

// A block's coefficients from the `n`th on, dequantised into out[at..]; returns one past the last that isn't zero
function coeffs(br: BoolDecoder, proba: Uint8Array, type: Type, ctx: number, dc: number, ac: number, n: number, out: Int16Array, at: number) {
	const row = (n: number) => (type * 8 + BANDS[n]) * 33;
	let p = row(n) + ctx * 11;
	for (; n < 16; ++n) {
		if (!br.bit(proba[p]))
			return n;
		while (!br.bit(proba[p + 1])) {
			p = row(++n);
			if (n === 16)
				return 16;
		}
		let v = 1;
		if (br.bit(proba[p + 2])) {
			v = largeValue(br, proba, p);
			p = row(n + 1) + 22;
		} else {
			p = row(n + 1) + 11;
		}
		out[at + ZIGZAG[n]] = (br.bit(128) ? -v : v) * (n > 0 ? ac : dc);
	}
	return 16;
}

//-----------------------------------------------------------------------------
// transforms and predictions, on a macroblock's work area: rows BPS apart with the samples above and to the left of it
//-----------------------------------------------------------------------------

const BPS = 32, Y_OFF = BPS + 8, U_OFF = Y_OFF + BPS * 16 + BPS, V_OFF = U_OFF + 16;

const mul1 = (a: number) => ((a * 20091) >> 16) + a;
const mul2 = (a: number) => (a * 35468) >> 16;

function transform(src: Int16Array, at: number, dst: Uint8Array, d: number) {
	const tmp = new Int32Array(16);
	for (let i = 0; i < 4; ++i) {
		const a = src[at + i] + src[at + 8 + i];
		const b = src[at + i] - src[at + 8 + i];
		const c = mul2(src[at + 4 + i]) - mul1(src[at + 12 + i]);
		const e = mul1(src[at + 4 + i]) + mul2(src[at + 12 + i]);
		tmp[i * 4 + 0] = a + e;
		tmp[i * 4 + 1] = b + c;
		tmp[i * 4 + 2] = b - c;
		tmp[i * 4 + 3] = a - e;
	}
	for (let i = 0; i < 4; ++i, d += BPS) {
		const dc	= tmp[i] + 4;
		const a		= dc + tmp[8 + i];
		const b		= dc - tmp[8 + i];
		const c		= mul2(tmp[4 + i]) - mul1(tmp[12 + i]);
		const e		= mul1(tmp[4 + i]) + mul2(tmp[12 + i]);
		dst[d + 0] = clip8(dst[d + 0] + ((a + e) >> 3));
		dst[d + 1] = clip8(dst[d + 1] + ((b + c) >> 3));
		dst[d + 2] = clip8(dst[d + 2] + ((b - c) >> 3));
		dst[d + 3] = clip8(dst[d + 3] + ((a - e) >> 3));
	}
}

// (when only coefficients 0, 1 and 4 aren't zero)
function transformAC3(src: Int16Array, at: number, dst: Uint8Array, d: number) {
	const a = src[at] + 4;
	const c4 = mul2(src[at + 4]), d4 = mul1(src[at + 4]);
	const c1 = mul2(src[at + 1]), d1 = mul1(src[at + 1]);
	[a + d4, a + c4, a - c4, a - d4].forEach((dc, y) => {
		const o = d + y * BPS;
		dst[o + 0] = clip8(dst[o + 0] + ((dc + d1) >> 3));
		dst[o + 1] = clip8(dst[o + 1] + ((dc + c1) >> 3));
		dst[o + 2] = clip8(dst[o + 2] + ((dc - c1) >> 3));
		dst[o + 3] = clip8(dst[o + 3] + ((dc - d1) >> 3));
	});
}

function transformDC(src: Int16Array, at: number, dst: Uint8Array, d: number) {
	const dc = (src[at] + 4) >> 3;
	for (let y = 0; y < 4; ++y)
		for (let x = 0; x < 4; ++x)
			dst[d + x + y * BPS] = clip8(dst[d + x + y * BPS] + dc);
}

// a 4x4 block by how many of its coefficients aren't zero, coded in two bits (see nzCode)
function transformBlock(code: number, src: Int16Array, at: number, dst: Uint8Array, d: number) {
	if (code === 3)
		transform(src, at, dst, d);
	else if (code === 2)
		transformAC3(src, at, dst, d);
	else if (code === 1)
		transformDC(src, at, dst, d);
}

// a chroma plane's four blocks, from their codes in eight bits
function transformUV(codes: number, src: Int16Array, at: number, dst: Uint8Array, d: number) {
	const offsets = [0, 4, 4 * BPS, 4 * BPS + 4];
	if (codes & 0xaa)
		offsets.forEach((o, i) => transform(src, at + i * 16, dst, d + o));
	else if (codes & 0xff)
		offsets.forEach((o, i) => src[at + i * 16] && transformDC(src, at + i * 16, dst, d + o));
}

// the Walsh-Hadamard transform of the luma DCs, into each block's first coefficient
function transformWHT(src: Int16Array, out: Int16Array) {
	const tmp = new Int32Array(16);
	for (let i = 0; i < 4; ++i) {
		const a0 = src[i] + src[12 + i], a1 = src[4 + i] + src[8 + i];
		const a2 = src[4 + i] - src[8 + i], a3 = src[i] - src[12 + i];
		tmp[i]		= a0 + a1;
		tmp[8 + i]	= a0 - a1;
		tmp[4 + i]	= a3 + a2;
		tmp[12 + i]	= a3 - a2;
	}
	for (let i = 0; i < 4; ++i) {
		const dc = tmp[i * 4] + 3;
		const a0 = dc + tmp[i * 4 + 3], a1 = tmp[i * 4 + 1] + tmp[i * 4 + 2];
		const a2 = tmp[i * 4 + 1] - tmp[i * 4 + 2], a3 = dc - tmp[i * 4 + 3];
		out[i * 64 + 0]		= (a0 + a1) >> 3;
		out[i * 64 + 16]	= (a3 + a2) >> 3;
		out[i * 64 + 32]	= (a0 - a1) >> 3;
		out[i * 64 + 48]	= (a3 - a2) >> 3;
	}
}

const avg3 = (a: number, b: number, c: number) => (a + 2 * b + c + 2) >> 2;
const avg2 = (a: number, b: number) => (a + b + 1) >> 1;

function fill(dst: Uint8Array, d: number, size: number, v: number) {
	for (let y = 0; y < size; ++y)
		dst.fill(v, d + y * BPS, d + y * BPS + size);
}

function trueMotion(dst: Uint8Array, d: number, size: number) {
	const tl = dst[d - BPS - 1];
	for (let y = 0; y < size; ++y) {
		const left = dst[d + y * BPS - 1] - tl;
		for (let x = 0; x < size; ++x)
			dst[d + y * BPS + x] = clip8(dst[d - BPS + x] + left);
	}
}

// 16x16 luma or 8x8 chroma
function predictBlock(mode: Mode, dst: Uint8Array, d: number, size: number) {
	const shift = size === 16 ? 4 : 3;
	const sum = (top: boolean, left: boolean) => {
		let s = 0;
		for (let i = 0; i < size; ++i)
			s += (top ? dst[d - BPS + i] : 0) + (left ? dst[d - 1 + i * BPS] : 0);
		return s;
	};
	switch (mode) {
		case Mode.DC:			return fill(dst, d, size, (sum(true, true) + size) >> (shift + 1));
		case Mode.DCNoTop:		return fill(dst, d, size, (sum(false, true) + (size >> 1)) >> shift);
		case Mode.DCNoLeft:		return fill(dst, d, size, (sum(true, false) + (size >> 1)) >> shift);
		case Mode.DCNoTopLeft:	return fill(dst, d, size, 0x80);
		case Mode.TM:			return trueMotion(dst, d, size);
		case Mode.VE:
			for (let y = 0; y < size; ++y)
				dst.copyWithin(d + y * BPS, d - BPS, d - BPS + size);
			return;
		case Mode.HE:
			for (let y = 0; y < size; ++y)
				dst.fill(dst[d + y * BPS - 1], d + y * BPS, d + y * BPS + size);
			return;
	}
}

function predict4(mode: Mode, dst: Uint8Array, d: number) {
	const top	= (i: number) => dst[d - BPS + i];		// (-1 for the corner)
	const left	= (i: number) => dst[d - 1 + i * BPS];
	const put	= (x: number, y: number, v: number) => dst[d + x + y * BPS] = v;
	const X = top(-1), A = top(0), B = top(1), C = top(2), D = top(3), E = top(4), F = top(5), G = top(6), H = top(7);
	const I = left(0), J = left(1), K = left(2), L = left(3);
	switch (mode) {
		case Mode.DC: {
			let dc = 4;
			for (let i = 0; i < 4; ++i)
				dc += top(i) + left(i);
			return fill(dst, d, 4, dc >> 3);
		}
		case Mode.TM:
			return trueMotion(dst, d, 4);
		case Mode.VE: {
			const vals = [avg3(X, A, B), avg3(A, B, C), avg3(B, C, D), avg3(C, D, E)];
			for (let y = 0; y < 4; ++y)
				vals.forEach((v, x) => put(x, y, v));
			return;
		}
		case Mode.HE:
			[avg3(X, I, J), avg3(I, J, K), avg3(J, K, L), avg3(K, L, L)].forEach((v, y) => dst.fill(v, d + y * BPS, d + y * BPS + 4));
			return;
		case Mode.RD:
			// each diagonal x - y is one value
			[avg3(J, K, L), avg3(I, J, K), avg3(X, I, J), avg3(A, X, I), avg3(B, A, X), avg3(C, B, A), avg3(D, C, B)].forEach((v, i) => {
				for (let y = 0; y < 4; ++y) {
					const x = i - 3 + y;
					if (x >= 0 && x < 4)
						put(x, y, v);
				}
			});
			return;
		case Mode.LD:
			// each diagonal x + y is one value
			[avg3(A, B, C), avg3(B, C, D), avg3(C, D, E), avg3(D, E, F), avg3(E, F, G), avg3(F, G, H), avg3(G, H, H)].forEach((v, i) => {
				for (let y = 0; y < 4; ++y) {
					const x = i - y;
					if (x >= 0 && x < 4)
						put(x, y, v);
				}
			});
			return;
		case Mode.VR:
			put(0, 0, avg2(X, A)); put(1, 2, avg2(X, A));
			put(1, 0, avg2(A, B)); put(2, 2, avg2(A, B));
			put(2, 0, avg2(B, C)); put(3, 2, avg2(B, C));
			put(3, 0, avg2(C, D));
			put(0, 3, avg3(K, J, I));
			put(0, 2, avg3(J, I, X));
			put(0, 1, avg3(I, X, A)); put(1, 3, avg3(I, X, A));
			put(1, 1, avg3(X, A, B)); put(2, 3, avg3(X, A, B));
			put(2, 1, avg3(A, B, C)); put(3, 3, avg3(A, B, C));
			put(3, 1, avg3(B, C, D));
			return;
		case Mode.VL:
			put(0, 0, avg2(A, B));
			put(1, 0, avg2(B, C)); put(0, 2, avg2(B, C));
			put(2, 0, avg2(C, D)); put(1, 2, avg2(C, D));
			put(3, 0, avg2(D, E)); put(2, 2, avg2(D, E));
			put(0, 1, avg3(A, B, C));
			put(1, 1, avg3(B, C, D)); put(0, 3, avg3(B, C, D));
			put(2, 1, avg3(C, D, E)); put(1, 3, avg3(C, D, E));
			put(3, 1, avg3(D, E, F)); put(2, 3, avg3(D, E, F));
			put(3, 2, avg3(E, F, G));
			put(3, 3, avg3(F, G, H));
			return;
		case Mode.HU:
			put(0, 0, avg2(I, J));
			put(2, 0, avg2(J, K)); put(0, 1, avg2(J, K));
			put(2, 1, avg2(K, L)); put(0, 2, avg2(K, L));
			put(1, 0, avg3(I, J, K));
			put(3, 0, avg3(J, K, L)); put(1, 1, avg3(J, K, L));
			put(3, 1, avg3(K, L, L)); put(1, 2, avg3(K, L, L));
			put(3, 2, L); put(2, 2, L);
			put(0, 3, L); put(1, 3, L); put(2, 3, L); put(3, 3, L);
			return;
		case Mode.HD:
			put(0, 0, avg2(I, X)); put(2, 1, avg2(I, X));
			put(0, 1, avg2(J, I)); put(2, 2, avg2(J, I));
			put(0, 2, avg2(K, J)); put(2, 3, avg2(K, J));
			put(0, 3, avg2(L, K));
			put(3, 0, avg3(A, B, C));
			put(2, 0, avg3(X, A, B));
			put(1, 0, avg3(I, X, A)); put(3, 1, avg3(I, X, A));
			put(1, 1, avg3(J, I, X)); put(3, 2, avg3(J, I, X));
			put(1, 2, avg3(K, J, I)); put(3, 3, avg3(K, J, I));
			put(1, 3, avg3(L, K, J));
			return;
	}
}

// a DC prediction without the samples a macroblock on an edge of the frame doesn't have
function checkMode(mbx: number, mby: number, mode: Mode) {
	return mode !== Mode.DC ? mode
		: mbx === 0 ? (mby === 0 ? Mode.DCNoTopLeft : Mode.DCNoLeft)
		: mby === 0 ? Mode.DCNoTop : Mode.DC;
}

//-----------------------------------------------------------------------------
// loop filter
//-----------------------------------------------------------------------------

function needsFilter(p: Uint8Array, i: number, step: number, t: number) {
	return 4 * Math.abs(p[i - step] - p[i]) + Math.abs(p[i - 2 * step] - p[i + step]) <= t;
}
function needsFilter2(p: Uint8Array, i: number, step: number, t: number, it: number) {
	const p3 = p[i - 4 * step], p2 = p[i - 3 * step], p1 = p[i - 2 * step], p0 = p[i - step];
	const q0 = p[i], q1 = p[i + step], q2 = p[i + 2 * step], q3 = p[i + 3 * step];
	return 4 * Math.abs(p0 - q0) + Math.abs(p1 - q1) <= t
		&& Math.abs(p3 - p2) <= it && Math.abs(p2 - p1) <= it && Math.abs(p1 - p0) <= it
		&& Math.abs(q3 - q2) <= it && Math.abs(q2 - q1) <= it && Math.abs(q1 - q0) <= it;
}
function hev(p: Uint8Array, i: number, step: number, thresh: number) {
	return Math.abs(p[i - 2 * step] - p[i - step]) > thresh || Math.abs(p[i + step] - p[i]) > thresh;
}

// across the edge before p[i], two pixels changed
function filter2(p: Uint8Array, i: number, step: number) {
	const p1 = p[i - 2 * step], p0 = p[i - step], q0 = p[i], q1 = p[i + step];
	const a = 3 * (q0 - p0) + sclip1(p1 - q1);
	p[i - step]	= clip8(p0 + sclip2((a + 3) >> 3));
	p[i]		= clip8(q0 - sclip2((a + 4) >> 3));
}
// four changed
function filter4(p: Uint8Array, i: number, step: number) {
	const p1 = p[i - 2 * step], p0 = p[i - step], q0 = p[i], q1 = p[i + step];
	const a = 3 * (q0 - p0);
	const a1 = sclip2((a + 4) >> 3), a2 = sclip2((a + 3) >> 3), a3 = (a1 + 1) >> 1;
	p[i - 2 * step]	= clip8(p1 + a3);
	p[i - step]		= clip8(p0 + a2);
	p[i]			= clip8(q0 - a1);
	p[i + step]		= clip8(q1 - a3);
}
// six changed
function filter6(p: Uint8Array, i: number, step: number) {
	const p2 = p[i - 3 * step], p1 = p[i - 2 * step], p0 = p[i - step];
	const q0 = p[i], q1 = p[i + step], q2 = p[i + 2 * step];
	const a = sclip1(3 * (q0 - p0) + sclip1(p1 - q1));
	const a1 = (27 * a + 63) >> 7, a2 = (18 * a + 63) >> 7, a3 = (9 * a + 63) >> 7;
	p[i - 3 * step]	= clip8(p2 + a3);
	p[i - 2 * step]	= clip8(p1 + a2);
	p[i - step]		= clip8(p0 + a1);
	p[i]			= clip8(q0 - a1);
	p[i + step]		= clip8(q1 - a2);
	p[i + 2 * step]	= clip8(q2 - a3);
}

// `size` pixels along an edge, `along` apart, filtered across it (`across` apart): the edge of a macroblock with filter6, an
// inner one with filter4
function filterLoop(p: Uint8Array, i: number, across: number, along: number, size: number, thresh: number, ithresh: number, hevThresh: number, inner: boolean) {
	const thresh2 = 2 * thresh + 1;
	for (; size-- > 0; i += along) {
		if (needsFilter2(p, i, across, thresh2, ithresh)) {
			if (hev(p, i, across, hevThresh))
				filter2(p, i, across);
			else if (inner)
				filter4(p, i, across);
			else
				filter6(p, i, across);
		}
	}
}

function simpleFilter(p: Uint8Array, i: number, across: number, along: number, thresh: number) {
	const thresh2 = 2 * thresh + 1;
	for (let k = 0; k < 16; ++k, i += along) {
		if (needsFilter(p, i, across, thresh2))
			filter2(p, i, across);
	}
}

interface FilterInfo {
	limit:	number;		// 0 for none
	ilevel:	number;
	hev:	number;
	inner:	boolean;
}

//-----------------------------------------------------------------------------
// decoding
//-----------------------------------------------------------------------------

// planes padded to whole macroblocks, U and V at half the size of Y
export interface YUV {
	width:		number;
	height:		number;
	stride:		number;
	uvStride:	number;
	y:			Uint8Array;
	u:			Uint8Array;
	v:			Uint8Array;
}

export function size(data: Uint8Array) {
	if (data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a)
		throw new Error('VP8: bad start code');
	return {width: (data[6] | data[7] << 8) & 0x3fff, height: (data[8] | data[9] << 8) & 0x3fff};
}

export function decode(data: Uint8Array): YUV {
	const tag = data[0] | data[1] << 8 | data[2] << 16;
	if (tag & 1)
		throw new Error('VP8: not a key frame');
	const {width, height} = size(data);
	const partEnd	= 10 + (tag >> 5);
	const br		= new BoolDecoder(data, 10, partEnd);
	const mbw		= (width + 15) >> 4, mbh = (height + 15) >> 4;

	br.literal(2);		// colour space and clamping, which change nothing

	// segments
	const useSegment	= br.bit(128);
	const updateMap		= useSegment && br.bit(128);
	let absolute		= 1;
	let quantizer		= [0, 0, 0, 0], strength = [0, 0, 0, 0];
	const segmentProba	= [255, 255, 255];
	if (useSegment) {
		if (br.bit(128)) {
			absolute	= br.bit(128);
			quantizer	= quantizer.map(() => br.optional(7));
			strength	= strength.map(() => br.optional(6));
		}
		if (updateMap) {
			for (let s = 0; s < 3; s++)
				segmentProba[s] = br.bit(128) ? br.literal(8) : 255;
		}
	}

	// loop filter
	const simple	= br.bit(128);
	const level		= br.literal(6);
	const sharpness	= br.literal(3);
	const refDelta	= [0, 0, 0, 0], modeDelta = [0, 0, 0, 0];
	const useDelta	= br.bit(128);
	if (useDelta && br.bit(128)) {
		for (const deltas of [refDelta, modeDelta]) {
			for (let i = 0; i < 4; i++) {
				if (br.bit(128))
					deltas[i] = br.signed(6);
			}
		}
	}
	const filterType = level === 0 ? 0 : simple ? 1 : 2;

	// token partitions, the size of each but the last before them
	const numParts	= 1 << br.literal(2);
	let partStart	= partEnd + 3 * (numParts - 1);
	const parts		= Array.from({length: numParts}, (_, p) => {
		const at	= partEnd + 3 * p;
		const size	= p < numParts - 1 ? Math.min(data[at] | data[at + 1] << 8 | data[at + 2] << 16, data.length - partStart) : data.length - partStart;
		const part	= new BoolDecoder(data, partStart, partStart + size);
		partStart += size;
		return part;
	});

	// quantizers
	const baseQ = br.literal(7);
	const [dqy1dc, dqy2dc, dqy2ac, dquvdc, dquvac] = Array.from({length: 5}, () => br.optional(4));
	const quant = [0, 1, 2, 3].map(s => {
		const q		= useSegment ? quantizer[s] + (absolute ? 0 : baseQ) : baseQ;
		const at	= (d: number, max = 127) => Math.max(0, Math.min(max, q + d));
		return {
			y1:	[DC_TABLE[at(dqy1dc)], AC_TABLE[at(0)]],
			y2:	[DC_TABLE[at(dqy2dc)] * 2, Math.max(8, (AC_TABLE[at(dqy2ac)] * 101581) >> 16)],
			uv:	[DC_TABLE[at(dquvdc, 117)], AC_TABLE[at(dquvac)]],
		};
	});

	br.bit(128);		// refresh entropy probabilities: there is only the one frame
	const proba = COEFFS_PROBA0.map((p, i) => br.bit(COEFFS_UPDATE_PROBA[i]) ? br.literal(8) : p);
	const useSkip	= br.bit(128);
	const skipProba	= useSkip ? br.literal(8) : 0;

	// each segment's filter strengths, for 16x16 and 4x4 macroblocks
	const fstrengths = [0, 1, 2, 3].map(s => [0, 1].map((i4x4): FilterInfo => {
		let level2 = useSegment ? strength[s] + (absolute ? 0 : level) : level;
		if (useDelta)
			level2 += refDelta[0] + (i4x4 ? modeDelta[0] : 0);
		level2 = Math.max(0, Math.min(63, level2));
		if (level2 === 0)
			return {limit: 0, ilevel: 0, hev: 0, inner: !!i4x4};
		let ilevel = level2;
		if (sharpness > 0)
			ilevel = Math.min(ilevel >> (sharpness > 4 ? 2 : 1), 9 - sharpness);
		ilevel = Math.max(1, ilevel);
		return {limit: 2 * level2 + ilevel, ilevel, hev: level2 >= 40 ? 2 : level2 >= 15 ? 1 : 0, inner: !!i4x4};
	}));

	const stride	= mbw * 16, uvStride = mbw * 8;
	const Y			= new Uint8Array(stride * mbh * 16);
	const U			= new Uint8Array(uvStride * mbh * 8);
	const V			= new Uint8Array(uvStride * mbh * 8);
	const filters: FilterInfo[] = [];

	// contexts: the 4x4 modes along the bottom of the row above and down the right of the macroblock to the left, and
	// which blocks there have coefficients (bits 0-3 luma, 4-5 u, 6-7 v)
	const intraT	= new Uint8Array(4 * mbw);
	const intraL	= new Uint8Array(4);
	const nzT		= new Uint8Array(mbw), nzDcT = new Uint8Array(mbw);
	let nzL = 0, nzDcL = 0;

	const ws		= new Uint8Array(BPS * 17 + BPS * 9);
	const coeffsMB	= new Int16Array(384);
	const modes		= new Uint8Array(16);
	const dc		= new Int16Array(16);

	for (let mby = 0; mby < mbh; mby++) {
		const tokens = parts[mby & (numParts - 1)];
		intraL.fill(Mode.DC);
		nzL = nzDcL = 0;

		for (let mbx = 0; mbx < mbw; mbx++) {
			// the macroblock's header, from the first partition
			const segment	= updateMap ? (br.bit(segmentProba[0]) ? 2 + br.bit(segmentProba[2]) : br.bit(segmentProba[1])) : 0;
			let skip		= useSkip ? br.bit(skipProba) : 0;
			const i4x4		= !br.bit(145);
			let ymode		= Mode.DC;
			if (!i4x4) {
				ymode = br.bit(156) ? (br.bit(128) ? Mode.TM : Mode.HE) : (br.bit(163) ? Mode.VE : Mode.DC);
				intraT.fill(ymode, 4 * mbx, 4 * mbx + 4);
				intraL.fill(ymode);
			} else {
				for (let y = 0; y < 4; y++) {
					let m = intraL[y];
					for (let x = 0; x < 4; x++) {
						const p = (intraT[4 * mbx + x] * 10 + m) * 9;
						m = !br.bit(BMODES_PROBA[p]) ? Mode.DC
							: !br.bit(BMODES_PROBA[p + 1]) ? Mode.TM
							: !br.bit(BMODES_PROBA[p + 2]) ? Mode.VE
							: !br.bit(BMODES_PROBA[p + 3]) ? (!br.bit(BMODES_PROBA[p + 4]) ? Mode.HE : !br.bit(BMODES_PROBA[p + 5]) ? Mode.RD : Mode.VR)
							: !br.bit(BMODES_PROBA[p + 6]) ? Mode.LD
							: !br.bit(BMODES_PROBA[p + 7]) ? Mode.VL
							: !br.bit(BMODES_PROBA[p + 8]) ? Mode.HD : Mode.HU;
						intraT[4 * mbx + x] = modes[y * 4 + x] = m;
					}
					intraL[y] = m;
				}
			}
			const uvmode = !br.bit(142) ? Mode.DC : !br.bit(114) ? Mode.VE : br.bit(183) ? Mode.TM : Mode.HE;

			// its coefficients, from its token partition
			let nonZeroY = 0, nonZeroUV = 0;
			coeffsMB.fill(0);
			if (!skip) {
				const q = quant[segment];
				let first = 0, acType = Type.I4;
				if (!i4x4) {
					dc.fill(0);
					const nz = coeffs(tokens, proba, Type.I16DC, nzDcT[mbx] + nzDcL, q.y2[0], q.y2[1], 0, dc, 0);
					nzDcT[mbx] = nzDcL = nz > 0 ? 1 : 0;
					if (nz > 1) {
						transformWHT(dc, coeffsMB);
					} else {
						const dc0 = (dc[0] + 3) >> 3;
						for (let i = 0; i < 256; i += 16)
							coeffsMB[i] = dc0;
					}
					first	= 1;
					acType	= Type.I16AC;
				}

				// a block's code: 3 for more than 3 coefficients, 2 for more than 1, else whether its DC isn't zero
				const nzCode = (nz: number, at: number) => nz > 3 ? 3 : nz > 1 ? 2 : coeffsMB[at] !== 0 ? 1 : 0;
				let tnz = nzT[mbx] & 0x0f, lnz = nzL & 0x0f;
				for (let y = 0; y < 4; ++y) {
					let l = lnz & 1, codes = 0;
					for (let x = 0; x < 4; ++x) {
						const at = (y * 4 + x) * 16;
						const nz = coeffs(tokens, proba, acType, l + (tnz & 1), q.y1[0], q.y1[1], first, coeffsMB, at);
						l = nz > first ? 1 : 0;
						tnz = (tnz >> 1) | (l << 7);
						codes = codes << 2 | nzCode(nz, at);
					}
					tnz >>= 4;
					lnz = (lnz >> 1) | (l << 7);
					nonZeroY = (nonZeroY << 8 | codes) >>> 0;
				}
				let outT = tnz, outL = lnz >> 4;

				for (let ch = 0; ch < 4; ch += 2) {
					let codes = 0;
					tnz = nzT[mbx] >> (4 + ch);
					lnz = nzL >> (4 + ch);
					for (let y = 0; y < 2; ++y) {
						let l = lnz & 1;
						for (let x = 0; x < 2; ++x) {
							const at = (16 + ch * 2 + y * 2 + x) * 16;
							const nz = coeffs(tokens, proba, Type.Chroma, l + (tnz & 1), q.uv[0], q.uv[1], 0, coeffsMB, at);
							l = nz > 0 ? 1 : 0;
							tnz = (tnz >> 1) | (l << 3);
							codes = codes << 2 | nzCode(nz, at);
						}
						tnz >>= 2;
						lnz = (lnz >> 1) | (l << 5);
					}
					nonZeroUV |= codes << (4 * ch);
					outT |= (tnz << 4) << ch;
					outL |= (lnz & 0xf0) << ch;
				}
				nzT[mbx]	= outT & 0xff;
				nzL			= outL & 0xff;
				skip		= nonZeroY | nonZeroUV ? 0 : 1;
			} else {
				nzT[mbx] = nzL = 0;
				if (!i4x4)
					nzDcT[mbx] = nzDcL = 0;
			}

			if (filterType) {
				const f = fstrengths[segment][i4x4 ? 1 : 0];
				filters.push({...f, inner: f.inner || !skip});
			}

			// its samples: predicted from those above and to the left of it, before they are filtered
			const y0 = mby * 16, x0 = mbx * 16;
			const border = (plane: Uint8Array, pstride: number, off: number, size: number) => {
				const px = mbx * size, py = mby * size;
				for (let j = 0; j < size; ++j)
					ws[off - 1 + j * BPS] = mbx > 0 ? plane[(py + j) * pstride + px - 1] : 129;
				if (mby > 0) {
					ws.set(plane.subarray((py - 1) * pstride + px, (py - 1) * pstride + px + size), off - BPS);
					ws[off - BPS - 1] = mbx > 0 ? plane[(py - 1) * pstride + px - 1] : 129;
				} else {
					ws.fill(127, off - BPS - 1, off - BPS + size + (size === 16 ? 4 : 0));
				}
			};
			border(Y, stride, Y_OFF, 16);
			border(U, uvStride, U_OFF, 8);
			border(V, uvStride, V_OFF, 8);

			if (i4x4) {
				// above and to the right of the top right block, which the blocks down the right edge use too
				const tr = Y_OFF - BPS + 16;
				if (mby > 0) {
					if (mbx === mbw - 1)
						ws.fill(Y[(y0 - 1) * stride + x0 + 15], tr, tr + 4);
					else
						ws.set(Y.subarray((y0 - 1) * stride + x0 + 16, (y0 - 1) * stride + x0 + 20), tr);
				}
				for (const row of [4, 8, 12])
					ws.copyWithin(tr + row * BPS, tr, tr + 4);
				for (let n = 0, bits = nonZeroY; n < 16; ++n, bits <<= 2) {
					const d = Y_OFF + (n & 3) * 4 + (n >> 2) * 4 * BPS;
					predict4(modes[n], ws, d);
					transformBlock((bits >>> 30) & 3, coeffsMB, n * 16, ws, d);
				}
			} else {
				predictBlock(checkMode(mbx, mby, ymode), ws, Y_OFF, 16);
				for (let n = 0, bits = nonZeroY; n < 16 && bits; ++n, bits <<= 2)
					transformBlock((bits >>> 30) & 3, coeffsMB, n * 16, ws, Y_OFF + (n & 3) * 4 + (n >> 2) * 4 * BPS);
			}
			const uvPred = checkMode(mbx, mby, uvmode);
			predictBlock(uvPred, ws, U_OFF, 8);
			predictBlock(uvPred, ws, V_OFF, 8);
			transformUV(nonZeroUV, coeffsMB, 256, ws, U_OFF);
			transformUV(nonZeroUV >> 8, coeffsMB, 320, ws, V_OFF);

			for (let j = 0; j < 16; ++j)
				Y.set(ws.subarray(Y_OFF + j * BPS, Y_OFF + j * BPS + 16), (y0 + j) * stride + x0);
			for (let j = 0; j < 8; ++j) {
				U.set(ws.subarray(U_OFF + j * BPS, U_OFF + j * BPS + 8), (mby * 8 + j) * uvStride + mbx * 8);
				V.set(ws.subarray(V_OFF + j * BPS, V_OFF + j * BPS + 8), (mby * 8 + j) * uvStride + mbx * 8);
			}
		}
	}

	if (filterType) {
		for (let mby = 0, i = 0; mby < mbh; mby++) {
			for (let mbx = 0; mbx < mbw; mbx++, i++) {
				const {limit, ilevel, hev, inner} = filters[i];
				if (!limit)
					continue;
				const y = mby * 16 * stride + mbx * 16;
				if (filterType === 1) {
					if (mbx > 0)
						simpleFilter(Y, y, 1, stride, limit + 4);
					if (inner) {
						for (const k of [4, 8, 12])
							simpleFilter(Y, y + k, 1, stride, limit);
					}
					if (mby > 0)
						simpleFilter(Y, y, stride, 1, limit + 4);
					if (inner) {
						for (const k of [4, 8, 12])
							simpleFilter(Y, y + k * stride, stride, 1, limit);
					}
				} else {
					const uv = mby * 8 * uvStride + mbx * 8;
					if (mbx > 0) {
						filterLoop(Y, y, 1, stride, 16, limit + 4, ilevel, hev, false);
						filterLoop(U, uv, 1, uvStride, 8, limit + 4, ilevel, hev, false);
						filterLoop(V, uv, 1, uvStride, 8, limit + 4, ilevel, hev, false);
					}
					if (inner) {
						for (const k of [4, 8, 12])
							filterLoop(Y, y + k, 1, stride, 16, limit, ilevel, hev, true);
						filterLoop(U, uv + 4, 1, uvStride, 8, limit, ilevel, hev, true);
						filterLoop(V, uv + 4, 1, uvStride, 8, limit, ilevel, hev, true);
					}
					if (mby > 0) {
						filterLoop(Y, y, stride, 1, 16, limit + 4, ilevel, hev, false);
						filterLoop(U, uv, uvStride, 1, 8, limit + 4, ilevel, hev, false);
						filterLoop(V, uv, uvStride, 1, 8, limit + 4, ilevel, hev, false);
					}
					if (inner) {
						for (const k of [4, 8, 12])
							filterLoop(Y, y + k * stride, stride, 1, 16, limit, ilevel, hev, true);
						filterLoop(U, uv + 4 * uvStride, uvStride, 1, 8, limit, ilevel, hev, true);
						filterLoop(V, uv + 4 * uvStride, uvStride, 1, 8, limit, ilevel, hev, true);
					}
				}
			}
		}
	}

	return {width, height, stride, uvStride, y: Y, u: U, v: V};
}

//-----------------------------------------------------------------------------
// to RGB
//-----------------------------------------------------------------------------

const mulHi	= (v: number, coeff: number) => (v * coeff) >> 8;
const clipRGB	= (v: number) => (v & ~16383) === 0 ? v >> 6 : v < 0 ? 0 : 255;

function putRGB(out: Uint8Array, o: number, y: number, u: number, v: number) {
	const luma = mulHi(y, 19077);
	out[o + 0] = clipRGB(luma + mulHi(v, 26149) - 14234);
	out[o + 1] = clipRGB(luma - mulHi(u, 6419) - mulHi(v, 13320) + 8708);
	out[o + 2] = clipRGB(luma + mulHi(u, 33050) - 17685);
}

// The planes as RGB, `channels` bytes a pixel (alpha, if there is room for it, is left alone), each chroma sample spread
// over the four luma ones it covers by libwebp's "fancy" upsampling: weighted 9:3:3:1 between the nearest four
export function toRGB({width, height, stride, uvStride, y: Y, u: U, v: V}: YUV, out: Uint8Array, channels: number) {
	const last = (width - 1) >> 1;
	// luma row `yr` from chroma rows `near` (weighted 3) and `far` (1)
	const row = (yr: number, near: number, far: number) => {
		const o = yr * width * channels, yrow = yr * stride;
		const at = (plane: Uint8Array, r: number, x: number) => plane[r * uvStride + x];
		const edge = (plane: Uint8Array, x: number) => (3 * at(plane, near, x) + at(plane, far, x) + 2) >> 2;
		putRGB(out, o, Y[yrow], edge(U, 0), edge(V, 0));
		for (let x = 1; x <= last; ++x) {
			// the two pixels between chroma columns x - 1 and x
			const pair = (plane: Uint8Array) => {
				const nl = at(plane, near, x - 1), n = at(plane, near, x), fl = at(plane, far, x - 1), f = at(plane, far, x);
				const avg = nl + n + fl + f + 8;
				return [((avg + 2 * (n + fl)) >> 3) + nl >> 1, ((avg + 2 * (nl + f)) >> 3) + n >> 1];
			};
			const [u0, u1] = pair(U), [v0, v1] = pair(V);
			putRGB(out, o + (2 * x - 1) * channels, Y[yrow + 2 * x - 1], u0, v0);
			putRGB(out, o + 2 * x * channels, Y[yrow + 2 * x], u1, v1);
		}
		if (!(width & 1))
			putRGB(out, o + (width - 1) * channels, Y[yrow + width - 1], edge(U, last), edge(V, last));
	};
	row(0, 0, 0);
	for (let yr = 1; yr < height; yr++) {
		const k = (yr + 1) >> 1;		// the chroma row below the pixel's centre
		if (yr & 1)
			row(yr, k - 1, yr + 1 < height ? k : k - 1);
		else
			row(yr, k, k - 1);
	}
}
