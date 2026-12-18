"""subset_emoji_face.py <face.ttf> <emoji-test.txt> <first dropped version> <out.ttf>

Writes a copy of a CBDT emoji face without the emoji of an Emoji version and later, as an older
phone lacks them (engine/fonts/README.md, Android vendor faces). The version of each emoji comes
from the "E<version>" field of the Unicode emoji-test.txt. Prints the dropped emoji as JSON.
Needs fontTools; run it with python -I.
"""

import json
import re
import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

VS16 = 0xFE0F


def emoji_versions(path):
    """Each emoji-test.txt sequence, also without VS16, mapped to its Emoji version."""
    versions = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        m = re.match(r"^([0-9A-F ]+?)\s*;\s*[\w-]+\s*#\s*\S+\s+E(\d+)\.(\d+)\s", line)
        if m:
            seq = tuple(int(c, 16) for c in m.group(1).split())
            versions[seq] = (int(m.group(2)), int(m.group(3)))
            versions.setdefault(tuple(c for c in seq if c != VS16), versions[seq])
    if not versions:
        sys.exit(f"{path} holds no emoji-test.txt line")
    return versions


def ligatures(font):
    """(first glyph, Ligature record) of every GSUB ligature subtable."""
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            for first, ligs in getattr(sub, "ligatures", {}).items():
                for lig in ligs:
                    yield first, lig


def sequence_glyphs(font):
    """Each GSUB ligature as a code point sequence mapped to its glyph."""
    code_point = {}
    for cp, glyph in sorted(font.getBestCmap().items()):
        code_point.setdefault(glyph, cp)
    return {tuple(code_point[g] for g in (first, *lig.Component)): lig.LigGlyph
            for first, lig in ligatures(font) if all(g in code_point for g in (first, *lig.Component))}


def version_of(seq, versions):
    """The Emoji version of a sequence, read forward or reversed: the face also holds some
    sequences in reversed order for the same glyph."""
    for cand in (seq, tuple(reversed(seq))):
        if cand in versions:
            return versions[cand]
    return None


def bitmaps(font):
    """Every code point and ligature sequence of a face mapped to its CBDT image, bitmap metrics
    and advance."""
    strike = font["CBDT"].strikeData[0]

    def image(glyph):
        bitmap = strike[glyph]
        bitmap.ensureDecompiled()
        return bitmap.imageData, vars(bitmap.metrics), font["hmtx"][glyph]

    keys = {(cp,): glyph for cp, glyph in font.getBestCmap().items() if glyph in strike}
    keys.update(sequence_glyphs(font))
    return {key: image(glyph) for key, glyph in keys.items()}


def variation_sequences(font, dropped_cps):
    """The (selector, code point, glyph) entries of the format 14 cmap, less the dropped code points."""
    return {(vs, cp, glyph) for table in font["cmap"].tables if table.format == 14
            for vs, entries in table.uvsDict.items() for cp, glyph in entries if cp not in dropped_cps}


def main():
    src, test, first, out = sys.argv[1:]
    floor = tuple(int(part) for part in first.split("."))
    versions = emoji_versions(test)
    # The source head.modified stays, so a rerun writes the same bytes.
    font = TTFont(src, recalcTimestamp=False)
    cmap = font.getBestCmap()
    dropped_cps = sorted(cp for cp in cmap if versions.get((cp,), (0, 0)) >= floor)
    dropped = {cmap[cp] for cp in dropped_cps}
    sequences = sequence_glyphs(font)
    dropped_seqs = sorted(seq for seq in sequences if (version_of(seq, versions) or (0, 0)) >= floor)
    dropped |= {sequences[seq] for seq in dropped_seqs}
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            for first_glyph, ligs in list(getattr(sub, "ligatures", {}).items()):
                kept = [lig for lig in ligs if lig.LigGlyph not in dropped
                        and not dropped.intersection((first_glyph, *lig.Component))]
                if kept:
                    sub.ligatures[first_glyph] = kept
                else:
                    del sub.ligatures[first_glyph]
    before = bitmaps(TTFont(src))
    options = Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.name_legacy = True
    options.glyph_names = True
    options.notdef_outline = True
    options.prune_unicode_ranges = False
    subsetter = Subsetter(options)
    # fontTools keeps a format 14 cmap entry only when its variation selector is requested too.
    selectors = {vs for table in font["cmap"].tables if table.format == 14 for vs in table.uvsDict}
    subsetter.populate(unicodes=[cp for cp in cmap if cp not in set(dropped_cps)] + sorted(selectors))
    subsetter.subset(font)
    font.save(out)

    after = bitmaps(TTFont(out))
    left = [key for key in after if (version_of(key, versions) or (0, 0)) >= floor]
    changed = [key for key, value in after.items() if before.get(key) != value]
    lost_uvs = variation_sequences(TTFont(src), set(dropped_cps)) ^ variation_sequences(TTFont(out), set())
    if left or changed or lost_uvs:
        sys.exit(f"{out}: {len(left)} emoji of {first} or later remain, {len(changed)} kept emoji changed,"
                 f" {len(lost_uvs)} variation sequences differ")
    print(json.dumps({"droppedFrom": first, "droppedCodePoints": [f"{cp:04X}" for cp in dropped_cps],
                      "droppedSequences": [" ".join(f"{cp:04X}" for cp in seq) for seq in dropped_seqs],
                      "droppedGlyphs": len(dropped), "keptEmoji": len(after)}))


if __name__ == "__main__":
    main()
