"""Pack star tables for the browser: a third smaller to download, with no visible difference.

A table of n rows x 8 Float32 is stored column by column (neighbouring values compress better), each column as
three byte planes, most significant last. The lowest byte of every float is dropped after rounding: 16 bits of
mantissa remain, which moves a star by at most ~3 arcseconds, a tenth of a pixel at the deepest zoom.
The full-precision tables stay in pipeline/cache/ for the later pipeline steps. Unpacked by web/src/data.ts.
"""

from __future__ import annotations

import numpy as np


def pack_table(a: np.ndarray) -> bytes:
    u = np.ascontiguousarray(a, "<f4").T.copy().view("<u4")  # 8 x n
    u = np.where(np.isfinite(u.view("<f4")), (u + 0x80) & 0xFFFFFF00, u)
    b = u.astype("<u4").copy().view("u1").reshape(8, -1, 4)
    return b[:, :, 1:].transpose(0, 2, 1).tobytes()  # column, plane (1..3), row
