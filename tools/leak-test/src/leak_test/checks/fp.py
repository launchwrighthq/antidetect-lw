"""Check group fp, C7 to C14 of spec 2.4: the browserleaks fingerprint pages."""

from leak_test.checks import (
    fp_canvas,
    fp_features,
    fp_fonts,
    fp_geo,
    fp_javascript,
    fp_rects,
    fp_webgl,
    fp_webgpu,
)
from leak_test.model import Check

CHECKS: tuple[Check, ...] = (
    fp_javascript.CHECK,
    fp_canvas.CHECK,
    fp_webgl.CHECK,
    fp_webgpu.CHECK,
    fp_fonts.CHECK,
    fp_geo.CHECK,
    fp_features.CHECK,
    fp_rects.CHECK,
)
